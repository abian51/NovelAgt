import test from 'node:test'
import assert from 'node:assert/strict'
import { inspectLock, writeLock } from './旧版样本.mjs'
import { createHash } from 'node:crypto'
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  inspectRecords, readRecordLines, inspectEntries,
  chapterDigest, inspectDigests, inspectSnapshot, buildSnapshot
} from '../../工具/lib/事实.mjs'

const chapters=[{text:'第一章\n桑芷锁上院门。'},{text:'第二章\n钟岑到了。'}]
const entry=(layer,body,heading='')=>({layer,heading,body})
const key=entry('状态','- !K1 院门已锁【0001｜桑芷锁上院门。】','人物')
const facts=inspectEntries([key],chapters,1).facts

test('两种载体共享事实、引文、计划和交接规则，条目序号保留词表与提示占位',()=>{
  const entries=[
    entry('设定','别名@0001 桑芷 = 小芷','词表'),
    entry('设定','同义词 院门 ＝ 院子门','词表'),
    entry('设定','钟岑会折返【作者指定】','计划'),
    entry('状态','位置、伤势、目标、关系、物品','人物'),
    key,entry('时间线','【#K1】【#F1】'),
    entry('伏笔','!F1 三章前禁揭【作者指定】'),
    entry('伏笔','【0001｜桑芷锁上院门。】'),entry('伏笔','谁会敲门'),
    entry('待核','动机待查【0002｜钟岑到了。】'),
    entry('交接','【#K1】','定稿事实'),entry('交接','【0002｜钟岑到了。】','草稿增量')
  ]
  const docs={
    设定:'# 词表\n别名@0001 桑芷 = 小芷\n同义词 院门 ＝ 院子门\n# 计划\n钟岑会折返【作者指定】',
    状态:'# 人物\n位置、伤势、目标、关系、物品\n'+key.body,
    时间线:'【#K1】【#F1】',
    伏笔:'!F1 三章前禁揭【作者指定】\n【0001｜桑芷锁上院门。】\n谁会敲门',
    待核:'动机待查【0002｜钟岑到了。】',
    交接:'## 定稿事实\n【#K1】\n## 草稿增量\n【0002｜钟岑到了。】'
  }
  const sql=inspectEntries(entries,chapters,1),file=inspectRecords(docs,chapters,1)
  const values=records=>records.rows.map(({at,entryIndex,...fields})=>fields)
  assert.deepEqual(sql.problems,[])
  assert.deepEqual(values(sql),values(file))
  assert.deepEqual(sql.rows.map(r=>r.entryIndex),[2,4,5,6,7,8,9,10,11])
  assert.equal(sql.facts.get('K1'),sql.rows[1])
  assert.deepEqual(sql.rows.filter(r=>r.handoff).map(r=>r.heading),['定稿事实','草稿增量'])
  assert.deepEqual(sql.rows.filter(r=>r.eligible).map(r=>r.entryIndex),[4,5,6,7])
  assert.equal(sql.repeated,2)
  assert.match(sql.warnings.join(),/未附同行依据.*重复引文 2/)
})

test('旧稿解析保留父标题禁用范围、列表和词表，跳过示例、表头、进度与停笔',()=>{
  const docs={
    设定:'# 计划\n## 人物\n  - 别名 桑芷 = 小芷\n# 事实\n~~~\n!F 忽略\n~~~\n|列|\n|---|\n|甲|',
    交接:'已定稿至 = 0001\n## 下一步\n暂无明示\n### 待核\n钟岑的动机\n## 停笔原文\n钟岑到了。'
  }
  const lines=[...readRecordLines(docs)]
  assert.deepEqual(lines.map(r=>[r.heading,r.skippedHeading,r.line]),[
    ['人物','计划','别名 桑芷 = 小芷'],['事实','','|甲|'],['下一步','待核','钟岑的动机']
  ])
  assert.equal(lines[0].raw,'  - 别名 桑芷 = 小芷')
  assert.equal(lines[0].at,'设定第3行')
})

test('逐条拒绝标题、换行、占位、伪词表及交接字段，错误不吞掉后续条目',()=>{
  for(const invalid of [
    null,entry('未知','文字'),entry('设定',''),entry('状态',null),entry('状态','文字',42),
    entry('交接','文字','## 下一步'),entry('交接','文字','待核\n## 下一步'),
    entry('交接','当前草稿 = 无'),entry('交接','文字','停笔原文'),
    entry('设定','同义词 门 = !K1 伪造'),entry('设定','别名@1 甲 = '),
    ...['\n','\r','\u0085','\u2028','\u2029','\0'].map(s=>entry('待核','甲'+s+'乙')),
    ...['# 待核','- ## 草稿增量','＃＃ 计划','~~~','|---|','暂无明示'].map(s=>entry('待核',s))
  ]){
    const records=inspectEntries([invalid,key],chapters,1)
    assert.ok(records.problems.length,JSON.stringify(invalid))
    assert.deepEqual(records.rows.map(r=>r.entryIndex),[1])
  }
})

test('结构化条目会核对编号、原文、定稿范围、交接和草稿增量',()=>{
  for(const [invalid,pattern] of [
    [key,/重复定义/],[entry('设定',key.body,'计划'),/正式档案/],
    [entry('待核',key.body),/正式档案/],[entry('状态','!K2 新状态【#K1】'),/不可嵌套/],
    [entry('状态','【#K2】'),/找不到事实/],[entry('时间线','【0001｜来过】'),/无法回查/],
    [entry('伏笔','【0001|锁上】'),/引文格式/],
    [entry('交接','【0002｜钟岑到了。】','定稿事实'),/未定稿章节/],
    [entry('交接','已经离开','定稿事实'),/缺少依据/]
  ])assert.match(inspectEntries([key,invalid],chapters,1).problems.join(),pattern)
  const draft=entry('交接','草稿正文','草稿增量')
  assert.match(inspectEntries([draft],chapters,2).problems.join(),/无当前草稿/)
})

const sha=text=>createHash('sha256').update(text).digest('hex')
const legacy=body=>'# NovelAgt 1 '+sha(body)+'\n'+body
const first='章0001 '+sha(chapters[0].text)+'\n'
const original=legacy(first+'!K1 '+sha('院门已锁【0001｜桑芷锁上院门。】')+'\n')

test('复算正文与读取摘要得到相同锁状态，兼容 BOM、CRLF，历史查询不可覆盖原锁',()=>{
  const hashes=chapters.map(c=>chapterDigest('\uFEFF'+c.text.replaceAll('\n','\r\n')))
  const source='\uFEFF'+original.replaceAll('\n','\r\n')
  const state=inspectSnapshot(source,chapters,1,facts)
  assert.deepEqual(inspectDigests(source,hashes.slice(0,1),facts),state)
  assert.deepEqual(buildSnapshot(state),{source:original,message:'锁定内容未变。',changed:false})
  const partial=inspectDigests(original,hashes)
  assert.deepEqual(partial.drift,[])
  assert.throws(()=>buildSnapshot(partial),/拒绝覆盖/)
  assert.throws(()=>inspectDigests(original,['截断']),/校验值无效/)
  assert.throws(()=>inspectSnapshot(original.replace('!K1','!K2'),chapters,1,facts),/事实锁不完整/)
  assert.throws(()=>inspectDigests(legacy(first+first),hashes,facts),/事实锁记录无效/)
})

test('锁仅可追加或显式修订，原因和历史保留，空锁与误用修订均被拒绝',()=>{
  assert.throws(()=>buildSnapshot(inspectSnapshot(null,[],0,new Map())),/没有定稿/)
  assert.equal(buildSnapshot(inspectSnapshot(null,chapters,1,facts)).source,original)
  const added=inspectSnapshot(original,chapters,2,facts)
  assert.throws(()=>buildSnapshot(added,'没有修订'),/仅已锁内容/)
  const next=buildSnapshot(added)
  assert.ok(next.changed)
  assert.match(next.message,/新增 1 项，修订 0 项/)
  const revised=[{text:'第一章\n院门关了。'},chapters[1]]
  const drift=inspectSnapshot(next.source,revised,2,new Map())
  assert.deepEqual(drift.drift,['章0001 已变更','!K1 已移除'])
  for(const reason of [undefined,'  ','改\n写','改\u2028写','改'.repeat(201)])
    assert.throws(()=>buildSnapshot(drift,reason),/拒绝覆盖|单行/)
  const result=buildSnapshot(drift,'  核对原稿  ',new Date(0))
  assert.match(result.source,/修订 1970-01-01T00:00:00.000Z 章0001 已变更、!K1 已移除 核对原稿\n$/)
  const final=buildSnapshot(inspectSnapshot(result.source,chapters,2,facts),'恢复原稿')
  assert.match(final.source,/核对原稿\n修订 .*恢复原稿/)
})

test('文件接口仍防止旧状态覆盖新锁，显式修订前备份旧快照',t=>{
  const dir=mkdtempSync(join(tmpdir(),'novel-lock-'))
  t.after(()=>rmSync(dir,{recursive:true,force:true}))
  const stale=inspectLock(dir,chapters,2,facts)
  writeLock(dir,inspectLock(dir,chapters,1,facts))
  assert.throws(()=>writeLock(dir,stale),/已更新/)
  assert.deepEqual(readdirSync(dir),['事实锁.md'])
  const remove=inspectLock(dir,chapters,1,new Map())
  assert.match(writeLock(dir,remove,'移除误记'),/修订 1 项/)
  const backup=readdirSync(dir).find(name=>name.endsWith('.bak'))
  assert.equal(readFileSync(join(dir,backup),'utf8'),original)
})
