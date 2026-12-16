import type { PackageAudit } from './package-agent'

// Only promote repeated, source-verifiable mentions. A replacement brief is never an original product.
export function originalProducts(source: string) {
  const names = new Set<string>()
  if (!/下单|小黄车|直播间|包邮|购物车|商品链接|购买链接/.test(source)) return []
  for (const match of source.matchAll(/(?:这款|这袋|这瓶|这盒|手拿|一盘|一袋|一瓶|一盒|一包|一罐|一支)([\p{L}\p{N}·-]{3,32})/gu)) {
    const phrase = match[1]
    for (let i = phrase.length; i >= 3; i--) {
      const name = phrase.slice(0, i)
      if (/^(?:就|能|可以|都|只要|不到|直接|的|给)|(?:的|了|就|能|是|都|还|和|给|把|得)$/.test(name)) continue
      if (/^[一二三四五六七八九十百千万零两0-9]+$/.test(name)) continue
      if (source.split(name).length < 4) continue
      // Require more than one context, e.g. both 「这款…」 and 「手拿…」.
      if (source.split(name).length === source.split(match[0].slice(0, -phrase.length) + name).length) break
      names.add(name)
      break
    }
  }
  return [...names].filter(n => ![...names].some(other => other !== n && other.includes(n)))
}

export class ProductProtectionError extends Error {}

export function preservationPrompt(names: string[]) {
  return [
    '【商品保护】replaceProduct=false。保留原稿商品、品牌、品类、包装、使用方法和演示菜品。商品不参与换皮，propRenameMap 不得为其改名。不得新增价格、功效、库存或优惠承诺。',
    names.length ? `原稿需原样保留的名称：${JSON.stringify(names)}。总纲及商品相关段落沿用原名，不在无关场次插入。` : '未确定名称时以原稿为准，不得编造商品。',
  ].join('\n')
}

export function verifyProducts(names: string[], step: '总纲' | '终稿', data: Record<string, unknown>, audit?: PackageAudit) {
  const mapping = data.propRenameMap
  const changes: string[] = []
  if (mapping && typeof mapping === 'object') {
    for (const [from, to] of Object.entries(mapping)) {
      if (typeof to !== 'string' || to.trim() === from.trim()) continue
      if (names.some(name => from.includes(name) || (from.length >= 3 && name.includes(from))) ||
          /原商品|产品名称|商品名|商品包装|商品品牌/.test(from)) changes.push(`${from} → ${to}`)
    }
  }
  if (step === '终稿' && Array.isArray(data.scenes)) {
    const script = data.scenes.map(s => [s.dialogue,s.visualAction,s.voiceover,s.onscreenText].join('\n')).join('\n')
    for (const name of names) if (!script.includes(name)) changes.push(`正文缺少「${name}」`)
  }
  if (changes.length) {
    const message = `${step}商品保护未通过：${changes.join('；')}。已停止本次改编，请核对原商品。`
    audit?.issues.push(message)
    throw new ProductProtectionError(message)
  }
  if (names.length) audit?.events.push(`${step} · ${step === '总纲' ? '未发现违规改名' : '已核对正文名称'}：${names.join('、')}`)
  else audit?.issues.push(`${step} · 未自动识别原商品名，如有带货内容请人工核对。`)
}
