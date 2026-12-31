// 只读旧书。保留稿件和附件的原始换行，只有比对停笔时才统一换行。
import { lstatSync, readFileSync, readdirSync } from 'node:fs'
import { basename, join, parse, resolve, sep } from 'node:path'
import { readRecordLines } from './事实.mjs'

const layers=['设定','状态','时间线','伏笔','待核','交接']
const directories=new Set(['章节','草稿','候选'])
const utf8=new TextDecoder('utf-8',{fatal:true,ignoreBOM:true})
const pad=n=>String(n).padStart(4,'0')
const draftName=/^草稿\/(\d{4,5})-v(\d{2,4})\.md$/

function readFiles(dir){
  // 先逐层检查目录，避免从父目录链接进入另一部书。
  let base=parse(dir).root
  for(const name of dir.slice(base.length).split(sep)){
    base=join(base,name)
    if(!lstatSync(base).isDirectory())throw Error('旧书路径必须是普通目录，不能含链接。')
  }
  const files=new Map()
  function visit(prefix){
    const names=readdirSync(join(dir,prefix)).sort()
    if(!prefix)for(const layer of layers){
      if(!names.includes(layer+'.md'))throw Error('旧书缺少 '+layer+'.md')
    }
    for(const name of names){
      if(!prefix && !directories.has(name) && !/\.(md|txt|bak)$/i.test(name))continue
      if(/[\\:\x00-\x1f]/.test(name))throw Error('旧书附件路径不合法。')
      const path=prefix+name, file=join(dir,path)
      const stat=lstatSync(file)
      if(directories.has(path) || prefix.startsWith('候选/')&&stat.isDirectory()){
        if(!stat.isDirectory())throw Error(path+' 必须是普通目录，不能含链接。')
        visit(path+'/')
        continue
      }
      if(!stat.isFile()||stat.nlink!==1)throw Error(path+' 必须是普通文件，不能含链接。')
      const bytes=readFileSync(file)
      let text
      try{text=utf8.decode(bytes)}
      catch{throw Error(path+' 编码无效，请检查 UTF-8 原文。')}
      if(text.includes('\x00'))throw Error(path+' 包含二进制数据。')
      files.set(path,text)
    }
  }
  visit('')
  return files
}

function progress(source,folder,files){
  const parts=source.replace(/^\uFEFF/,'').split(/^[ \t]*##[ \t]+停笔原文[ \t]*$/m)
  if(parts.length!==2)throw Error('交接的停笔原文标题缺失或重复。')
  const lines=parts[0].split(/\r\n?|\n/).map(line=>line.trim())
  function field(key,format){
    const fields=lines.filter(line=>line.startsWith(key)&&/^\s*[=＝]/.test(line.slice(key.length)))
    const value=fields[0]?.slice(key.length+3).trim()
    if(fields.length!==1||!fields[0].startsWith(key+' = ')||!format.test(value))
      throw Error('交接字段缺失、重复或格式不正确：'+key)
    return value
  }
  const name=/^#[ \t]+《(.+)》[ \t]*$/m.exec(parts[0])?.[1].trim()
  const title=name&&name!=='未命名'?name:basename(folder)
  const last=Number(field('已定稿至',/^\d{4,5}$/))
  const reviewed=Number(field('已审读至',/^\d{4,5}$/))
  if(last>10000||reviewed>10000)throw Error('已定稿至或已审读至超出 10000 章。')
  const draft=field('当前草稿',/^\S+$/)
  let activeDraft=null
  if(draft!=='无'){
    const match=draftName.exec(draft)
    if(!match)throw Error('当前草稿路径不合法。')
    const [,number,version]=match
    if(Number(number)!==last+1)throw Error('当前草稿与定稿章节不连续。')
    if(!files.has(draft))throw Error('当前草稿文件缺失：'+draft)
    activeDraft={number:Number(number),version:Number(version)}
  }
  return {title,last,reviewed,activeDraft,tail:parts[1].trim()}
}

// 旧目录记录的是导入时的标题。仅采用正文中仍存在的标题，不打开目录里的链接。
function chapterTitles(contents){
  const titles=new Map()
  for(const [,id,title] of contents.matchAll(/^- \[(\d{4,5})\]\(章节\/\1\.md\) (.+)$/gm)){
    const number=Number(id)
    titles.set(number,titles.has(number)?'':title.trim())
  }
  return (number,text)=>{
    const title=titles.get(number)
    if(title&&title.length<=180&&text.includes(title)){
      const line=new RegExp('^[ \\t　]*(?:#{1,6}[ \\t]*)?'+RegExp.escape(title)+'(?:[ \\t]+#+)?[ \\t　]*$','m')
      if(line.test(text))return title
    }
    return text.trimStart().split(/\r\n?|\n/,1)[0].slice(0,180).replace(/[\uD800-\uDBFF]$/,'')
  }
}

function manuscripts(files){
  const chapters=[],drafts=[],seen=new Set()
  const getTitle=chapterTitles(files.get('目录.md')??'')
  for(const [path,text] of files){
    if(!/^(?:章节|草稿)\//.test(path)||/\.bak$/i.test(path))continue
    const draft=path.startsWith('草稿/')
    const match=(draft?draftName:/^章节\/(\d{4,5})\.md$/).exec(path)
    const number=Number(match?.[1]),version=Number(match?.[2])
    if(!number||number>10000||draft&&!version)throw Error('章节或草稿编号无效：'+path)
    const id=draft?number+'-v'+version:number
    if(seen.has(id))throw Error('章节或草稿编号重复：'+path)
    seen.add(id)
    if(!text.trim())throw Error('章节或草稿为空：'+path)
    if(draft)drafts.push({number,version,text})
    else chapters.push({number,title:getTitle(number,text),text})
    files.delete(path)
  }
  chapters.sort((a,b)=>a.number-b.number)
  drafts.sort((a,b)=>a.number-b.number||a.version-b.version)
  return {chapters,drafts}
}

function checkProgress({last,reviewed,activeDraft,tail},chapters,drafts){
  for(const [index,c] of chapters.entries()){
    if(c.number!==index+1)throw Error('缺少章节 '+pad(index+1))
  }
  if(last>chapters.length)throw Error('已定稿至超出稿件范围，缺少章节 '+pad(chapters.length+1))
  if(reviewed>Math.max(chapters.length,activeDraft?.number??0))throw Error('已审读至超出连续稿件范围。')
  const latest=activeDraft
    ? drafts.find(d=>d.number===activeDraft.number&&d.version===activeDraft.version)
    : chapters[last-1]
  const lf=s=>s.replace(/\r\n?/g,'\n')
  if(latest ? !/[\p{L}\p{N}]/u.test(tail)||!lf(latest.text.trimEnd()).endsWith(lf(tail)) : tail)
    throw Error('交接的停笔原文与最新稿件末尾不一致。')
}

export function readLegacy(folder){
  const dir=resolve(folder)
  const files=readFiles(dir)
  const docs=Object.fromEntries(layers.map(layer=>[layer,files.get(layer+'.md')]))
  const status=progress(docs.交接,dir,files)
  const {chapters,drafts}=manuscripts(files)
  checkProgress(status,chapters,drafts)
  const notes=[],handoff=[]
  for(const {file,heading,raw,skippedHeading} of readRecordLines(docs)){
    // 扁平化后仍保留父标题的禁用范围，避免将计划下的子节当成已发生事实。
    const scope=skippedHeading&&skippedHeading!==heading ? skippedHeading+' / '+heading : heading
    const item={heading:scope,body:raw.trim()}
    if(file==='交接')handoff.push(item)
    else notes.push({layer:file,...item})
  }
  const locks=[...files.keys()].filter(name=>/^事实锁\.md$/i.test(name))
  if(locks.length>1)throw Error('旧书包含多个同名事实锁。')
  const lockSource=files.get(locks[0])??null
  files.delete(locks[0])
  // 六份档案的完整原件只供回查，保留注释、排版和未解析内容。
  const attachments=Array.from(files,([path,text])=>({path,text}))
  return {...status,chapters,drafts,notes,handoff,lockSource,attachments}
}
