import test from 'node:test'
import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import { initSearch, indexChapter, indexedSearch, createSearch } from '../../工具/lib/检索.mjs'

function database(t){
  const db=new DatabaseSync(':memory:')
  t.after(()=>db.close())
  db.exec(`CREATE TABLE chapters(
    book_id INTEGER NOT NULL, number INTEGER NOT NULL, text TEXT NOT NULL,
    PRIMARY KEY(book_id,number)
  ) STRICT`)
  initSearch(db)
  return db
}

function index(db,id,...texts){
  const chapters=texts.map((text,i)=>({number:i+1,title:'第'+(i+1)+'章',text}))
  const insert=db.prepare('INSERT INTO chapters(book_id,number,text) VALUES(?,?,?)')
  for(const chapter of chapters){
    insert.run(id,chapter.number,chapter.text)
    indexChapter(db,id,chapter)
  }
  return chapters
}

test('按书、定稿章隔离原文和明确别称，歧义及同义词与原检索一致',t=>{
  const db=database(t)
  const chapters=index(db,1,
    '方凛开门。\n纪澄拾到玉璧。\n姜蓉走来。',
    '方凛（小名阿凛）出海。\n姜蓉又名花花。\n据说方凛又名青龙。\n~~~\n方凛又名玄武。\n~~~',
    '柳絮又名花花。\n阿澄住在西城。\n玉璧已碎。')
  index(db,2,'叶北又名阿凛。\n纪澄从未见过玉璧。\n秘印只在另一本。')
  initSearch(db)
  const settings='别名@0003 纪澄 = 阿澄、阿照\n同义词@0002 玉璧 = 白环\n# 计划\n别名 纪澄 = 雷生'
  for(let end=0;end<=chapters.length;end++){
    const search=indexedSearch(db,1,end,settings)
    const expected=createSearch(chapters.slice(0,end),settings)
    assert.deepEqual(search.warnings,expected.warnings)
    for(const name of ['阿凛','青龙','玄武','花花','阿澄','纪澄的身世','白环','雷生','秘印']){
      assert.deepEqual(search.expand(name),expected.expand(name),name)
      assert.deepEqual(search.find(name),expected.find(name),name)
      assert.equal(search.ambiguous(name),expected.ambiguous(name),name)
      for(const when of [1,2,3])assert.equal(search.actor(name,when),expected.actor(name,when),name)
    }
  }
  assert.equal(indexedSearch(db,2).actor('阿凛'),'叶北')
  assert.equal(indexedSearch(db,1).actor('阿凛'),'方凛')
  assert.throws(()=>indexedSearch(db,1,4),/范围/)
  assert.throws(()=>indexedSearch(db,1,-1),/范围/)
})

test('单字、双字、复合词和片段匹配均核对原文，跨块保留行号和原始字符',t=>{
  const db=database(t)
  const chapters=index(db,1,
    '甲乙。\n丙丁。\n船上挂着一个罗盘。\n南城门前有两辆车。\n藏青色衣衫搭在床边。',
    '𠮷陆行走。\r\n\rJoanne\u2028ＡＮＮ。\u2029Ann 陆\n'+'ﬃ'.repeat(1050)+'叶岚回头。\n\n甲乙骑马去找丙丁。\n赵_7\n“江临” OR *\n_',
    '阿宁留在城门。\n阿宁回头。\n她听说了赤狐的传言。\n阿宁说……')
  const settings='别名 叶岚 = ANNE\n别名 陆行 = 阿宁\n同义词 罗盘 = 指南针\n同义词 藏青色 = 深蓝\n同义词 衣衫 = 衣服'
  const search=indexedSearch(db,1,undefined,settings),expected=createSearch(chapters,settings)
  for(const q of ['陆','𠮷','𠮷陆','𠮷陆行','阿宁','ANNE','Ann','赵_7','_','“江临” OR *',
    '指南针','城门的南边','赤色的狐','深蓝的衣服','甲乙丙丁','甲乙 丙丁','叶岚回头','江南武林','的……']){
    for(const limit of [1,10])assert.deepEqual(search.find(q,limit),expected.find(q,limit),q)
  }
  assert.equal(search.find('甲乙丙丁')[0].via,'部分')
  assert.equal(search.find('甲乙丙丁')[0].line,8)
  assert.equal(search.find('甲乙丙丁').length,1)
  assert.equal(search.find('Ann')[0].text,'ＡＮＮ。')
  assert.throws(()=>search.find(''),/简短/)
  assert.throws(()=>search.find('陆',0),/条数/)
})

test('按原词优先、章号倒序、行号正序截断，跨组命中的原文块不重复',t=>{
  const db=database(t)
  const filler='山'.repeat(1024)+'\n'
  index(db,1,'姜宁停下。\n阿宁回头。','阿宁早已离开。\n'+filler+'阿宁进城。\n姜宁回头。','阿宁出门。')
  const search=indexedSearch(db,1,3,'别名 姜宁 = 阿宁')
  const ranked=[[2,4],[1,1],[3,1],[2,1],[2,3],[1,2]]
  for(const limit of [1,2,3,4,5,6,10]){
    assert.deepEqual(search.find('姜宁',limit).map(hit=>[hit.chapter,hit.line]),ranked.slice(0,limit))
  }
})

test('索引不保存原文副本，仅读取本书命中章节并按定稿原文复核',t=>{
  const db=database(t)
  index(db,1,'无关的开场。','姜宁取走罗盘。\n'+'风'.repeat(1024)+'\n姜宁放下罗盘。','余波。')
  index(db,2,'姜宁出海。','姜宁拿走另一部书的罗盘。')
  assert.ok(!db.prepare('PRAGMA table_info(search_lines)').all().some(col=>col.name==='raw'))
  // Simulate stale FTS postings. A stale hit must never supply its own quote.
  db.prepare('UPDATE chapters SET text=? WHERE book_id=1 AND number=2')
    .run('姜宁归还罗盘。\n'+'风'.repeat(1024)+'\n船上空无一人。')
  const reads=[]
  db.function('observe',(book,number,text)=>{reads.push([book,number]);return text})
  db.exec(`CREATE TEMP VIEW chapters AS
    SELECT book_id,number,observe(book_id,number,text) AS text FROM main.chapters`)
  const search=indexedSearch(db,1)
  assert.deepEqual(search.find('罗盘').map(h=>h.text),['姜宁归还罗盘。'])
  assert.deepEqual(reads,[[1,2]])
})

test('替换正文定位和别名原子执行，可嵌套上层定稿事务',t=>{
  const db=database(t)
  index(db,1,'门主归来。\n'.repeat(250)+'李青又名小青。','第二章不变。')
  index(db,2,'谢明又名小青。')
  const next={number:1,text:'杨玥又名阿月。'}
  const update=()=>{
    db.prepare('UPDATE chapters SET text=? WHERE book_id=1 AND number=1').run(next.text)
    indexChapter(db,1,next)
  }
  function original(){
    const search=indexedSearch(db,1)
    assert.equal(search.actor('小青'),'李青')
    assert.equal(search.find('门主',100).length,100)
    assert.deepEqual(search.find('阿月'),[])
  }
  db.exec(`BEGIN;
    CREATE TEMP TRIGGER fail_alias BEFORE INSERT ON search_aliases
    BEGIN SELECT RAISE(ABORT,'模拟定稿中断'); END;`)
  assert.throws(()=>indexChapter(db,1,next),/模拟定稿中断/)
  original()
  db.exec('DROP TRIGGER fail_alias')
  update()
  assert.equal(indexedSearch(db,1).actor('阿月'),'杨玥')
  db.exec('ROLLBACK')
  original()
  update()
  update()
  const search=indexedSearch(db,1)
  assert.deepEqual(search.find('门主'),[])
  assert.deepEqual(search.expand('小青'),['小青'])
  assert.equal(search.find('阿月').length,1)
  assert.equal(search.find('不变')[0].chapter,2)
  assert.equal(indexedSearch(db,2).actor('小青'),'谢明')
})
