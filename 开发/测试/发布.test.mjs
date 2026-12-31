import test from 'node:test'
import assert from 'node:assert/strict'
import { tmpdir } from 'node:os'
import { dirname, join, relative, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { mkdtempSync, mkdirSync, rmSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { publicFiles, exportProject } from '../发布.mjs'

const write=(dir,name,text)=>{
  const path=join(dir,name)
  mkdirSync(dirname(path),{recursive:true})
  writeFileSync(path,text)
}
function project(t){
  const dir=mkdtempSync(join(tmpdir(),'NovelAgt 发布测试-'))
  t.after(()=>rmSync(dir,{recursive:true,force:true}))
  const manifest=publicFiles()
  for(const [name,text] of manifest)write(dir,name,text)
  return {dir,manifest}
}

test('导出只含公开文件，保留隐藏入口，不带任何私稿、密钥、历史和旧导出',t=>{
  const {dir,manifest}=project(t)
  for(const name of ['当前作品.md','原稿.txt','备忘.md','书架/旧作/交接.md','书架/旧作/草稿/0001-v01.md',
    '书架/NovelAgt.sqlite','旧稿.db-wal','备份.sqlite3','工具/草稿.mjs','模板/旧角色.md','备份.zip','.env','.env.local','.git/config','.vscode/settings.json',
    '.agents/private.md','导出/上次/README.md'])write(dir,name,'PRIVATE-CANARY')
  const copy=exportProject(dir)
  assert.notEqual(exportProject(dir),copy)
  const names=readdirSync(copy,{recursive:true,withFileTypes:true}).filter(f=>f.isFile())
    .map(f=>relative(copy,join(f.parentPath,f.name)).replaceAll('\\','/'))
  assert.deepEqual(names.sort(),[...manifest.keys()].sort())
  for(const name of names)assert.equal(readFileSync(join(copy,name),'utf8'),manifest.get(name))
  assert.ok(names.includes('.github/workflows/test.yml')&&names.includes('.agents/skills/novel-agt/SKILL.md'))
  assert.deepEqual(readdirSync(join(copy,'书架')),['.gitignore'])
  assert.deepEqual(publicFiles(copy),manifest)
})

test('从独立副本导入、校验和检索，首次运行不依赖当前作品文件或上级项目',async t=>{
  const {dir}=project(t)
  const copy=exportProject(dir)
  const {openLibrary}=await import(pathToFileURL(join(copy,'工具/lib/存储.mjs')))
  const {checkBook}=await import(pathToFileURL(join(copy,'工具/lib/审查.mjs')))
  const {createBook,applyChanges,findEvidence}=await import(pathToFileURL(join(copy,'工具/lib/书库.mjs')))
  const db=openLibrary()
  try{
    createBook(db,'初潮',{chapters:[{number:1,title:'启航',text:'第一章 启航\n船上挂着罗盘。'}]})
    assert.equal(checkBook(db,'初潮').last,0)
    applyChanges(db,'初潮',{confirm:1,notes:[{layer:'设定',body:'同义词 罗盘 = 指南针'}]})
    assert.deepEqual(checkBook(db,'初潮').problems,[])
    assert.equal(findEvidence(db,'初潮','指南针')[0].chapter,1)
  }finally{db.close()}
  assert.deepEqual(readdirSync(join(copy,'书架')).sort(),['.gitignore','NovelAgt.sqlite'])
})

test('发布清单拒绝越界、私稿和缺件，敏感值不回显',t=>{
  const {dir,manifest}=project(t)
  const rules=manifest.get('.gitignore')
  for(const line of ['!/../笔记.md','!/当前作品.md','!/书架/私稿.md','!/.env.local','!/工具/*.mjs']){
    write(dir,'.gitignore',rules+'\n'+line)
    assert.throws(()=>exportProject(dir),/普通相对路径|私人文件/)
  }
  write(dir,'.gitignore',rules)
  const key='sk-'+'x'.repeat(30)
  write(dir,'README.md',key)
  assert.throws(()=>exportProject(dir),e=>/README\.md/.test(e.message)&&!e.message.includes(key))
  write(dir,'README.md',manifest.get('README.md'))
  rmSync(join(dir,'工具/lib/存储.mjs'))
  assert.throws(()=>exportProject(dir),/缺失/)
})

test('拒绝清单意外加入其他目录下的数据库、备份、日志和历史模板',t=>{
  const {dir,manifest}=project(t)
  for(const name of ['备份.sqlite','本机.DB','数据.sqlite3-shm','书库.sqlite-wal','个人.db-journal','备份.sqlite.bak','模板/设定.md']){
    write(dir,name,'PRIVATE-CANARY')
    write(dir,'.gitignore',manifest.get('.gitignore')+'\n!/'+name)
    assert.throws(()=>exportProject(dir),/私人文件/)
  }
})

test('公开 Markdown 的本地链接在副本中存在',()=>{
  const files=publicFiles()
  for(const [name,text] of files){
    if(!name.endsWith('.md'))continue
    for(const [,target] of text.matchAll(/\]\(([^)#]+)(?:#[^)]*)?\)/g)){
      if(/^https?:/.test(target))continue
      const link=relative(resolve('.'),resolve(dirname(name),target)).replaceAll('\\','/')
      const exists=target.endsWith('/')?[...files.keys()].some(path=>path.startsWith(link+'/')):files.has(link)
      assert.ok(exists,name+' → '+target)
    }
  }
})
