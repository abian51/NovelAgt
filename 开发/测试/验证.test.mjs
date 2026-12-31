import test from 'node:test'
import assert from 'node:assert/strict'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { mkdtempSync, rmSync, readFileSync, writeFileSync, readdirSync } from 'node:fs'
import { decodeManuscript, splitManuscript } from '../../工具/lib/manuscript.mjs'
import { extract, audit } from '../../工具/lib/rules.mjs'
import { importBook, checkBook, findEvidence, lockBook, buildContext } from './旧版样本.mjs'

const manuscript=`第一章 雾港
三月十二日，沈岚抵达雾港。蓝印的来历仍是个谜。
第二章 失物
沈岚丢失了铜钥匙。
第三章 暗房
沈岚得知父亲还活着。
第四章 信箱
沈岚掏出铜钥匙。蓝印的来历终于揭晓。
第五章 回信
沈岚仍不知道父亲还活着。`

function split(source, titles) {
  const chapters = splitManuscript(source)
  assert.deepEqual(chapters.map(c=>c.title),titles)
  assert.deepEqual(chapters.map(c=>c.number),titles.map((_,i)=>i+1))
  assert.equal(chapters.map(c=>c.text).join(''),source)
  return chapters
}

test('混合卷章、前言、番外、全角编号，逐字保留原稿和换行',()=>{
  const source = '\ufeff《归潮》\r\n作者：某人\r\n序\r\n这是开端。\r\n\r\n第一卷 寻人\r\n　　第十二章 风雪\r\n他走了。\n'+
    '第１３章：谁在门外\r第三章的时候他就已经来过了。\r\n卷二潮水\n【第一章】信\n字迹已花。\n番外二 雪\n落下。\n尾声\n完。'
  const chapters = split(source,['序','第十二章 风雪','第１３章：谁在门外','【第一章】信','番外二 雪','尾声'])
  assert.ok(chapters[1].text.startsWith('第一卷'))
  assert.ok(chapters[3].text.startsWith('卷二'))
  split('未署名的序文。\n第一卷 第一章 夜\n正文。\n第二卷 第一章 星\n正文。',['前言','第一卷 第一章 夜','第二卷 第一章 星'])
  split('楔子\n她没说话。\n第一回\n万里风雪。\n第二回\n归来。',['楔子','第一回','第二回'])
  split('无题的小说。\r\n第三章的时候他终于开口',['正文'])
})

test('实际章优先于 Markdown 小标题、列表、代码块和场景编号',()=>{
  split('# 雾港\n## 第一章 秋\n### 甲\n1. 一段\n第一节 甲\n~~~\n第99章 示例\n~~~\n### 乙\n## 第二章 雨 ###\n冬至。',['第一章 秋','第二章 雨'])
  split('# 书名\n## 故人\n### 日\n### 夜\n## 临别\n### 日\n### 夜',['故人','临别'])
  split('# 书名\n序章\n第一回合，他输了！\n尾声\n他赢回来了。',['序章','尾声'])
  split('书名\n===\n日出\n---\n正文。\n日落\n---\n正文。',['日出','日落'])
  split('日出\r\n===\r\n正文\r\n\r\n---\r\n日落\r\n===\r\n正文',['日出','日落'])
  split('001. 夜行\n暗。\n002. 天明\n亮。',['001. 夜行','002. 天明'])
  split('一、命运\n字。\n二、归途\n字。',['一、命运','二、归途'])
  split('PROLOGUE\nCold.\nPart I\nChapter One: North\nIce.\nChapter XII — South\nFire.\nEpilogue\nRain.',
    ['PROLOGUE','Chapter One: North','Chapter XII — South','Epilogue'])
})

test('支持 UTF-8、GB18030 和带 BOM 的 UTF-16 两种字节序',()=>{
  const bytes = Buffer.from('第一章\r\n🌊')
  assert.equal(decodeManuscript(bytes),'第一章\r\n🌊')
  assert.equal(decodeManuscript(Buffer.concat([Buffer.from([239,187,191]),bytes])),'第一章\r\n🌊')
  assert.equal(decodeManuscript(Uint8Array.of(0xb5,0xda,0xd2,0xbb,0xd5,0xc2)),'第一章')
  const littleEndian = Buffer.from('\ufeff第一章\r\n🌊','utf16le')
  assert.equal(decodeManuscript(littleEndian),'第一章\r\n🌊')
  assert.equal(decodeManuscript(littleEndian.swap16()),'第一章\r\n🌊')
})

test('拒绝二进制、损坏编码、空稿及大量异常标题',()=>{
  assert.throws(()=>decodeManuscript(Uint8Array.of(0xff)),/编码/)
  assert.throws(()=>decodeManuscript(Uint8Array.of(239,187,191,0xb5,0xda)),/编码/)
  assert.throws(()=>decodeManuscript(Buffer.from('PK\x03\x04')),/二进制/)
  assert.throws(()=>splitManuscript('第一章\n\x00'),/二进制/)
  assert.throws(()=>splitManuscript('\ufeff\n  '),/空/)
  assert.throws(()=>splitManuscript('第一章\n'.repeat(10001)),/10000/)
})

test('百万字长篇及超长单行不丢字',{timeout:10000},t=>{
  const body = '江水在城外拐了个弯。'.repeat(250)
  const source = Array.from({length:400},(_,i)=>'第'+(i+1)+'章 归来\n'+body+'\n').join('')
  const start = performance.now()
  const chapters = splitManuscript(source)
  t.diagnostic(source.length+' 字符分章耗时 '+(performance.now()-start).toFixed(1)+' ms')
  assert.equal(chapters.length,400)
  assert.equal(chapters.map(c=>c.text).join(''),source)
  split('第'+'一'.repeat(1000000)+'天。',['正文'])
})

const scan=(...texts)=>audit(texts.flatMap((text,i)=>extract({number:i+1,text})))

test('年龄、生死、日期均按出现先后给出双边证据',()=>{
  const texts=['三月十二日，李鸣阵亡。陆青今年二十岁。','三月十日，李鸣推开房门。陆青今年十八岁。']
  const findings=scan(...texts)
  assert.deepEqual(findings.map(f=>f.code),['date-regression','after-death','age-regression'])
  for(const f of findings){
    assert.ok(texts[f.chapter-1].includes(f.quote))
    assert.ok(texts[f.relatedChapter-1].includes(f.relatedQuote))
  }
})

test('转交、取回、遗忘、回忆、复活和跨年不误报',()=>{
  assert.deepEqual(scan(
    '十二月三十日，李鸣阵亡。沈岚把怀表交给了陆青。沈岚遗失了长剑。沈岚得知父亲还活着。',
    '一月二日，她回忆，李鸣走进了房间。陆青拿出怀表。沈岚取回了长剑。沈岚忘记父亲还活着。李鸣复活了。',
    '沈岚拔出长剑。沈岚不知道父亲还活着。李鸣走进房间。'
  ),[])
  assert.deepEqual(scan('李鸣阵亡。','她回忆，李鸣推开门。'),[])
  assert.deepEqual(extract({number:1,text:'李鸣没有死亡。李鸣并未阵亡。陆青也许会死去。'}),[])
  assert.deepEqual(extract({number:1,title:'倒叙',text:'林夜死亡。'}),[])
})

test('同章再次丢失不能被当成重复原句而忽略',()=>{
  const issues=scan('沈岚丢失了铜钥匙。沈岚取回了铜钥匙。沈岚丢失了铜钥匙。','沈岚拿出铜钥匙。')
  assert.deepEqual(issues.map(f=>f.code),['item-unavailable'])
})

test('五章原稿分离线索和回收，检出两个疑点，不采纳已否决记录',()=>{
  const facts=splitManuscript(manuscript).flatMap(extract)
  assert.deepEqual(facts.filter(f=>f.kind==='thread').map(f=>[f.subject,f.value]),[['蓝印','埋设'],['蓝印','回收']])
  assert.deepEqual(audit(facts).map(f=>[f.code,f.relatedChapter,f.chapter]),[['item-unavailable',2,4],['knowledge-regression',3,5]])
  assert.deepEqual(audit(facts.map(f=>f.chapter===2?{...f,status:'rejected'}:f)).map(i=>i.code),['knowledge-regression'])
})

const read=file=>readFileSync(file,'utf8')
function sandbox(t){
  const root=mkdtempSync(join(tmpdir(),'novel-agt-'))
  t.after(()=>rmSync(root,{recursive:true,force:true}))
  return join(root,'测试长篇')
}

test('建档保持原稿，不覆盖，未确认章节不会从定稿检索中返回',t=>{
  const dir=sandbox(t)
  const source=dir+'.txt'
  const original=manuscript
  writeFileSync(source,original)
  const stats=importBook(source,dir)
  assert.equal(stats.chapters,5)
  assert.equal(stats.issues,2)
  assert.ok(stats.facts>=8)
  const parts=readdirSync(join(dir,'章节')).sort().map(f=>read(join(dir,'章节',f)))
  assert.equal(parts.join(''),original)
  assert.equal(read(source),original)
  assert.equal(checkBook(dir).last,0)
  assert.deepEqual(findEvidence(dir,'铜钥匙'),[])
  const report=read(join(dir,'候选','规则疑点.md'))
  assert.match(report,/0002 → 0004/)
  assert.match(report,/0003 → 0005/)
  assert.ok(!read(join(dir,'状态.md')).includes('沈岚'))
  assert.throws(()=>importBook(source,dir),/已存在/)
  const handoff=join(dir,'交接.md')
  assert.match(read(handoff),/《测试长篇》/)
  assert.match(read(handoff),/5 节未审读。.*初筛 2 项/)
  writeFileSync(handoff,read(handoff).replace('已定稿至 = 0000','已定稿至 = 0005')+'\n'+parts.at(-1).trimEnd().split('\n').at(-1))
  assert.deepEqual(checkBook(dir).problems,[])
  assert.equal(checkBook(dir).issues.length,2)
  assert.deepEqual(findEvidence(dir,'铜钥匙',3).map(hit=>hit.chapter),[2])
  assert.deepEqual(findEvidence(dir,'铜钥匙').map(hit=>hit.chapter),[4,2])
  assert.throws(()=>findEvidence(dir,'铜钥匙',6),/超出定稿范围/)
})

function draftBook(dir) {
  const file=dir+'.txt'
  writeFileSync(file,'第一章 风停\n他递出船票。')
  importBook(file,dir)
  const v1='第二章 隔水\n他停在缆桩旁。'
  const tail='他挥了两下手。'
  writeFileSync(join(dir,'草稿/0002-v01.md'),v1)
  writeFileSync(join(dir,'草稿/0002-v02.md'),v1+'\n'+tail)
  writeFileSync(join(dir,'状态.md'),'船票已转交【0001｜他递出船票。】')
  const handoff=join(dir,'交接.md')
  writeFileSync(handoff,read(handoff).replace('已定稿至 = 0000','已定稿至 = 0001')
    .replace('当前草稿 = 无','当前草稿 = 草稿/0002-v02.md')
    .replace('## 草稿增量','## 草稿增量\n【0002｜他停在缆桩旁。】')+'\n'+tail)
}

test('接写核对末段与引文，定稿检索排除草稿',t=>{
  const dir=sandbox(t)
  draftBook(dir)
  const {problems,last,draft}=checkBook(dir)
  assert.deepEqual(problems,[])
  assert.equal(last,1)
  const text=read(join(dir,draft))
  const v1=read(join(dir,'草稿/0002-v01.md'))
  assert.ok(text.startsWith(v1.trimEnd()) && text.length>v1.length)
  assert.deepEqual(findEvidence(dir,'缆桩'),[])
  assert.equal(findEvidence(dir,'船票')[0].chapter,1)
  writeFileSync(join(dir,draft),text+'\n他转身。')
  assert.ok(checkBook(dir).problems.some(p=>p.includes('停笔原文')))
  const path=join(dir,'章节/0001.md')
  writeFileSync(path,read(path).replace('船票','纸条'))
  assert.ok(checkBook(dir).problems.some(p=>p.includes('无法回查')))
})

test('拒绝越界的当前草稿路径',t=>{
  const dir=sandbox(t)
  draftBook(dir)
  const file=join(dir,'交接.md')
  writeFileSync(file,read(file).replace(/^当前草稿 = .+$/m,'当前草稿 = ../别的书/001.md'))
  assert.throws(()=>checkBook(dir),/当前草稿/)
})

function trackedBook(t){
  const dir=sandbox(t)
  draftBook(dir)
  const put=(name,text)=>writeFileSync(join(dir,name+'.md'),text)
  const get=name=>read(join(dir,name+'.md'))
  put('状态','!K1 船票已递出【0001｜他递出船票。】')
  put('伏笔','!F1 三章前禁揭船名【作者指定】')
  put('交接',get('交接').replace(/^原稿 .+$/m,'写他登船。')
    .replace('## 定稿事实','## 定稿事实\n【#K1】【#F1】\n【#K1】'))
  return {dir,put,get}
}

test('事实编号需唯一、可回查，草稿、未确认设定及未授权推断不混入定稿',t=>{
  const {dir,put}=trackedBook(t)
  for(const [text,pattern] of [
    ['没有船票。',/缺少依据/],
    ['!B1 没有船票。不是作者指定。',/须在正式档案/],
    ['!B1 已取回【#K1】',/不可嵌套/],
    ['已取回【#K1】',/新事实/],
    ['【#K2】',/找不到事实/],
    ['!K1 已取回【作者指定】',/重复定义/],
    ['!B1 已取回【作者指定】 !K1 已递出【作者指定】',/每行只能定义/],
    ['# 计划\n!K2 已取回【作者指定】',/须在正式档案/],
    ['已递出【0001|他递出船票。】',/引文格式/],
    ['已递出【0001｜递出了船票】',/无法回查/],
    ['已递出【0001｜。】',/无法回查/],
    ['他停步【0002｜他停在缆桩旁。】',/未定稿章节/],
    ['递出【0001｜ 】',/无法回查/]
  ]){
    put('时间线',text)
    assert.match(checkBook(dir).problems.join('\n'),pattern,text)
    assert.throws(()=>buildContext(dir),pattern)
    assert.throws(()=>lockBook(dir),pattern)
  }
  assert.ok(!readdirSync(dir).includes('事实锁.md'))
})

test('审读进度、停笔原文与交接草稿隔离，检索截止章只认十进制整数',t=>{
  const {dir,get,put}=trackedBook(t)
  const handoff=get('交接')
  put('交接',handoff.replace(/^已审读至 .+$/m,''))
  assert.throws(()=>checkBook(dir),/已审读至/)
  put('交接',handoff.replace('已审读至 = 0000','已审读至 = 9999'))
  assert.match(checkBook(dir).problems.join(),/已审读至/)
  put('交接',handoff.replace('## 定稿事实','## 定稿事实\n【0002｜他停在缆桩旁。】'))
  assert.throws(()=>buildContext(dir),/未定稿章节/)
  put('交接',handoff+'\n## 停笔原文\n他挥了两下手。')
  assert.throws(()=>buildContext(dir),/停笔原文/)
  put('交接',handoff.replace('他挥了两下手。','。'))
  assert.throws(()=>buildContext(dir),/停笔原文/)
  put('交接',handoff)
  for(const n of ['0x1','1e0','1.0',''])assert.throws(()=>findEvidence(dir,'船票',n),/十进制/)
  assert.equal(findEvidence(dir,'船票','0001').length,1)
})

test('锁仅包含定稿和编号事实，检查只读，增量锁定不覆盖旧事实，修订留痕',t=>{
  const {dir,get,put}=trackedBook(t)
  assert.match(lockBook(dir),/新增 3/)
  const v1=get('事实锁')
  assert.match(v1,/章0001 /)
  assert.doesNotMatch(v1,/章0002|船票/)
  put('草稿/0002-v02',get('草稿/0002-v02').replace('隔水','夜航'))
  assert.match(lockBook(dir),/未变/)
  put('设定','!W1 不可逆流【作者指定】')
  assert.match(lockBook(dir),/新增 1/)
  const v2=get('事实锁')
  put('状态',get('状态').replace('已递出','未递出'))
  assert.match(checkBook(dir).problems.join(),/!K1 已变更/)
  assert.throws(()=>lockBook(dir),/拒绝覆盖/)
  assert.throws(()=>lockBook(dir,'  '),/拒绝覆盖/)
  assert.throws(()=>buildContext(dir),/已变更/)
  assert.equal(get('事实锁'),v2)
  put('状态',get('状态').replace('未递出','已交出'))
  assert.match(lockBook(dir,'作者确认改写措辞'),/修订 1/)
  const backups=readdirSync(dir).filter(name=>name.endsWith('.bak'))
  assert.equal(backups.length,1)
  assert.equal(read(join(dir,backups[0])),v2)
  assert.match(get('事实锁'),/作者确认改写措辞/)
  assert.deepEqual(checkBook(dir).problems,[])
  put('设定','')
  assert.throws(()=>buildContext(dir),/!W1 已移除/)
})

test('保留相同引文仍能检出定稿被改、事实锁损坏，忽略换行格式差异',t=>{
  const {dir,get,put}=trackedBook(t)
  lockBook(dir)
  const chapter=get('章节/0001')
  put('章节/0001',chapter.replaceAll('\n','\r\n'))
  put('事实锁',get('事实锁').replaceAll('\n','\r\n'))
  assert.deepEqual(checkBook(dir).problems,[])
  put('章节/0001',chapter.replace('风停','北风'))
  assert.throws(()=>buildContext(dir),/章0001 已变更/)
  assert.throws(()=>findEvidence(dir,'船票'),/章0001 已变更/)
  assert.deepEqual(findEvidence(dir,'船票',0),[])
  put('事实锁',get('事实锁').replace('章0001','章0002'))
  assert.throws(()=>lockBook(dir,'不可覆盖坏锁'),/事实锁不完整/)
})

test('自适应预算计入标签、换行和停笔，引用只展开一次，不截断必需内容',t=>{
  const {dir,put,get}=trackedBook(t)
  const initial=buildContext(dir)
  const before=get('交接')
  const mandatory=initial.estimatedTokens
  assert.equal(mandatory,Buffer.byteLength(initial.text))
  assert.equal(initial.text.match(/船票已递出/g).length,1)
  assert.equal(initial.text.match(/三章前禁揭船名/g).length,1)
  assert.match(initial.text,/草稿增量\[0002\] 他停在缆桩旁。/)
  assert.ok(initial.text.endsWith('停笔原文\n他挥了两下手。'))
  assert.ok(initial.duplicates>=1)
  put('时间线','船票已递出。【0001｜他递出船票。】\n船票接收人尚未明确【0001｜他递出船票。】')
  const exact=buildContext(dir,{window:mandatory+600,used:100,reserve:500})
  assert.equal(exact.budget,mandatory)
  assert.equal(exact.text,initial.text)
  assert.ok(exact.omitted>0)
  assert.throws(()=>buildContext(dir,{tokens:mandatory-1}),/至少需要/)
  assert.throws(()=>buildContext(dir,{window:800,reserve:800}),/可用预算 0/)
  for(const opts of [{tokens:-1},{window:9.1},{used:99},{tokens:NaN}])
    assert.throws(()=>buildContext(dir,opts),/预算|window/)
  const more=buildContext(dir,{tokens:mandatory+200,window:10000})
  assert.match(more.text,/接收人尚未明确/)
  assert.equal(more.text.match(/船票已递出/g).length,1)
  assert.equal(more.estimatedTokens,Buffer.byteLength(more.text))
  assert.equal(get('交接'),before)
})

test('场景词按别名选取相关档案，隔离计划、待核、旧稿和未激活别名',t=>{
  const {dir,put}=trackedBook(t)
  put('设定','# 词表\n别名@0001 周澄 = 小澄\n别名@0002 周澄 = 失踪者\n# 计划\n未来登岛【作者指定】')
  put('草稿/0002-v01','弃稿词未确认')
  put('待核','小澄的身世尚待确认')
  put('状态','!K1 船票已递出【0001｜他递出船票。】\n!Z2 周澄不能游泳【作者指定】\n外祖父住在对岸【作者指定】')
  const result=buildContext(dir,{query:'小澄'})
  assert.match(result.text,/周澄不能游泳/)
  assert.doesNotMatch(result.text,/外祖父|弃稿词|身世|登岛|失踪者/)
  assert.doesNotMatch(buildContext(dir,{query:'失踪者'}).text,/周澄不能游泳/)
  assert.doesNotMatch(buildContext(dir).text,/弃稿词|身世|登岛|失踪者/)
})

test('交接补充的禁揭信息保留，计划、小标题下的待核及大纲别称不当成事实',t=>{
  const {dir,get,put}=trackedBook(t)
  put('交接',get('交接').replace('## 草稿增量',
    '### 待核\n船票可能是伪造的。\n## 本幕禁揭\n不可提船主去向。\n## 草稿增量'))
  put('设定','# 大纲\n别名 船票 = 鬼符\n未发生的事件【作者指定】')
  const {text}=buildContext(dir)
  assert.match(text,/不可提船主去向/)
  assert.doesNotMatch(text,/伪造|未发生/)
  assert.deepEqual(findEvidence(dir,'鬼符'),[])
})

test('场景命中定稿原文时补缺，已被档案引用的段落不重复注入',t=>{
  const {dir,get,put}=trackedBook(t)
  put('章节/0001',get('章节/0001')+'\n船舱里放着罗盘。')
  put('设定','同义词 罗盘 = 指北针')
  const out=buildContext(dir,{query:'指北针 船票'})
  assert.match(out.text,/原文节选\[0001 L3 同义词\] 船舱里放着罗盘。/)
  assert.doesNotMatch(out.text,/他递出船票。/)
  assert.equal(out.estimatedTokens,Buffer.byteLength(out.text))
})

test('推进定稿后可追加锁，只回查早期章节时不读后续变更',t=>{
  const {dir,get,put}=trackedBook(t)
  lockBook(dir)
  put('章节/0002',get('草稿/0002-v02'))
  put('交接',get('交接').replace('已定稿至 = 0001','已定稿至 = 0002')
    .replace('草稿/0002-v02.md','无').replace('【0002｜他停在缆桩旁。】',''))
  assert.match(lockBook(dir),/新增 1 项/)
  put('章节/0002',get('章节/0002').replace('缆桩','铁锚'))
  assert.equal(findEvidence(dir,'船票',1).length,1)
  assert.throws(()=>findEvidence(dir,'铁锚'),/章0002 已变更/)
  assert.throws(()=>buildContext(dir),/章0002 已变更/)
})
