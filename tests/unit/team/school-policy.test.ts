import { describe, it, expect, vi } from 'vitest'
import { readTeamPolicy, teamRemarkOf, updateTeamPolicy } from '@/lib/account/team-policy'

function fixture() {
  return {
    $queryRaw: vi.fn().mockResolvedValue([{mode:'team',seatLimit:151}]),
    user: { findFirst: vi.fn().mockResolvedValue({id:'school', name:'abc'}), count: vi.fn().mockResolvedValue(120) },
    workspaceTeamProfile: { findUniqueOrThrow: vi.fn().mockResolvedValue({settings:{ other: true }}), update: vi.fn(), create: vi.fn() },
  }
}
describe('platform team policy', () => {
  it('counts only student slots and preserves other settings', async () => {
    const tx = fixture()
    const policy = readTeamPolicy({memberLimit:150,teamRemark:' 学校 A '})!
    expect(policy.seatLimit).toBe(151)
    await updateTeamPolicy(tx as never,'school','root',policy)
    expect(tx.workspaceTeamProfile.update).toHaveBeenCalledWith({where:{userId:'school'},data:{seatLimit:151,settings:{other:true,platformTeamRemark:'学校 A'}}})
    expect(teamRemarkOf({platformTeamRemark:'学校 A'})).toBe('学校 A')
    expect(readTeamPolicy({memberLimit:0})?.seatLimit).toBe(1)
    for (const memberLimit of [-1,'200',1.5,10001]) expect(()=>readTeamPolicy({memberLimit})).toThrow()
    expect(()=>readTeamPolicy({teamRemark:'x'.repeat(81)})).toThrow()
  })
  it('rejects shrinking below current usage and editing non-owned teams', async () => {
    const tx = fixture()
    const run = () => updateTeamPolicy(tx as never,'school','root',{seatLimit:120,remark:''})
    await expect(run()).rejects.toThrow('已有 120')
    tx.user.findFirst.mockResolvedValueOnce(null)
    await expect(run()).rejects.toThrow('直属')
    expect(tx.workspaceTeamProfile.update).not.toHaveBeenCalled()
  })
  it('initializes an older manager only with sufficient capacity', async () => {
    const tx = fixture()
    tx.$queryRaw.mockResolvedValue([])
    await updateTeamPolicy(tx as never,'school','root',{seatLimit:undefined,remark:'A'})
    expect(tx.workspaceTeamProfile.create).toHaveBeenCalledWith({data:expect.objectContaining({seatLimit:121,mode:'team'})})
  })
})
