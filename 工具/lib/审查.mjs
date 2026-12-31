import { inspectBook, bookStatus } from './书库.mjs'
import { createSearch } from './检索.mjs'
import { createHash } from 'node:crypto'
import { chapterWarnings } from './manuscript.mjs'
import { extract, audit } from './rules.mjs'
import { auditLogistics } from './时空物资.mjs'
const pad = n => String(n).padStart(4,'0')
const quote = s => '> '+s.replace(/\r?\n/g,'\n> ')
export const issueText = items => items.map(i=>[
  '## '+i.id+' '+i.title,pad(i.relatedChapter)+' → '+pad(i.chapter)+'　'+i.detail,
  quote(i.relatedQuote),...(i.evidence??[]).map(e=>pad(e.chapter)+'\n'+quote(e.quote)),quote(i.quote)
].join('\n\n')).join('\n\n') || '无待核规则疑点，仍需人工或模型通读。'

export function review(chapters,search,rows=[]){
  const facts=chapters.flatMap(extract).map(f=>{
    if(f.kind==='character'||f.kind==='knowledge')return {...f,subject:search.actor(f.subject,f.chapter)}
    if(f.kind==='item')return {...f,field:search.actor(f.field,f.chapter)}
    return f
  })
  const all=[...audit(facts),...auditLogistics(chapters)].sort((a,b)=>a.chapter-b.chapter)
  // 前文或疑点变动后重新核查。
  const hash=s=>createHash('sha256').update(s).digest('hex')
  const prefix=['']
  for(const c of chapters)prefix.push(hash(prefix.at(-1)+c.text.replace(/\r\n?/g,'\n')))
  const decisions=new Set(),warnings=chapterWarnings(chapters)
  for(const row of rows){
    if(row.file!=='待核'||!/^已核\s+Q/.test(row.body))continue
    const m=/^已核\s+(Q[a-f0-9]{12})\s+\S/.exec(row.body)
    if(m)decisions.add(m[1])
    else warnings.push(row.at+' 已核须附疑点编号和理由')
  }
  const issues=[],resolved=[]
  for(const issue of all){
    const id='Q'+hash(prefix[issue.chapter]+JSON.stringify(issue)).slice(0,12)
    const list=decisions.delete(id)?resolved:issues
    list.push({...issue,id})
  }
  if(decisions.size)warnings.push('有 '+decisions.size+' 条既往裁决与当前稿件不匹配，请复核。')
  return {issues,resolved,warnings,facts}
}

export function checkBook(db,ref){
  const book=inspectBook(db,ref)
  const report=review(book.chapters,book.search,book.rows)
  const {id,title,revision,last,reviewed,draft,pending}=book
  return {id,title,revision,last,reviewed,draft,pending,problems:[...book.problems,...book.state.drift],
    warnings:[...book.warnings,...report.warnings],issues:report.issues,resolved:report.resolved}
}
export function auditOriginal(db,ref){
  const {id}=bookStatus(db,ref)
  const chapters=db.prepare('SELECT number,title,text FROM originals WHERE book_id=? ORDER BY number').all(id)
  if(!chapters.length)throw Error('本书没有导入原稿。')
  return review(chapters,createSearch(chapters))
}
