export const groups = {
  all: '全体用户',
  manager: 'B 端管理账号',
  member: 'B 端子账号',
  personal: 'C 端个人用户',
  team: '指定企业',
  user: '指定用户',
}
export const channels = {
  log: '更新日志',
  home: '首页提示',
  banner: '顶部公告',
  modal: '登录后弹窗',
  inbox: '站内消息',
}
export const scopes = {
  all: '全部生成',
  video: '视频生成',
  image: '图片生成',
  workflow: '视频工作流',
  text: '文本生成',
  voice: '音频生成',
}
export const phases = { normal: '正常运行', notice: '升级预告', drain: '暂停新提交', offline: '全站维护' }
export type Phase = keyof typeof phases
export type WindowState = { phase: Phase; scope: keyof typeof scopes; start: number; end: number; lead: number }
export type Audience = { group: keyof typeof groups; ids: string[] }
export type Notice = {
  id: string
  title: string
  body: string
  publishedAt: string
  placements: (keyof typeof channels)[]
}
export type Reader = {
  id: string
  accountLayer: string | null
  billingOrigin: string | null
  workspaceOwnerId: string | null
}
export function visible(a: Audience, r: Reader) {
  const business = r.billingOrigin === 'b2b_managed'
  const manager = business && r.accountLayer === 'team_admin',
    member = business && r.accountLayer === 'team_member'
  switch (a.group) {
    case 'all':
      return true
    case 'manager':
      return manager
    case 'member':
      return member
    case 'personal':
      return r.accountLayer === 'personal_user' && r.billingOrigin === 'self_serve'
    case 'team':
      return (manager || member) && a.ids.includes(manager ? r.id : r.workspaceOwnerId || '')
    case 'user':
      return a.ids.includes(r.id)
    default:
      return false
  }
}
export function phaseAt(w: WindowState | null, now = Date.now()): Phase {
  if (!w || w.phase === 'normal' || now < w.start - w.lead * 60000 || now >= w.end) return 'normal'
  return now < w.start ? 'notice' : w.phase
}
