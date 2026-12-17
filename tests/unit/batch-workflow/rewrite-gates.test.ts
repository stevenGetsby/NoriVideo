import { describe, expect, it } from 'vitest'
import { cleanDialogueTags, continuityWarnings } from '@/lib/batch-workflow/rewrite-continuity'
import { stagedChecks } from '@/lib/batch-workflow/rewrite-gates'
import type { PackageAudit } from '@/lib/batch-workflow/package-agent'

const scene = { sceneIndex: 1, durationSec: 14, location: '厨房', visualAction: '她起身端起盘子', dialogue: '妈妈：饭已经做好了', beat: '摆桌' }
const source = JSON.stringify([[1,'厨房','她起身端起盘子','妈妈：饭已经做好了']])
const audit = () => ({ events: [], issues: [] } as unknown as PackageAudit)

describe('S2 continuity', () => {
  it('only cleans the isolated speaker delivery tag', () => {
    expect(cleanDialogueTags('甲（dialogue）：好\n乙（喘）：dialogue\n丙(dialogue):慢些')).toBe('甲：好\n乙（喘）：dialogue\n丙:慢些')
  })
  it('uses intervening seconds and explicit cues, including the beat of a time transition', () => {
    const warnings = continuityWarnings([
      { ...scene, visualAction:'蒸锅开火，门外传来急促脚步声', onscreenText:'留言条：我们已进城', dialogue:'卧室在这，不用爬楼梯' },
      { ...scene, sceneIndex: 2, durationSec: 172, beat: '到点揭锅', visualAction: '揭开蒸锅盖' },
      { ...scene, sceneIndex: 3, visualAction:'推门进屋', dialogue:'那纸条我看了，收拾二楼的卧室', highlightNote:'他以为娘还在家' },
    ])
    expect(warnings).toHaveLength(3)
    expect(warnings.every(w => w.scenes.join() === '1,3')).toBe(true)
    expect(warnings.some(w => w.message.includes('172 秒'))).toBe(true)
  })
})

describe('staged evidence and bounded repairs', () => {
  it.each(['duplicate', 'unrelated', 'unknown', 'wrong-scene', 'empty', 'P0'])('stops on %s evidence', async mode => {
    const report = audit()
    const gates = stagedChecks(report, 'G1 G4', source, async () => ({ checks: ['源事件与人物关系','核心事实与授权边界','商品与承诺'].map(rule => ({
      rule, quote: mode === 'unrelated' ? '从未出现' : '她起身端起盘子', result: mode === 'unknown' ? 'unknown' : mode === 'P0' ? 'issue' : 'pass',
      severity: mode === 'P0' ? 'P0' : 'none', finding: mode === 'duplicate' ? '重复同一条结论' : mode === 'empty' ? '' : `核对过${rule}的证据`,
    })) }), [])
    await expect(gates.check(mode === 'wrong-scene' ? 'G3' : 'G1', null, [scene])).rejects.toThrow()
    expect(report.gates?.[0].passed).toBe(false)
  })
  it.each(['protected','commercial','persistent'])('never applies %s edits to the original draft', async mode => {
    const report = audit()
    let repairs = 0
    const gates = stagedChecks(report, 'G1 G4', source, async (action, prompt) => {
      if (action.startsWith('repair_')) {
        const before = '她起身端起盘子' + '。'.repeat(repairs++)
        return { edits: [{ scene: 1, field: 'visualAction', before, after: before + (mode === 'commercial' ? '下单包邮' : '。') }] }
      }
      expect(prompt).toContain('逐场审核')
      return { checks: [{ rule: '场1', scene: 1, quote:'她起身端起盘子', finding: '人物没有起身的空间', result:'issue', severity:'P1' }] }
    }, mode === 'protected' ? ['盘子'] : [])
    await expect(gates.finish({}, [scene])).rejects.toThrow(mode === 'persistent' ? '两轮' : '受保护')
    expect(repairs).toBe(mode === 'persistent' ? 2 : 1)
    expect(scene.visualAction).toBe('她起身端起盘子')
  })
})
