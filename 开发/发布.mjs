// Read only explicitly listed files. This command never reads the parent
// repository, walks the bookshelf, writes to Git or contacts a remote.
import { lstatSync, readFileSync, mkdirSync, mkdtempSync, writeFileSync, rmSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root=fileURLToPath(new URL('../',import.meta.url))
const sensitive=[
  /-----BEGIN (?:[A-Z0-9 ]+ )?PRIVATE KEY-----/,
  /\b(?:gh[pousr]_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{40,}|sk-[A-Za-z0-9_-]{20,}|AIza[\w-]{35})/,
  /\b(?:api[_-]?key|access[_-]?token|password)\s*['"]?\s*[:=]\s*['"]?[A-Za-z0-9_./+-]{12,}/i,
  /(?:[a-z]:[\\/]Users[\\/]|\/(?:home|Users)\/)[^\\/\s]+[\\/]/i
]

function readPublic(dir,name){
  let path=dir
  const parts=name.split('/')
  for(const [index,part] of parts.entries()){
    if(!/^[\p{L}\d_.-]+$/u.test(part)||['.','..','.git'].includes(part.toLowerCase()))
      throw Error('发布清单只接受普通相对路径。')
    path=join(path,part)
    const stat=lstatSync(path,{throwIfNoEntry:false})
    if(!stat||(index+1===parts.length?!stat.isFile():!stat.isDirectory()))
      throw Error('发布文件缺失或含链接：'+name)
  }
  const text=new TextDecoder('utf-8',{fatal:true}).decode(readFileSync(path)).replace(/\r\n/g,'\n')
  if(sensitive.some(re=>re.test(text)))throw Error('疑似密钥或本机用户路径，请检查 '+name)
  return text
}

export function publicFiles(dir=root){
  const rules=readPublic(dir,'.gitignore').split('\n').filter(s=>s&&!s.startsWith('#'))
  if(rules.shift()!=='*')throw Error('发布清单必须先忽略全部文件。')
  const files=new Map()
  for(const rule of rules){
    if(!rule.startsWith('!/'))throw Error('请按 !/相对路径 列出发布文件。')
    const name=rule.slice(2)
    if(name.endsWith('/'))continue
    if(/^(?:当前作品\.md|模板\/|导出\/|书架\/(?!\.gitignore$))|\.(?:sqlite\d*|db)(?:$|[.-])|(?:^|\/)\.env(?:\.|$)/i.test(name))
      throw Error('发布清单包含私人文件。')
    files.set(name,readPublic(dir,name))
  }
  for(const name of ['.gitignore','README.md','AGENTS.md','SOUL.md','package.json','书架/.gitignore',
    '工具/novel.mjs','开发/发布.mjs','工具/说明.md','工具/lib/书库.mjs','工具/lib/存储.mjs','工具/lib/检索.mjs','工具/lib/迁移.mjs']){
    if(!files.has(name))throw Error('发布清单缺少 '+name)
  }
  return files
}

export function exportProject(dir=root){
  const files=publicFiles(dir)
  const parent=join(dir,'导出')
  if(!lstatSync(parent,{throwIfNoEntry:false}))mkdirSync(parent)
  if(!lstatSync(parent).isDirectory())throw Error('导出路径必须是普通目录。')
  const output=mkdtempSync(join(parent,'NovelAgt-'))
  try{
    for(const [name,text] of files){
      const file=join(output,name)
      mkdirSync(dirname(file),{recursive:true})
      writeFileSync(file,text,{flag:'wx'})
    }
  }catch(error){
    rmSync(output,{recursive:true,force:true})
    throw error
  }
  return output
}

if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  try{
    const output=exportProject()
    console.log('已生成独立副本，请复核后再上传。')
    console.log(output)
  }catch(error){console.error(error.message);process.exitCode=1}
}
