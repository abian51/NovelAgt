export const inactive = /计划|大纲|草稿|待核|未确认|候选|未发生|废弃|示例|备选/
const norm = s => s.normalize('NFKC').toLowerCase()
const sourceLines = text => text.split(/\r\n?|\n|\u2028|\u2029/)
const latin = /[a-z0-9_]/
function literal(s) {
  return (latin.test(s[0]) ? '(?<![a-z0-9_])' : '') + RegExp.escape(s)
    + (latin.test(s.at(-1)) ? '(?![a-z0-9_])' : '')
}
const matcher = words => new RegExp(words.map(literal).join('|'),'u')

function tokens(q) {
  const keys=new Set()
  for(const word of q.match(/\p{Script=Han}+|[a-z0-9_]+/gu)??[]){
    const chars=[...word]
    if(chars.length===1 || latin.test(word[0])) keys.add(word)
    else for(let i=1;i<chars.length;i++)keys.add(chars[i-1]+chars[i])
  }
  return [...keys]
}

function* activeLines(text){
  let blocked=0, fence=''
  for(const [index,line] of sourceLines(text).entries()){
    const s=norm(line.trim())
    if(fence){if(s.startsWith(fence))fence='';continue}
    if(/^(?:~~~|```)/.test(s)){fence=s.slice(0,3);continue}
    const heading=/^(#{1,6})\s*(.*)/.exec(s)
    if(heading){
      const depth=heading[1].length
      if(depth<=blocked)blocked=0
      if(!blocked && inactive.test(heading[2]))blocked=depth
      continue
    }
    if(!blocked && s)yield [index,s]
  }
}

export function parseVocabulary(line){
  const match=/^(?:[-*+]\s+)?(别名|同义词)(?:@(\d{1,5}))?\s+([^\s=][^=]*)=(.+)$/.exec(norm(line.trim()))
  if(!match)return null
  const names=[match[3],...match[4].split(/[,、]/)].map(t=>t.trim())
  const valid=names.length<=32 && names.every(n=>/^[\p{L}\p{N}][\p{L}\p{N} ·'_-]{0,39}$/u.test(n))
  return {valid,via:match[1],names,since:Number(match[2]??0)}
}

function declarations(settings,end,add,warnings){
  for(const [index,s] of activeLines(settings)){
    const entry=parseVocabulary(s)
    if(!entry || entry.since>end)continue
    if(!entry.valid){
      warnings.push('设定第'+(index+1)+'行词表无效')
      continue
    }
    add(entry.via,entry.names,entry.since)
  }
}

// 只采信叙述中明示的别名。
function* chapterAliases(text){
  if(!/小名|别名|又名|别称|乳名|绰号|化名/.test(text))return
  const pattern=/(?:^|[,;])\s*([\p{Script=Han}]{2,4})\s*(?:[(,]\s*)?(?:小名|乳名|别名|别称|又名|绰号|化名)\s*(?::\s*)?([\p{Script=Han}]{1,6})(?=\)|,|;|\s*$)/gu
  for(const [,line] of activeLines(text)){
    if(/[“”「」『』"]/.test(line))continue
    for(const sentence of line.split(/[。!]/)){
      if(/据说|谣传|传闻|听说|也许|假如|可能|以为|并非|计划|未确认|待核|\?/.test(sentence))continue
      for(const [,name,alias] of sentence.matchAll(pattern))yield [name,alias]
    }
  }
}

// 别称重名时不合并人物。
function lexicon(end,settings,aliasesByChapter,warnings){
  const owners=new Map(),groups=new Map(),terms=new Map(),aliases=new Map()
  function add(via,names,since){
    const root=names[0]
    if(!groups.has(root))groups.set(root,{via,words:new Set()})
    for(const name of names){
      if(via==='别名'&&name!==root){
        const old=aliases.get(name)
        if(!old||since<old.since)aliases.set(name,{root,since})
      }
      groups.get(root).words.add(name)
      if(!owners.has(name))owners.set(name,new Set())
      owners.get(name).add(root)
    }
  }
  declarations(settings,end,add,warnings)
  for(const {chapter,names} of aliasesByChapter)add('别名',names,chapter)
  for(const [term,roots] of owners){
    if(roots.size>1){
      warnings.push('「'+term+'」归属不唯一，只查原词')
      terms.set(term,{via:'原词',words:[term]})
    }
  }
  for(const [root,{via,words}] of groups){
    if(owners.get(root).size>1)continue
    const unique=[...words].filter(t=>owners.get(t).size===1)
    for(const t of unique)terms.set(t,{via,words:unique})
  }
  function actor(name,chapter=Infinity){
    const key=norm(name)
    const item=aliases.get(key)
    if(item&&chapter>=item.since&&owners.get(key).size===1&&owners.get(item.root).size===1)
      return item.root
    return name
  }
  const ambiguous=name=>owners.get(norm(name))?.size>1
  return {terms,actor,ambiguous}
}

function plan(query,terms){
  const q=norm(query.trim())
  const keys=tokens(q)
  if(!keys.length || keys.length>100 || q.length>256)throw Error('请给出简短的人名、物品或事件。')
  const choices=new Map([[q,'原词']])
  function add(term,via){
    if(term && choices.size<64 && !choices.has(term))choices.set(term,via)
  }
  if(terms.has(q)){
    const group=terms.get(q)
    for(const word of group.words)add(word,group.via)
  }else{
    // 短语保留限定词。仅人物别名允许单独查找。
    const parts=q.split('的')
    if(parts.length===2&&parts.every(Boolean)){
      const [left,right]=parts.map(part=>terms.get(part)?.words??[part])
      for(const a of left.slice(0,6))for(const b of right.slice(0,6))add(a+b,'组合')
    }
    for(const [name,group] of terms){
      if(name.length<2||!q.includes(name)||!matcher([name]).test(q))continue
      for(const word of group.words){
        add(q.replace(name,word),'组合')
        if(group.via==='别名')add(word,'部分')
      }
    }
  }
  return {keys,choices}
}

// 规范化可能改变字符长度，节选需定位回原文。
function excerpt(raw,index){
  if(raw.length<=240)return raw
  if(norm(raw).length!==raw.length){
    let offset=0,n=0
    for(const ch of raw){
      n+=norm(ch).length
      if(n>index)break
      offset+=ch.length
    }
    index=offset
  }
  const start=Math.max(0,index-50)
  return raw.slice(start,start+240).replace(/^[\uDC00-\uDFFF]|[\uD800-\uDBFF]$/g,'')
}

export function createSearch(chapters,settings=''){
  function* aliases(){
    for(const c of chapters)for(const names of chapterAliases(c.text))yield {chapter:c.number,names}
  }
  return searchSource({
    end:chapters.at(-1)?.number??0,settings,aliases:aliases(),
    candidates:()=>chapters.toSorted((a,b)=>b.number-a.number)
  })
}

// 按最高可能得分取候选，逐行核对原文。
const compare=(a,b)=>b.score-a.score||b.chapter-a.chapter||a.line-b.line

function searchSource({end,settings,aliases,candidates}){
  const warnings=[]
  const {terms,actor,ambiguous}=lexicon(end,settings,aliases,warnings)
  function expand(query){
    return query.trim() ? [...plan(query,terms).choices.keys()] : []
  }
  function find(query,limit=10){
    if(!Number.isInteger(limit)||limit<1||limit>100)throw Error('检索条数应在 1 至 100 之间。')
    const {keys,choices}=plan(query,terms)
    const ranks=['原词','别名','同义词','组合','部分']
    const tests=ranks.flatMap((via,i)=>{
      const words=[...choices.keys()].filter(w=>choices.get(w)===via)
      return words.length?[{via,words,re:matcher(words),score:100*(ranks.length-i)}]:[]
    })
    const parts=keys.length>1 && !terms.has(norm(query.trim())) ? keys : []
    const fragments=parts.map(k=>matcher([k]))
    const minimum=Math.max(2,Math.ceil(keys.length*.6))
    const hits=[],groups=tests.slice()
    if(parts.length)groups.push({parts,minimum,score:90})
    for(const c of candidates(groups)){
      const lines=sourceLines(c.text),first=c.firstLine??1
      for(const [line,raw] of lines.entries()){
        if(!raw)continue
        const s=norm(raw)
        let hit
        for(const {via,re,score} of tests){
          const m=re.exec(s)
          if(m){hit={via,score,term:m[0],index:m.index};break}
        }
        if(!hit && fragments.length){
          const found=fragments.map(re=>re.exec(s)).filter(Boolean)
          if(found.length>=minimum){
            hit={via:'部分',score:Math.round(90*found.length/keys.length),term:found[0][0],index:found[0].index}
          }
        }
        if(!hit)continue
        const {index,...info}=hit
        hits.push({chapter:c.number,line:line+first,text:excerpt(raw,index),...info})
        hits.sort(compare)
        if(hits.length>limit)hits.pop()
      }
      const next={score:c.maxScore??tests[0].score,chapter:c.number,line:first+lines.length}
      if(hits.length===limit && compare(hits.at(-1),next)<=0)break
    }
    return hits
  }
  return {find,expand,actor,ambiguous,warnings}
}

export function initSearch(db){
  db.exec(`
    CREATE TABLE IF NOT EXISTS search_lines(
      id INTEGER PRIMARY KEY,
      book_id INTEGER NOT NULL,
      chapter INTEGER NOT NULL CHECK(chapter>0),
      first_line INTEGER NOT NULL CHECK(first_line>0),
      line_count INTEGER NOT NULL CHECK(line_count>0),
      UNIQUE(book_id,chapter,first_line),
      FOREIGN KEY(book_id,chapter) REFERENCES chapters(book_id,number)
    ) STRICT;
    CREATE TABLE IF NOT EXISTS search_aliases(
      book_id INTEGER NOT NULL,
      chapter INTEGER NOT NULL,
      ordinal INTEGER NOT NULL,
      name TEXT NOT NULL,
      alias TEXT NOT NULL,
      PRIMARY KEY(book_id,chapter,ordinal),
      FOREIGN KEY(book_id,chapter) REFERENCES chapters(book_id,number)
    ) WITHOUT ROWID, STRICT;
    CREATE VIRTUAL TABLE IF NOT EXISTS search_fts USING fts5(
      grams, tokenize='trigram case_sensitive 1', detail=none, content='', contentless_delete=1
    );
  `)
}

// 索引只记录整行范围。
function* blocks(text){
  const lines=sourceLines(text)
  let start=0,size=0
  for(let i=0;i<lines.length;i++){
    size+=lines[i].length+1
    if(size<1024 && i+1<lines.length)continue
    yield {firstLine:start+1,lineCount:i+1-start,text:lines.slice(start,i+1).join('\n')}
    start=i+1
    size=0
  }
}

// 字间补空格，让 trigram 同时索引单字和相邻双字。
const units=text=>[...text.replace(/["\x00-\x1f]/gu,' ')]

export function indexChapter(db,bookId,{number,text}){
  db.exec('SAVEPOINT replace_search')
  try{
    db.prepare(`DELETE FROM search_fts WHERE rowid IN
      (SELECT id FROM search_lines WHERE book_id=? AND chapter=?)`).run(bookId,number)
    db.prepare('DELETE FROM search_lines WHERE book_id=? AND chapter=?').run(bookId,number)
    db.prepare('DELETE FROM search_aliases WHERE book_id=? AND chapter=?').run(bookId,number)
    const insert=db.prepare('INSERT INTO search_lines(book_id,chapter,first_line,line_count) VALUES(?,?,?,?)')
    const index=db.prepare('INSERT INTO search_fts(rowid,grams) VALUES(?,?)')
    for(const block of blocks(text)){
      const {lastInsertRowid}=insert.run(bookId,number,block.firstLine,block.lineCount)
      index.run(lastInsertRowid,' '+units(norm(block.text)).join(' ')+' ')
    }
    const alias=db.prepare('INSERT INTO search_aliases(book_id,chapter,ordinal,name,alias) VALUES(?,?,?,?,?)')
    let order=0
    for(const [name,other] of chapterAliases(text))alias.run(bookId,number,order++,name,other)
    db.exec('RELEASE replace_search')
  }catch(error){
    db.exec('ROLLBACK TO replace_search; RELEASE replace_search')
    throw error
  }
}

// 长词先匹配首尾字对，双引号保护查询中的运算符。
function clause(word){
  const chars=units(word)
  if(chars.length===1)return '" '+chars[0]+' "'
  const first='"'+chars.slice(0,2).join(' ')+'"'
  if(chars.length===2)return first
  return '('+first+' AND "'+chars.slice(-2).join(' ')+'")'
}

function expression({words,parts,minimum}){
  if(words)return [...new Set(words.map(clause))].join(' OR ')
  // 最多允许缺少 n-minimum 个片段，再多一个的任意分组必有命中。
  const width=parts.length-minimum+1,groups=[]
  for(let i=0;i<parts.length;i+=width){
    const start=Math.min(i,parts.length-width)
    groups.push('('+parts.slice(start,start+width).map(clause).join(' OR ')+')')
  }
  return groups.join(' AND ')
}

export function indexedSearch(db,bookId,through,settings=''){
  const last=db.prepare('SELECT coalesce(max(chapter),0) AS n FROM search_lines WHERE book_id=?').get(bookId).n
  const end=through??last
  if(!Number.isSafeInteger(end)||end<0||end>last)throw Error('超出定稿范围。')
  function* aliases(){
    const rows=db.prepare(`SELECT chapter,name,alias FROM search_aliases
      WHERE book_id=? AND chapter<=? ORDER BY chapter,ordinal`)
    for(const {chapter,name,alias} of rows.iterate(bookId,end))yield {chapter,names:[name,alias]}
  }
  function* candidates(groups){
    // 按书号回读定稿，连续命中同章只取一次。
    const rows=db.prepare(`SELECT l.id,l.chapter AS number,l.first_line AS firstLine,l.line_count AS lineCount
      FROM search_fts(?) AS f CROSS JOIN search_lines AS l ON l.id=f.rowid
      WHERE l.book_id=? AND l.chapter<=? ORDER BY l.chapter DESC,l.first_line`)
    const read=db.prepare('SELECT text FROM chapters WHERE book_id=? AND number=?')
    const seen=new Set()
    let number,lines
    for(const group of groups){
      for(const row of rows.iterate(expression(group),bookId,end)){
        if(seen.has(row.id))continue
        seen.add(row.id)
        if(row.number!==number){
          number=row.number
          const chapter=read.get(bookId,number)
          if(!chapter)throw Error('检索定位缺少对应定稿章，请核对书库。')
          lines=sourceLines(chapter.text)
        }
        const start=row.firstLine-1,stop=start+row.lineCount
        if(stop>lines.length)throw Error('检索行号超出定稿范围，请核对书库。')
        yield {...row,maxScore:group.score,text:lines.slice(start,stop).join('\n')}
      }
    }
  }
  return searchSource({end,settings,aliases:aliases(),candidates})
}
