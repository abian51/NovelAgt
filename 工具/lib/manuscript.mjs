// 一次性将旧稿拆成章节。仅规范化标题匹配，保留原文与换行作为审校证据。
function checkText(text) {
  if (typeof text !== 'string' || !text.trim()) throw Error('书稿为空，请选择有正文的文件。')
  if (/[\x00-\x08\x0b\x0e-\x1f\x7f]/.test(text) || /^%PDF-/.test(text) ||
      (text.isWellFormed && !text.isWellFormed())) {
    throw Error('书稿包含二进制数据或非法字符，请转换为 UTF-8 的 TXT 或 Markdown 文本。')
  }
  return text
}

export function decodeManuscript(bytes) {
  if (!(bytes instanceof Uint8Array)) throw Error('请传入书稿的字节数据。')
  const [a,b,c] = bytes
  const bom = a===0xff && b===0xfe ? 'utf-16le'
    : a===0xfe && b===0xff ? 'utf-16be'
    : a===0xef && b===0xbb && c===0xbf ? 'utf-8' : null
  // A BOM is an explicit encoding choice. Never "repair" a malformed UTF-8
  // file bearing a BOM by interpreting it as legacy Chinese text.
  for (const encoding of bom ? [bom] : ['utf-8','gb18030']) {
    let text
    try { text = new TextDecoder(encoding, {fatal:true}).decode(bytes) }
    catch { continue }
    return checkText(text)
  }
  throw Error('无法识别书稿编码，请另存为 UTF-8、GB18030 或带 BOM 的 UTF-16 文本。')
}

const aliases = {
  〇:0,零:0,一:1,二:2,两:2,兩:2,三:3,四:4,五:5,六:6,七:7,八:8,九:9,
  壹:1,贰:2,貳:2,叁:3,參:3,肆:4,伍:5,陆:6,陸:6,柒:7,捌:8,玖:9,
  拾:'十',佰:'百',仟:'千',萬:'万',廿:'2十',卅:'3十'
}
const num = '[0-9十百千万'+Object.keys(aliases).join('')+']+'
const chinese = new RegExp('^(?:正文\\s*)?第\\s*('+num+')\\s*([章回话話集节])')
const volume = new RegExp('^(?:正文\\s*)?(?:第\\s*('+num+')\\s*([卷部篇])|卷\\s*('+num+'))')
const special = new RegExp('^(?:序章|序言|序幕|前言|引子|楔子|终章|終章|最终章|尾声|尾聲|后记|後記|序|番外(?:篇)?(?:\\s*'+num+')?)')
const english = /^(chapter|ch\.|book|volume|part)\s*(?:\d+|[ivxlcdm]+|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)(?=$|[\s:.\-—])/i
const numbered = new RegExp('^(?:\\('+num+'\\)|'+num+'(?:$|[、.:)\\s-](?!\\d)))')
const separators = /^[\s:、.·—–\-「『《(\[【]/
const lines = /[^\r\n\u2028\u2029\f]+/g
const unwrap = s=>s.replace(/^(?:【([^】]+)】|\[([^\]]+)\](?!\())/, '$1$2 ')

function ordinal(raw) {
  const s = raw.replace(/\D/g,c=>aliases[c]??c).replace(/^十/,'1十')
  if (/^\d+$/.test(s)) return Number.isSafeInteger(+s) ? +s : undefined
  const places = /^(?:([1-9])万)?(?:0?([1-9])千)?(?:0?([1-9])百)?(?:0?([1-9])十)?(?:0?([1-9]))?$/.exec(s)
  if (places) return Number(places.slice(1).map(d=>d||0).join(''))
}

function classify(title) {
  // Normalize only for matching (e.g. 第１章). Keep display and evidence intact.
  const probe = unwrap(title.normalize('NFKC'))
  const vol = volume.exec(probe)
  const rest = vol ? unwrap(probe.slice(vol[0].length).replace(/^[\s:、.·—–\-]+/,'')) : probe
  const zh = chinese.exec(rest)
  if (zh || vol) {
    const tail = zh ? rest.slice(zh[0].length) : probe.slice(vol[0].length)
    if (tail && !separators.test(tail)) {
      // Permit compact titles like "第一章雨夜", not prose like "第三章的时候他…".
      if (tail.length>16 || (zh?.[2]==='回' && tail.startsWith('合')) ||
          /^(?:的|里|中|时|提到|写道|说过|之后|之前)|[,。!?;]/.test(tail)) return null
    }
    const kind = !zh ? 'volume' : zh[2]==='节' ? 'section' : 'chapter'
    const book = vol && (vol[2]??'卷') + (ordinal(vol[1]??vol[3])??vol[0])
    const part = /^\s*\(([上中下])\)/.exec(tail)?.[1]
    return {kind,book,digits:zh?.[1],unit:zh?.[2],part}
  }
  const extra = special.exec(probe)
  if (extra && (extra[0]===probe || separators.test(probe.slice(extra[0].length)))) return {kind:'special'}
  const en = english.exec(probe)
  if (en) return /^(book|volume|part)$/i.test(en[1]) ? {kind:'volume',book:en[0].toLowerCase()} : {kind:'chapter'}
  if (/^(prologue|epilogue|preface)(?:$|[\s:.\-—])/i.test(probe)) return {kind:'special'}
  if (numbered.test(probe) && !/[。!?;]/.test(probe)) return {kind:'numbered'}
}

function heading(raw) {
  const hash = /^#{1,6}(?!#)\s*/.exec(raw)
  const title = hash ? raw.slice(hash[0].length).replace(/\s+#+$/, '').trim() : raw
  return {title,level:hash?.[0].trim().length,kind:hash && title ? 'markdown' : null,...classify(title)}
}

function isMetadata(raw,level,order) {
  return (order===0 && level===1) || /^《[^》]+》$|^(?:作者|书名|Author|Title)\s*[:：]/i.test(raw)
}

function markers(text) {
  const all = []
  let line = 0, metadata = 0, fence = '', previous
  for (const match of text.matchAll(lines)) {
    const raw = match[0].trim()
    if (!raw) continue
    const offset = match.index
    const order = line++
    if (fence) {
      if (raw.startsWith(fence)) fence = ''
      continue
    }
    if (raw.startsWith('```') || raw.startsWith('~~~')) {
      fence = raw.slice(0,3)
      continue
    }
    if (raw.length>180) continue
    const {title,level,kind} = heading(raw)
    if (order===metadata && isMetadata(raw,level,order)) metadata++
    if (kind) all.push({kind,level,offset,order,title})
    // Markdown Setext headings. A horizontal rule after a blank line is not one.
    else if (previous && previous.order===order-1 && /^(?:={3,}|-{3,})$/.test(raw)
        && !/[\r\n]\s*[\r\n]/.test(text.slice(previous.offset,offset).replace(/\r\n/g,'\n'))) {
      const depth = raw[0]==='=' ? 1 : 2
      if (previous.order===0 && depth===1) metadata=2
      all.push({...previous,kind:'markdown',level:depth})
    }
    previous = !kind && !/[。！？.!?]$/.test(raw) ? {offset,order,title} : null
    if (all.length>100000) throw Error('标题候选过多，请按卷分开导入。')
  }
  return {all,metadata}
}

export function splitManuscript(text) {
  const {all,metadata} = markers(checkText(text))
  // Use one dominant heading scheme throughout the manuscript. A markdown
  // scene heading or a numbered list inside a chapter must not start a chapter.
  const kinds = new Set(all.map(h=>h.kind))
  const levels = all.filter(h=>h.kind==='markdown').map(h=>h.level)
  const counts = Array(7).fill(0)
  for (const level of levels) counts[level]++
  const repeated = counts.findIndex(count=>count>1)
  const depth = repeated>0 ? repeated : levels[0]
  const primary = kinds.has('chapter') ? 'chapter' : kinds.has('section') ? 'section'
    : levels.length>1 ? 'markdown' : kinds.has('numbered') ? 'numbered' : 'markdown'
  const selected = all.filter(h=>{
    if (h.kind==='special' || h.kind==='volume') return true
    if (h.kind!==primary) return false
    if (h.kind!=='markdown') return true
    const bookTitle = levels.length===1 && h.order===0 && h.level===1 && all.length>1
    return h.level===depth && !bookTitle
  })
  const starts = []
  let volumeStart
  for (const [i,h] of selected.entries()) {
    if (h.kind==='volume' && selected[i+1]?.order===h.order+1 && selected[i+1].kind!=='volume') {
      volumeStart = h
      continue
    }
    const start = volumeStart ?? h
    if (!starts.length && start.order>metadata) starts.push({offset:0,title:'前言'})
    starts.push({offset:starts.length ? start.offset : 0,title:h.title})
    volumeStart = null
  }
  if (!starts.length) starts.push({offset:0,title:'正文'})
  if (starts.length>10000) throw Error('分章超过 10000 章，请检查标题格式或按卷导入。')
  return starts.map(({title,offset},i)=>({
    number:i+1,title,text:text.slice(offset,starts[i+1]?.offset)
  }))
}

// 卷标和书名可能与首章同存一份。重读文件时只看开头的标题区，不查找正文中的章号。
function chapterHeading({title='',text=''}) {
  const named = title.length<=180 && !/[\r\n\u2028\u2029\f]/.test(title) ? heading(title.trim()) : {}
  let book, order=0
  for (const [line] of text.matchAll(lines)) {
    const raw = line.trim()
    if (!raw) continue
    if (raw.length>180) break
    const h = heading(raw)
    if (!book && h.kind==='volume') {
      book = h.book
      continue
    }
    if (!book && (!h.kind || h.kind==='markdown') && isMetadata(raw,h.level,order++)) continue
    if (named.kind==='chapter' || named.kind==='special') break
    if (h.kind==='chapter' || h.kind==='special') return {...h,book:h.book??book}
    break
  }
  return {...named,book:named.book??book}
}

export function chapterWarnings(chapters) {
  const warnings = []
  let currentBook, previous, previousPart
  for (const chapter of chapters) {
    const {book,kind,digits,unit,part} = chapterHeading(chapter)
    if (book && book!==currentBook) {
      currentBook = book
      previous = undefined
    }
    if (kind==='volume' || kind==='special') continue
    // 无号标题或其他编号体系可能占一章，不跨过它推断漏章。
    const n = digits && /^[章回话話]$/.test(unit) ? ordinal(digits) : undefined
    const continued = n===previous && previousPart && part && '上中下'.indexOf(part)>'上中下'.indexOf(previousPart)
    if (n!==undefined && previous!==undefined && n!==previous+1 && !continued) {
      const problem = n===previous ? '重号' : n<previous ? '倒序' : '跳号（疑似漏章）'
      warnings.push(`${String(chapter.number).padStart(4,'0')} 章号${problem}，第${n}${unit}，预期第${previous+1}${unit}。`)
    }
    previous = n
    previousPart = part
  }
  return warnings
}
