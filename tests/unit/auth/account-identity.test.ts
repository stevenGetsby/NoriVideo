import { describe, expect, it } from 'vitest'
import { accountIdentity } from '@/lib/account/identity'

describe('current account identity across reports and team screens', () => {
  it.each(['storyboard', 'asset', 'reviewer', 'writer'])('ignores historical job titles for %s', role => {
    const account = { role, roleLabel: '分镜师 · 组长', permissions: ['read'] }
    expect(accountIdentity(account)).toBe('创作成员')
    expect(accountIdentity({ ...account, projectLeader: true })).toBe('项目组长')
    expect(accountIdentity({ ...account, projectLeader: true, permissions: ['memberViewer'] })).toBe('只读成员')
  })
  it('uses the same term boundary for stored flags and serialized member data', () => {
    const leader = { role: 'writer', projectLeader: true }
    for (const term of [{ permissions: ['memberUntil:2000'] }, { memberUntil: 2000 }]) {
      expect(accountIdentity({ ...leader, ...term }, 1999)).toBe('项目组长')
      expect(accountIdentity({ ...leader, ...term }, 2000)).toBe('只读成员（已到期）')
    }
  })
  it('keeps owner and personal identities separate from member settings', () => {
    expect(accountIdentity({ role: 'admin', permissions: ['memberViewer'] })).toBe('团队主账号')
    expect(accountIdentity({ role: 'personal', projectLeader: true })).toBe('个人用户')
    expect(accountIdentity({ role: 'super_admin' })).toBe('平台管理员')
    expect(accountIdentity({ role: 'unrecognized' })).toBe('用户')
  })
})
