import test from 'node:test'
import assert from 'node:assert/strict'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { mkdtempSync, rmSync, readFileSync, writeFileSync } from 'node:fs'
import { importBook, buildContext, buildRecap, lockBook, checkBook, revisionImpact } from './旧版样本.mjs'

const story=[
  '阿宁丢失了铜匙。墙上留着三道划痕。',
  '陆安读到口令春草。他掩好门。',
  '姜宁取回了铜匙。钟响了。',
  '陆安告诉姜宁口令是春草。旧信沉入水底。',
  '三道划痕是姐姐报平安的信号。天亮了。'
]
function sample(t,n=3,paragraphs=story){
  const root=mkdtempSync(join(tmpdir(),'novel-continuity-'))
  t.after(()=>rmSync(root,{recursive:true,force:true}))
  const dir=join(root,'潮声'),source=dir+'.txt'
  const put=(name,s)=>writeFileSync(join(dir,name+'.md'),s)
  const get=name=>readFileSync(join(dir,name+'.md'),'utf8')
  writeFileSync(source,paragraphs.map((s,i)=>'第'+(i+1)+'章\n'+s+'\n').join(''))
  importBook(source,dir)
  const num=String(n).padStart(4,'0')
  put('交接',get('交接').replaceAll(' = 0000',' = '+num).replace(/^原稿 .+$/m,'接写下一幕。')+
    '\n'+paragraphs[n-1].split('。').at(-2)+'。')
  put('设定','别名 姜宁 = 阿宁\n别名 陆安 = 阿安')
  return {dir,put,get}
}

const states='!K1 铜匙已丢失【0001｜阿宁丢失了铜匙。】\n!K2 更新@K1 铜匙已取回【0003｜姜宁取回了铜匙。】'
const secret='!S1 知情@陆安 口令是春草【0002｜陆安读到口令春草。】'
const seed='!F1 揭晓@0005-0006 划痕的含义【0001｜墙上留着三道划痕。】'

test('同一事实先丢后得，当前只用新状态，历史按章回顾；拦截过期交接、分支与逆序',t=>{
  const {dir,get,put}=sample(t)
  put('状态',states)
  const current=buildContext(dir,{query:'铜匙'}).text
  assert.match(current,/铜匙已取回/)
  assert.doesNotMatch(current,/铜匙已丢失|更新@/)
  put('时间线','旧事【#K1】【0001｜阿宁丢失了铜匙。】')
  const pastTerm=buildContext(dir,{query:'丢失'}).text
  assert.match(pastTerm,/铜匙已取回/)
  assert.doesNotMatch(pastTerm,/旧事|丢失|!K1|原文节选/)
  const before=buildRecap(dir,{through:2}).text
  assert.match(before,/铜匙已丢失/)
  assert.doesNotMatch(before,/取回|接写下一幕|钟响/)
  assert.doesNotMatch(buildRecap(dir,{from:3}).text,/丢失/)
  const base=get('交接')
  put('交接',base.replace('## 定稿事实','## 定稿事实\n【#K1】'))
  assert.throws(()=>buildContext(dir),/已过时.*!K2/)
  put('交接',base)
  put('状态',states+'\n!K3 更新@K1 另一次取回【0003｜姜宁取回了铜匙。】')
  assert.throws(()=>lockBook(dir),/多个后继/)
  put('状态',states.replace('!K1 ','!K1 更新@K2 '))
  assert.throws(()=>buildContext(dir),/晚于前一状态/)
})

test('限知视角只展开可知编号，不混入原文检索，获知后按新名单开放',t=>{
  const {dir,get,put}=sample(t,4)
  put('状态',secret+'\n'+states)
  const handoff=get('交接').replace('## 定稿事实','## 定稿事实\n【#K2】【#S1】')
  put('交接',handoff)
  const unknown=buildContext(dir,{pov:'阿宁',query:'口令'}).text
  assert.match(unknown,/视角未知 !S1/)
  assert.match(unknown,/铜匙已取回/)
  assert.doesNotMatch(unknown,/春草|原文节选|未知 !K2/)
  assert.match(buildContext(dir,{pov:'阿安'}).text,/口令是春草/)
  put('交接',handoff.replace('#S1','#S2'))
  put('状态',get('状态')+'\n!S2 更新@S1 知情@陆安、姜宁 口令是春草【0004｜陆安告诉姜宁口令是春草。】')
  assert.match(buildContext(dir,{pov:'阿宁'}).text,/口令是春草/)
  assert.doesNotMatch(buildRecap(dir,{pov:'姜宁',through:3}).text,/春草/)
  assert.match(buildRecap(dir,{pov:'姜宁'}).text,/春草/)
  put('状态',get('状态').replace('知情@陆安、姜宁 ',''))
  assert.throws(()=>buildContext(dir),/重新列出知情人/)
})

test('回顾截至章限制别名生效点，未来章节与草稿材料不能进入回顾',t=>{
  const {dir,get,put}=sample(t)
  put('状态',secret+'\n!T1 北城失火【作者指定】')
  put('设定','别名@0003 陆安 = 飞鸟')
  put('草稿/0004-v01','未定稿的风。')
  put('交接',get('交接').replace('当前草稿 = 无','当前草稿 = 草稿/0004-v01.md').replace('钟响了。','未定稿的风。'))
  assert.doesNotMatch(buildRecap(dir,{pov:'飞鸟',through:2}).text,/春草/)
  const {text}=buildRecap(dir,{pov:'飞鸟',through:3})
  assert.match(text,/春草/)
  assert.doesNotMatch(text,/失火|未定稿的风/)
  for(const opts of [{from:0},{from:3,through:2},{through:4},{through:NaN}])
    assert.throws(()=>buildRecap(dir,opts),/定稿范围/)
  assert.throws(()=>buildContext(dir,{pov:'姜宁\n陆安'}),/视角/)
})

test('知情限制覆盖重复引文、回收、限知停笔和歧义名字，错误提示不回显未来原句',t=>{
  const {dir,get,put}=sample(t,5)
  put('状态',secret)
  put('时间线','【0002｜陆安读到口令春草。】')
  put('伏笔',seed.replace('揭晓@','知情@陆安 揭晓@')+
    '\n!R1 回收@F1 是姐姐的信号【0005｜三道划痕是姐姐报平安的信号。】')
  put('交接',get('交接').replace('天亮了。',story[4]))
  const pov='姜宁'
  for(const fn of [buildContext,buildRecap]){
    assert.doesNotMatch(fn(dir,{pov}).text,/春草|姐姐|平安|天亮了/)
    assert.match(fn(dir,{pov:'阿安'}).text,/姐姐/)
  }
  assert.ok(buildContext(dir).text.endsWith(story[4]))
  put('设定',get('设定')+'\n别名 王安 = 阿安')
  assert.throws(()=>buildContext(dir,{pov:'阿安'}),/重名/)
  put('状态',secret.replace('知情@','知情 @'))
  assert.throws(()=>buildContext(dir,{pov}),/空格/)
  put('状态',secret.replace('口令春草。','绝密假引文。'))
  assert.throws(()=>buildRecap(dir,{through:1}),err=>/无法回查/.test(err.message)&&!err.message.includes('绝密'))
})

test('伏笔随着下一章进入禁揭、可回收、到期、逾期或回收状态，计划与事实分离',t=>{
  const {dir,get,put}=sample(t,5)
  put('伏笔',seed)
  const handoff=get('交接')
  const chapter=n=>put('交接',handoff.replaceAll(' = 0005',' = 000'+n)
    .replace('天亮了。',story[n-1].split('。').at(-2)+'。'))
  chapter(3)
  assert.equal(checkBook(dir).threads[0].status,'禁揭')
  assert.match(buildContext(dir,{query:'划痕'}).text,/!F1 禁揭 0005–0006/)
  chapter(4)
  assert.equal(checkBook(dir).threads[0].status,'可回收')
  chapter(5)
  assert.match(buildContext(dir,{query:'无关'}).text,/本章到期/)
  put('伏笔',seed.replace('0005-0006','0005'))
  assert.match(checkBook(dir).warnings.join(),/逾期/)
  const close='!R1 回收@F1 划痕是报平安的信号【0005｜三道划痕是姐姐报平安的信号。】'
  put('伏笔',seed+'\n'+close)
  assert.equal(checkBook(dir).threads[0].status,'已回收')
  assert.doesNotMatch(buildContext(dir).text,/本章到期/)
  assert.doesNotMatch(buildRecap(dir,{through:4}).text,/报平安/)
  put('伏笔',seed.replace('0005-0006','0006')+'\n'+close)
  assert.match(checkBook(dir).warnings.join(),/提前回收/)
  put('伏笔',seed+'\n'+close+'\n'+close.replace('R1','R2'))
  assert.throws(()=>buildContext(dir),/重复回收/)
  put('伏笔',seed.replace('0005-0006','0006-0005'))
  assert.throws(()=>buildContext(dir),/揭晓章号/)
})

test('修订关联跨越状态更新、伏笔回收与交接，引文已经失效时仍可定位且不改文件',t=>{
  const {dir,get,put}=sample(t,5)
  put('状态',states)
  put('伏笔',seed+'\n!R1 回收@F1 平安【0005｜三道划痕是姐姐报平安的信号。】')
  put('交接',get('交接').replace('## 定稿事实','## 定稿事实\n【#K2】'))
  lockBook(dir)
  const original=get('事实锁')
  assert.equal(revisionImpact(dir).lines.length,0)
  assert.equal(revisionImpact(dir,'K1').lines.length,3)
  put('章节/0001',get('章节/0001').replace('铜匙','木牌'))
  const {roots,first,lines}=revisionImpact(dir)
  assert.deepEqual(roots,['章0001'])
  assert.equal(first,1)
  assert.equal(lines.length,5)
  assert.match(lines.join(),/交接第/)
  assert.match(lines.join(),/!R1/)
  assert.equal(get('事实锁'),original)
  assert.throws(()=>revisionImpact(dir,'9999'),/找不到/)
})

test('别名参与审稿，同义词不合并人物；作者有理由的裁决只对当时的证据生效',t=>{
  const {dir,put,get}=sample(t,3,['阿宁丢失了铜匙。','风吹过。','姜宁使用铜匙。'])
  const issue=checkBook(dir).issues.find(i=>i.code==='item-unavailable')
  assert.match(issue.id,/^Q[0-9a-f]{12}$/)
  put('待核','已核 '+issue.id+' 作者确认本段为倒叙')
  assert.equal(checkBook(dir).issues.length,0)
  assert.equal(checkBook(dir).resolved.length,1)
  put('章节/0002',get('章节/0002').replace('风','雨'))
  const changed=checkBook(dir)
  assert.equal(changed.issues.length,1)
  assert.notEqual(changed.issues[0].id,issue.id)
  put('设定','同义词 姜宁 = 阿宁')
  assert.equal(checkBook(dir).issues.length,0)
  put('设定','别名 姜宁 = 阿宁\n别名 姜澄 = 阿宁')
  assert.equal(checkBook(dir).issues.length,0)
})

test('回顾预算按 25 章轮流取材，保持时间顺序，草稿指向偏旧只提醒',t=>{
  const {dir,put,get}=sample(t,51,Array.from({length:51},(_,i)=>'山雨'+i+'。'))
  put('时间线',Array.from({length:51},(_,i)=>'场景'+String(i+1).padStart(2,'0')+
    '【'+String(i+1).padStart(4,'0')+'｜山雨'+i+'。】').join('\n'))
  const result=buildRecap(dir,{window:400,used:100,reserve:225})
  assert.match(result.text,/0025 .*\n0050 .*\n0051 /)
  assert.equal(result.estimatedTokens,Buffer.byteLength(result.text))
  assert.ok(result.estimatedTokens<=75&&result.omitted>0)
  put('草稿/0052-v01','风声。')
  put('草稿/0052-v02','另一版。')
  put('交接',get('交接').replace('当前草稿 = 无','当前草稿 = 草稿/0052-v01.md').replace('山雨50。','风声。'))
  assert.match(checkBook(dir).warnings.join(),/较新草稿/)
  assert.ok(buildContext(dir).text.endsWith('风声。'))
})
