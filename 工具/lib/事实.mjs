import { createHash } from 'node:crypto'
import { inactive, parseVocabulary } from './检索.mjs'

const normalize = text => text.replace(/^\uFEFF/,'').replace(/\r\n?/g,'\n')
const digest = text => createHash('sha256').update(normalize(text)).digest('hex')
export { digest as chapterDigest }
const definition = /^!([A-Za-z][\w-]{0,39})\s+(.+)$/
const reference = /【#([A-Za-z][\w-]{0,39})】/g
const evidence = /【(\d{4,5})｜([^】\n]+)】/g
const formal = new Set(['设定','状态','时间线','伏笔'])
const layers = new Set([...formal,'待核','交接'])
const singleLine = s => typeof s==='string' && s.isWellFormed() && !/[\0\r\n\v\f\u0085\u2028\u2029]/.test(s)
const progress = /^(已定稿至|已审读至|当前草稿) = /
const placeholder = /^(?:无|暂无明示|截至第?[零〇一二三四五六七八九十百千万两\d]+章末)[。.]?$/
const vocabulary = /^(?:别名|同义词)(?:@\d+)?\s+.+[=＝]/
const stripBullet = line => line.replace(/^[-*+]\s+/,'')
const skippedSection = (file,heading) => inactive.test(heading) && !(file==='交接' && heading==='草稿增量')
// 过滤旧模板占位行。
const hints = new Set([
  '位置、伤势、目标、关系、物品','真相、读者所知、角色获知途径与误信',
  '按章追加事件、故事时间、地点、人物、变化及依据。标明倒叙和传闻。',
  '编号、埋设依据、进展、知情者、计划揭晓时间、回收依据',
  '时地、在场者、目标、伤势、物品','知情范围、伏笔、禁揭信息'
])

// 保留旧稿父标题的禁用范围。
export function* readRecordLines(docs) {
  for (const [file,source] of Object.entries(docs)) {
    const lines=normalize(source).split('\n')
    let heading='', skipLevel=0, skippedHeading='', fence='', first=true
    for (let i=0;i<lines.length;i++) {
      let line=lines[i].trim()
      if (!line || hints.has(line)) continue
      if(fence){if(line.startsWith(fence))fence='';continue}
      if(/^(?:~~~|\x60{3})/.test(line)){fence=line.slice(0,3);continue}
      const head=/^(#{1,6})\s+(.+)$/.exec(line)
      if(head){
        if(file!=='交接'||head[1].length<=2)heading=head[2]
        first=true
        if(head[1].length<=skipLevel){skipLevel=0;skippedHeading=''}
        if(!skipLevel && (file!=='交接'||head[1].length>1) && skippedSection(file,head[2])){
          skipLevel=head[1].length
          skippedHeading=head[2]
        }
        if(file==='交接' && heading==='停笔原文')break
        continue
      }
      if(file==='交接' && progress.test(line))continue
      if(/^\|/.test(line) && (/^[|:\s-]+$/.test(line)||/^\s*\|[\s:|-]+$/.test(lines[i+1]||'')))continue
      line=stripBullet(line)
      if(placeholder.test(line))continue
      const at=file+'第'+(i+1)+'行'
      yield {file,heading,line,at,skipped:!!skipLevel,first,skippedHeading,raw:lines[i]}
      first=false
    }
  }
}

function* entryLines(entries,problems){
  if(!Array.isArray(entries)){
    problems.push('档案条目应为数组')
    return
  }
  for(const [entryIndex,entry] of entries.entries()){
    const {layer:file,heading:title='',body}=entry??{}
    const number='第'+(entryIndex+1)+'条'
    if(!layers.has(file)){
      problems.push(number+' 档案类别无效')
      continue
    }
    const at=Number.isSafeInteger(entry.id)?(entry.name??file)+' #'+entry.id:file+number
    if(!singleLine(title)||/[#＃]/.test(title)||!singleLine(body)||!body.trim()){
      problems.push(at+' 标题不可含 #，正文不能为空，标题和正文均须单行')
      continue
    }
    const heading=title.trim(),line=stripBullet(body.trim())
    const normalized=line.normalize('NFKC')
    if(/^(?:#|~~~|\x60{3}|\|[|:\s-]*$)/.test(normalized)||placeholder.test(line)
      ||file==='交接' && (heading==='停笔原文'||progress.test(line))){
      problems.push(at+' 请单独填写档案内容，不可混入标题、占位、格式或交接字段')
      continue
    }
    if(hints.has(line))continue
    if(file==='设定' && /^(?:别名|同义词)(?:@|\s).*=/u.test(normalized)){
      if(!parseVocabulary(line)?.valid)problems.push(at+' 词表无效')
      continue
    }
    yield {file,heading,line,at,entryIndex,skipped:skippedSection(file,heading)}
  }
}

export function inspectEntries(entries,chapters,last){
  const problems=[]
  return checkLines(entryLines(entries,problems),chapters,last,problems)
}

export function inspectRecords(docs,chapters,last){
  return checkLines(readRecordLines(docs),chapters,last,[])
}

function checkLines(lines,chapters,last,problems){
  const facts=new Map(), rows=[], warnings=[]
  const seen=new Set()
  for(const {file,heading,line,at,entryIndex,skipped,first} of lines){
    if(entryIndex===undefined && file==='设定' && vocabulary.test(line))continue
    const prev=rows.at(-1)
    const priorQuote=!first && prev?.file===file && prev.heading===heading && prev.quotes.length && !prev.claim
    const match=definition.exec(line)
    const id=match?.[1], body=match?.[2]??line
    const citations=[...body.matchAll(evidence)]
    const withoutEvidence=body.replace(evidence,'')
    const refs=[...withoutEvidence.matchAll(reference)].map(m=>m[1])
    const noQuotes=withoutEvidence.replace(reference,'')
    const manual=noQuotes.includes('【作者指定】')||(!id&&/^作者指定/.test(noQuotes))
    const handoff=file==='交接' && !skipped
    let eligible=formal.has(file) && !skipped
    const chaptersUsed=[]
    if (/^[!！]/.test(line) && !id) problems.push(at+' 事实编号格式错误')
    if (/(?:^|[\s。；，、|】])![A-Za-z][\w-]*\s/.test(withoutEvidence))
      problems.push(at+' 每行只能定义一条事实，引用请写【#编号】')
    if (/【\s*[\d０-９#＃]|\[\s*(?:\d{4,5}[|｜]|#)/.test(noQuotes))
      problems.push(at+' 引文格式应为【0001｜原文】或【#编号】')
    for (const [,number,s] of citations) {
      const n=Number(number)
      if(n>last && !(file==='待核'||file==='交接'&&heading==='草稿增量'))
        problems.push(at+' 引用了未定稿章节 '+number)
      if(!/[\p{L}\p{N}]/u.test(s) || !chapters[n-1]?.text.includes(s))
        problems.push(at+' 无法回查 '+number+' 第 '+(chaptersUsed.length+1)+' 条引文')
      chaptersUsed.push(n)
      const key=number+'\n'+s
      if(!seen.has(key))seen.add(key)
    }
    const content=noQuotes.replace(/【作者指定】/g,'').trim()
    const claim=refs.length&&/^[、，,。;\s]*$/.test(content)?'':content
    if(id){
      if(!eligible || !claim || refs.length || (!manual&&!citations.length))
        problems.push(at+' !'+id+' 须在正式档案独立定义，附定稿原文或【作者指定】，不可嵌套引用')
      if(facts.has(id)) problems.push(at+' 重复定义 !'+id+'，已见'+facts.get(id).at)
    } else if(!manual && !citations.length){
      if(refs.length){
        if(claim && (eligible||handoff&&heading==='定稿事实'))
          problems.push(at+' 引用应独占一行，新事实须另附依据')
      }else if((file==='伏笔'&&priorQuote) || (eligible&&file==='设定'&&!/文风|写法|视角/.test(heading))){
        warnings.push(at+' 未附同行依据，不纳入上下文')
        eligible=false
      }else if((eligible&&file!=='设定')||(handoff&&heading==='定稿事实')){
        problems.push(at+' 缺少依据，请补原文、引用编号或移到待核')
      }
    }
    if(handoff&&heading==='草稿增量'&&chapters.length===last)
      problems.push(at+' 无当前草稿，请核对残留的草稿增量')
    const quotes=citations.map(m=>m[2])
    const row={file,heading,at,id,body,claim,refs,chaptersUsed,quotes,manual,eligible,handoff}
    if(entryIndex!==undefined)row.entryIndex=entryIndex
    if(id) facts.set(id,row)
    rows.push(row)
  }
  let citations=0
  for(const row of rows) {
    citations+=row.chaptersUsed.length
    for(const id of row.refs)if(!facts.has(id))problems.push(row.at+' 找不到事实 !'+id)
  }
  const repeated=citations-seen.size
  if(repeated) warnings.push('重复引文 '+repeated+' 处，可改用事实编号。')
  return {facts,rows,problems,warnings,repeated}
}

// 兼容旧版定稿与编号事实的校验格式。
function parseSnapshot(text){
  if(text===null)return null
  const source=normalize(text)
  const header=/^# NovelAgt 1 ([a-f0-9]{64})\n/.exec(source)
  if(!header||digest(source.slice(header[0].length))!==header[1])
    throw Error('事实锁不完整或被修改，请从备份恢复。')
  const entries=new Map()
  for (const line of source.trimEnd().split('\n').slice(1)){
    if(line.startsWith('修订 '))continue
    const m=/^(章\d{4,5}|![A-Za-z][\w-]{0,39}) ([a-f0-9]{64})$/.exec(line)
    if(!m || entries.has(m[1]))throw Error('事实锁记录无效。')
    entries.set(m[1],m[2])
  }
  return {source,entries}
}

export function inspectSnapshot(source,chapters,last,facts){
  return inspectDigests(source,Array.from({length:last},(_,i)=>digest(chapters[i].text)),facts)
}

export function inspectDigests(source,hashes,facts){
  const previous=parseSnapshot(source)
  const entries=new Map()
  for(const [i,hash] of hashes.entries()){
    const key='章'+String(i+1).padStart(4,'0')
    if(typeof hash!=='string'||!/^[a-f0-9]{64}$/.test(hash))throw Error(key+' 校验值无效。')
    entries.set(key,hash)
  }
  for(const id of [...(facts?.keys()??[])].sort())entries.set('!'+id,digest(facts.get(id).body))
  return compareSnapshot(previous,entries,!facts)
}

function compareSnapshot(previous,entries,rangeOnly=false){
  const drift=[]
  for(const [key,value] of previous?.entries??[]){
    if(rangeOnly && !entries.has(key))continue
    if(entries.get(key)!==value) drift.push(key+(entries.has(key)?' 已变更':' 已移除'))
  }
  const added=[...entries.keys()].filter(key=>!previous?.entries.has(key))
  return {previous,entries,drift,added}
}

export function buildSnapshot(state,reason,now=new Date()){
  const {previous,entries,drift,added}=compareSnapshot(state.previous,state.entries)
  if(!entries.size)throw Error('没有定稿或编号事实可锁定。')
  // 局部查询不允许覆盖完整锁。
  if(drift.length!==state.drift.length)
    throw Error('拒绝覆盖原锁。锁定前须核对全部定稿和编号事实。')
  if(drift.length && (typeof reason!=='string'||!reason.trim()))throw Error('拒绝覆盖原锁。请核对修订及后续影响：'+drift.join('、'))
  if(reason!==undefined && (!drift.length || !singleLine(reason) || reason.length>200))
    throw Error('仅已锁内容变动时可修订，原因限 200 字单行。')
  if(!drift.length&&!added.length)return {source:previous.source,message:'锁定内容未变。',changed:false}
  const lines=[...entries].map(([key,val])=>key+' '+val)
  const history=previous?.source.split('\n').filter(s=>s.startsWith('修订 '))??[]
  if(drift.length) history.push('修订 '+now.toISOString()+' '+drift.join('、')+' '+reason.trim())
  const body=[...lines,...history].join('\n')+'\n'
  const source='# NovelAgt 1 '+digest(body)+'\n'+body
  const message='已锁定 '+entries.size+' 项，新增 '+added.length+' 项，修订 '+drift.length+' 项。'
  return {source,message,changed:true}
}
