import test from 'node:test'
import assert from 'node:assert/strict'
import { copyFileSync, linkSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { inspectEntries } from '../../工具/lib/事实.mjs'
import { importBook } from './旧版样本.mjs'
import { readLegacy } from '../../工具/lib/迁移.mjs'

function fixture(t){
  const root=mkdtempSync(join(tmpdir(),'novel-migrate-'))
  t.after(()=>rmSync(root,{recursive:true,force:true}))
  const dir=join(root,'旧书')
  const sample=join(root,'未命名')
  writeFileSync(sample+'.txt','第一章 夜雨')
  importBook(sample+'.txt',sample)
  mkdirSync(dir)
  for(const name of ['设定','状态','时间线','伏笔','待核','交接'])
    copyFileSync(join(sample,name+'.md'),join(dir,name+'.md'))
  const read=name=>readFileSync(join(dir,name),'utf8')
  const put=(name,text)=>writeFileSync(join(dir,name),text)
  put('交接.md',read('交接.md').replace(/^原稿 .+$/m,''))
  return {root,dir,read,put,source:read('交接.md'),load:()=>readLegacy(dir)}
}

test('旧模板可以没有稿件目录，占位说明和进度不写入档案条目',t=>{
  const {load,read}=fixture(t)
  const {attachments,...data}=load()
  assert.deepEqual(data,{title:'旧书',last:0,reviewed:0,activeDraft:null,tail:'',
    chapters:[],drafts:[],notes:[],handoff:[],lockSource:null})
  assert.equal(attachments.length,6)
  for(const {path,text} of attachments)assert.equal(text,read(path))
})

test('旧稿目录可区分卷标和章节题，原文改题后跳过过时的目录标题',t=>{
  const {root}=fixture(t)
  const dir=join(root,'潮声')
  const text='《潮声》\r\n作者：某\r\n第一卷 旧城\r\n第一章 风雨\r\n涨水了。\r\n第二章 潮退\n风停。'
  writeFileSync(dir+'.txt',text)
  importBook(dir+'.txt',dir)
  const book=readLegacy(dir)
  assert.equal(book.last,0)
  assert.deepEqual(book.chapters.map(c=>c.title),['第一章 风雨','第二章 潮退'])
  assert.equal(book.chapters.map(c=>c.text).join(''),text)
  writeFileSync(join(dir,'章节','0002.md'),'第二章 归来\n风停。')
  assert.equal(readLegacy(dir).chapters[1].title,'第二章 归来')
})

test('迁移所有稿件和原档案，按交接选择草稿，保留换行、词表、引用和禁用范围',t=>{
  const {dir,load,read,put,source}=fixture(t)
  for(const name of ['章节','草稿','候选/初筛'])mkdirSync(join(dir,name),{recursive:true})
  const chapter='\uFEFF第一章 风停\r\n河面无船。\n'
  put('章节/0001.md',chapter)
  put('章节/0002.md','第二章 灯影\n雾散了。')
  put('章节/0003.md','第三章 城门\n门关上了。')
  put('草稿/0001-v01.md','旧稿。')
  put('草稿/0002-v01.md','灯未亮。')
  put('草稿/0002-v02.md','第二章 夜渡\n灯亮了。\n他招手。\n')
  put('草稿/0002-v10.md','未选版本。')
  put('设定.md','# 检索词表\n别名 姜宁 = 阿宁\n# 计划\n## 去处\n登岛【作者指定】\n~~~\n!X 示例\n~~~')
  put('状态.md','# 现状\r\n- !K1 无船【0001｜河面无船。】\r\n')
  put('时间线.md','【#K1】')
  put('伏笔.md','!F1 揭晓@0003 灯的来历【作者指定】')
  put('待核.md','已核 Q0123456789ab 作者确认这里是倒叙')
  const tail='灯亮了。\r\n他招手。'
  put('交接.md',source.replace('未命名','夜渡').replace('已定稿至 = 0000','已定稿至 = 0001')
    .replace('已审读至 = 0000','已审读至 = 0003').replace('当前草稿 = 无','当前草稿 = 草稿/0002-v02.md')
    .replace('## 定稿事实','## 定稿事实\n【#K1】【#F1】\n### 待核\n或许有船。')
    .replace('## 草稿增量','## 草稿增量\n【0002｜他招手。】')+'\r\n'+tail+'\r\n')
  put('目录.md','导入顺序\r\n')
  put('候选/初筛/疑点.md','待核\n')
  put('事实锁.md','原锁交由入库时核验\r\n')
  put('事实锁-旧版.bak','\uFEFF旧锁\r\n')
  const book=load()
  assert.equal(book.title,'夜渡')
  assert.equal(book.last,1)
  assert.equal(book.reviewed,3)
  assert.equal(book.tail,tail)
  assert.deepEqual(book.activeDraft,{number:2,version:2})
  assert.deepEqual(book.chapters.map(c=>c.number),[1,2,3])
  assert.deepEqual(book.chapters[0],{number:1,title:'第一章 风停',text:chapter})
  assert.deepEqual(book.drafts.map(d=>[d.number,d.version]),[[1,1],[2,1],[2,2],[2,10]])
  assert.equal(book.drafts[2].text,read('草稿/0002-v02.md'))
  assert.deepEqual(book.notes.map(n=>[n.layer,n.heading,n.body]),[
    ['设定','检索词表','别名 姜宁 = 阿宁'],['设定','计划 / 去处','登岛【作者指定】'],
    ['状态','现状','- !K1 无船【0001｜河面无船。】'],['时间线','','【#K1】'],
    ['伏笔','','!F1 揭晓@0003 灯的来历【作者指定】'],['待核','','已核 Q0123456789ab 作者确认这里是倒叙']
  ])
  assert.deepEqual(book.handoff.map(n=>n.body),['【#K1】【#F1】','或许有船。','【0002｜他招手。】'])
  const entries=[...book.notes,...book.handoff.map(row=>({layer:'交接',...row}))]
  const records=inspectEntries(entries,[book.chapters[0],book.drafts[2]],1)
  assert.deepEqual(records.problems,[])
  assert.equal(records.rows.find(r=>r.body.startsWith('登岛')).eligible,false)
  assert.equal(records.rows.find(r=>r.body==='或许有船。').handoff,false)
  assert.equal(book.lockSource,read('事实锁.md'))
  assert.equal(book.attachments.length,9)
  for(const {path,text} of book.attachments)assert.equal(text,read(path))
  assert.equal(read('章节/0001.md'),chapter)
})

test('不自动补缺章、覆盖同号章节和草稿或忽略空稿、坏编码',t=>{
  const {dir,load,put}=fixture(t)
  for(const name of ['章节','草稿'])mkdirSync(join(dir,name))
  put('章节/0002.md','未确认。')
  assert.throws(load,/缺少章节 0001/)
  put('章节/0001.md','  \r\n')
  assert.throws(load,/为空/)
  put('章节/0001.md',Buffer.from([0xff]))
  assert.throws(load,/UTF-8/)
  put('章节/0001.md','第一章')
  put('草稿/0002-v01.md','')
  assert.throws(load,/为空/)
  put('草稿/0002-v01.md','草稿。')
  put('草稿/0002-v001.md','同号草稿。')
  assert.throws(load,/编号重复/)
  put('章节/00001.md','同号章节。')
  assert.throws(load,/编号重复.*章节/)
})

test('拒绝不合法的交接字段、越界草稿路径、失效指向及错误停笔',t=>{
  const {dir,load,put,source}=fixture(t)
  mkdirSync(join(dir,'章节'))
  put('章节/0001.md','第一章\n天亮了。')
  for(const [text,pattern] of [
    [source.replace('已定稿至 = 0000',''),/已定稿至/],
    [source.replace('已审读至 = 0000','已审读至 = 0002'),/已审读至/],
    ['  已定稿至=0001\n'+source,/已定稿至/],
    ['当前草稿 = 无\n'+source,/当前草稿/],
    [source.replace('无','草稿/../0001-v01.md'),/当前草稿/],
    [source.replace('无','草稿/0001-v01.md'),/当前草稿文件缺失/],
    [source.replace('无','草稿/0002-v01.md'),/不连续/],
    [source.replace('已定稿至 = 0000','已定稿至 = 0001')+'\n天黑了。',/停笔原文/],
    [source+'\n## 停笔原文',/停笔原文/]
  ]){
    put('交接.md',text)
    assert.throws(load,pattern)
  }
})

test('拒绝通过目录链接或文件硬链接读取另一部书',t=>{
  const {root,dir,load}=fixture(t)
  const other=join(root,'另一部书')
  mkdirSync(other)
  const file=join(other,'备份.md')
  writeFileSync(file,'不应迁移')
  linkSync(file,join(dir,'目录.md'))
  assert.throws(load,/目录.md.*链接/)
  symlinkSync(other,join(dir,'候选'),'junction')
  assert.throws(load,/候选.*链接/)
  symlinkSync(dir,join(root,'入口'),'junction')
  assert.throws(()=>readLegacy(join(root,'入口')),/旧书路径.*链接/)
})
