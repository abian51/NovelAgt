import { lstatSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { resolve } from 'node:path'
import { defaultDb, openLibrary, backupLibrary, transaction } from './lib/存储.mjs'
import { listBooks, useBook, createBook, bookStatus, contents, readText, listLayers, notes,
  applyChanges, lockBook, threads, revisionImpact, findEvidence, buildContext } from './lib/书库.mjs'

const usage=`node 工具/novel.mjs [--db 路径] 命令
init | list | new 书名 | use 书 | status 书 | backup 新文件
import 原稿 书名 | migrate 旧目录 [新书名] | audit 书 [facts]
contents 书 | read 书 章号 | read 书 draft [章号 版本] | read 书 original 章号
layers 书 | layer 书 层名 父层 [优先级] | priority 书 层名 优先级
notes 书 [层名] | note 书 层名 内容 [小标题] | handoff 书 栏名 内容
draft 书 文件 | append 书 文件 | confirm 书 章号 [草稿版本] | apply 书 变更.json
check 书 | find 书 关键词 [截至章] | threads 书 | impact 书 [章号或事实号]
context 书 [场景词] | recap 书 [--from N --through N]
  [--layer 层名 --pov 人物 --tokens N --window N --used N --reserve N]
lock 书 | relock 书 修订原因
书可填书名、"#编号" 或 .（当前作品）。输入文件可用 - 从标准输入读取。`
const invalid='命令或参数有误。运行 node 工具/novel.mjs help 查看用法。'
const pad=n=>String(n).padStart(4,'0')
const json=value=>console.log(JSON.stringify(value))
const warn=lines=>{if(lines?.length)console.error(lines.join('\n'))}
const numeric=value=>{
  if(!/^\d+$/.test(value)||!Number.isSafeInteger(Number(value)))throw Error('需要十进制整数。')
  return Number(value)
}
function input(path){
  if(path!=='-'&&!lstatSync(path).isFile())throw Error('需要普通输入文件。')
  return readFileSync(path==='-'?0:path)
}
function utf8(path){
  return new TextDecoder('utf-8',{fatal:true}).decode(input(path))
}
function options(args,history){
  const result={}
  if(!history&&args.length&&!args[0].startsWith('--'))result.query=args.shift()
  while(args.length){
    const option=args.shift(),value=args.shift(),key=option.slice(2)
    if(!value||!option.startsWith('--')||Object.hasOwn(result,key))throw Error('选项缺值或重复 '+option)
    if(['pov','layer'].includes(key))result[key]=value
    else if(['tokens','window','used','reserve'].includes(key)||history&&['from','through'].includes(key))result[key]=numeric(value)
    else throw Error('未知参数 '+option)
  }
  return result
}
function output(db,[cmd,ref,...args],audit){
  const [a,b,c]=args,n=args.length
  if(cmd==='list'&&ref===undefined)return json(listBooks(db))
  if(!ref)throw Error(invalid)
  if(cmd==='status'&&!n)return json(bookStatus(db,ref))
  if(cmd==='layers'&&!n)return json(listLayers(db,ref))
  if(cmd==='contents'&&!n)return json(contents(db,ref))
  if(cmd==='notes'&&n<=1)return json(notes(db,ref,a))
  if(cmd==='read'){
    let text
    if(a==='draft'&&(n===1||n===3))text=readText(db,ref,n===1?undefined:numeric(b),'draft',n===1?undefined:numeric(c))
    else if(a==='original'&&n===2)text=readText(db,ref,numeric(b),'original')
    else if(n===1)text=readText(db,ref,numeric(a))
    else throw Error(invalid)
    process.stdout.write(text)
    return
  }
  if(cmd==='find'&&(n===1||n===2)){
    const hits=findEvidence(db,ref,a,b===undefined?undefined:numeric(b))
    warn(hits.warnings)
    return console.log(hits.map(h=>pad(h.chapter)+' 第'+h.line+'行 ['+h.via+'] '+h.text).join('\n')||'未命中已定稿原文。')
  }
  if(cmd==='check'&&!n||cmd==='audit'&&(!n||n===1&&a==='facts')){
    const {checkBook,auditOriginal,issueText}=audit
    const report=cmd==='check'?checkBook(db,ref):auditOriginal(db,ref)
    warn(report.warnings)
    if(report.problems?.length){warn(report.problems);process.exitCode=1}
    if(cmd==='audit'&&a==='facts')return json(report.facts)
    if(cmd==='check')console.log('定稿',pad(report.last),'审读',pad(report.reviewed),'草稿',report.draft,'已核疑点',report.resolved.length)
    return console.log(issueText(report.issues))
  }
  if(cmd==='threads'&&!n)return console.log(threads(db,ref).map(t=>t.label+'　'+t.row.content+'　埋设 '+pad(t.row.when)+
    (t.close?'　回收 '+pad(t.close.when):'')).join('\n')||'暂无标注揭晓章的伏笔。')
  if(cmd==='impact'&&n<=1)return json(revisionImpact(db,ref,a))
  if(cmd==='context'||cmd==='recap'){
    const history=cmd==='recap'
    const result=buildContext(db,ref,options(args,history),history)
    warn(result.warnings)
    if(result.omitted)console.error('预算 '+result.estimatedTokens+'/'+result.budget+'，略过 '+result.omitted+' 条。')
    process.stdout.write(result.text)
    return
  }
  throw Error(invalid)
}

async function write(db,[cmd,ref,...args]){
  const [a,b,c]=args,n=args.length
  if(cmd==='init'&&!ref)return json({db:db.location(),books:listBooks(db).length})
  if(!ref)throw Error(invalid)
  if(cmd==='new'&&!n)return json(createBook(db,ref))
  if(cmd==='use'&&!n)return json(useBook(db,ref))
  if(cmd==='import'&&n===1){
    const {decodeManuscript,splitManuscript,chapterWarnings}=await import('./lib/manuscript.mjs')
    const chapters=splitManuscript(decodeManuscript(input(ref)))
    warn(chapterWarnings(chapters))
    return json(createBook(db,a,{chapters}))
  }
  if(cmd==='migrate'&&n<=1){
    const {readLegacy}=await import('./lib/迁移.mjs')
    const legacy=readLegacy(ref)
    return json(createBook(db,a??legacy.title,legacy))
  }
  if(cmd==='lock'&&!n||cmd==='relock'&&n===1)return console.log(lockBook(db,ref,a))
  // 读取标准输入前固定书号与版本。
  const {id,revision}=bookStatus(db,ref)
  let change
  if(cmd==='apply'&&n===1){
    try{change=JSON.parse(utf8(a))}
    catch(error){if(error instanceof SyntaxError)throw Error('变更 JSON 格式无效。');throw error}
    if(!Number.isSafeInteger(change?.expectedRevision)||!Number.isSafeInteger(change?.expectedBookId))
      throw Error('批量写入请提供 status 中的 expectedBookId（id）和 expectedRevision（revision）。')
  }else if(cmd==='layer'&&(n===2||n===3))change={layers:[{name:a,parent:b,priority:n===3?numeric(c):undefined}]}
  else if(cmd==='priority'&&n===2){
    if(!listLayers(db,ref).some(l=>l.name===a))throw Error('本书没有该分层。')
    change={layers:[{name:a,priority:numeric(b)}]}
  }else if(cmd==='note'&&(n===2||n===3))change={notes:[{layer:a,body:b,heading:c}]}
  else if(cmd==='handoff'&&n===2)change={handoff:{[a]:b}}
  else if((cmd==='draft'||cmd==='append')&&n===1)change={[cmd]:utf8(a)}
  else if(cmd==='confirm'&&(n===1||n===2))change={confirm:numeric(a),version:n===2?numeric(b):undefined}
  else throw Error(invalid)
  return json(applyChanges(db,ref,{expectedBookId:id,expectedRevision:revision,...change}))
}
async function run(args){
  let filename=process.env.NOVELAGT_DB||defaultDb
  if(args[0]==='--db'){
    args.shift()
    filename=args.shift()
    if(!filename)throw Error(invalid)
  }
  const [cmd,ref]=args
  if(!cmd||['help','--help','-h'].includes(cmd))return console.log(usage)
  const create=['init','new','import','migrate'].includes(cmd)
  const readOnly=['list','status','layers','notes','contents','read','find','audit','check','threads','impact','context','recap','backup'].includes(cmd)
  const audit=['check','audit'].includes(cmd)?await import('./lib/审查.mjs'):null
  const db=openLibrary(filename,{create,readOnly})
  try{
    if(cmd==='backup'&&args.length===2)return console.log(backupLibrary(db,ref))
    if(readOnly)return transaction(db,()=>output(db,args,audit),false)
    return await write(db,args)
  }finally{db.close()}
}

if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  try{await run(process.argv.slice(2))}
  catch(error){console.error(error.message);process.exitCode=1}
}
