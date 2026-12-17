import type { RewrittenScriptScene } from './types'

export interface ContinuityWarning {
  scenes: number[]
  message: string
}

export function cleanDialogueTags(text: string) {
  return text.replace(/^([^：:\n（）()]{1,30})[（(]\s*dialogue\s*[）)](?=\s*[：:])/gim, '$1')
}

// Evidence hints only. Detection is deliberately limited to explicit cues in the text.
// Look for incompatible descriptions of the same prop in a handoff. Keep this
// advisory until the model has checked whether two distinct props were intended.
export function outlineWarnings(handoffs: unknown): string[] {
  if (!Array.isArray(handoffs)) return []
  return handoffs.flatMap(h => {
    if (typeof h?.state !== 'string') return []
    const holders = h.state.split(/[。！？]/).flatMap((part: string) => {
      const objects = [...part.matchAll(/(?:抱着|握着|手拿|拎着|提着|攥着|捧着|拿着)[^，。；、]{0,12}?(包袱|玩偶|花束|蛋糕|纸箱|餐盒|便签|钥匙|手机|账本|手袋|药盒)/g)].map(m => m[1])
      return objects.filter((v,i) => objects.indexOf(v) !== i && !/(?:递给|交给|接过|另一|分别|两个|两只)[^，。；]{0,8}/.test(part.split(/[，；]/).filter((clause:string) => clause.includes(v)).join('，')))
    })
    return [...new Set(holders)].map(obj => `第 ${h.afterPart} 段交接中「${obj}」可能同时由多人持有，请核对数量与交接。`)
  })
}

function propWarnings(scenes: RewrittenScriptScene[], extra: string[]) {
  const results: ContinuityWarning[] = []
  const props = [...new Set(['包袱','玩偶','蛋糕','餐盒','纸箱','花束','药盒','钥匙','账本','手袋','水杯', ...extra])]
  const speakers = [...new Set(scenes.flatMap(s => [...(s.dialogue || '').matchAll(/^([\p{L}]{2,8})(?=[（(：:])/gmu)].map(m => m[1])))]
  const held = new Map<string, { n:number; actor:string; received:boolean }>()
  const offers = new Map<string, number>()
  let opened: number | undefined, plate: number | undefined
  for (const s of scenes) {
    const n = s.sceneIndex, a = s.visualAction || ''
    const flag = (from:number, message:string) => results.push({ scenes:[from,n], message })
    for (const obj of props) {
      if (!a.includes(obj)) continue
      const previous = held.get(obj), offered = offers.get(obj)
      const i = a.indexOf(obj)
      const near = a.slice(Math.max(0,i-26),i+16)
      const named = speakers.map(name=>({name,pos:a.lastIndexOf(name,i)})).filter(x=>x.pos>=0 && i-x.pos<30).sort((x,y)=>y.pos-x.pos)[0]?.name
      const actor = a.slice(0,i).match(/([\p{L}]{2,4}?)(?:扶着[^。]{1,10}，)?把她怀里的布?$/u)?.[1] || named || a.slice(0,i).match(/(?:^|[。；])([\p{L}]{2,4}?)(?=把|抱着|怀里)/u)?.[1] || ''
      const transfer = /递给|交给|还给|接过|拿回|取回|放回|放下|另一个|又一/.test(near)
      if (offered && n-offered <= 5 && !transfer && /抱着|拿着|攥着/.test(near)) {
        flag(offered, `「${obj}」送出后又被抱住或拿起，请确认是否接过或归还。`)
        offers.delete(obj)
      }
      if (transfer) offers.delete(obj)
      if (/举高|递出|送给/.test(a.slice(i,i+35)) && /去接|伸手接|接住/.test(a)) offers.set(obj,n)
      if (/抱着|提着|拎着|捧着|握着|接过|拿着|攥着|抱紧|提在手|握在手|拿在手/.test(near)) {
        if (previous && n-previous.n<=4 && !transfer && ((actor && previous.actor && actor!==previous.actor) ||
          (previous.received && /怀里抱着/.test(near) && actor!==previous.actor))) flag(previous.n, `「${obj}」持有人可能变化，请核对中间交接。`)
        held.set(obj,{ n, actor, received: /接过/.test(near) })
      } else if (transfer || /放到|放下|按回|搁在/.test(near)) held.delete(obj)
    }
    if (/新(?:拿|开|取)|另(?:拿|取|一袋)|未开封|重新拿/.test(a)) opened = undefined
    if (opened && n-opened <= 10 && /(?:袋子|袋)[^。]{0,10}(?:料包|酱料|满满)/.test(a)) {
      flag(opened,'已开袋倒料，后面袋中仍有内容物，请核对余量或补拿新包装的动作。'); opened = undefined
    }
    if (/撕开|拆开/.test(a) && /酱|袋|料包/.test(a) && /倒|挤|撒/.test(a)) opened = n
    if (plate && n-plate <= 2 && /桌上(?:的)?那盘/.test(a) && !/放回|放下|摆回|搁回|端回/.test(a)) {
      flag(plate,'上一场手托成品，随后盘子出现在桌面，请确认放回动作。'); plate = undefined
    }
    if (/放回|放下盘|摆回|搁回|端回/.test(a)) plate = undefined
    if (/托着(?:那|一|这)盘/.test(a)) plate = n
  }
  return results
}

// Names and props come from this project's cast and rename maps. Never change dialogue on a guess.
function adaptationSignals(scenes:RewrittenScriptScene[], source:string, outline:unknown) {
  const data = (typeof outline === 'object' && outline ? outline : {}) as Record<string,unknown>
  const entries = (map:unknown) => Object.entries(map && typeof map === 'object' && !Array.isArray(map) ? map : {})
    .filter(([key,v])=>key.length <= 32 && typeof v === 'string' && v.length <= 32 && v.trim()) as [string,string][]
  const names = entries(data.characterRenameMap).slice(0,80)
  const cast = new Set(names.map(([,v])=>v))
  const warnings:ContinuityWarning[] = []
  for (const [old, next] of names) {
    if (old === next || cast.has(old) || !/^[\p{L}· -]{2,32}$/u.test(old)) continue
    const last = old.at(-1)!
    const aliases = [old]
    if (/^\p{Script=Han}$/u.test(last) && !next.includes(last)) aliases.push(last+last, '小'+last, '阿'+last)
    for (const alias of new Set(aliases)) {
      if (!source.includes(alias) || cast.has(alias) || next.includes(alias)) continue
      const hits = scenes.filter(s => (s.dialogue || '').split(/[\s，。！？、：:；“”„"!?,]+/).includes(alias)).map(s=>s.sceneIndex)
      if (hits.length) warnings.push({scenes:hits,message:`「${old}」已改为「${next}」，对白中的「${alias}」可能沿用了原称呼，请核对。`})
    }
  }
  const props = new Set(entries(data.propRenameMap).map(([,name])=>name).filter(name=>name.length>=2))
  // Adjacent changes of state can reveal items absent from the declared inventory.
  for (let i=0;i<scenes.length;i++) {
    const a=scenes[i].visualAction || '', b=scenes[i+1]?.visualAction || ''
    for (const m of a.matchAll(/(?:穿上|穿好|扣上|戴上|把)([\p{Script=Han}]{2,6}?)(?:扣好|穿好|戴好|(?=[，。；]|$))/gu)) {
      const name=m[1]
      if (m[0].startsWith('把') && !/扣好|穿好|戴好/.test(m[0])) continue
      if (['抱着','拿着','拎着','捧着'].some(v=>b.includes(v+name)) && !/脱下|取下|摘下|换下|另一/.test(a+b))
        warnings.push({scenes:[scenes[i].sceneIndex,scenes[i+1].sceneIndex],message:`「${name}」从穿戴变成手持，请确认取下或替换动作。`})
    }
    for (const m of a.matchAll(/把([\p{Script=Han}]{2,7}?)(?:提在手|握在手|攥在手|拿在手)/gu)) props.add(m[1])
  }
  return {warnings,props:[...props].slice(0,80)}
}

// Convert explicit sequencing and on-screen action cues into review hints only.
function stagingRisks(scenes: RewrittenScriptScene[], outline: unknown): ContinuityWarning[] {
  const result: ContinuityWarning[] = []
  const arc = (outline as {conflictArc?:{ctaOrEnding?:unknown}} | undefined)?.conflictArc
  const ending = typeof arc === 'string' ? arc : String(arc?.ctaOrEnding || '')
  const deferSale = /(?:和解|团圆|情绪兑现|矛盾解决|反转|揭晓|冲突解决).{0,10}后.{0,24}(?:商业|报价|引导|促销|下单|转化)/.test(ending)
  const firstSale = scenes.findIndex(s=> /下单|小黄车|进直播间|点击购买|点击链接/.test(s.dialogue || ''))
  const payoff = scenes.findIndex(s=> /拥抱|相拥|抱头痛哭|冰释前嫌|重归于好|握手言和/.test(`${s.beat} ${s.visualAction}`))
  if (deferSale && firstSale>=0 && payoff>firstSale) result.push({scenes:[scenes[firstSale].sceneIndex,scenes[payoff].sceneIndex],message:'总纲要求情绪兑现后再商业承接，购买引导出现在疑似和解动作之前，请核对先后顺序。'})
  const cast = new Set<string>()
  for (const s of scenes) for (const m of (s.dialogue || '').matchAll(/^([\p{L}·]{2,12})(?:[（(][^）)\n]*[）)])?[：:]/gmu)) cast.add(m[1])
  const exits = new Map<string,{n:number;seconds:number}>()
  const knees = new Map<string,number>()
  let salesStart = 0, seconds = 0
  for (const [i,s] of scenes.entries()) {
    const a=s.visualAction || '', d=s.dialogue || '', n=s.sceneIndex
    const before=scenes[i-1]?.visualAction || ''
    if (/一手[^，。]{1,20}[，、]另?一手[^。]{1,22}[，。；][^。]{0,14}(?:接起|打电话|掏出|开门|拉开)/.test(a) && !/放下|腾出|松开|免提|耳机/.test(a)) result.push({scenes:[n],message:'两手已持物又安排了用手动作，请交代如何腾手。'})
    for (const m of before.matchAll(/把([\p{L}]{2,6})往身后藏/gu)) {
      if (a.includes(`怀里${m[1]}`) && !/拿回|重新抱|从身后|转到胸前/.test(a)) result.push({scenes:[scenes[i-1].sceneIndex,n],message:`「${m[1]}」从身后变到怀里，请确认移回动作。`})
    }
    for (const name of cast) {
      const at=a.indexOf(name)
      const part=at<0 ? '' : a.slice(at+name.length).split(/[。；]/)[0].slice(0,100)
      const last=exits.get(name)
      if (last && (at>=0 || d.includes(name+'：'))) {
        if (last.seconds>=180 && /回来|冲进|返回|进门|推门|赶到|走进/.test(a)) result.push({scenes:[last.n,n],message:`「${name}」离场后约 ${last.seconds} 秒未见明确出场，请核对悬念和节奏。`})
        exits.delete(name)
      } else if (last) last.seconds+=s.durationSec
      if (/跑出|冲出|离开|出门|走出/.test(part)) exits.set(name,{n,seconds:0})
      if (/站起|起身|扶起|拉起|拽起/.test(part)) knees.delete(name)
      const movement = part + (at<0 ? '' : a.slice(at).split('。')[0].split('；').slice(1).filter(v=>/^(?:他|她)(?!们)/.test(v)).join(''))
      if (/(?:跪下|跪地|跪了下去)/.test(movement) && !/仍跪|保持跪|跪地不起/.test(movement)) {
        const prior=knees.get(name)
        if (prior && n-prior<=4) result.push({scenes:[prior,n],message:`「${name}」短时间重复跪下，请核对中间是否已经起身。`})
        knees.set(name,n)
      }
    }
    if (/包邮|小黄车|下单|亏本|赔钱|直发|到手价|库存|抢完|购买入口|促销|报价|成本|售价/.test(`${d} ${s.beat}`)) {
      if (!seconds) salesStart=n
      seconds+=s.durationSec
    } else seconds=0
    if (seconds>=90 && seconds-s.durationSec<90) result.push({scenes:[salesStart,n],message:`连续约 ${seconds} 秒涉及报价或促销，请核对主线是否被打断。`})
  }
  return result
}

export function continuityWarnings(scenes: RewrittenScriptScene[], source = '', outline?: unknown): ContinuityWarning[] {
  if (typeof outline === 'string') {
    try { outline = JSON.parse(outline) } catch { outline = undefined }
  }
  const hints = adaptationSignals(scenes,source,outline)
  const warnings = [...propWarnings(scenes,hints.props),...hints.warnings,...stagingRisks(scenes,outline)]
  const visible = new Map<string,{scene:number;text:string}>()
  let room: number | undefined
  let arrival: { scene: number; seconds: number } | undefined
  let note: number | undefined
  const tags: number[] = []
  for (const [index, scene] of scenes.entries()) {
    const n = scene.sceneIndex
    const dialogue = scene.dialogue || ''
    const action = scene.visualAction || ''
    const text = `${scene.location} ${action} ${dialogue}`
    const label = /^([^：:\n]{2,12})[：:]\s*(.+)$/.exec(scene.onscreenText?.trim() || '')
    if (label) {
      const prior = visible.get(label[1])
      if (prior && prior.text !== label[2]) warnings.push({scenes:[prior.scene,n],message:`「${label[1]}」的画面文字发生变化，请确认是否为同一份内容。`})
      visible.set(label[1],{scene:n,text:label[2]})
    }
    if (/(?:两手|双手)[^。；]{1,24}另一只手/.test(action) && !/松开|放下|收回/.test(action)) warnings.push({scenes:[n],message:'双手占用后又出现另一只手，请核对动作顺序。'})
    if (/不用爬楼|不必上楼|不用上楼/.test(dialogue) && /[二三四五六七八九2-9]楼/.test(action) && !/电梯/.test(text)) warnings.push({scenes:[n],message:'同场上楼动作与无需爬楼的对白可能矛盾。'})
    if (index && /坐下[，。；]|坐下$/.test(scenes[index-1].visualAction || '') && /没有坐下|并未坐下/.test(action)) warnings.push({scenes:[scenes[index-1].sceneIndex,n],message:'相邻场次对坐下动作的描述相反，请核实姿势。'})
    if (cleanDialogueTags(dialogue) !== dialogue) tags.push(n)
    if (room && /[二三四五六七八九2-9]楼.{0,12}(卧室|房间|屋)/.test(text) && !/电梯/.test(text)) {
      warnings.push({ scenes: [room, n], message: '先说不用爬楼，后来安排楼上房间。请确认楼层、入住时间和通行方式。' })
      room = undefined
    }
    if (/不用爬楼|不必上楼|不用上楼/.test(text) && /卧室|房间|屋/.test(text)) room = n
    if (note && /(?:纸条|字条|留言条).{0,8}(看了|看过|读过|读了)/.test(dialogue) && /以为.{0,16}还在|尚不知|并不知道/.test(scene.highlightNote || '')) {
      warnings.push({ scenes: [note, n], message: '人物已读留言，导演提示仍按不知情处理。请核对留言内容和揭晓顺序。' })
    }
    if (/留言条|纸条|字条/.test(scene.onscreenText || '')) note = n
    if (arrival) {
      if (/进门|冲进|推门|进屋|开门/.test(action) && !/没进门|未进门/.test(action)) {
        if (arrival.seconds >= 60) warnings.push({ scenes: [arrival.scene, n], message: `门外脚步与后续进门之间隔了 ${arrival.seconds} 秒。请核对来人身份与时间跳转。` })
        arrival = undefined
      } else arrival.seconds += scene.durationSec
    }
    if (/门外.{0,18}脚步/.test(action)) arrival = { scene: n, seconds: 0 }
    if (/上锅|开火|拧开大火|旋开大火/.test(action) && /蒸锅/.test(action)) {
      const next = scenes[index + 1]
      const cue = /稍后|分钟后|小时后|时间流逝|转场|过了|到点/
      if (next && cue.test(next.beat) && /端着热气|端出/.test(next.visualAction) && !cue.test(`${next.visualAction} ${next.onscreenText || ''}`)) {
        warnings.push({scenes:[n,next.sceneIndex],message:'节拍已标注时间经过，请确认端菜前是否需要可见的时间过渡。'})
      }
      if (next && /揭开|出锅|端出|端着热气/.test(next.visualAction) && !cue.test(`${next.beat} ${next.visualAction} ${next.onscreenText || ''}`)) {
        warnings.push({ scenes: [n, next.sceneIndex], message: '开火后直接出锅，建议补一个可见的时间过渡。' })
      }
    }
    const count = dialogue.split('\n').map(l => l.replace(/^[^：:\n]{1,35}[：:]/, '').replace(/[（(][^）)]*[）)]/g, '').replace(/[^\p{L}\p{N}]/gu, '').length).reduce((a,b) => a+b, 0)
    if (scene.durationSec >= 15 && count / scene.durationSec >= 5 && count / scene.durationSec <= 5.5 && action.length>=30) warnings.push({scenes:[n],message:`连续 ${scene.durationSec} 秒约 ${(count/scene.durationSec).toFixed(1)} 字/秒，另有动作，请核对呼吸与停顿。`})
    if (scene.durationSec > 0 && count / scene.durationSec > 5.5) warnings.push({ scenes: [n], message: `约 ${(count / scene.durationSec).toFixed(1)} 字/秒，请留出表演及停顿时间。` })
  }
  if (tags.length) warnings.push({ scenes: tags, message: '对白含英文 dialogue 标签。新生成稿会清理，说话人和表演提示保留。' })
  const seen = new Set<string>()
  return warnings.filter(w => {
    const key = w.scenes.join(',') + '/' + w.message.replace(/^「[^」]+」持有人可能变化/, '持有人可能变化')
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })
}
