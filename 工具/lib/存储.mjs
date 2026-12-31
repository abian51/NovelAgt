import { DatabaseSync } from 'node:sqlite'
import { constants, copyFileSync, lstatSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { initSearch } from './检索.mjs'

export const defaultDb=fileURLToPath(new URL('../../书架/NovelAgt.sqlite',import.meta.url))
const application=0x4e564147 // NVAG
const schema=`
  CREATE TABLE books(
    id INTEGER PRIMARY KEY,
    title TEXT NOT NULL UNIQUE,
    revision INTEGER NOT NULL DEFAULT 1,
    last INTEGER NOT NULL DEFAULT 0 CHECK(last BETWEEN 0 AND 10000),
    reviewed INTEGER NOT NULL DEFAULT 0 CHECK(reviewed BETWEEN 0 AND 10000),
    active_version INTEGER,
    tail TEXT NOT NULL DEFAULT ''
  ) STRICT;
  CREATE TABLE library(
    singleton INTEGER PRIMARY KEY CHECK(singleton=1),
    current_id INTEGER REFERENCES books(id)
  ) STRICT;
  INSERT INTO library VALUES (1,NULL);

  CREATE TABLE layers(
    book_id INTEGER NOT NULL REFERENCES books,
    name TEXT NOT NULL,
    kind TEXT NOT NULL CHECK(kind IN ('设定','状态','时间线','伏笔','待核','交接')),
    priority INTEGER NOT NULL CHECK(priority BETWEEN 0 AND 100),
    parent TEXT,
    PRIMARY KEY(book_id,name),
    FOREIGN KEY(book_id,parent) REFERENCES layers(book_id,name)
  ) STRICT;
  CREATE TABLE entries(
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    book_id INTEGER NOT NULL,
    layer TEXT NOT NULL,
    heading TEXT NOT NULL DEFAULT '',
    body TEXT NOT NULL,
    fact_key TEXT,
    at_chapter INTEGER,
    UNIQUE(book_id,fact_key),
    UNIQUE(book_id,id),
    FOREIGN KEY(book_id,layer) REFERENCES layers(book_id,name)
  ) STRICT;
  CREATE INDEX entries_layer ON entries(book_id,layer,heading);
  CREATE TABLE evidence(
    book_id INTEGER NOT NULL,
    entry_id INTEGER NOT NULL,
    ordinal INTEGER NOT NULL,
    chapter INTEGER NOT NULL,
    quote TEXT NOT NULL,
    PRIMARY KEY(book_id,entry_id,ordinal),
    FOREIGN KEY(book_id,entry_id) REFERENCES entries(book_id,id) ON DELETE CASCADE
  ) STRICT;
  CREATE INDEX by_chapter ON evidence(book_id,chapter);
  CREATE TABLE originals(
    book_id INTEGER NOT NULL REFERENCES books,
    number INTEGER NOT NULL CHECK(number BETWEEN 1 AND 10000),
    title TEXT NOT NULL,
    text TEXT NOT NULL,
    PRIMARY KEY(book_id,number)
  ) STRICT;
  CREATE TABLE chapters(
    book_id INTEGER NOT NULL REFERENCES books,
    number INTEGER NOT NULL CHECK(number BETWEEN 1 AND 10000),
    title TEXT NOT NULL,
    text TEXT NOT NULL,
    digest TEXT,
    PRIMARY KEY(book_id,number)
  ) STRICT;
  -- 工具外改稿使索引失效。
  CREATE TRIGGER invalidate_text AFTER UPDATE OF text ON chapters BEGIN
    UPDATE chapters SET digest=NULL WHERE book_id=NEW.book_id AND number=NEW.number;
  END;
  CREATE TABLE drafts(
    book_id INTEGER NOT NULL REFERENCES books,
    number INTEGER NOT NULL CHECK(number BETWEEN 1 AND 10000),
    version INTEGER NOT NULL CHECK(version>0),
    text TEXT NOT NULL,
    PRIMARY KEY(book_id,number,version)
  ) STRICT;
  CREATE TABLE revisions(
    book_id INTEGER NOT NULL REFERENCES books,
    revision INTEGER NOT NULL,
    number INTEGER NOT NULL,
    title TEXT NOT NULL,
    text TEXT NOT NULL,
    reason TEXT NOT NULL,
    PRIMARY KEY(book_id,revision)
  ) STRICT;
  CREATE TABLE snapshots(
    book_id INTEGER NOT NULL REFERENCES books,
    revision INTEGER NOT NULL,
    source TEXT NOT NULL,
    reason TEXT,
    PRIMARY KEY(book_id,revision)
  ) STRICT;
  CREATE TABLE attachments(
    book_id INTEGER NOT NULL REFERENCES books,
    path TEXT NOT NULL,
    text TEXT NOT NULL,
    PRIMARY KEY(book_id,path)
  ) STRICT;
  PRAGMA application_id=${application};
  PRAGMA user_version=1;
`

// 选书、版本检查与写入共用事务。
export function transaction(db,action,write=true){
  db.exec(write?'BEGIN IMMEDIATE':'BEGIN')
  try{
    const result=action()
    db.exec('COMMIT')
    return result
  }catch(error){
    if(db.isTransaction)db.exec('ROLLBACK')
    throw error
  }
}

export function openLibrary(filename=defaultDb,{create=true,readOnly=false}={}){
  const memory=filename===':memory:'
  if(!memory){
    filename=resolve(filename)
    const stat=lstatSync(filename,{throwIfNoEntry:false})
    if(stat&&!stat.isFile())throw Error('书库必须是普通文件。')
    if(!stat&&(!create||readOnly))throw Error('未找到书库，请先运行 init、new、import 或 migrate。')
    if(!stat)mkdirSync(dirname(filename),{recursive:true})
    if(!lstatSync(dirname(filename)).isDirectory())throw Error('书库目录不能是链接。')
  }
  const db=new DatabaseSync(filename,{readOnly})
  try{
    db.exec('PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000;')
    const verify=()=>{
      const id=db.prepare('PRAGMA application_id').get().application_id
      const version=db.prepare('PRAGMA user_version').get().user_version
      if(id===application&&version===1)return true
      if(!id&&!version&&!db.prepare('SELECT 1 FROM sqlite_schema LIMIT 1').get())return false
      throw Error('不是 NovelAgt 书库或版本不受支持，拒绝读写。')
    }
    if(!verify()){
      if(!create||readOnly)throw Error('书库未初始化。')
      transaction(db,()=>{
        if(verify())return
        db.exec(schema)
        initSearch(db)
      })
    }
    return db
  }catch(error){db.close();throw error}
}

export function backupLibrary(db,destination){
  const target=resolve(destination)
  if(lstatSync(target,{throwIfNoEntry:false}))throw Error('备份目标已存在，请换用新文件名。')
  const dir=mkdtempSync(join(dirname(target),'.novel-backup-'))
  const copy=join(dir,'copy.sqlite')
  try{
    db.prepare('VACUUM INTO ?').run(copy)
    const check=openLibrary(copy,{readOnly:true})
    try{
      if(check.prepare('PRAGMA integrity_check').get().integrity_check!=='ok'||
        check.prepare('PRAGMA foreign_key_check').get())throw Error('备份完整性检查失败。')
    }finally{check.close()}
    copyFileSync(copy,target,constants.COPYFILE_EXCL)
    return target
  }finally{rmSync(dir,{recursive:true,force:true})}
}
