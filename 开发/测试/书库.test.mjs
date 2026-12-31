import test from 'node:test'
import assert from 'node:assert/strict'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { mkdtempSync, rmSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { DatabaseSync } from 'node:sqlite'
import { openLibrary, backupLibrary } from '../../工具/lib/存储.mjs'
import { listBooks, useBook, createBook, bookStatus, readText, listLayers, notes, applyChanges,
  lockBook, threads, revisionImpact, findEvidence, buildContext } from '../../工具/lib/书库.mjs'
import { checkBook, auditOriginal } from '../../工具/lib/审查.mjs'
import { readLegacy } from '../../工具/lib/迁移.mjs'
import * as legacy from './旧版样本.mjs'

const novel=fileURLToPath(new URL('../../工具/novel.mjs',import.meta.url))
function temp(t){
  const dir=mkdtempSync(join(tmpdir(),'NovelAgt-sql-'))
  t.after(()=>rmSync(dir,{recursive:true,force:true}))
  return dir
}
function library(t){
  const db=openLibrary(':memory:')
  t.after(()=>db.close())
  return db
}
const original=(...texts)=>({chapters:texts.map((text,i)=>({text,number:i+1,title:'章'+(i+1)}))})
const context=(db,ref='.',options={})=>buildContext(db,ref,options).text

test('同名人物、分层、编号、词表、检索、指针按作品隔离',t=>{
  const db=library(t)
  for(const [title,parent,secret] of [['夜潮','状态','铜铃'],['白塔','设定','灵兽']]){
    createBook(db,title,original('姜宁捧着'+secret+'。'))
    applyChanges(db,'.',{layers:[{name:'主角',parent},{name:'持有',parent:'主角',priority:98}],confirm:1,
      notes:[{layer:'持有',body:'!K1 姜宁持有'+secret+'【0001｜姜宁捧着'+secret+'】'},
        {layer:'设定',body:'别名 姜宁 = '+title+'子'}],handoff:{定稿事实:'【#K1】'}})
    lockBook(db,'.')
  }
  assert.equal(listBooks(db).length,2)
  assert.equal(bookStatus(db,'.').title,'白塔')
  assert.equal(listLayers(db,'夜潮').find(l=>l.name==='持有').kind,'状态')
  assert.equal(notes(db,'白塔','状态').length,0)
  assert.equal(notes(db,'夜潮','主角').length,1)
  assert.equal(findEvidence(db,'白塔','夜潮子').length,0)
  assert.match(findEvidence(db,'夜潮','夜潮子')[0].text,/铜铃/)
  assert.equal(findEvidence(db,'夜潮','灵兽').length,0)
  assert.doesNotMatch(context(db),/铜铃/)
  assert.throws(()=>applyChanges(db,'白塔',{remove:[notes(db,'夜潮')[0].id]}),/本书/)
  useBook(db,'#1')
  assert.match(context(db),/铜铃/)
  assert.doesNotMatch(context(db),/灵兽/)
  assert.throws(()=>applyChanges(db,'.',{expectedBookId:2,append:'错误'}),/切换/)
  assert.throws(()=>createBook(db,'白塔'),/已存在/)
  assert.equal(bookStatus(db,'.').id,1)
})

test('检索与续写仅使用本书已生效的词表，不用预设近义词猜测',t=>{
  const db=library(t)
  for(const name of ['甲','乙']){
    createBook(db,name,original('石壁刻着密钥。','船靠岸。'))
    applyChanges(db,name,{confirm:2,notes:[
      {layer:'设定',heading:'计划',body:'同义词 密钥 = 暗号'},
      {layer:'状态',body:'!K1 密钥在石壁【0001｜石壁刻着密钥】'}
    ]})
  }
  applyChanges(db,'甲',{notes:[{layer:'设定',body:'同义词@0002 口令 = 密钥'}]})
  assert.equal(findEvidence(db,'甲','口令',1).length,0)
  assert.equal(findEvidence(db,'甲','口令')[0].via,'同义词')
  assert.equal(findEvidence(db,'甲','暗号').length,0)
  assert.equal(findEvidence(db,'乙','口令').length,0)
  assert.match(context(db,'甲',{query:'口令'}),/密钥在石壁/)
  assert.doesNotMatch(context(db,'乙',{query:'口令'}),/密钥/)
})

test('父层查询含子层，优先级控制取材，过滤保留交接和本章到期伏笔',t=>{
  const db=library(t)
  createBook(db,'线索',original('雾中有人留下脚印。'))
  applyChanges(db,'.',{confirm:1,layers:[{name:'门派',parent:'设定',priority:97},{name:'戒律',parent:'门派'}],
    notes:[{layer:'状态',body:'!K1 已经离开【作者指定】'},{layer:'戒律',body:'!K2 不许生火【作者指定】'},
      {layer:'伏笔',body:'!F1 揭晓@0002 足迹属谁【0001｜留下脚印】'},
      {layer:'待核',body:'猜测是王子'}],handoff:{下一步:'进入屋内'}})
  const text=context(db)
  assert.ok(text.indexOf('不许生火')<text.indexOf('已经离开'))
  assert.doesNotMatch(text,/猜测/)
  const scoped=context(db,'.',{layer:'门派'})
  assert.match(scoped,/进入屋内/)
  assert.match(scoped,/不许生火/)
  assert.match(scoped,/本章到期/)
  assert.doesNotMatch(scoped,/已经离开/)
  assert.throws(()=>context(db,'.',{layer:'不存在'}),/没有/)
  applyChanges(db,'.',{layers:[{name:'戒律',priority:1}]})
  const next=context(db)
  assert.ok(next.indexOf('已经离开')<next.indexOf('不许生火'))
  assert.throws(()=>buildContext(db,'.',{tokens:10}),/预算/)
})

test('仅定稿可检索，连续确认、证据、索引、交接和版本共同提交或回滚',t=>{
  const db=library(t)
  createBook(db,'港口',original('沈岚有一把铜匙。','沈岚丢失了铜匙。'))
  assert.equal(auditOriginal(db,'.').issues.length,0)
  assert.deepEqual(findEvidence(db,'.','铜匙'),[])
  assert.throws(()=>applyChanges(db,'.',{confirm:3}),/缺少/)
  assert.throws(()=>applyChanges(db,'.',{confirm:2,notes:[{layer:'状态',body:'!K1 错误【0001｜不存在】'}]}),/无法回查/)
  assert.equal(bookStatus(db,'.').revision,1)
  assert.equal(db.prepare('SELECT count(*) n FROM search_lines').get().n,0)
  assert.equal(db.prepare('SELECT count(*) n FROM search_fts').get().n,0)
  applyChanges(db,'.',{confirm:1,notes:[{layer:'状态',body:'!K1 铜匙在身【0001｜有一把铜匙】'}],handoff:{定稿事实:'【#K1】'}})
  assert.throws(()=>applyChanges(db,'.',{expectedRevision:1,append:'旧稿'}),/版本冲突/)
  assert.throws(()=>applyChanges(db,'.',{confirm:2,notes:[{layer:'状态',body:'!K2 更新@K1 铜匙丢失【0002｜丢失了铜匙】'}]}),/过时/)
  assert.equal(findEvidence(db,'.','丢失').length,0)
  applyChanges(db,'.',{confirm:2,reviewed:2,notes:[{layer:'状态',body:'!K2 更新@K1 铜匙丢失【0002｜丢失了铜匙】'}],
    handoff:{定稿事实:'【#K2】'}})
  assert.equal(findEvidence(db,'.','丢失')[0].chapter,2)
  assert.equal(findEvidence(db,'.','丢失',1).length,0)
  assert.match(context(db),/铜匙丢失/)
  assert.doesNotMatch(context(db),/铜匙在身/)
  assert.equal(db.prepare('SELECT count(*) n FROM evidence').get().n,2)
  const prior=buildContext(db,'.',{through:1},true)
  assert.match(prior.text,/铜匙在身/)
  assert.doesNotMatch(prior.text,/铜匙丢失/)
})

test('版本保留、限知、伏笔回收与停笔同步',t=>{
  const db=library(t)
  createBook(db,'落雪')
  applyChanges(db,'.',{draft:'窗下出现刻痕。',handoff:{草稿增量:'出现新线索'}})
  applyChanges(db,'.',{append:'\n只有顾安知道密码。'})
  assert.equal(readText(db,'.',1,'draft',1),'窗下出现刻痕。')
  assert.match(context(db),/出现新线索/)
  assert.throws(()=>applyChanges(db,'.',{confirm:1,version:1}),/版本/)
  assert.throws(()=>applyChanges(db,'.',{confirm:1}),/版本/)
  applyChanges(db,'.',{confirm:1,version:2,notes:[
    {layer:'状态',body:'!S1 知情@顾安 密码是春草【0001｜只有顾安知道密码】'},
    {layer:'伏笔',body:'!F1 揭晓@0002 刻痕的来历【0001｜窗下出现刻痕】'}]})
  assert.doesNotMatch(context(db),/出现新线索/)
  assert.match(context(db,'.',{pov:'顾安'}),/春草/)
  assert.doesNotMatch(context(db,'.',{pov:'闻秋'}),/春草|只有顾安/)
  assert.equal(threads(db,'.')[0].status,'本章到期')
  applyChanges(db,'.',{draft:'刻痕是姐姐报平安的信号。'})
  assert.equal(findEvidence(db,'.','报平安').length,0)
  applyChanges(db,'.',{confirm:2,version:1,notes:[{layer:'伏笔',body:'!R1 回收@F1 姐姐平安【0002｜报平安的信号】'}]})
  assert.equal(threads(db,'.')[0].status,'已回收')
  assert.ok(revisionImpact(db,'.','F1').lines.some(l=>l.includes('R1')))
  assert.deepEqual(checkBook(db,'.').problems,[])
})

test('锁定后只接受附理由的修订，保留原文与旧锁，检索清除旧词',t=>{
  const db=library(t)
  createBook(db,'岭南',original('方凛又名阿凛。她捡起金簪。'))
  applyChanges(db,'.',{confirm:1,reviewed:1,notes:[{layer:'状态',body:'!K1 金簪在手【0001｜捡起金簪】'}]})
  lockBook(db,'.')
  const id=notes(db,'.')[0].id
  const revise={number:1,text:'方凛捡起铜钱。'}
  const replacement={id,layer:'状态',body:'!K1 铜钱在手【0001｜捡起铜钱】'}
  assert.throws(()=>applyChanges(db,'.',{revise,notes:[replacement]}),/修订原因/)
  assert.throws(()=>applyChanges(db,'.',{remove:[id]}),/已移除/)
  assert.throws(()=>applyChanges(db,'.',{revise,reason:'修订物品'}),/无法回查/)
  assert.equal(findEvidence(db,'.','阿凛').length,1)
  applyChanges(db,'.',{revise,reason:'修订物品',notes:[replacement]})
  assert.equal(findEvidence(db,'.','金簪').length,0)
  assert.equal(findEvidence(db,'.','阿凛').length,0)
  assert.equal(findEvidence(db,'.','铜钱').length,1)
  assert.equal(bookStatus(db,'.').reviewed,0)
  assert.equal(db.prepare('SELECT count(*) n FROM snapshots').get().n,2)
  assert.match(db.prepare('SELECT text FROM revisions').get().text,/金簪/)
  assert.deepEqual(checkBook(db,'.').problems,[])
  db.exec("UPDATE chapters SET text='意外改写'")
  assert.ok(checkBook(db,'.').problems.some(p=>p.includes('已变更')))
  assert.throws(()=>findEvidence(db,'.','铜钱'),/工具外/)
  assert.throws(()=>context(db),/工具外/)
})

test('迁移带锁旧书保留进度、原始档案、候选、草稿、未定稿和证据，原书移走后仍可使用',t=>{
  const dir=temp(t),db=library(t),folder=join(dir,'旧书')
  const source=join(dir,'稿.txt')
  writeFileSync(source,'第一章 雾港\r\n船上挂着罗盘。\r\n第二章 风暴\r\n有人推窗。')
  legacy.importBook(source,folder)
  writeFileSync(join(folder,'状态.md'),'!K1 罗盘未丢【0001｜船上挂着罗盘】\n')
  writeFileSync(join(folder,'草稿/0002-v01.md'),'灯亮。')
  writeFileSync(join(folder,'草稿/0002-v02.md'),'灯灭。')
  writeFileSync(join(folder,'交接.md'),'# 《雾港》\n已定稿至 = 0001\n已审读至 = 0002\n当前草稿 = 草稿/0002-v01.md\n## 定稿事实\n【#K1】\n## 停笔原文\n灯亮。')
  writeFileSync(join(folder,'设定.md'),'同义词 罗盘 = 指南针')
  legacy.lockBook(folder)
  const data=readLegacy(folder)
  assert.throws(()=>createBook(db,'错误',{...data,lockSource:data.lockSource+'破损'}),/事实锁/)
  assert.deepEqual(listBooks(db),[])
  const saved=createBook(db,data.title,data)
  assert.equal(saved.pending,1)
  assert.equal(saved.draft,'0002-v01')
  assert.equal(readFileSync(join(folder,'事实锁.md'),'utf8'),data.lockSource)
  rmSync(folder,{recursive:true})
  assert.equal(readText(db,'.',1),data.chapters[0].text)
  assert.equal(readText(db,'.',2,'draft',2),'灯灭。')
  assert.match(readText(db,'.',2,'original'),/推窗/)
  assert.match(context(db),/罗盘未丢/)
  assert.match(context(db),/灯亮/)
  assert.equal(findEvidence(db,'.','推窗').length,0)
  assert.equal(findEvidence(db,'.','指南针')[0].chapter,1)
  assert.equal(db.prepare('SELECT count(*) n FROM attachments').get().n,data.attachments.length)
  assert.deepEqual(checkBook(db,'.').problems,[])
})

test('跨连接版本冲突、空字符和旧指针不产生部分写入',t=>{
  const dir=temp(t),file=join(dir,'书架.sqlite')
  const a=openLibrary(file),b=openLibrary(file)
  try{
    const first=createBook(a,'甲',original('原文'))
    applyChanges(b,'.',{append:'续写'})
    assert.throws(()=>applyChanges(a,'.',{expectedRevision:first.revision,append:'并发追加'}),/冲突/)
    assert.equal(readText(b,'.',undefined,'draft'),'原文续写')
    assert.throws(()=>applyChanges(a,'.',{append:'不应写入',notes:[{layer:'状态',body:'文字\0截断'}]}),/有效文本/)
    assert.equal(bookStatus(b,'.').revision,2)
    createBook(b,'乙')
    assert.throws(()=>applyChanges(a,'.',{expectedBookId:first.id,append:'错书'}),/切换/)
    assert.equal(bookStatus(a,'.').draft,'无')
  }finally{a.close();b.close()}
})

test('命令行跨进程续写、确认、查询与只读备份恢复，不生成 Markdown 书稿',t=>{
  const dir=temp(t),file=join(dir,'书库.sqlite'),backup=join(dir,'备份.sqlite')
  function run(args,input,success=true){
    const p=spawnSync(process.execPath,[novel,'--db',file,...args.split(' ')],{cwd:dir,encoding:'utf8',input})
    if(p.error)throw p.error
    assert.equal(p.status,success?0:1,p.stderr)
    return success?p.stdout:p.stderr
  }
  run('list',undefined,false)
  assert.deepEqual(readdirSync(dir),[])
  run('init')
  run('import - 河灯','第一章 夜航\n船上挂着罗盘。')
  assert.match(run('find . 罗盘'),/未命中/)
  run('confirm . 1')
  run('layer . 船员 状态 90')
  const state=JSON.parse(run('status .'))
  const update=JSON.stringify({expectedBookId:state.id,expectedRevision:state.revision,draft:'靠岸。',
    notes:[{layer:'设定',body:'同义词 罗盘 = 指南针'},{layer:'船员',body:'!K1 罗盘在船上【0001｜船上挂着罗盘】'}],handoff:{定稿事实:'【#K1】'}})
  run('apply . -',update)
  assert.match(run('apply . -',update,false),/冲突/)
  assert.match(run('context . --layer 船员'),/罗盘在船上/)
  run('append . -','踏上石阶。')
  assert.equal(run('read . draft'),'靠岸。踏上石阶。')
  run('confirm . 2 2')
  run('lock .')
  run('check .')
  run('backup 备份.sqlite')
  assert.match(run('backup 备份.sqlite',undefined,false),/已存在/)
  assert.deepEqual(readdirSync(dir).sort(),['书库.sqlite','备份.sqlite'].sort())
  run('new 另一部')
  const copy=openLibrary(backup,{readOnly:true})
  try{
    assert.equal(listBooks(copy).length,1)
    assert.equal(bookStatus(copy,'.').title,'河灯')
    assert.equal(findEvidence(copy,'.','指南针')[0].chapter,1)
    assert.equal(readText(copy,'.',2),'靠岸。踏上石阶。')
    assert.deepEqual(checkBook(copy,'.').problems,[])
    assert.throws(()=>backupLibrary(copy,backup),/已存在/)
  }finally{copy.close()}
})
test('拒绝给其他项目的 SQLite 或未支持版本建表',t=>{
  const file=join(temp(t),'其他.db')
  const db=new DatabaseSync(file)
  db.exec('CREATE TABLE other(id); INSERT INTO other VALUES(17)')
  db.close()
  const before=readFileSync(file)
  assert.throws(()=>openLibrary(file),/不受支持/)
  assert.deepEqual(readFileSync(file),before)
})
