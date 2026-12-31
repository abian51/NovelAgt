import { transaction } from './存储.mjs'
import { inspectEntries, inspectDigests, inspectSnapshot, buildSnapshot, chapterDigest } from './事实.mjs'
import { inactive, indexChapter, indexedSearch } from './检索.mjs'
import { assemble, recap } from './上下文.mjs'
import { track, impact } from './连续性.mjs'

const defaults={交接:100,状态:80,伏笔:70,设定:60,时间线:50,待核:0}
const pad=n=>String(n).padStart(4,'0')
const normalize=text=>text.replace(/\r\n?/g,'\n')
const titleOf=text=>text.trimStart().split(/[\r\n]/,1)[0].slice(0,180)
function label(value,field,max=100){
  if(typeof value!=='string'||!value.isWellFormed()||!value.trim()||value.length>max||/[\x00-\x1f\u0085\u2028\u2029]/.test(value))
    throw Error(field+' 需要 1–'+max+' 字单行文本。')
  return value.trim()
}
function prose(text){
  if(typeof text!=='string'||!text.trim()||text.includes('\0')||!text.isWellFormed())throw Error('正文为空或含非法字符。')
  return text
}
function integer(value,field,min=1,max=10000){
  if(!Number.isSafeInteger(value)||value<min||value>max)throw Error(field+' 超出范围。')
  return value
}
function fields(item,allowed){
  if(!item||typeof item!=='object'||Array.isArray(item))throw Error('需要 JSON 对象。')
  for(const key of Object.keys(item))if(!allowed.includes(key))throw Error('未知字段 '+key)
}

export function listBooks(db){
  return db.prepare(`SELECT b.id,b.title,b.last,b.reviewed,b.active_version,b.revision,
    b.id IS l.current_id AS selected FROM books b CROSS JOIN library l ORDER BY b.id`).all()
}
function select(db,ref){
  const book=ref==='.'?db.prepare('SELECT * FROM books WHERE id=(SELECT current_id FROM library)').get()
    :typeof ref==='number'||/^#\d+$/.test(ref)?db.prepare('SELECT * FROM books WHERE id=?').get(Number(String(ref).replace(/^#/,'')))
    :db.prepare('SELECT * FROM books WHERE title=?').get(ref)
  if(!book)throw Error('未找到作品，请用 list 查看书名或用 use 切换当前作品。')
  return book
}
export function useBook(db,ref){
  return transaction(db,()=>{
    const book=select(db,ref)
    db.prepare('UPDATE library SET current_id=?').run(book.id)
    return status(db,book)
  })
}
function status(db,book){
  const {id,title,revision,last,reviewed,active_version}=book
  const pending=db.prepare('SELECT count(*) n FROM originals WHERE book_id=? AND number>?').get(id,last).n
  const draft=active_version?pad(last+1)+'-v'+String(active_version).padStart(2,'0'):'无'
  return {id,title,revision,last,reviewed,draft,pending}
}
export const bookStatus=(db,ref)=>status(db,select(db,ref))
export function listLayers(db,ref){
  return db.prepare(`SELECT l.name,l.parent,l.kind,l.priority,count(e.id) AS entries
    FROM layers l LEFT JOIN entries e ON e.book_id=l.book_id AND e.layer=l.name
    WHERE l.book_id=? GROUP BY l.name ORDER BY l.priority DESC,l.name`).all(select(db,ref).id)
}
function configure(db,id,layer){
  fields(layer,['name','parent','priority'])
  const name=label(layer.name,'层名',60)
  const lookup=db.prepare('SELECT * FROM layers WHERE book_id=? AND name=?')
  const old=lookup.get(id,name)
  if(old){
    if(layer.parent!==undefined&&layer.parent!==old.parent)throw Error('已有层不能改挂到其他父层。')
    db.prepare('UPDATE layers SET priority=? WHERE book_id=? AND name=?')
      .run(integer(layer.priority,'优先级',0,100),id,name)
    return
  }
  const parent=lookup.get(id,layer.parent??'设定')
  if(!parent||parent.kind==='交接')throw Error('本书父层不存在或为保留的交接层。')
  db.prepare('INSERT INTO layers(book_id,name,kind,priority,parent) VALUES(?,?,?,?,?)')
    .run(id,name,parent.kind,integer(layer.priority??parent.priority,'优先级',0,100),parent.name)
}
function scope(db,id,name){
  if(name===undefined)return
  const rows=db.prepare(`WITH RECURSIVE tree(name) AS (
    SELECT name FROM layers WHERE book_id=? AND name=?
    UNION SELECT l.name FROM layers l JOIN tree t ON l.parent=t.name WHERE l.book_id=?
  ) SELECT name FROM tree`).all(id,name,id)
  if(!rows.length)throw Error('本书没有该分层。')
  return new Set(rows.map(r=>r.name))
}
export function notes(db,ref,layer){
  const {id}=select(db,ref)
  const filter=scope(db,id,layer)
  const suffix=filter?' AND layer IN (SELECT value FROM json_each(?))':''
  return db.prepare('SELECT id,layer,heading,body FROM entries WHERE book_id=?'+suffix+' ORDER BY id')
    .all(id,...(filter?[JSON.stringify([...filter])]:[]))
}
export function contents(db,ref){
  const {id}=select(db,ref)
  return db.prepare(`SELECT number,title,'定稿' AS state,NULL AS version FROM chapters WHERE book_id=?
    UNION ALL SELECT number,title,'原稿',NULL FROM originals WHERE book_id=?
    UNION ALL SELECT number,'','草稿',version FROM drafts WHERE book_id=? ORDER BY number,version`).all(id,id,id)
}
export function readText(db,ref,number,kind='chapter',version){
  const {id,last,active_version}=select(db,ref)
  let row
  if(kind==='draft'){
    const current=number===undefined
    row=db.prepare('SELECT text FROM drafts WHERE book_id=? AND number=? AND version=?')
      .get(id,current?last+1:number,current?active_version:version)
  }else if(kind==='original')row=db.prepare('SELECT text FROM originals WHERE book_id=? AND number=?').get(id,number)
  else if(kind==='chapter')row=db.prepare('SELECT text FROM chapters WHERE book_id=? AND number=?').get(id,number)
  if(!row)throw Error('本书没有对应稿件或版本。')
  return row.text
}

function latestLock(db,id){
  return db.prepare('SELECT source FROM snapshots WHERE book_id=? ORDER BY revision DESC LIMIT 1').get(id)?.source??null
}
function hashes(db,id,end){
  const list=db.prepare('SELECT number,digest FROM chapters WHERE book_id=? AND number<=? ORDER BY number').all(id,end)
  if(list.length!==end||list.some((c,i)=>!c.digest||c.number!==i+1))throw Error('定稿缺章或正文在工具外改动，请运行 check 并从备份核对。')
  return list.map(c=>c.digest)
}
function settings(entries){
  return entries.filter(e=>e.layer==='设定'&&/[=＝]/.test(e.body)&&!inactive.test(e.heading)).map(e=>e.body).join('\n')
}
function inspect(db,book,full=false){
  const {id,last,active_version}=book
  const meta=status(db,book)
  const issues=[],warn=[]
  const drafts=db.prepare('SELECT count(*) n FROM drafts WHERE book_id=? AND number=? AND version>?').get(id,last+1,active_version??0).n
  if(drafts)warn.push('另有 '+drafts+' 份较新草稿未启用，请先核对版本。')
  const digests=full?null:hashes(db,id,last)
  // 仅按需读取引文章和停笔章。
  const read=db.prepare('SELECT number,title,text,digest FROM chapters WHERE book_id=? AND number=?')
  const chapters=full?db.prepare('SELECT number,title,text,digest FROM chapters WHERE book_id=? ORDER BY number').all(id)
    :digests.map((_,i)=>({number:i+1,get text(){const text=read.get(id,i+1).text
      Object.defineProperty(this,'text',{value:text})
      return text}}))
  if(full){
    if(chapters.length!==last||chapters.some((c,i)=>c.number!==i+1))throw Error('定稿章节不连续，请从备份核对。')
    for(const c of chapters)if(chapterDigest(c.text)!==c.digest)issues.push('章'+pad(c.number)+' 正文与索引不一致。')
  }
  if(active_version){
    const text=readText(db,id,undefined,'draft')
    chapters.push({number:last+1,title:titleOf(text),text})
  }
  if(book.reviewed>Math.max(last+meta.pending,chapters.length))issues.push('已审读至超出连续稿件范围。')
  if(chapters.length?(!book.tail||!normalize(chapters.at(-1).text.trimEnd()).endsWith(normalize(book.tail))):book.tail)
    issues.push('停笔原文与最新稿件末尾不一致。')
  const entries=db.prepare(`SELECT e.id,e.layer AS name,e.heading,e.body,l.kind AS layer,l.priority
    FROM entries e JOIN layers l ON e.book_id=l.book_id AND e.layer=l.name WHERE e.book_id=? ORDER BY e.id`).all(id)
  const records=inspectEntries(entries,chapters,last)
  for(const row of records.rows){
    const entry=entries[row.entryIndex]
    row.entryId=entry.id
    row.layerName=entry.name
    row.priority=entry.priority
  }
  const history=track(records,last)
  const source=latestLock(db,id)
  const state=full?inspectSnapshot(source,chapters,last,records.facts):inspectDigests(source,digests,records.facts)
  const vocabulary=settings(entries)
  const search=indexedSearch(db,id,last,vocabulary)
  if(state.added.length)warn.push('尚有 '+state.added.length+' 项未锁定。')
  return {...meta,tail:book.tail,chapters,state,search,settings:vocabulary,...history,rows:records.rows,facts:records.facts,
    problems:[...issues,...records.problems],warnings:[...warn,...records.warnings,...search.warnings]}
}
function valid(book,allowDrift=false){
  const errors=allowDrift?book.problems:[...book.problems,...book.state.drift]
  if(errors.length)throw Error(errors.join('\n'))
  return book
}
export function inspectBook(db,ref){return inspect(db,select(db,ref),true)}
export function findEvidence(db,ref,query,through){
  const {id,last}=select(db,ref)
  const end=integer(through??last,'定稿范围',0,last)
  const {drift}=inspectDigests(latestLock(db,id),hashes(db,id,end))
  if(drift.length)throw Error(drift.join('\n'))
  const entries=db.prepare(`SELECT l.kind AS layer,e.heading,e.body FROM entries e JOIN layers l
    ON e.book_id=l.book_id AND e.layer=l.name WHERE e.book_id=? AND l.kind='设定' AND (instr(e.body,'=') OR instr(e.body,'＝')) ORDER BY e.id`).all(id)
  const search=indexedSearch(db,id,end,settings(entries))
  const hits=search.find(query)
  Object.defineProperty(hits,'warnings',{value:search.warnings})
  return hits
}
export function buildContext(db,ref,options={},history=false){
  const book=valid(inspect(db,select(db,ref)))
  const {pov,from=1,through=book.last}=options
  if(pov!==undefined&&(typeof pov!=='string'||!/^[\p{L}\p{N}][\p{L}\p{N} ·'_-]{0,39}$/u.test(pov)))
    throw Error('视角应为一个人物名。')
  const opts={...options,scope:scope(db,book.id,options.layer)}
  if(history){
    integer(through,'回顾止章',1,book.last)
    integer(from,'回顾起章',1,through)
    return recap(book,indexedSearch(db,book.id,through,book.settings),opts)
  }
  return {...assemble(book,book.search,opts),warnings:book.warnings}
}
export function threads(db,ref){
  return valid(inspect(db,select(db,ref))).threads
}
export function revisionImpact(db,ref,target){
  return impact(inspectBook(db,ref),target)
}

function finishChapter(db,id,{number,title,text},replace=false){
  prose(text)
  if(replace){
    db.prepare('UPDATE chapters SET title=?,text=? WHERE book_id=? AND number=?').run(title,text,id,number)
  }else{
    db.prepare('INSERT INTO chapters(book_id,number,title,text) VALUES(?,?,?,?)').run(id,number,title,text)
  }
  indexChapter(db,id,{number,title,text})
  db.prepare('UPDATE chapters SET digest=? WHERE book_id=? AND number=?').run(chapterDigest(text),id,number)
}
function ending(text){
  return Array.from(normalize(text).trimEnd()).slice(-120).join('').trim()
}
function putEntry(db,id,note,changed){
  fields(note,['id','layer','heading','body'])
  const {layer,heading:raw='',body}=note
  if([raw,body].some(s=>typeof s!=='string'||!s.isWellFormed()||s.includes('\0')))
    throw Error('档案的标题和内容必须是有效文本。')
  const heading=raw.trim()
  if(!db.prepare('SELECT 1 FROM layers WHERE book_id=? AND name=?').get(id,layer))throw Error('本书没有该分层。')
  if(note.id!==undefined){
    const row=integer(note.id,'条目 ID',1,Number.MAX_SAFE_INTEGER)
    if(!db.prepare(`UPDATE entries SET layer=?,heading=?,body=?,fact_key=NULL,at_chapter=NULL
      WHERE book_id=? AND id=?`).run(layer,heading,body,id,row).changes)throw Error('找不到本书的条目。')
    db.prepare('DELETE FROM evidence WHERE book_id=? AND entry_id=?').run(id,row)
    changed.add(row)
  }else{
    const insert=db.prepare('INSERT INTO entries(book_id,layer,heading,body) VALUES(?,?,?,?)')
    changed.add(insert.run(id,layer,heading,body).lastInsertRowid)
  }
}
// 保存逐条引文供 SQL 回查。
function saveEvidence(db,book,changed){
  const update=db.prepare('UPDATE entries SET fact_key=?,at_chapter=? WHERE book_id=? AND id=?')
  const insert=db.prepare('INSERT INTO evidence(book_id,entry_id,ordinal,chapter,quote) VALUES(?,?,?,?,?)')
  for(const row of book.rows){
    if(!changed.has(row.entryId))continue
    update.run(row.id??null,row.when||null,book.id,row.entryId)
    row.quotes.forEach((q,i)=>insert.run(book.id,row.entryId,i+1,row.chaptersUsed[i],q))
  }
}

export function createBook(db,title,data={}){
  title=label(title,'书名')
  if(title==='.'||/^#\d+$/.test(title))throw Error('书名与作品选择符冲突。')
  const {chapters=[],drafts=[],last=0,reviewed=0,activeDraft=null}=data
  integer(last,'定稿章号',0,chapters.length)
  integer(reviewed,'审读章号',0,10000)
  if(activeDraft&&activeDraft.number!==last+1)throw Error('草稿与定稿章节不连续。')
  return transaction(db,()=>{
    if(db.prepare('SELECT 1 FROM books WHERE title=?').get(title))throw Error('同名作品已存在，不会覆盖旧稿。')
    const tail=data.tail??(last?ending(chapters[last-1].text):'')
    const id=db.prepare('INSERT INTO books(title,last,reviewed,active_version,tail) VALUES(?,?,?,?,?)')
      .run(title,last,reviewed,activeDraft?.version??null,tail).lastInsertRowid
    const add=db.prepare('INSERT INTO layers(book_id,name,kind,priority) VALUES(?,?,?,?)')
    for(const [kind,priority] of Object.entries(defaults))add.run(id,kind,kind,priority)
    const original=db.prepare('INSERT INTO originals(book_id,number,title,text) VALUES(?,?,?,?)')
    for(const [i,c] of chapters.entries()){
      if(c.number!==i+1)throw Error('导入章节编号不连续。')
      original.run(id,c.number,c.title,prose(c.text))
      if(c.number<=last)finishChapter(db,id,c)
    }
    const draft=db.prepare('INSERT INTO drafts(book_id,number,version,text) VALUES(?,?,?,?)')
    for(const d of drafts)draft.run(id,d.number,d.version,prose(d.text))
    const changed=new Set()
    for(const n of data.notes??[])putEntry(db,id,n,changed)
    for(const h of data.handoff??[])putEntry(db,id,{...h,layer:'交接'},changed)
    const archive=db.prepare('INSERT INTO attachments(book_id,path,text) VALUES(?,?,?)')
    for(const a of data.attachments??[])archive.run(id,a.path,a.text)
    if(data.lockSource!=null)db.prepare('INSERT INTO snapshots(book_id,revision,source) VALUES(?,1,?)').run(id,data.lockSource)
    const saved=select(db,id)
    const book=valid(inspect(db,saved))
    saveEvidence(db,book,changed)
    db.prepare('UPDATE library SET current_id=?').run(id)
    return {...status(db,saved),warnings:book.warnings}
  })
}

function saveDraft(db,book,change){
  const {id,last}=book,number=last+1
  let prefix=''
  if(change.append!==undefined){
    if(book.active_version)prefix=readText(db,id,undefined,'draft')
    else prefix=db.prepare('SELECT text FROM originals WHERE book_id=? AND number=?').get(id,number)?.text??''
  }
  const text=prefix+prose(change.append!==undefined?change.append:change.draft)
  const version=db.prepare('SELECT coalesce(max(version),0)+1 n FROM drafts WHERE book_id=? AND number=?').get(id,number).n
  db.prepare('INSERT INTO drafts(book_id,number,version,text) VALUES(?,?,?,?)').run(id,number,version,text)
  db.prepare('UPDATE books SET active_version=?,tail=? WHERE id=?').run(version,ending(text),id)
  if(change.draft!==undefined)clearHandoff(db,id,'草稿增量')
}
function approve(db,book,change){
  const {id,last,active_version}=book
  const end=integer(change.confirm,'待定稿章号',last+1)
  let chapter
  if(active_version){
    if(end!==last+1||change.version!==active_version)throw Error('须指定下一章及当前草稿版本，不能跳章或覆盖较新草稿。')
    const text=readText(db,id,undefined,'draft')
    chapter={number:end,title:titleOf(text),text}
    finishChapter(db,id,chapter)
  }else{
    if(change.version!==undefined)throw Error('没有启用的草稿版本。')
    const get=db.prepare('SELECT number,title,text FROM originals WHERE book_id=? AND number=?')
    for(let n=last+1;n<=end;n++){
      chapter=get.get(id,n)
      if(!chapter)throw Error('缺少导入原稿 '+pad(n)+'，不能跳章定稿。')
      finishChapter(db,id,chapter)
    }
  }
  clearHandoff(db,id,'草稿增量')
  db.prepare('UPDATE books SET last=?,active_version=NULL,tail=? WHERE id=?').run(end,ending(chapter.text),id)
}
function revise(db,book,change){
  fields(change.revise,['number','text'])
  const {id,last,revision}=book
  const number=integer(change.revise.number,'待修订章号',1,last)
  const reason=label(change.reason,'修订原因',200)
  const text=prose(change.revise.text)
  const old=db.prepare('SELECT title,text FROM chapters WHERE book_id=? AND number=?').get(id,number)
  if(old.text===text)throw Error('修订内容未变。')
  db.prepare('INSERT INTO revisions(book_id,revision,number,title,text,reason) VALUES(?,?,?,?,?,?)')
    .run(id,revision+1,number,old.title,old.text,reason)
  finishChapter(db,id,{number,title:titleOf(text),text},true)
  if(last===number&&!book.active_version)db.prepare('UPDATE books SET tail=? WHERE id=?').run(ending(text),id)
  db.prepare('UPDATE books SET reviewed=min(reviewed,?) WHERE id=?').run(number-1,id)
}
function clearHandoff(db,id,heading){
  db.prepare("DELETE FROM entries WHERE book_id=? AND layer='交接' AND heading=?").run(id,heading)
}
function saveLock(db,book,reason){
  const snapshot=buildSnapshot(book.state,reason)
  if(snapshot.changed)db.prepare('INSERT INTO snapshots(book_id,revision,source,reason) VALUES(?,?,?,?)')
    .run(book.id,book.revision,snapshot.source,reason??null)
  return snapshot
}
export function lockBook(db,ref,reason){
  return transaction(db,()=>{
    const book=valid(inspectBook(db,ref),true)
    book.revision++
    const result=saveLock(db,book,reason)
    if(result.changed)db.prepare('UPDATE books SET revision=? WHERE id=?').run(book.revision,book.id)
    return result.message
  })
}

export function applyChanges(db,ref,change){
  fields(change,['expectedBookId','expectedRevision','layers','notes','remove','handoff','draft','append','confirm','version','reviewed','revise','reason'])
  const actions=['draft','append','confirm','revise'].filter(key=>Object.hasOwn(change,key))
  if(actions.length>1)throw Error('每次只能写草稿、追加、定稿或修订其中一项。')
  if(change.version!==undefined&&change.confirm===undefined)throw Error('只有定稿需要版本。')
  for(const key of ['layers','notes','remove'])if(change[key]!==undefined&&!Array.isArray(change[key]))throw Error(key+' 必须是数组。')
  if(!actions.length&&change.reviewed===undefined&&!change.layers?.length&&!change.notes?.length&&!change.remove?.length&&!Object.keys(change.handoff??{}).length)
    throw Error('没有可写入的内容。')
  return transaction(db,()=>{
    const original=select(db,ref)
    const {id,revision}=original
    if(change.expectedBookId!==undefined&&id!==change.expectedBookId)throw Error('当前作品已切换，请重新读取。')
    if(change.expectedRevision!==undefined&&revision!==change.expectedRevision)throw Error('版本冲突，请重新读取本书。')
    if(change.revise!==undefined||change.reason!==undefined)label(change.reason,'修订原因',200)
    if(change.reason!==undefined)valid(inspect(db,original))
    for(const layer of change.layers??[])configure(db,id,layer)
    if(change.draft!==undefined||change.append!==undefined)saveDraft(db,original,change)
    if(change.confirm!==undefined)approve(db,original,change)
    if(change.revise!==undefined)revise(db,original,change)
    if(change.reviewed!==undefined)
      db.prepare('UPDATE books SET reviewed=? WHERE id=?').run(integer(change.reviewed,'审读章号',0),id)
    const changed=new Set()
    for(const key of change.remove??[]){
      if(!db.prepare('DELETE FROM entries WHERE book_id=? AND id=?').run(id,integer(key,'条目 ID',1,Number.MAX_SAFE_INTEGER)).changes)
        throw Error('找不到本书的条目。')
    }
    for(const n of change.notes??[])putEntry(db,id,n,changed)
    if(change.handoff!==undefined){
      fields(change.handoff,['下一步','文风与视角','定稿事实','草稿增量','禁揭'])
      for(const [heading,lines] of Object.entries(change.handoff)){
        clearHandoff(db,id,heading)
        for(const body of Array.isArray(lines)?lines:[lines])putEntry(db,id,{layer:'交接',heading,body},changed)
      }
    }
    db.prepare('UPDATE books SET revision=revision+1 WHERE id=?').run(id)
    const saved=select(db,id)
    const book=valid(inspect(db,saved),change.reason!==undefined)
    if(book.state.drift.length){
      saveLock(db,book,change.reason)
      book.warnings=book.warnings.filter(w=>!w.startsWith('尚有 '))
    }else if(change.reason!==undefined&&!change.revise)throw Error('没有已锁定内容的变更。')
    saveEvidence(db,book,changed)
    return {...status(db,saved),warnings:book.warnings}
  })
}
