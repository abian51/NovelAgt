import test from 'node:test'
import assert from 'node:assert/strict'
import { createSearch } from '../../工具/lib/检索.mjs'

const book=(...texts)=>texts.map((text,i)=>({number:i+1,text}))

test('书内词表双向查找，原词优先，截止章节控制别名与同义词',()=>{
  const chapters=book('阿澄住在西城。\n纪澄拾到玉璧。','纪澄站在西窗。','纪澄关上了门。')
  const settings='- 别名@0003 纪澄 = 阿澄、阿照\n同义词 玉璧 = 白环、月轮'
  const before=createSearch(chapters.slice(0,2),settings)
  assert.deepEqual(before.expand('阿澄'),['阿澄'])
  assert.deepEqual(before.find('阿照'),[])
  const search=createSearch(chapters,settings)
  assert.deepEqual(search.find('阿澄',2).map(h=>[h.chapter,h.via]),[[1,'原词'],[3,'别名']])
  assert.equal(search.find('阿照').length,4)
  assert.equal(search.find('纪澄').at(-1).term,'阿澄')
  assert.equal(search.find('白环')[0].via,'同义词')
  assert.ok(search.expand('纪澄的身世').includes('阿澄'))
  assert.deepEqual(createSearch(chapters).find('阿照'),[])
})

test('正文只采纳已出现的明确别称，跳过计划、代码、传闻和未确认别名',()=>{
  const chapters=book('江临停步。方凛开门。','方凛（小名阿凛）出海。\n江临又名墨生。\n据说江临又名柳生。\n江临又名陌生？\n~~~\n江临又名莫生。\n~~~')
  const settings='# 计划（未发生）\n别名 江临 = 青龙\n## 后续\n别名 江临 = 雷生\n# 待核\n别名 江临 = 朱雀\n# 正式\n~~~\n别名 江临 = 玄武\n~~~\n别名 江临 = 墨公子'
  const search=createSearch(chapters,settings)
  for(const name of ['阿凛','墨生','墨公子'])assert.ok(search.find(name).some(h=>h.chapter===1),name)
  for(const name of ['青龙','雷生','柳生','玄武','朱雀','陌生','莫生'])assert.deepEqual(search.expand(name),[name])
  assert.deepEqual(createSearch(chapters.slice(0,1)).find('阿凛'),[])
})

test('同名歧义不扩展，不通过共享别名串联角色',()=>{
  const search=createSearch(book('姜蓉走来。\n柳絮停下。\n花花扬手。'),
    '别名 姜蓉 = 花花、小蓉\n别名 柳絮 = 花花、阿柳')
  assert.deepEqual(search.expand('花花'),['花花'])
  assert.deepEqual(search.find('花花').map(x=>x.line),[3])
  assert.deepEqual(search.find('小蓉').map(x=>x.line),[1])
  assert.ok(search.warnings.some(w=>w.includes('花花')))
})

test('全角和英文大小写、独立单字、行号和原文长行定位',()=>{
  const input='Joanne\rAnn 陆\r\nＡＮＮ。\n'+'ﬃ'.repeat(800)+'叶岚回头。'
  const search=createSearch(book(input),'别名 叶岚 = ANNE')
  assert.deepEqual(search.find('Ann').map(h=>h.line),[2,3])
  assert.deepEqual(search.find('陆').map(h=>h.line),[2])
  const hit=search.find('Anne')[0]
  assert.equal(hit.line,4)
  assert.ok(hit.text.length<=240 && hit.text.includes('叶岚') && input.includes(hit.text))
  assert.deepEqual(search.find('叶剪'),[])
  assert.throws(()=>search.find(' '),/简短/)
  assert.throws(()=>search.find('人',-1),/条数/)
})

test('默认不跨题材联想物品、颜色和地点，只按本书词表扩展',()=>{
  const chapters=book('船尾挂着一个罗盘。\n茶楼挂着赤狐的画。\n南城门前有两辆车。\n密钥保存在盐场。')
  const search=createSearch(chapters)
  for(const q of ['指南针','红色的狐','城门的南边','口令','制盐的地方']){
    assert.deepEqual(search.find(q),[],q)
  }
  const local=createSearch(chapters,'同义词 罗盘 = 指南针\n同义词 赤狐 = 赤色的狐\n同义词 南城门 = 城门的南边')
  assert.equal(local.find('指南针')[0].text,'船尾挂着一个罗盘。')
  assert.equal(local.find('指南针')[0].via,'同义词')
  assert.equal(local.find('赤色的狐')[0].line,2)
  assert.equal(local.find('城门的南边')[0].line,3)
  assert.deepEqual(createSearch(chapters,'别名 沈毅 = 指南针').find('指南针'),[])
})

test('本书同义词组合保留限定条件，不单独命中同类物品或同色物件',()=>{
  const search=createSearch(book('铁钥匙插在门上。\n她把铜锁匙还给了我。\n藏青色衣衫搭在床边。\n风吹起了红衣衫。\n藏蓝的船帆。\n白鹤啄着红果。'),
    '同义词 钥匙 = 锁匙\n同义词 深蓝 = 藏青色\n同义词 衣服 = 衣衫\n同义词 赤色 = 红\n同义词 白色 = 白')
  for(const [query,line] of [['铜钥匙',2],['深蓝的衣服',3],['赤色的果',6],['白色的鹤',6]]){
    assert.deepEqual(search.find(query).map(h=>h.line),[line],query)
  }
  assert.deepEqual(search.find('银钥匙'),[])
})
