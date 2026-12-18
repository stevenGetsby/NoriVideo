import { z } from 'zod'
import { visible, type Reader } from './publication'
// Server-only. Scan across field boundaries as well as the original strings.
const clean = (s: string) =>
  s
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[\p{P}\p{Z}\p{C}\p{M}\p{S}]/gu, '')
const secrets =
  /密钥|密鑰|密码|口令|凭据|签名链接|令牌|私钥|apikey|accesskey|secret|password|passwd|bearer|token|privatekey|authorization|cookie|credentials|签名地址|数据库连接|连接串|sshkey|sk[a-z0-9]{12}|[a-z0-9]{28,}/i
const forbidden =
  /价格|價|折扣|优惠价|折让|售卖|收费标准|计费|报价|打折|折后|打[一二三四五六七八九十\d]+折|[一二三四五六七八九十百千万两零]+[元折倍]|采购|利潤|佣金|供應商|返點|定价|訂價|定價|计价|报价|售价|销售价|销售倍|采[购購]|进货|入货|底价|原价|内价|内部价|客户价|协议价|批发价|单价|成本|成夲|利润|盈利|毛利|净利|财务|营收|流水|收益|营利|倍率|加成|代理价|折扣率|价格调整|调价|差价|佣金|返佣|返利|抽成|分销|分成|渠道|津贴|结算|上游|供应商|服务商|路由|模型映射|调账|收回积分|积分收回|回收积分|调拨|审计|内部|后台配置|安全漏洞|漏洞|数据库|服务器|端口|接口|部署|源码|源代码|仓库|提交号|客户名单|备注|手机号码|用户id|账号id|客户id|git|commit|pullrequest|pr\d|api|openlux|bopbop|topenrouter|huimengi|绘梦|筷子|bytestream|ailink|mysql|redis|prisma|docker|nginx|nodejs|nextjs|bullmq|cve|https?|www|localhost|pricing|price|discount|markup|margin|profit|cost|supplier|commission|wholesale|retail|vendor|rebate|upstream|[a-f0-9]{7,}|\d{6}/i
const suspicious =
  /积分|充值|会员|优惠|折扣|价格|退款|权限|邀请码|管理员|账户|账号|消费|权益|付费|免费|金额|余额|套餐|支付|收费|赠送|费用|账单|钱包|邀请|限额|额度|购买|过期|折|赠|\d/i
export function scan(title: string, body: string) {
  const raw = (title + '\n' + body).normalize('NFKC'),
    text = clean(raw)
  if (
    secrets.test(text) ||
    forbidden.test(text) ||
    /[<>@\\/=%¥$€£￥]|[\p{Cf}\p{Co}]|[a-z0-9-]+\.[a-z]{2,}|\d+(?:\.\d+){2,}|\d+(?:\.\d+)?\s*(元|分\/|倍|折|积分)|[a-z0-9_-]{16,}/iu.test(
      raw,
    ) ||
    /[^\p{Script=Han}a-z0-9\s，。！？、：；（）“”《》【】…,.!?:;()—+·「」-]/iu.test(raw)
  )
    return 'blocked'
  return suspicious.test(text) ? 'review' : 'clear'
}
export const audience = z
  .object({
    group: z.enum(['all', 'manager', 'member', 'personal', 'team', 'user']),
    ids: z.array(z.string().trim().min(1).max(191)).max(200),
  })
  .strict()
  .refine((a) => (['team', 'user'].includes(a.group) ? a.ids.length > 0 : !a.ids.length))
export const placements = z
  .array(z.enum(['log', 'home', 'banner', 'modal', 'inbox']))
  .min(1)
  .max(5)
export const draft = z
  .object({ title: z.string().trim().min(1).max(80), body: z.string().trim().min(1).max(3000), audience, placements })
  .strict()
export function publicNotice(
  row: {
    id: string
    state: string
    publishedAt: Date | null
    title: string
    body: string
    audience: unknown
    placements: unknown
  },
  reader: Reader,
) {
  if (row.state !== 'published' || !row.publishedAt || row.publishedAt.getTime() > Date.now()) return null
  const a = audience.safeParse(row.audience),
    p = placements.safeParse(row.placements)
  if (!a.success || !p.success || !visible(a.data, reader) || scan(row.title, row.body) === 'blocked') return null
  return {
    id: row.id,
    title: row.title,
    body: row.body,
    publishedAt: row.publishedAt.toISOString(),
    placements: p.data,
  }
}
export const transitions = {
  submit: ['draft', 'pending'],
  approve: ['pending', 'approved'],
  reject: ['pending', 'draft'],
  publish: ['approved', 'published'],
  withdraw: ['published', 'withdrawn'],
  revise: ['approved', 'draft'],
} as const
