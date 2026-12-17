// A stage supplies the evidence corpus and the identifiers it expects back. Never
// follow model-supplied paths or trust a model's label without an exact quotation.
export type EvidenceDocument = {
  source: string; label: string; text: string; scene?: number; change?: string
}
export type EvidenceTarget = {
  rule: string; change?: string; eligible?: string[]
}
export type Verification = {
  rule: string; scene: number; result: 'fixed' | 'issue' | 'unknown'; quote: string; finding: string
  origin?: string; warning?: string; reported?: 'fixed' | 'issue' | 'unknown'
}

export function verifyEvidence(targets: EvidenceTarget[], rows: unknown, documents: EvidenceDocument[]): Verification[] {
  const list = Array.isArray(rows) ? rows : []
  return targets.map(({rule, change, eligible}) => {
    const matches = list.filter(x => x?.rule === rule)
    const row = matches.length === 1 ? matches[0] : undefined
    const scene = Number.isSafeInteger(row?.scene) && row.scene > 0 ? row.scene : 0
    const quote = typeof row?.quote === 'string' ? row.quote.trim() : ''
    const finding = typeof row?.finding === 'string' ? row.finding.trim() : ''
    const reported = ['fixed','issue','unknown'].includes(row?.result) ? row.result : undefined
    const base = { rule, scene, quote, finding, reported }
    const invalid = (warning: string): Verification => ({...base, result:'unknown', warning})
    if (!row) return invalid(matches.length ? '复查条目重复' : '未返回此项')
    const shortDuration = /^\d{1,3}$/.test(quote) && documents.some(d=>d.scene===scene && d.change?.endsWith('/durationSec') &&
      (d.change===change || eligible?.includes(d.change)) && d.text===quote)
    if (!reported || finding.length < 6 || (quote.length < 4 && !shortDuration)) return invalid('结论或原文摘录不完整')
    const matching = documents.filter(d => d.text.includes(quote) && (row.source == null || d.source === row.source))
    // A defect may occur in an unchanged part of the work. Certifying a fix
    // requires evidence in the actual replacement, including the correct field.
    if (change || (reported === 'fixed' && eligible)) {
      const hit = matching.find(d => d.change && (change ? d.change === change : eligible?.includes(d.change)) && d.scene === scene)
      if (!hit) return invalid('未在对应修改中找到原文')
      return {...base, result:reported, origin:hit.label}
    }
    const exact = matching.filter(d => (d.scene || 0) === scene)
    const candidates = exact.length ? exact : matching
    if (!candidates.length) return invalid('未找到原文摘录')
    if (candidates.length > 1 && !exact.length) return invalid('摘录出现在多个位置，需核对来源')
    const hit = candidates[0]
    const warning = !exact.length ? '摘录位置与标注不一致' : undefined
    return {...base, result:warning && reported === 'fixed' ? 'unknown' : reported, origin:hit.label, warning}
  })
}

// Same record, neighboring actions and explicit dependencies are atomic. Joining
// components is transitive, so selecting a group can never split a dependency.
export function verificationGroups(changes: {key:string; scene:number; field:string; dependsOn?:string[]}[], rows: Verification[]) {
  const groups: typeof changes[] = []
  for (const change of changes) {
    const related = groups.filter(g => g.some(c => c.scene === change.scene ||
      (c.field === change.field && Math.abs(c.scene - change.scene) === 1) ||
      c.dependsOn?.includes(change.key) || change.dependsOn?.includes(c.key)))
    for (const group of related) groups.splice(groups.indexOf(group),1)
    groups.push([...related.flat(),change])
  }
  return groups.sort((a,b)=>Math.min(...a.map(c=>c.scene))-Math.min(...b.map(c=>c.scene))).map(group => {
    const keys = group.map(c => c.key)
    return { keys, ready:group.every(c => rows.some(r => r.rule === c.key && r.result === 'fixed') &&
      (!c.dependsOn || c.dependsOn.every(k => keys.includes(k)))) }
  })
}
