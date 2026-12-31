// 只在有原句可回查时报告。计算用的文字可以整理，引用始终保留原样。
const digits = '[0-9零〇一二两三四五六七八九十百]{1,6}'
function integer(text) {
  const raw = text.replace(/[零〇一二两三四五六七八九]/g, c =>
    '零一二三四五六七八九'.indexOf(c === '两' ? '二' : c === '〇' ? '零' : c))
  if (/^\d+$/.test(text) || /^\d$/.test(raw)) return Number(raw)
  const m = /^(?:([1-9])百)?(?:([1-9]?)十|0)?([1-9])?$/.exec(raw)
  if (!m || (m[1] && m[3] && raw.length === 3)) return NaN
  return Number(m[1] || 0)*100 + (raw.includes('十') ? Number(m[2] || 1)*10 : 0) + Number(m[3] || 0)
}

function issue(code, title, detail, start, end, steps) {
  const evidence = [...new Set(steps)].filter(step => step !== start && step !== end)
  return {code,title,detail,...end,relatedChapter:start.chapter,relatedQuote:start.quote,evidence}
}

// 只配对明示的起讫地。班次、里程本身不能推出行程下限。
const route = /^(?:从|由|自)?([\p{Script=Han}A-Za-z]{1,12}?)(?:到|至|开往|前往)([\p{Script=Han}A-Za-z]{1,12}?)(?=相距|之间|全程|航程|路程|车程|船程|的|乘|搭|坐|步行|开车|最快|至少|最少|需|要|耗时|用时|得|[，,]|$)/u
const duration = new RegExp('(?:全程|航程|车程|船程|最快|至少|最少|耗时|用时|需时|需要|需|要|不得少于|不少于)(?:最少|至少|最快|也|都|得|要|为|是|需|用|花|耗时|用时|花费){0,6}' +
  '(?:(' + digits + ')(?:个)?(半)?小时(?:(' + digits + ')分钟?|半)?|半个?小时|(' + digits + ')分钟)')
const clock = new RegExp('(凌晨|早晨|清晨|早上|上午|中午|下午|傍晚|晚上|深夜|早|晚)?(' + digits +
  ')(?:[点时](?:整|钟|(半|一刻|三刻)|(' + digits + ')分)?|[:：]([0-9]{2}))','g')
const departure = /(?:在|从|由|自)([\p{Script=Han}A-Za-z]{1,12}?)(?=乘|搭|坐|登|上|骑|开|驾|启程|动身|出发|步行|起航|启航|发车|起飞)|(?:驶出|离开)([\p{Script=Han}A-Za-z]{1,12})/u
const arrival = /(?:抵达|到达|驶抵|赶到|飞抵|到)了?([\p{Script=Han}A-Za-z]{1,12})(?=[，,]|$)/u
const mode = /[快游]艇|[渡客]轮|(?:[渡客轮货快]|高速)?船|直升机|飞机|高铁|[动火列快客班汽开]车|巴士|骑马|步行/
const newDay = /次日|翌日|隔日|隔天|明日|明天|第二[天日]|次晨|翌晨|天亮后|[天日夜]后|月.{1,3}[日号]|\d{4}[-/]\d/
const change = /[改转另][乘搭坐]|换|另[一条艘辆]|转车|抄近路|改道|加速|提速/
const approximate = /通常|一般|平常|往常|正常|大约|差不多|左右|预计|大概|最多|至多|以内|不超过|不到|不必|不需|不用|缩短/

function minutes(m) {
  let hour = integer(m[2])
  const minute = m[3] ? {一刻:15,半:30,三刻:45}[m[3]] : integer(m[4] || m[5] || '0')
  if (hour < 12 && /下午|晚|深夜/.test(m[1])) hour += 12
  if (hour === 12 && m[1] === '凌晨') hour = 0
  return hour < 24 && minute < 60 ? hour*60 + minute : NaN
}

function travel(routes, issues) {
  let pending, trip
  return (line, ref) => {
    const endpoints = route.exec(line.replace(/^.{1,8}?(?:从|由)/, '从'))
    const pair = endpoints ? {from:endpoints[1], to:endpoints[2], ref, line} : pending
    pending = undefined
    if (pair && !approximate.test(pair.line + line)) {
      const m = duration.exec(line)
      if (m && (endpoints || /^(全程|航程|车程|船程)/.test(line))) {
        const min = m[1] ? integer(m[1])*60 + (m[2] || m[0].endsWith('半') ? 30 : integer(m[3] || '0'))
          : m[4] ? integer(m[4]) : 30
        if (!routes.has(pair.from)) routes.set(pair.from,new Map())
        routes.get(pair.from).set(pair.to,{...pair,min,time:ref,mode:mode.exec(pair.line + line)?.[0]})
      } else if (endpoints) pending = pair
    }

    // 登车和抵达只允许在同章同句或相邻两句。遇到换日、换乘或另一人就断开。
    const last = trip, times = [...line.matchAll(clock)]
    if (newDay.test(line)) trip = undefined
    if (change.test(line) || approximate.test(line) || times.length && newDay.test(line.slice(times[0].index))) {
      trip = undefined
      return
    }
    for (const [i,t] of times.entries()) {
      const body = line.slice(t.index + t[0].length,times[i+1]?.index).replace(/^[，,]/,'')
      if (/没|未|不|无法|才能|将会/.test(body)) {
        trip = undefined
        continue
      }
      const before = line.slice(0,t.index).split(/[，,]/).at(-1)
      const who = /^[\p{Script=Han}]{1,4}$/u.test(before) ? before
        : /^([\p{Script=Han}]{1,4}?)(?=从|在|乘|由|搭|坐|抵达|到达|离开|赶到|就到|已经)/u.exec(body)?.[1]
      const start = departure.exec(body)
      if (start && /出发|启程|动身|登|上车|上船|起航|启航|发车|起飞|离开|驶出|乘|搭|坐/.test(body)) {
        const from = start[1] || start[2]
        trip = routes.has(from) ? {from,ref,who,at:minutes(t),vehicle:mode.exec(body)?.[0]} : undefined
        continue
      }
      if (!trip) continue
      const {from,ref:depart,who:person,at,vehicle} = trip
      trip = undefined
      const to = arrival.exec(body)?.[1], rule = routes.get(from).get(to)
      const elapsed = minutes(t) - at
      if (!rule || !(elapsed >= 0 && elapsed < rule.min)) continue
      if (/[从由]/.test(body) && !body.includes(from)) continue
      if (person && who && person !== who && (!/^[他她]$/.test(who) || /^[他她]$/.test(person))) continue
      const vehicles = [rule.mode,vehicle,mode.exec(body)?.[0]].filter(Boolean).map(v => v === '渡轮' ? '渡船' : v)
      if (rule.mode && vehicles.length < 2) continue
      if (new Set(vehicles.filter(v => v !== '船')).size > 1 || vehicles.includes('船') && vehicles.some(v => !/船|轮|艇/.test(v))) continue
      issues.push(issue('travel-time',from+'到'+to+' 行程过短',
        '前文全程需 '+rule.min+' 分钟，出发到抵达仅 '+elapsed+' 分钟。请核对日期、班次和交通方式。',
        rule.ref,ref,[rule.time,depart]))
    }
    if (trip === last) trip = undefined
  }
}

// 只有清点才能建立余额。增减与移交只更新已经明确的同名物品、量词和持有人。
const amount = new RegExp('(' + digits + ')([支枚把瓶盒颗粒袋箱罐块根发张包桶套件条卷管本片只个])([\\p{Script=Han}]{1,16}?)(?=并排|整齐|安静地|躺在|摆在|放在|交给|转交给|送给|递给|分给|还给|$)','u')
const stock = /(?:一共|总共|总计|如今|现在|现|仍然|仍|尚|还|仅仅|只|仅|又|共|原本|原来|原)?(?:剩下|剩|余下|余|有|存放着|放着|摆着|装着|存着|备有|携带|带着|库存|总共|一共|共)了?$/
const storage = /(?:[库仓柜箱包袋盒匣囊房架舱站室]|营地|地窖)$/
const debit = /(?:用[掉去完了]|消耗|耗掉|使用|发射|射出|打[出掉]|花[掉去了]|丢失|[交送]出|[取拿][走出]|[喝吃][掉了])了?$/
const credit = /(?:补[充进上入足齐了]|添了|新增|[送运带拿]来|收到|购入|买[来到了]|得到|捡到|入库|领到)了?$/
const replenish = /补[充货给上足齐]|进货|[运送带拿]来|入库|添了|采购|买[来到]|领到|收到了/
const transfer = /(?:交给|转交给|送给|递给|分给|还给)了?([\p{Script=Han}]{1,8})$/u
const owner = s => s.replace(/(?:又|已|已经|刚|还|刚刚|随后|再|总共|一共)$/,'')
  .replace(/(?:手里|手中|身上|怀里|随身|里面|里|内|中|上)$/,'').replace(/的$/,'')

function inventory(accounts, issues, clause, ref) {
  if (/并非|[没未]|不曾|并不|无需|只要|需要|至少|大约|大概|左右|最多|不足|超过|约有|多于|少于/.test(clause)) return
  const m = amount.exec(clause)
  // 补货未给出确切数量或计量单位不同，不能继续用旧余额推算。
  if (!m) {
    if (replenish.test(clause)) accounts.clear()
    return
  }
  const [,raw,unit,item] = m, count = integer(raw)
  if (!Number.isInteger(count) || /^[多余半]/.test(item)) return
  const prefix = clause.slice(0,m.index), suffix = clause.slice(m.index+m[0].length)
  const recipients = transfer.exec(suffix) || transfer.exec(prefix)
  const action = recipients || debit.exec(prefix) || credit.exec(prefix)
  const stated = stock.exec(prefix) || /(?:里面|里|内|中|上)$/.exec(prefix)
  if (!action && !stated) return
  if (accounts.has(item) && accounts.get(item).unit !== unit) accounts.delete(item)
  const group = accounts.get(item)?.group || new Map()
  let name = owner(action ? prefix.replace(action[0],'').replace(/(?:把|将)(?:手中的|手里的|身上的)?$/,'').replace(/^.*(?:从|自|往|向)/,'')
    : prefix.slice(0,stated.index))
  if (!name && !recipients && group.size === 1) name = group.keys().next().value
  const addition = credit.test(prefix)
  if (action && !recipients && !group.has(name) && group.size === 1 && !storage.test(name) && !/从|自|往|向/.test(prefix)) {
    const place = group.keys().next().value
    if (storage.test(place) && (ref.quote.includes(place) || /送来|运来|补充|补入|补了|补上/.test(prefix))) name = place
  }
  if (addition && !group.has(name) && !storage.test(name)) accounts.delete(item)
  const anonymous = !name || name.length > 14 || /别处|另外|另一|其他|其它|别的|[.、~至到约几数]|^([他她我你]们?|大家|众人)$/.test(name)
  function update(holder, delta) {
    const prior = group.get(holder)
    if (!prior) return
    const expected = prior.balance
    // 离开本句后少了几件也可能是省略了使用经过，不单凭减少提出疑点。
    const mismatch = count > expected || count < expected && prior.steps.at(-1) === ref
    if (action ? expected + delta < 0 : mismatch) {
      issues.push(issue('inventory-balance',holder+'的'+item+' 数量不符',
        '按前文清点和已写明的收支应有 '+expected+unit+'，此处'+(action?'支出':'写有')+count+unit+'。请核对补给、消耗和移交。',
        prior.ref,ref,prior.steps))
      group.delete(holder)
    } else if (action) {
      prior.balance += delta
      prior.steps.push(ref)
    }
  }
  if (!anonymous) update(name,action ? (addition ? count : -count) : 0)
  if (recipients) update(owner(recipients[1]),count)
  if (!action && !anonymous) {
    group.set(name,{balance:count,ref,steps:[]})
    accounts.set(item,{unit,group})
  }
}

const uncertain = /[?？“”「」『』"‘’]|回忆|回想起|记忆中|倒叙|闪回|往事|当年|昔日|梦[里中见]|假如|假设|要是|如果|倘若|仿佛|以为|据说|据传|传闻|传言|谣言|可能|也许|听说|声称|谎称|转述|计划|打算|准备|(?:年|日|天|月|小时)(?:以|之)?前/
const quotes = {'“':'”','「':'」','『':'』','‘':'’','"':'"'}

export function auditLogistics(chapters) {
  const issues = [], accounts = new Map(), routes = new Map()
  for (const {number:chapter,title='',text=''} of [...chapters].sort((a,b)=>a.number-b.number)) {
    if (/回忆篇|倒叙|梦境篇|闪回|^回忆$/.test(title)) continue
    let inspect = travel(routes,issues), closing
    // 明标回忆或转述的段落按行略过，引号内跨句的内容持续略过至闭引号。
    for (const [raw] of text.matchAll(/[ \t　]*(?:回忆|闪回|倒叙|转述|传闻|假设)[：:][^\r\n]*|[^。！？!?；;\r\n]+[。！？!?；;]?/g)) {
      const quote = raw.trim()
      const dialogue = closing
      for (const [c] of quote.matchAll(/[“”「」『』"‘’]/g)) closing = closing === c ? undefined : closing || quotes[c]
      if (dialogue || !quote || quote.length > 500 || uncertain.test(quote)) {
        inspect = travel(routes,issues)
        continue
      }
      const ref = {chapter,quote}
      const line = quote.replace(/\s+/g,'').replace(/[。！!；;]$/,'')
      inspect(line,ref)
      for (const clause of line.split(/[，,]/)) inventory(accounts,issues,clause,ref)
    }
  }
  return issues
}
