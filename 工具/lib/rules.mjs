const name = '([\\p{Script=Han}]{2,4}?)'
const manner = '(?:已经|终于|独自(?:一人)?|亲[手自]|当面|突然|当场|仍然|依然|一直|始终|至今|此前|早已|刚刚|后来|现在|根本|竟然|(?:准确|清楚|清晰)地?|[仍尚也又才却已便就还都竟只]){0,3}'
const actor = predicate => new RegExp('^' + name + manner + predicate, 'u')
const life = actor('(死而复生|起死回生|复活|复生|死亡|死去|去世|身亡|阵亡|丧生|遇害|死了)(?:了|于.{1,24})?$')
const age = actor('(?:今年|年仅|年满|刚满)?([0-9一二三四五六七八九十两]{1,3})岁(?:了)?$')
const location = actor('(?:抵达|到达|来到|回到|进入|身处|走进|赶到)了?([\\p{Script=Han}]{2,12})$')
const presence = actor('(?:推开|敲响|走出|站在|走向|坐在|点头|摇头|开口|低声说|说道|问道|答道|笑道|出现了|现身|走了进来)')
// 只认明确的行动限制。
const limb = actor('(?:的)?([左右][手脚臂腿])(?:已|完全|暂时|彻底|终于|已经|重新){0,2}(无法活动|不能动弹|不能动|动弹不得|失去知觉|失去了知觉|被截去|被截断|恢复知觉|恢复了知觉|恢复活动|能动|能活动|痊愈|接回|长出)了?$')
const lostLimb = actor('(?:失去|失掉|装上|接回|重新长出)了?(?:自己的)?([左右][手脚臂腿])$')
const moveLimb = actor('(?:用|伸出|举起|抬起|挥动|抡起|迈出)了?(?:自己的)?([左右][手脚臂腿])(?:紧紧|稳稳|一把)?(?:[握提拎拔挥按推抬抓拿掏写踢踩蹬迈扣捏扭举接拉开敲]|$)')
const named = s => !/^(?:[他她它我你这那有]|大家|众人|没[有人]|无人|任何人|所有人|如果|据说|只见|正在|随着|一名|一个|只有|唯有|除了|活生生)|(?:没有|并非|不[曾再]|亲手|独自|假装|听说|声称|[的在把将从向被让和与未没不又也要才就却说能会])$/u.test(s)
const uncertain = /[?？]|回忆|回想起|记忆中|追忆|往事|当年|昔日|倒叙|闪回|梦[里中见]|假如|如果|假设|要是|倘若|假使|仿佛|以为|猜测|据说|传[闻言]|谣[传言]|可能|也许|据[传称]|听说过吗|(?:^|[，,：:])\s*(?:听说|若|传说)|谎|假[称装]|佯装|装作|声称|骗说|[零一二三四五六七八九十两数几半多\d](?:年|月|天|日|小时)(?:以|之)?前/
const date = /^(?:时间[：:]\s*)?(?:([0-9]{4}|[〇零一二三四五六七八九]{4})\s*年\s*)?([0-9一二三四五六七八九十]{1,2})\s*月\s*([0-9一二三四五六七八九十]{1,3})\s*[日号]/
const iso = /^(\d{4})[-/](\d{1,2})[-/](\d{1,2})(?!\d)/

function number(s) {
  const raw = s.replace(/[零〇一二三四五六七八九两]/g, c => String('零一二三四五六七八九'.indexOf(c === '两' ? '二' : c === '〇' ? '零' : c)))
  if (/^\d+$/.test(raw)) return Number(raw)
  const tens = /^(\d?)十(\d?)$/.exec(raw)
  return tens ? Number(tens[1] || 1) * 10 + Number(tens[2]) : NaN
}

function calendar([, y, m, d]) {
  const year = y ? number(y) : 2000, month = number(m), day = number(d)
  if (month < 1 || month > 12 || day < 1 || day > new Date(Date.UTC(year, month, 0)).getUTCDate()) return
  if (Number.isInteger(month) && Number.isInteger(day))
    return (y ? year + '-' : '') + String(month).padStart(2, '0') + '-' + String(day).padStart(2, '0')
}

const unaware = '(?:(?:从来没(?:有)?|从未|从不|从来不|不曾|并不|不|并未|还未|未曾|没(?:有)?)(?:听说|听过|知道|得知|知晓|知情|获悉|获知|被告知|听到|知)|毫不知情|一无所知|否认(?:自己)?(?:曾经?|已)?(?:得知|听说|获悉|获知|知道|知晓))'
const unawareOf = actor('对(.{1,60}?)(?:仍然|依然|仍|尚|并)?(?:不知情|毫不知情|一无所知)$')
const knows = '(?:确知|知道|知晓|熟知|清楚|记得|说出|报出|念出|写出)'
const learns = '(?:得知|获知|获悉|被告知|听到|偷听到|听见|偷听见|读到|看到|查明|查到|想起|记起|猜中|猜到)'
const acquisition = new RegExp('^'+learns+'$')
const knowledge = actor('(' + unaware + '|忘记|遗忘|忘了|不记得|' + learns + '|' + knows + ')(?:了|过)?(.{0,60})$')
const only = new RegExp('^(.{0,32}?)(?:只有|唯有|仅有)' + name + '(?:一人|一个人|自己)?(?:才)?(?:知道|知晓|清楚)(.{0,60})$', 'u')
const alone = actor('(?:独知|一人(?:知道|知晓)|是唯一(?:知道|知晓))(.{1,60}?)(?:的人)?$')
const via = actor('(?:从|通过|在|经)(.{1,24}?)(' + learns + '|知道|知晓)(?:了|过)?(.{1,60})$')
const retold = actor('(?:被[\\p{Script=Han}]{2,4}?告知|听[\\p{Script=Han}]{2,4}?(?:说|转述))(?:了|过)?(.{1,60})$')
const relay = actor('(?:把|将)(.{1,60}?)(告诉|告知|转告|转述给|透露给|传给|泄露给|瞒着)了?' + name + '$')
const disclose = actor('(?:向|对)' + name + '(透露|泄露|转述|隐瞒|讲述|说出|告知)了?(.{1,60})$')
const tell = actor('(?:在信中|写信|悄悄)?(告诉|告知|转告|转述给)了?' + name + '[：:]?(.{1,60})$')
const told = actor('(?:告诉|转告|告知)了?' + name + '[：:]?$')
const read = actor('(?:拆开|翻开|拿到|收到|读完|看完|读了|打开).{1,20}$')
const discovered = new RegExp('^(?:这才|于是|终于|才|便|就)?('+learns+'|知道|知晓)了?(.{1,60})$')
const information = /口令|暗号|密码|密语|暗语|真相|消息|秘密|下落|行踪|身世|死讯|去向|位置|地址|路线|身份|计划|答案|证据|线索|情报|还活着/
const hidden = new RegExp('^(.{1,32}?)(?:一直|仍然|始终)?(?:瞒着' + name + '|对' + name + '保密)$', 'u')

// 仅合并同一口令的不同表述。
function topic(raw) {
  return raw.trim().replace(/^(?:关于|有关)/, '').replace(/(?:这件事|的消息|的秘密)$/, '')
    .replace(/^(?:那封|这封)?(?:密信|来信|信|纸条|字条|纸|文件|日记|信件)[里中上]的/, '')
    .replace(/^(?:临时|这个|那个)?(口令|暗号|密码|密语|暗语)(?:就是|是|为|后|$).*$/, '$1')
    .replace(/^(.{1,16}?(?:口令|暗号|密码|密语|暗语))(?:就是|是|为|后).*$/, '$1')
}

function inspectKnowledge(clause, previous, add) {
  const record = (who, raw, value, extra) => {
    const field = topic(raw)
    if (field && named(who)) add('knowledge', who, field, value, extra)
  }
  let m
  if (previous && information.test(clause) && (m = told.exec(previous)) && named(m[1]))
    return record(m[2],clause,'已知',{source:'转述'})
  if (previous && (m = discovered.exec(clause))) {
    const reader = read.exec(previous)
    if (reader) return record(reader[1],m[2],'已知',{source:m[1]})
  }
  if ((m = only.exec(clause))) return record(m[2], m[3] || m[1], '已知', {exclusive:true})
  if ((m = alone.exec(clause))) return record(m[1], m[2], '已知', {exclusive:true})
  if ((m = unawareOf.exec(clause))) return record(m[1], m[2], '未知')
  if ((m = relay.exec(clause)) && named(m[1]))
    return record(m[4], m[2], m[3] === '瞒着' ? '保密' : '已知', {source:m[3]})
  if ((m = hidden.exec(clause)) && !/(?:口令|暗号|密码|秘密|消息)$/.test(m[3] || ''))
    return record(m[2] || m[3], m[1], '保密')
  if ((m = disclose.exec(clause)) && named(m[1]))
    return record(m[2], m[4], m[3] === '隐瞒' ? '保密' : '已知', {source:m[3]})
  if ((m = tell.exec(clause)) && named(m[1])) return record(m[3], m[4], '已知', {source:m[2]})
  if ((m = via.exec(clause)) && !/(?:未|没|不|无法|并非)/.test(m[2]) &&
      (!/^(?:看到|听见|听到)$/.test(m[3]) || information.test(m[4])))
    return record(m[1], m[4], '已知', {source:m[3]})
  if ((m = retold.exec(clause))) return record(m[1], m[2], '已知', {source:'转述'})

  m = knowledge.exec(clause.replace(/^(?:就)?连/, ''))
  if (!m || !named(m[1])) return
  const [,who,verb,raw] = m
  // 省略的宾语只从同句前一分句补。
  const field = raw || /^(.{1,20}?)(?:(?:刚刚|刚|才|已|随机|重新|刚被|新近){0,3}(?:生成|选定|更换|重置|拟定|确定|公布|写好)|是.{1,24})$/.exec(previous)?.[1]
  if (!field) return
  if (/忘|不记得/.test(verb)) return record(who, field, '遗忘')
  if (/不|未|没|否认/.test(verb))
    return record(who, field, '未知', /^(?:从|不曾|未曾|否认)/.test(verb) ? {never:true} : undefined)
  if (/^(?:看到|听见|听到|写出|念出|说出|报出)$/.test(verb) && !information.test(field)) return
  record(who, field, '已知', acquisition.test(verb) ? {source:verb} : undefined)
}

const unique = /^(?:(?:世上|世间|全城|天下|世界上)?(?:唯一|仅有|仅存)|独一无二)(?:的)?/
const measure = '[柄把封枚张支个本件盏块条串只份面颗根套盒尊卷顶台艘]'
const counted = new RegExp('^(?:那一?|这一?|一)' + measure + '(?:的)?')
const singleton = new RegExp('^(?:世上|世间|全城|天下|世界上)?(?:只有|仅有)一' + measure + '(.{1,20})$|^(.{1,20}?)(?:世上|世间|全城|天下|世界上)?(?:只有一|仅有一|仅此一)' + measure + '$')
const take = '找回|取回|捡回|拿回|获得|收下|购得|接过|买回|捡到|取到|拿到|抢回|夺回|修复|修好'
const regain = new RegExp('^(?:'+take+')$')
const lose = '丢失|遗失|弄丢|丢掉|丢了|交出|摧毁|销毁|烧毁|毁掉|毁了|扔掉'
const item = actor('(?:用?[左右]手|抬手|手[中里])?('+lose+'|'+take+'|持有|拥有|保管|带着|拿着|握着|使用|拿出|拔出|掏出|挥动|举起|戴上|穿上)[了着]?([\\p{Script=Han}]{1,28})$')
const dispose = actor('(?:把|将)([\\p{Script=Han}]{1,28}?)('+lose+'|'+take+')了?$')
const transfer = actor('(?:把|将)([\\p{Script=Han}]{1,28}?)(?:转交给|交还给|归还给|还给|递给|借给|交给|交由|送给|赠给)了?' + name + '(?:保管|收好|保存)?$')
const receive = actor('从' + name + '(?:手[中里]|那里)(?:接过|拿回|取回|拿走|抢走|夺回)了?([\\p{Script=Han}]{1,28})$')
const custody = new RegExp('^([\\p{Script=Han}]{1,28}?)(?:在|由)' + name + '(?:手[里中]|身上|保管|持有)$','u')
const use = actor('(?:使用|用|拿出|掏出|拔出|拿)了?([\\p{Script=Han}]{1,20}?)(?:打开|开启|开锁|解锁|开门|刺向|砍向|点燃|割开)')

function inspectItem(clause, add) {
  function record(raw, who, value, acquired = false) {
    const base = raw.replace(/^(?:自己|他|她|随身|腰间|手中|怀中|随身携带|随身携带着)的/, '')
    const bare = base.replace(counted, '').replace(/^(?:那|这)(?=唯|仅)/, '')
    const object = bare.replace(unique, '').replace(counted, '')
    if (object && !/^(?:他|她|它|它们|自己)$/.test(object))
      add('item', object, who, value, {...(unique.test(bare) && {unique:true}), ...(acquired && {acquired:true})})
  }
  function move(raw, from, to) {
    if (!named(from) || !named(to)) return
    record(raw, from, '交出')
    record(raw, to, '持有', true)
  }
  let m
  if ((m = singleton.exec(clause))) return record(m[1] || m[2], '唯一性', '唯一')
  if ((m = transfer.exec(clause))) return move(m[2], m[1], m[3])
  if ((m = receive.exec(clause))) return move(m[3], m[2], m[1])
  if ((m = custody.exec(clause)) && named(m[2])) return record(m[1], m[2], '持有')
  if ((m = use.exec(clause)) && named(m[1])) return record(m[2], m[1], '使用')
  if ((m = dispose.exec(clause))) [m[2],m[3]] = [m[3],m[2]]
  else m = item.exec(clause)
  if (!m || !named(m[1])) return
  const [,who,verb,raw] = m
  const gained = regain.test(verb)
  const state = /丢|遗失|扔掉/.test(verb) ? '丢失' : /毁/.test(verb) ? '销毁' : verb === '交出' ? '交出'
    : gained || /^(持有|拥有|保管|带着|拿着|握着)$/.test(verb) ? '持有' : '使用'
  record(raw, who, state, gained)
}

function inspect(clause, previous, add) {
  const time = date.exec(clause) || iso.exec(clause)
  if (time) {
    const stamp = calendar(time)
    if (stamp) add('event', '故事时间', '日期', stamp)
    clause = clause.slice(time[0].length).trim()
  }
  clause = clause.replace(/^(?:清晨|当天(?:夜里)?|当[晚夜]|[翌次]日|[此这]时|随后|不久后|黄昏|深夜|傍晚|[早晚]上)\s*/, '')
  if (!clause) return
  const mark = /^[【[]?(埋下伏笔|伏笔|回收伏笔|伏笔回收|回收|世界规则|世界观|设定|规则)[：:]\s*([^】\]]{1,70})[】\]]?$/.exec(clause)
  if (mark) {
    if (/世界|设定|规则/.test(mark[1])) add('world', '世界', '规则', mark[2])
    else add('thread', mark[2], '进度', mark[1].includes('回收') ? '回收' : '埋设')
    return
  }
  const mystery = /^([\p{Script=Han}]{2,24}?)(?:的来历|的下落|之谜)(仍是个谜|依旧是谜|仍是谜|尚未揭晓|终于揭晓|终于解开|已经解开|已揭晓)了?$/u.exec(clause)
  if (mystery) return add('thread', mystery[1], '进度', /^(终于|已)/.test(mystery[2]) ? '回收' : '埋设')
  let m
  if(/[左右][手脚臂腿]/.test(clause)){
    if((m=limb.exec(clause))&&named(m[1]))
      add('character',m[1],m[2],/恢复|能动$|能活动|痊愈|接回|长出/.test(m[3])&&!m[3].startsWith('不')?'恢复':'受限')
    else if((m=lostLimb.exec(clause))&&named(m[1]))
      add('character',m[1],m[2],/失去|失掉/.test(clause)?'受限':'恢复')
    else if((m=moveLimb.exec(clause))&&named(m[1]))add('character',m[1],m[2],'动作')
  }
  if ((m = life.exec(clause)) && named(m[1])) {
    add('character', m[1], '生死', /复活|复生|起死回生/.test(m[2]) ? '复活' : '死亡')
  } else if ((m = age.exec(clause)) && named(m[1])) {
    const years = number(m[2])
    if (years >= 0 && years <= 150) add('character', m[1], '年龄', String(years))
  } else if ((m = location.exec(clause)) && named(m[1])) {
    add('character', m[1], '位置', m[2])
  } else if ((m = presence.exec(clause)) && named(m[1])) {
    add('character', m[1], '生死', '在场')
  } else {
    if (/知|忘|悉|听|读|看|告|说|记|清楚|透露|泄露|隐瞒|瞒着|保密|转述|传给|讲述|念出|报出|写出|查|猜|想起/.test(clause) || /告/.test(previous))
      inspectKnowledge(clause, previous, add)
    if (/把|将|从|丢|遗失|交出|毁|扔|回|获得|收下|购得|接过|捡|取|拿|修|有|保管|带着|握着|用|拔|掏|挥|举|戴|穿|仅|手里|手中|身上/.test(clause))
      inspectItem(clause, add)
  }
}

export function extract({number: chapter, text = '', title = ''}) {
  const facts = []
  if (/回忆篇|倒叙|梦境篇|闪回/.test(title)) return facts
  let endQuote = ''
  for (const [raw] of text.matchAll(/[^。！？!?；;\r\n]+[。！？!?；;]?/g)) {
    let quote = raw.trim()
    // 跨句引语跳至闭引号。
    if (endQuote) {
      const end = quote.indexOf(endQuote)
      if (end < 0) continue
      quote = quote.slice(end+1).trim()
      endQuote = ''
    }
    const opening = /[“「『"‘]/.exec(quote)
    if (opening) {
      const close = '”」』"’'['“「『"‘'.indexOf(opening[0])]
      if (!quote.includes(close,opening.index+1)) endQuote = close
    }
    if (!quote || quote.length > 500 || uncertain.test(quote) || /^[“「『"‘]/.test(quote)) continue
    const add = (kind, subject, field, value, attributes) => {
      subject = subject.trim()
      if (!subject || !field || !value) return
      // 重复原句也可能对应多次事件。
      facts.push({chapter, kind, subject, field, value, quote, ...attributes})
    }
    const narrative = (opening ? quote.slice(0,opening.index) : quote).replace(/[。！!；;：:]$/, '')
    let previous = ''
    for (const part of narrative.split(/[，,]/)) {
      const clause = part.trim()
      inspect(clause, previous, add)
      previous = clause
    }
  }
  return facts
}

export function audit(facts) {
  const dead = new Map(), ages = new Map(), disabled = new Map()
  const absent = new Map(), uniqueItems = new Set(), holders = new Map()
  const knowledge = new Map(), learned = new Map(), exclusive = new Map()
  const issues = [], seen = new Set()
  let lastDate
  for (const f of [...facts].sort((a,b) => a.chapter - b.chapter)) {
    if (f.status === 'rejected' || !f.quote) continue
    const {kind,subject,field,value,chapter,quote} = f
    const key = JSON.stringify([subject,field])
    function warn(previous, code, title, detail) {
      if (!previous || previous.chapter >= chapter) return
      const id = JSON.stringify([chapter,code,title,previous.chapter])
      if (seen.has(id)) return
      seen.add(id)
      issues.push({code,title,detail,chapter,quote,relatedChapter:previous.chapter,relatedQuote:previous.quote})
    }
    if (kind === 'character' && field === '生死' && /^(死亡|身亡|已死|已故|去世|阵亡)$/.test(value)) {
      dead.set(subject,f)
    } else if (kind === 'character' && field === '生死' && /^(复活|复生|重生|死而复生)$/.test(value)) {
      dead.delete(subject)
    } else if (kind === 'character' && (field === '位置' || (field === '生死' && value === '在场')) || kind === 'item' && value === '使用') {
      const actor = kind === 'item' ? field : subject
      warn(dead.get(actor), 'after-death', actor+' 死后再次行动', '前文记录了死亡。请核对是否有复活、倒叙或同名人物。')
    }
    if(kind==='character'&&/^[左右][手脚臂腿]$/.test(field)){
      if(value==='受限')disabled.set(key,f)
      if(value==='恢复')disabled.delete(key)
      if(value==='动作')warn(disabled.get(key),'limb-use',subject+' 再次使用'+field,'前文记有行动限制，请核对恢复、辅助或时间跳转。')
    } else if (kind === 'character' && field === '年龄' && /^\d{1,3}岁?$/.test(value)) {
      const old = ages.get(subject)
      if (old && parseInt(value) < parseInt(old.value))
        warn(old, 'age-regression', subject+' 年龄变小', '年龄从 '+parseInt(old.value)+' 岁变为 '+parseInt(value)+' 岁，核对时间顺序。')
      ages.set(subject,f)
    } else if (kind === 'item') {
      if (f.unique || value === '唯一') uniqueItems.add(subject)
      if (value === '唯一') continue
      const owner = holders.get(subject), missing = absent.get(key)
      const gained = f.acquired || ['取回','找回','获得'].includes(value)
      const removed = ['丢失','遗失','交出','销毁','毁坏'].includes(value)
      if (!gained && (value === '使用' || value === '持有' || value === '交出')) {
        if (missing) {
          warn(missing, 'item-unavailable', field+' 再次'+value+subject, '此前已'+missing.value+'，请核对中间是否有取回、修复或替换。')
          if (value !== '交出') continue
        } else if (uniqueItems.has(subject) && owner && owner.field !== field) {
          warn(owner, 'item-unique', field+' 的'+subject+'来源待核', '此前'+owner.field+owner.value+'了唯一的「'+subject+'」，请核对中间是否有交接、找回或复制。')
          // 疑似误用不改变归属。
          if (value !== '交出') continue
        }
      }
      if (removed) absent.set(key,f)
      if (gained || value === '持有') absent.delete(key)
      if (removed || gained || value === '持有' || value === '使用') holders.set(subject,f)
    } else if (kind === 'knowledge') {
      const previous = knowledge.get(key), prior = previous?.fact
      if (value === '已知') {
        const only = exclusive.get(field)
        const barrier = prior && prior.value !== '已知' ? prior
          : only && only.subject !== subject && only !== previous?.boundary ? only : undefined
        if (barrier && !f.source) {
          const reason = barrier.exclusive ? '此前只有'+barrier.subject+'知情' :
            barrier.value === '保密' ? '此前对'+subject+'保密' : '此前'+subject+(barrier.value === '遗忘' ? '已经遗忘' : '并不知情')
          warn(barrier, 'knowledge-gap', subject+' 获知「'+field+'」的途径待核', reason+'，请核对是否有转述、自行发现或恢复记忆的情节。')
        }
        learned.set(key,f)
        if (f.exclusive) exclusive.set(field,f)
      } else if (value === '未知') {
        const evidence = f.never ? learned.get(key) : prior?.value === '已知' ? prior : undefined
        warn(evidence, 'knowledge-regression', subject+' 对「'+field+'」的知情状态变化', '此前已知「'+field+'」，请核对是否有失忆或隐瞒。')
      } else if (value === '保密' && prior?.value === '已知') {
        // Concealment by one speaker cannot undo the listener's prior discovery.
        continue
      }
      knowledge.set(key,{fact:f,boundary:exclusive.get(field)})
    } else if (kind === 'event' && field === '日期' && subject === '故事时间' && /^(?:\d{4}-)?\d\d-\d\d$/.test(value)) {
      // 缺年份时只比较同月日期。
      if (lastDate && lastDate.value.length === value.length && value < lastDate.value &&
          (value.length === 10 || value.slice(0,2) === lastDate.value.slice(0,2)))
        warn(lastDate,'date-regression','故事日期倒退',lastDate.value+' → '+value+'，请核对是否有意倒叙或切换支线。')
      lastDate = f
    }
  }
  return issues
}
