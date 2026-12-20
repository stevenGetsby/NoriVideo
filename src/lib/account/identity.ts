import { memberControls, memberTermExpired } from './member-controls'

/** Display only. Never use a historical job title or invite label as an authorization decision. */
export function accountIdentity(account: {
  role?: string | null
  accountLayer?: string | null
  permissions?: unknown
  projectLeader?: boolean | null
  memberUntil?: number | null
}, now = Date.now()) {
  const role = account.role?.toLowerCase()
  if (role === 'super_admin' || role === 'platform_admin' || role === 'owner') return '平台管理员'
  if (role === 'manager' && !account.accountLayer) return '管理账号'
  if (role === 'admin' || account.accountLayer === 'team_admin') return '团队主账号'
  if (role === 'personal' || role === 'personal_user' || account.accountLayer === 'personal_user') return '个人用户'
  if (account.accountLayer !== 'team_member' && !['writer', 'storyboard', 'asset', 'reviewer', 'review', 'storyboardartist', 'storyboard_artist', 'assetartist', 'member', 'project_leader'].includes(role || '')) return '用户'
  if (memberTermExpired(account.permissions, now) || (account.memberUntil ?? Infinity) <= now) return '只读成员（已到期）'
  if (memberControls(account.permissions, now).viewer) return '只读成员'
  return account.projectLeader ? '项目组长' : '创作成员'
}
