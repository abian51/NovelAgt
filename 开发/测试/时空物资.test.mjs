import test from 'node:test'
import assert from 'node:assert/strict'
import { auditLogistics } from '../../工具/lib/时空物资.mjs'

function scan(...texts) {
  const issues = auditLogistics(texts.map((text,i)=>({text,number:i+1})))
  for (const {chapter,quote,relatedChapter,relatedQuote,evidence} of issues) {
    assert.ok(quote && texts[chapter-1].includes(quote))
    assert.ok(relatedQuote && texts[relatedChapter-1].includes(relatedQuote))
    for (const ref of evidence) assert.ok(ref.quote && texts[ref.chapter-1].includes(ref.quote))
  }
  return issues
}

test('分开叙述路线与时长，报告保留两端和中间原句',()=>{
  const road = '松津到石桥相距两百里，每天发一班客车。'
  const time = '全程三个半小时。'
  const start = '七点一刻，她在松津登上今天的客车。'
  const end = '九点半，她抵达石桥。'
  const found = scan(road+time,'夜色渐深。',start+'\r\n'+end)
  assert.deepEqual(found.map(f=>[f.code,f.relatedQuote,f.quote]),[['travel-time',road,end]])
  assert.deepEqual(found[0].evidence,[{chapter:1,quote:time},{chapter:3,quote:start}])
  assert.match(found[0].detail,/210.*135/)
})

test('同句出发抵达、数字时钟、中文下限和半点',()=>{
  const found = scan('从青岚到松渡坐火车至少得两个半小时。','15:30，邵云在青岚登上火车，16:45，他到达松渡。')
  assert.deepEqual(found.map(i=>i.code),['travel-time'])
  assert.match(found[0].detail,/150.*75/)
  assert.match(scan('南城到旧寨步行最快也要九十分钟。','两点半，阿柏从南城步行出发。三点整，他抵达旧寨。')[0].detail,/90.*30/)
})

test('耗时足够、跨日、换乘、起讫地或人物不同、尚未抵达均不报',()=>{
  const route = '东港到雾岛，坐渡轮最少要三个小时。'
  const depart = '上午八点，林澈从东港登上渡轮。'
  for (const end of [
    '上午十一点，林澈到达雾岛。','下午一点，林澈到达雾岛。','次日九点，林澈到达雾岛。',
    '九点，林澈改乘快艇抵达雾岛。','九点，林澈乘直升机抵达雾岛。','九点，林澈抵达石岛。',
    '九点，池瑾到达雾岛。','九点，林澈还没抵达雾岛。','据说九点，林澈到达雾岛。'
  ]) assert.deepEqual(scan(route,depart+end),[],end)
  assert.deepEqual(scan(route,'八点，林澈从东港登上渡轮，翌日九点抵达雾岛。'),[])
  assert.deepEqual(scan(route,'六月一日，'+depart+'六月二日，九点抵达雾岛。'),[])
  assert.deepEqual(scan(route,'回忆：那时的航线不同。'+depart+'九点抵达雾岛。'),[])
  assert.equal(scan(route,'六月一日，'+depart+'九点抵达雾岛。').length,1)
  assert.deepEqual(scan(route,'八点，林澈从北港登上渡轮。九点抵达雾岛。'),[])
  assert.deepEqual(scan(route,depart,'九点到达雾岛。'),[])
  assert.deepEqual(scan('东港到雾岛通常需要三个小时。',depart+'九点到达雾岛。'),[])
})

test('库存同地点按量词、收支与中间原句核算，识别超额支出',()=>{
  const draw = '乔禾从药箱中取走两瓶止血粉。', supply = '药箱里又补充了一瓶止血粉。'
  const found = scan('药箱里仅剩五瓶止血粉。',draw,supply,'药箱里六瓶止血粉整齐地摆在一起。')
  assert.deepEqual(found.map(i=>[i.code,i.relatedChapter,i.chapter]),[['inventory-balance',1,4]])
  assert.match(found[0].detail,/4瓶.*6瓶/)
  assert.deepEqual(found[0].evidence,[{chapter:2,quote:draw},{chapter:3,quote:supply}])
  assert.match(scan('江平手中只有12枚银币。','江平花掉了十三枚银币。')[0].detail,/12枚.*13枚/)
})

test('交出方和收受方各自结算，未知初始量不假定为零',()=>{
  const opening = '林遥只剩五枚玉珠。季初手中只有一枚玉珠。'
  const give = '林遥把三枚玉珠交给了季初。'
  assert.deepEqual(scan(opening,give,'林遥手里只剩两枚玉珠。季初手里有四枚玉珠。'),[])
  assert.deepEqual(scan('林遥只剩五枚玉珠。',give,'季初还有六枚玉珠。'),[])
  assert.deepEqual(scan('季初只有一枚玉珠。','她把手中的三枚玉珠交给季初。','季初手中有四枚玉珠。'),[])
  assert.deepEqual(scan(opening,'林遥交给季初三枚玉珠。','林遥还有四枚玉珠。季初还有五枚玉珠。').map(i=>i.title),
    ['林遥的玉珠 数量不符','季初的玉珠 数量不符'])
})

test('异地、补给、计量单位变动、回忆、假设、转述不串账',()=>{
  const start = '南仓只有两袋大米。'
  for (const [middle,end] of [
    ['北仓运来三袋大米。','北仓共有五袋大米。'],
    ['商队送来三袋大米。','南仓共有五袋大米。'],
    ['南仓进货了。','南仓共有八袋大米。'],
    ['补给队运来一箱大米。','南仓共有五袋大米。'],
    ['他从北仓取走三袋大米。','南仓只剩两袋大米。'],
    ['转述：庄内已无余粮。南仓有三袋大米。','南仓仍有两袋大米。'],
    ['他回忆，南仓共有五袋大米。','如果南仓有八袋大米，他就出发。'],
    ['据说南仓有六袋大米。','他谎称：“都到了。南仓有八袋大米。你放心。”']
  ]) assert.deepEqual(scan(start,middle,end),[],middle)
  assert.deepEqual(auditLogistics([{number:1,text:start},{number:2,title:'回忆篇',text:'南仓有五袋大米。'}]),[])
})

test('百万字和超长单句保留前后证据',{timeout:10000},()=>{
  const filler = '街巷深处传来犬吠。'.repeat(120000)+'门'.repeat(1000000)
  assert.equal(scan('行囊里仅剩两块干粮。',filler,'行囊里有四块干粮。').length,1)
})
