import { description, perspective } from './连续性.mjs'

// 用 UTF-8 字节数保守估算预算。
const size = text => Buffer.byteLength(text,'utf8')
const pad = n => String(n).padStart(4,'0')
const key = s => s.normalize('NFKC').trim().replace(/\s+/g,' ').replace(/。$/,'')
const normalize = s => s.normalize('NFKC').toLowerCase()

function allowance({tokens=2400,window,used=0,reserve=0}){
  if(window===undefined && (used||reserve))throw Error('指定已用量或预留量时需要 --window。')
  for(const n of [tokens,window??0,used,reserve]){
    if(!Number.isSafeInteger(n)||n<0)throw Error('预算参数必须是非负整数。')
  }
  return window===undefined ? tokens : Math.max(0,Math.min(tokens,window-used-reserve))
}

export function assemble(book,search,options={}){
  const {facts,rows,last,reviewed,draft,tail,threads,successors}=book
  const budget=allowance(options)
  const query=(options.query??'').trim()
  const queries=[...new Set(query.split(/[\s，、,]+/).filter(Boolean))]
  if(queries.length>8||query.length>256)throw Error('场景最多 8 个关键词，共 256 字。')
  const expansions=queries.map(q=>[q,search.expand(q)])
  const terms=[...new Set(expansions.flatMap(([,words])=>words))]
  const pov=options.pov
  const canRead=perspective(book,pov,search)
  const related=r=>terms.some(t=>normalize(r.heading+' '+r.body).includes(t))
  const schedule=new Map(threads.map(t=>[t.row.id,t]))
  const seen=new Set(), sources=new Set(), lines=[]
  let cost=0, duplicates=0, omitted=0
  function append(text){
    cost+=size(text)+(lines.length?1:0)
    lines.push(text)
  }
  const identity=book.title?'《'+book.title+'》 #'+book.id+' v'+book.revision+' ':''
  const pending=book.pending?' 待确认 '+book.pending+' 章':''
  append(identity+'定稿 '+pad(last)+' 审读 '+pad(reviewed)+' 草稿 '+draft+pending+(pov?' 视角 '+pov:''))
  const ending=!tail?'':pov?'限知模式省略停笔原文，请另核对稿件末段。':'停笔原文\n'+tail
  const fixed=ending?1+size(ending):0

  // 事实和依赖一起计费，放得下才去重。
  function add(row,required){
    const bundle=new Map()
    const dependencies=row.refs.map(id=>facts.get(id))
    const masked=dependencies.some(dep=>!canRead(dep))
    for(const entry of [...dependencies,row]){
      const {file,heading,id,chaptersUsed,quotes,manual}=entry
      if(entry===row&&masked)continue
      if(!canRead(entry)){
        const hidden=id?'视角未知 !'+id:'视角未知，已省略关联引文'
        if(required&&!seen.has(hidden))bundle.set(hidden,{text:hidden,quotes:[]})
        continue
      }
      const thread=schedule.get(id)
      const claim=description(entry)
      if(pov&&!claim)continue
      const content=claim||[...new Set(quotes)].filter(s=>{
        if(sources.has(s)||tail.includes(s)){duplicates++;return false}
        return true
      }).join(' / ')
      if(!content)continue
      const label=file==='交接'?heading:entry.layerName??file
      const kind=file==='交接'&&heading!=='定稿事实'?heading:'事实'
      const identity=thread?'伏笔 '+id:kind+'\n'+key(content)
      if(seen.has(identity)||bundle.has(identity)){duplicates++;continue}
      const source=[...new Set(chaptersUsed.map(pad))]
      if(manual)source.push('作者')
      const prefix=(thread?.label??(id?'!'+id:label))+(source.length?'['+source.join(',')+']':'')
      bundle.set(identity,{text:prefix+' '+content,quotes})
    }
    const extra=[...bundle.values()].reduce((n,item)=>n+1+size(item.text),0)
    if(!required&&cost+fixed+extra>budget){omitted++;return}
    for(const [identity,item] of bundle){
      seen.add(identity)
      for(const quote of item.quotes)sources.add(quote)
      append(item.text)
    }
  }

  for(const row of rows)if(row.handoff)add(row,true)
  for(const {row,status,close} of threads){
    if(!close&&(status==='本章到期'||related(row)))add(row,true)
  }
  if(cost+fixed>budget)
    throw Error('可用预算 '+budget+'，完整交接至少需要 '+(cost+fixed)+'。请缩短交接或增加预算。')

  const rank={状态:4,伏笔:3,设定:2,时间线:1}
  // 旧状态用于检索，只输出有效后继。
  const retired=new Set()
  for(const id of successors.keys())for(const q of facts.get(id).quotes)retired.add(q)
  const inScope=r=>!options.scope||options.scope.has(r.layerName)
  const candidates=rows.filter(r=>inScope(r)&&r.eligible&&!successors.has(r.id)&&!r.window&&(r.claim||r.quotes.length)
    &&!r.refs.some(id=>successors.has(id))&&(r.id||!r.quotes.some(q=>retired.has(q)))).map((r,index)=>{
    const history=[]
    for(let prev=r;prev?.parent&&!prev.payoff;){
      prev=facts.get(prev.parent)
      history.push(prev.body)
    }
    const text=normalize([r.heading,r.body,...history].join(' '))
    const relevance=terms.filter(t=>text.includes(t)).length
    return {r,index,relevance,chapter:Math.max(0,...r.chaptersUsed)}
  })
  candidates.sort((a,b)=>b.relevance-a.relevance || (b.r.priority??rank[b.r.file])-(a.r.priority??rank[a.r.file])
    || b.chapter-a.chapter || b.index-a.index)
  for(const {row,close,status} of threads)if(!close&&inScope(row)&&(!terms.length||status==='逾期'||status==='可回收'))add(row,false)
  for(const {r,relevance} of candidates){
    if(relevance||!terms.length||/文风|禁区|视角/.test(r.heading))add(r,false)
  }
  // 已有证据时省略重复节选。
  const cited=[...sources,...retired].map(normalize)
  for(const [q,words] of expansions){
    if(pov||options.scope)break
    if(cited.some(quote=>words.some(w=>quote.includes(w))))continue
    for(const hit of search.find(q,3)){
      const excerpt=hit.text.trim()
      if(sources.has(excerpt)||tail.includes(excerpt)||seen.has('原文\n'+excerpt)){duplicates++;continue}
      const text='原文节选['+pad(hit.chapter)+' L'+hit.line+' '+hit.via+'] '+excerpt
      if(cost+fixed+1+size(text)>budget){omitted++;continue}
      append(text)
      seen.add('原文\n'+excerpt)
      break
    }
  }
  if(ending)append(ending)
  return {text:lines.join('\n'),budget,estimatedTokens:cost,duplicates,omitted}
}

// 每 25 章轮流取材，按时间输出。
export function recap(book,search,options={}){
  const {from=1,through=book.last,pov}=options
  const canRead=perspective(book,pov,search,through)
  const budget=allowance(options)
  const header='定稿回顾 '+pad(from)+'–'+pad(through)+(pov?' 视角 '+pov:'')
  if(size(header)>budget)throw Error('可用预算不足以输出回顾。')
  const blocks=new Map(),seen=new Set(),chosen=[]
  let cost=size(header),duplicates=0,omitted=0
  for(const r of book.rows){
    if(options.scope&&!options.scope.has(r.layerName))continue
    if(!r.eligible||r.when<from||r.when>through||!r.content||!canRead(r))continue
    if(r.refs.some(id=>!canRead(book.facts.get(id))||book.facts.get(id).when>through))continue
    const raw=description(r)
    const label=raw.startsWith(pad(r.when)+' ')?raw.slice(pad(r.when).length).trimStart():raw
    const identity=r.when+' '+key(label)
    if(seen.has(identity)){duplicates++;continue}
    seen.add(identity)
    const block=Math.floor((r.when-from)/25)
    if(!blocks.has(block))blocks.set(block,[])
    blocks.get(block).push({chapter:r.when,rank:r.file==='时间线'?2:r.id?1:0,
      text:pad(r.when)+(r.id?' !'+r.id:'')+' '+label})
  }
  const rounds=[]
  for(const group of blocks.values()){
    group.sort((a,b)=>b.rank-a.rank||b.chapter-a.chapter)
    group.forEach((item,index)=>(rounds[index]??=[]).push(item))
  }
  for(const round of rounds){
    for(const item of round.sort((a,b)=>b.chapter-a.chapter)){
      const extra=size(item.text)+1
      if(cost+extra>budget){omitted++;continue}
      cost+=extra
      chosen.push(item)
    }
  }
  chosen.sort((a,b)=>a.chapter-b.chapter)
  const text=[header,...chosen.map(r=>r.text)].join('\n')
  const warnings=[]
  if(!chosen.length)warnings.push(omitted?'预算不足以容纳任何完整条目。':'该范围没有符合条件的带引文档案。')
  return {text,budget,estimatedTokens:cost,duplicates,omitted,warnings}
}
