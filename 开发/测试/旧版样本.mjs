// Test fixture only. Reproduce old books to verify migration and continuity.
import { randomUUID } from 'node:crypto'
import { unlinkSync, readFileSync, readdirSync, writeFileSync, mkdirSync, existsSync, lstatSync, renameSync, mkdtempSync, rmSync } from 'node:fs'
import { basename, dirname, join, resolve } from 'node:path'
import { splitManuscript, decodeManuscript } from '../../工具/lib/manuscript.mjs'
import { inspectRecords, inspectSnapshot, buildSnapshot } from '../../工具/lib/事实.mjs'
import { createSearch } from '../../工具/lib/检索.mjs'
import { assemble, recap } from '../../工具/lib/上下文.mjs'
import { track, impact } from '../../工具/lib/连续性.mjs'

import { review, issueText } from '../../工具/lib/审查.mjs'
const templates={
  "交接": "# 《未命名》\n已定稿至 = 0000\n当前草稿 = 无\n已审读至 = 0000\n\n## 下一步\n\n## 文风与视角\n\n## 定稿事实\n时地、在场者、目标、伤势、物品\n知情范围、伏笔、禁揭信息\n\n## 草稿增量\n\n## 停笔原文\n",
  "伏笔": "# 伏笔\n编号、埋设依据、进展、知情者、计划揭晓时间、回收依据\n",
  "待核": "# 待确认设定\n\n# 跨章疑点与解释\n\n# 作者裁决、修订与复核范围\n",
  "时间线": "# 时间线\n按章追加事件、故事时间、地点、人物、变化及依据。标明倒叙和传闻。\n",
  "状态": "# 人物\n位置、伤势、目标、关系、物品\n\n# 秘密\n真相、读者所知、角色获知途径与误信\n",
  "设定": "# 文风与禁区\n\n# 人物、别名与关系\n\n# 检索词表\n\n# 世界规则与代价\n\n# 计划（未发生）\n"
}
const docs = ['设定','状态','时间线','伏笔','待核','交接']
const pad = n => String(n).padStart(4,'0')
const quote = s => '> '+s.replace(/\r?\n/g,'\n> ')
const labels = {character:'人物',knowledge:'知情',item:'物品',thread:'伏笔',event:'时间',world:'规则'}
function read(file) {
  if (!lstatSync(file).isFile()) throw Error('需要普通文件：'+file)
  return readFileSync(file,'utf8').replace(/^\uFEFF/,'')
}
function safeFolder(path) {
  if (!lstatSync(path).isDirectory()) throw Error('需要普通目录：'+path)
  return path
}

export function importBook(input, destination) {
  const target=resolve(destination)
  if (existsSync(target)) throw Error('目标已存在，请使用新目录，不会覆盖旧稿。')
  const original=decodeManuscript(readFileSync(input))
  const chapters=splitManuscript(original)
  const search=createSearch(chapters)
  const {facts,issues,warnings}=review(chapters,search)
  warnings.push(...search.warnings)
  const parent=dirname(target)
  mkdirSync(parent,{recursive:true})
  const stage=mkdtempSync(join(parent,'.novel-import-'))
  const put=(name,text)=>writeFileSync(join(stage,name),text,{flag:'wx'})
  try {
    mkdirSync(join(stage,'章节'))
    mkdirSync(join(stage,'草稿'))
    mkdirSync(join(stage,'候选'))
    const contents=[]
    for (const c of chapters) {
      const file='章节/'+pad(c.number)+'.md'
      put(file,c.text)
      contents.push(`- [${pad(c.number)}](${file}) ${c.title}`)
    }
    put('目录.md','# 导入时的原稿顺序\n\n'+contents.join('\n')+'\n'+
      (warnings.length?'\n## 请复核\n'+warnings.join('\n')+'\n':''))
    for (const name of docs) {
      let text=templates[name]
      if (name==='交接') {
        text=text.replace('《未命名》',()=> '《'+basename(target)+'》')
          .replace(/^## 下一步$/m,`$&\n原稿 ${chapters.length} 节未审读。核对分章、定稿范围和残稿。初筛 ${issues.length} 项，见候选/规则疑点.md。`)
      }
      put(name+'.md',text)
    }
    const parts=new Map()
    for (const f of facts) {
      const group=Math.floor((f.chapter-1)/25)*25+1
      if (!parts.has(group)) parts.set(group,[])
      parts.get(group).push(`- ${pad(f.chapter)} ${labels[f.kind]} ${f.subject} ${f.field} ${f.value}\n  ${quote(f.quote)}`)
    }
    for (const [first,rows] of parts) {
      const last=Math.min(first+24,chapters.length)
      put(`候选/${pad(first)}-${pad(last)}.md`,'# 待核\n'+rows.join('\n')+'\n')
    }
    put('候选/规则疑点.md','# 原稿初筛 · 全部待核\n\n'+issueText(issues)+'\n')
    if (existsSync(target)) throw Error('目标已存在。')
    renameSync(stage,target)
  } catch (error) {
    rmSync(stage,{recursive:true,force:true})
    throw error
  }
  return {chapters:chapters.length,facts:facts.length,issues:issues.length,warnings}
}

function field(text,key,pattern) {
  const values=text.split(/\r?\n/).filter(line=>line.startsWith(key+' = ')).map(line=>line.slice(key.length+3).trim())
  if (values.length!==1 || !pattern.test(values[0])) throw Error('交接字段缺失、重复或格式不正确：'+key)
  return values[0]
}

function loadBook(folder,through) {
  const dir=safeFolder(resolve(folder))
  const handoff=read(join(dir,'交接.md'))
  const last=Number(field(handoff,'已定稿至',/^\d{4,5}$/))
  if(through!==undefined&&!/^\d{1,5}$/.test(String(through)))throw Error('截至序号应为十进制整数。')
  const end=through===undefined?last:Number(through)
  if (last>10000 || !Number.isInteger(end) || end<0 || end>last) throw Error('超出定稿范围。')
  const chapters=[]
  if (end) safeFolder(join(dir,'章节'))
  for(let number=1;number<=end;number++){
    const text=read(join(dir,'章节',pad(number)+'.md'))
    if(!text.trim()) throw Error('章节为空：'+pad(number))
    chapters.push({number,title:text.trimStart().split(/\r?\n/,1)[0].slice(0,180),text})
  }
  return {dir,handoff,chapters,last}
}

function inspectBook(folder) {
  const {dir,handoff,chapters,last}=loadBook(folder)
  const problems=[]
  const reviewed=Number(field(handoff,'已审读至',/^\d{4,5}$/))
  const draft=field(handoff,'当前草稿',/^(?:无|草稿\/\d{4,5}-v\d{2,4}\.md)$/)
  if (draft!=='无') {
    safeFolder(join(dir,'草稿'))
    if (Number(draft.slice(3).split('-')[0])!==last+1) problems.push('当前草稿与定稿章节不连续，请确认是否在修订旧章。')
    const text=read(join(dir,draft))
    if(!text.trim()) problems.push('当前草稿为空。')
    chapters.push({number:last+1,title:text.trimStart().split(/\r?\n/,1)[0],text})
  }
  // An imported book may have read but as yet unapproved chapters.
  if(reviewed>10000)problems.push('已审读至超出 10000 章。')
  for(let n=chapters.length+1;n<=Math.min(reviewed,10000);n++){
    if(!lstatSync(join(dir,'章节'),{throwIfNoEntry:false})?.isDirectory()
      ||!lstatSync(join(dir,'章节',pad(n)+'.md'),{throwIfNoEntry:false})?.isFile()
      ||!read(join(dir,'章节',pad(n)+'.md')).trim()){
      problems.push('已审读至超出连续稿件范围，缺少 '+pad(n))
      break
    }
  }
  const parts=handoff.replace(/\r\n?/g,'\n').split(/^## 停笔原文[ \t]*$/m)
  const tail=parts[1]?.trim()??''
  if(parts.length!==2 || (chapters.length
    ? !/[\p{L}\p{N}]/u.test(tail)||!chapters.at(-1).text.trimEnd().replace(/\r\n?/g,'\n').endsWith(tail)
    : !!tail))problems.push('交接的停笔原文缺失、重复或与最新稿件末尾不一致。')
  const texts=Object.fromEntries(docs.map(name=>[name,name==='交接'?handoff:read(join(dir,name+'.md'))]))
  const records=inspectRecords(texts,chapters,last)
  const history=track(records,last)
  const state=inspectLock(dir,chapters,last,records.facts)
  const confirmed=chapters.slice(0,last)
  const search=createSearch(confirmed,texts.设定)
  const warnings=[...records.warnings,...search.warnings]
  const drafts=join(dir,'草稿')
  if(lstatSync(drafts,{throwIfNoEntry:false})?.isDirectory()){
    const version=Number(/-v(\d+)\.md$/.exec(draft)?.[1]??-1)
    const newer=readdirSync(drafts,{withFileTypes:true}).filter(entry=>{
      const m=/^(\d{4,5})-v(\d{2,4})\.md$/.exec(entry.name)
      return entry.isFile()&&m&&Number(m[1])===last+1&&Number(m[2])>version
    })
    if(newer.length)warnings.push('另有 '+newer.length+' 份未指向的较新草稿，仍按交接选择，续写前请核对。')
  }
  if(state.added.length)warnings.push('尚有 '+state.added.length+' 项未锁定。')
  problems.push(...records.problems)
  return {dir,last,reviewed,draft,tail,chapters,search,state,settings:texts.设定,...history,
    rows:records.rows,facts:records.facts,problems,warnings}
}

export function checkBook(folder) {
  const {problems,warnings,state,last,draft,chapters,reviewed,search,rows,threads}=inspectBook(folder)
  const report=review(chapters,search,rows)
  return {problems:[...problems,...state.drift],warnings:[...warnings,...report.warnings],
    issues:report.issues,resolved:report.resolved,last,reviewed,draft,threads}
}

export function revisionImpact(folder,target){
  return impact(inspectBook(folder),target)
}

export function lockBook(folder,reason) {
  const {dir,problems,state}=inspectBook(folder)
  if(problems.length)throw Error(problems.join('\n'))
  return writeLock(dir,state,reason)
}

function verifiedBook(folder,pov){
  const book=inspectBook(folder)
  const problems=[...book.problems,...book.state.drift]
  if(problems.length)throw Error(problems.join('\n'))
  if(pov!==undefined&&(typeof pov!=='string'||!/^[\p{L}\p{N}][\p{L}\p{N} ·'_-]{0,39}$/u.test(pov)))
    throw Error('视角应为一个人物名。')
  return book
}

export function buildContext(folder,options={}) {
  const book=verifiedBook(folder,options.pov)
  return {...assemble(book,book.search,options),warnings:book.warnings}
}

export function buildRecap(folder,options={}){
  const book=verifiedBook(folder,options.pov)
  const {from=1,through=book.last}=options
  if(!Number.isInteger(from)||!Number.isInteger(through)||from<1||through<from||through>book.last)
    throw Error('回顾起止章须在定稿范围内，且起章不晚于止章。')
  const search=createSearch(book.chapters.slice(0,through),book.settings)
  return recap(book,search,options)
}

function lookup(folder,through){
  const {dir,chapters}=loadBook(folder,through)
  const {drift}=inspectLock(dir,chapters,chapters.length)
  if(drift.length)throw Error(drift.join('\n'))
  return createSearch(chapters,read(join(dir,'设定.md')))
}
export function findEvidence(folder,query,through) {
  return lookup(folder,through).find(query)
}

function readLock(dir){
  const path=join(dir,'事实锁.md')
  const stat=lstatSync(path,{throwIfNoEntry:false})
  if(!stat)return null
  if(!stat.isFile())throw Error('事实锁必须是普通文件。')
  return readFileSync(path,'utf8')
}

export function inspectLock(dir,chapters,last,facts){
  return inspectSnapshot(readLock(dir),chapters,last,facts)
}

export function writeLock(dir,state,reason){
  const {previous,drift}=state
  const {source,message,changed}=buildSnapshot(state,reason)
  if(!changed)return message
  const path=join(dir,'事实锁.md'), temp=join(dir,'.lock-'+randomUUID()+'.tmp')
  try {
    writeFileSync(temp,source,{flag:'wx',flush:true})
    if(inspectSnapshot(readLock(dir),[],0).previous?.source!==previous?.source)throw Error('事实锁已更新，请重试。')
    if(drift.length) writeFileSync(join(dir,'事实锁-'+randomUUID()+'.bak'),previous.source,{flag:'wx',flush:true})
    renameSync(temp,path)
  } finally { if(lstatSync(temp,{throwIfNoEntry:false}))unlinkSync(temp) }
  return message
}
