const pad=n=>String(n).padStart(4,'0')
const id=/^[A-Za-z][\w-]{0,39}$/
const tag=/^(更新|知情|揭晓|回收)[@＠](\S*)\s*/

export function track(records,last){
  const {facts,rows,problems,warnings}=records
  const successors=new Map(),paid=new Map()
  for(const row of rows){
    row.when=Math.max(0,...row.chaptersUsed)
    row.content=row.claim
    if(!row.eligible){
      if(row.handoff&&/(?:更新|知情|揭晓|回收)\s*[@＠]/.test(row.content))
        problems.push(row.at+' 交接应引用已编号的档案')
      continue
    }
    for(let m;(m=tag.exec(row.content));){
      const [,kind,value]=m
      row.content=row.content.slice(m[0].length)
      if(!row.id||!row.content){problems.push(row.at+' '+kind+' 需要编号和说明');break}
      if(kind==='知情'){
        const names=value.split(/[、,，]/)
        if(row.readers||names.some(n=>!/^[\p{L}\p{N}][\p{L}\p{N}·'_-]{0,39}$/u.test(n)))
          problems.push(row.at+' 知情名单无效')
        row.readers=names
      }else if(kind==='揭晓'){
        const range=/^(\d{4,5})(?:-(\d{4,5}))?$/.exec(value)
        const start=Number(range?.[1]),end=Number(range?.[2]??start)
        if(row.window||!row.when||!start||start<row.when||end<start||end>10000){
          problems.push(row.at+' 需要埋设原文和有效的揭晓章号或范围')
        }else row.window={start,end}
      }else{
        if(row.parent||!id.test(value)||!row.when){
          problems.push(row.at+' '+kind+' 需要一个旧编号和定稿原文')
        }else{
          row.parent=value
          row.payoff=kind==='回收'
        }
      }
    }
    if(/(?:更新|知情|揭晓|回收)\s*[@＠]/.test(row.content))
      problems.push(row.at+' 标记须紧跟编号，@ 两侧不能有空格')
    if(row.parent&&row.window)problems.push(row.at+' 新伏笔请单独建立编号')
  }
  for(const r of facts.values()){
    if(!r.parent)continue
    const base=facts.get(r.parent)
    if(!base){problems.push(r.at+' 找不到前项 !'+r.parent);continue}
    if(r.payoff){
      if(!base.window||r.when<base.when||r.id===r.parent)
        problems.push(r.at+' 回收须指向已埋设的伏笔')
      else if(paid.has(base.id))problems.push(r.at+' 重复回收 !'+base.id)
      else {
        r.readers??=base.readers
        paid.set(base.id,r)
      }
    }else{
      // 后继必须更晚，避免状态环。
      if(base.window||base.payoff||r.when<=base.when)
        problems.push(r.at+' 更新须晚于前一状态，伏笔请用回收')
      else if(successors.has(base.id))problems.push(r.at+' !'+base.id+' 有多个后继状态')
      else if(base.readers&&!r.readers)problems.push(r.at+' 更新知情记录须重新列出知情人')
      else successors.set(base.id,r)
    }
  }
  for(const r of rows){
    if(!r.handoff&&!(r.file==='状态'&&r.eligible))continue
    for(const ref of r.refs){
      if(!successors.has(ref))continue
      let latest=successors.get(ref)
      while(successors.has(latest.id))latest=successors.get(latest.id)
      problems.push(r.at+' !'+ref+' 已过时，当前状态为 !'+latest.id)
    }
  }
  const threads=[]
  for(const r of facts.values()){
    if(!r.window)continue
    const {start,end}=r.window,close=paid.get(r.id)
    const status=close?(close.when<start?'提前回收':close.when>end?'逾期回收':'已回收')
      :last+1<start?'禁揭':last+1>end?'逾期':last+1===end?'本章到期':'可回收'
    const label='!'+r.id+' '+status+' '+pad(start)+(end===start?'':'–'+pad(end))
    if(['提前回收','逾期回收','逾期','本章到期'].includes(status))
      warnings.push(label+(close?'，实际 '+pad(close.when):'，请复核'))
    threads.push({row:r,status,label,close})
  }
  threads.sort((a,b)=>a.row.window.end-b.row.window.end)
  return {successors,threads,paid}
}

// 重复引用不得绕过限知。
export function perspective(book,pov,search,through=book.last){
  if(!pov)return ()=>true
  const actor=name=>search.actor(name).normalize('NFKC').toLowerCase()
  if(search.ambiguous(pov))throw Error('视角人物有重名，请指定无歧义的本名。')
  const hidden=new Set(),quotes=new Set(),claims=new Set()
  for(const r of book.facts.values()){
    if(r.when>through||!r.readers||r.readers.some(n=>!search.ambiguous(n)&&actor(n)===actor(pov)))continue
    hidden.add(r)
    claims.add(r.content)
    for(const q of r.quotes)quotes.add(q)
  }
  return r=>!hidden.has(r)&&(r.readers||!claims.has(r.content)&&!r.quotes.some(q=>quotes.has(q)))
}

export function description(row){
  return (row.readers?'仅'+row.readers.join('、')+'知情 ':'')+
    (row.payoff?'回收 !'+row.parent+' ':'')+row.content
}

// 从变动点反查依赖。
export function impact(book,target){
  const {rows,state,facts,last}=book
  const graph=new Map()
  function link(key,row){
    if(!graph.has(key))graph.set(key,new Set())
    graph.get(key).add(row)
  }
  for(const r of rows){
    for(const n of r.chaptersUsed)link('章'+pad(n),r)
    for(const ref of r.refs)link('!'+ref,r)
    if(r.parent)link('!'+r.parent,r)
    if(r.id)link('!'+r.id,r)
  }
  const roots=state.drift.map(d=>d.split(' ')[0])
  if(target!==undefined){
    const t=String(target).replace(/^!/,'')
    const key=/^\d{1,5}$/.test(t)?'章'+pad(Number(t)):'!'+t
    if(!roots.includes(key)&&!(key.startsWith('章')?Number(t)>0&&Number(t)<=last:facts.has(t)||graph.has(key)))
      throw Error('找不到定稿章节或事实编号。')
    roots.splice(0,roots.length,key)
  }
  const queue=new Set(roots),hits=new Set()
  let first=Infinity
  for(const key of queue){
    if(key.startsWith('章'))first=Math.min(first,Number(key.slice(1)))
    for(const r of graph.get(key)??[]){
      hits.add(r)
      if(r.id)queue.add('!'+r.id)
      if(r.when)first=Math.min(first,r.when)
    }
  }
  const lines=[...hits].map(r=>r.at+(r.id?' !'+r.id:'')+' '+r.body.slice(0,80))
  return {roots,first:Number.isFinite(first)?first:null,lines}
}
