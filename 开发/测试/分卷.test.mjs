import test from 'node:test'
import assert from 'node:assert/strict'
import { splitManuscript, chapterWarnings } from '../../工具/lib/manuscript.mjs'

function check(source, titles) {
  const chapters = splitManuscript(source)
  assert.deepEqual(chapters.map(c=>c.title),titles)
  assert.equal(chapters.map(c=>c.text).join(''),source)
  const warnings = chapterWarnings(chapters)
  // 独立校稿时标题仅取文件首行，可能是书名或卷名。
  const fromFiles = chapters.map(({number,text})=>({number,title:text.trimStart().split(/\r?\n/,1)[0],text}))
  assert.deepEqual(chapterWarnings(fromFiles),warnings)
  return warnings
}

test('混用全角数字、中文数字和章回话时按原稿顺序提示，不补写或改号',()=>{
  const source = '无题的前言。\r\n序章\r\n风起。\n正文 第九章 夜\n番外一 旧事\n【第１１回】信\n## 第十一话 灯 ###\r\n第十章 门\n'
  assert.deepEqual(check(source,['前言','序章','正文 第九章 夜','番外一 旧事','【第１１回】信','第十一话 灯','第十章 门']),[
    '0005 章号跳号（疑似漏章），第11回，预期第10回。',
    '0006 章号重号，第11话，预期第12话。',
    '0007 章号倒序，第10章，预期第12章。'
  ])
})

test('独立卷名、同一行卷章、卷首序和跨卷重编号，重复标同卷仍检查',()=>{
  const source = '# 远山\n作者：某人\n## 第一卷 北\n### 第九章\n风。\n卷１·第十一章 雨\n雪。\n'+
    '卷二 南\n\n第一章 江\n水。\n第２卷：第３章 海\n船。\n第三卷\n序言\n帆。\n第一章 山\n云。\n第四卷第一章 月'
  const titles = ['第九章','卷１·第十一章 雨','第一章 江','第２卷：第３章 海','序言','第一章 山','第四卷第一章 月']
  assert.deepEqual(check(source,titles),[
    '0002 章号跳号（疑似漏章），第11章，预期第10章。',
    '0004 章号跳号（疑似漏章），第3章，预期第2章。'
  ])
})

test('千百位、零、大写、逐位编号和廿，截稿起点不假设为第一章',()=>{
  for (const [digits,n] of [['十',10],['廿一',21],['一〇三',103],['两百零七',207],['壹仟零壹拾叁',1013],['一万零八',10008]]) {
    const titles = ['第'+digits+'章','第'+(n+1)+'章','第'+(n+3)+'章']
    const warnings = check(titles.join('\n'),titles)
    assert.equal(warnings.length,1)
    assert.ok(warnings[0].includes('预期第'+(n+2)+'章'))
  }
})

test('不从正文、示例代码、场景编号中猜章号，也不跨过其他体系推断缺章',()=>{
  const source = '第一章\n第一回合结束\n第七章的时候他已不在。\n[第十章](10.md)\n1. 清单\n~~~\n第99章\n~~~\nChapter 2\nRain.\n[第三章]风\n尾声'
  assert.deepEqual(check(source,['第一章','Chapter 2','[第三章]风','尾声']),[])
  const titles = ['第一章','无号篇','第三章','第十十章','第九章','第十节','第十一节','第三集']
  assert.deepEqual(chapterWarnings(titles.map((title,i)=>({number:i+1,title,text:'他说。\n第九章 样例'}))),[])
})

test('同一章明确分上中下时不报重号，重复下篇仍提示',()=>{
  const titles = ['【卷一】【第一章】（上）','第１章(中)','第一章（下）','第一章（下）','第二章']
  assert.deepEqual(check(titles.join('\r'),titles),['0004 章号重号，第1章，预期第2章。'])
})
