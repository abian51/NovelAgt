import test from 'node:test'
import assert from 'node:assert/strict'
import {extract, audit} from '../../工具/lib/rules.mjs'

const facts = (...chapters) => chapters.flatMap((text,i) => extract({number:i+1,text}))
function scan(...chapters) {
  const findings = audit(facts(...chapters))
  for (const f of findings) {
    assert.ok(chapters[f.chapter-1].includes(f.quote))
    assert.ok(chapters[f.relatedChapter-1].includes(f.relatedQuote))
    assert.ok(f.chapter > f.relatedChapter)
  }
  return findings
}
const codes = (...chapters) => scan(...chapters).map(f => f.code)

test('同句省略宾语时，口令前后使用两处直接证据', () => {
  const before = '口令刚刚随机生成，连江临都不知道。'
  const after = '江临确知信里的临时口令是春草。'
  const result = scan('清晨。','陆安拆开黑色的密信。'+before,'过了一天。',
    '江临与陆安没有通信，任何人都未把口令透露给他。'+after+'他不曾猜过。')
  assert.deepEqual(result.map(f => [f.code,f.relatedChapter,f.relatedQuote,f.chapter,f.quote]),
    [['knowledge-gap',2,before,4,after]])
  assert.match(result[0].title,/江临.*口令/)
  assert.deepEqual(scan(before,'陆安把临时口令告诉了江临。',after),[])
  assert.deepEqual(scan(before,'江临从纸条上读到口令。',after),[])
  assert.deepEqual(scan('暗号刚刚选定，连魏宁都不知道。','魏宁确知暗号是云雀。').map(f => f.code),['knowledge-gap'])
})

test('不知、独知及对指定对象保密，按人物和主题分别追踪', () => {
  for (const first of ['孟澄从来不知道暗号。','孟澄对暗号一无所知。','孟澄并不知晓暗号。',
    '只有苏行舟知道暗号。','暗号只有苏行舟一人知晓。','苏行舟是唯一知道暗号的人。',
    '苏行舟向孟澄隐瞒了暗号。','暗号一直对孟澄保密。']) {
    assert.deepEqual(codes(first,'孟澄准确地说出暗号。'),['knowledge-gap'],first)
  }
  assert.deepEqual(scan('只有苏行舟知道北门暗号。','苏行舟确知北门暗号是雨。孟澄知道南门暗号。'),[])
  assert.deepEqual(scan('孟澄知道父亲是画师。','孟澄不知道父亲是凶手。'),[])
  assert.deepEqual(codes('孟澄不知道暗号。孟澄不知道口令。','孟澄知道口令。孟澄知道暗号。'),
    ['knowledge-gap','knowledge-gap'])
})

test('新获知和转述可解释知识来源，只解除实际接收人的限制', () => {
  const before = '只有林青知道暗号。'
  const after = '孟澄确知暗号是落叶。'
  for (const middle of ['林青把暗号告诉了孟澄。','林青将暗号转述给孟澄。','林青向孟澄透露了暗号。',
    '林青告诉孟澄暗号是落叶。','林青告诉孟澄，暗号是落叶。','孟澄读完密信，才知道暗号。','孟澄得知了暗号。','孟澄从来信中获悉暗号。','孟澄被林青告知暗号。',
    '孟澄听林青转述了暗号。','孟澄偷听到了暗号。','孟澄从林青那里知道了暗号。']) {
    const [learned] = facts(middle)
    assert.equal(learned?.subject,'孟澄',middle)
    assert.equal(learned.field,'暗号',middle)
    assert.ok(learned.source,middle)
    assert.deepEqual(scan(before,middle,after),[],middle)
  }
  for (const middle of ['林青没有把暗号告诉孟澄。','林青从未告诉孟澄暗号。','林青告诉安然暗号。','林青告诉孟澄口令。'])
    assert.deepEqual(codes(before,middle,after),['knowledge-gap'],middle)
  const rejected = facts(before,'林青把暗号告诉孟澄。',after)
  rejected[1].status = 'rejected'
  assert.deepEqual(audit(rejected).map(i => i.code),['knowledge-gap'])
})

test('遗忘可解释当前不知。否认曾经获知时仍能回查原学习事件', () => {
  const start = '冯唐得知故人还活着。'
  const forgot = '冯唐忘记了故人还活着。'
  assert.deepEqual(scan(start,forgot,'冯唐不知道故人还活着。'),[])
  assert.deepEqual(scan(start,forgot,'冯唐想起故人还活着。','冯唐知道故人还活着。'),[])
  assert.deepEqual(codes(start,forgot,'冯唐确知故人还活着。'),['knowledge-gap'])
  for (const denial of ['冯唐从未听说过故人还活着。','冯唐从未获知过故人还活着。','冯唐否认曾经得知故人还活着。']) {
    const findings = scan(start,forgot,denial)
    assert.deepEqual(findings.map(f => [f.code,f.relatedQuote]),[['knowledge-regression',start]],denial)
  }
})

test('独自、亲手和连续状语不混入人名', () => {
  const list = facts('钟岑独自抵达雾港。陆安亲手把怀表交给了桑芷。钟岑独自一人走进暗室。陆安又亲手销毁了密信。')
  assert.deepEqual(list.map(f => f.kind === 'item' ? f.field : f.subject),['钟岑','陆安','桑芷','钟岑','陆安'])
  assert.deepEqual(codes('钟岑死亡。','钟岑独自走进书房。'),['after-death'])
})

test('按人物及左右部位核对明确的行动限制，不把普通伤痛算成不能动', () => {
  const injury='沈澄的右手完全无法活动。'
  const action='沈澄用右手握住刀柄。'
  assert.deepEqual(codes(injury,action),['limb-use'])
  assert.deepEqual(codes('沈澄失去了右手。',action),['limb-use'])
  assert.deepEqual(codes('沈澄右手不能动。',action),['limb-use'])
  assert.deepEqual(codes(injury,'沈澄用左手握住刀柄。陆青用右手握住刀柄。'),[])
  assert.deepEqual(codes(injury,'沈澄的右手恢复了知觉。',action),[])
  assert.deepEqual(codes('沈澄右手疼痛。',action),[])
  assert.deepEqual(codes(injury,'回忆中，'+action),[])
})

test('只有明确唯一的物品才跨人追踪，转交后双向处理', () => {
  const start = '闻远把唯一的一枚铜印交给了白芷。'
  const invalid = '许安拿出铜印。'
  assert.deepEqual(scan(start,invalid).map(f => [f.code,f.relatedQuote,f.quote]),[['item-unique',start,invalid]])
  assert.deepEqual(codes(start,invalid,'白芷拿出铜印。'),['item-unique'])
  assert.deepEqual(codes(start,'闻远独自拿出铜印。'),['item-unavailable'])
  assert.deepEqual(scan(start,'白芷将铜印递给许安。',invalid,'许安把那枚铜印还给闻远。','闻远掏出铜印。'),[])
  assert.deepEqual(scan(start,'闻远从白芷手里接过了那枚铜印。','闻远拿出铜印。'),[])
  assert.deepEqual(scan('闻远保管着一枚铜印。','许安拿出铜印。'),[])
  assert.deepEqual(codes('铜印只有一枚。闻远保管着铜印。',invalid),['item-unique'])
  assert.deepEqual(codes('唯一的铜印在闻远手里。',invalid),['item-unique'])
  assert.deepEqual(codes('闻远亲手销毁了唯一的铜印。',invalid),['item-unique'])
})

test('遗失、毁坏、归还和修复按原文顺序核对', () => {
  const lost = '许安把那把铜钥匙弄丢了。'
  const open = '许安用铜钥匙打开了房门。'
  assert.deepEqual(codes(lost,open),['item-unavailable'])
  assert.deepEqual(scan(lost,'许安捡回了铜钥匙。',open),[])
  assert.deepEqual(scan('许安亲手毁掉了铜钥匙。','许安修好了铜钥匙。',open),[])
  assert.deepEqual(scan(lost,'许安使用另一把铜钥匙。'),[])
})

test('回忆、传闻、假设、谎言以及多句对话不改写状态或提供获知途径', () => {
  const before = '林青不知道暗号。林青遗失了罗盘。'
  const after = '林青知道暗号。林青拿出罗盘。'
  for (const prefix of ['有人回忆，','据传，','传闻中，','假如，','船长撒谎说，','有人声称，']) {
    assert.deepEqual(scan(before,prefix+'林青拿出罗盘。'+prefix+'林青知道暗号。'),[])
  }
  assert.deepEqual(scan(before,'船长撒谎说：“他来了。林青知道暗号。林青拿出罗盘。”'),[])
  assert.deepEqual(facts('在岸边，听说林青知道暗号。林青听见了风声。林青看到一盏灯。'),[])
  assert.deepEqual(codes(before,'船长谎称，林青得知暗号。假如林青取回罗盘。',after),
    ['knowledge-gap','item-unavailable'])
  assert.deepEqual(codes(before,'“没事。别找了。”'+after),['knowledge-gap','item-unavailable'])
})

test('完整时间前缀不并入姓名',()=>{
  assert.deepEqual(codes('当天夜里王云阵亡。','王云走进院子。'),['after-death'])
})
