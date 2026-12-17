// An ordered list under an explicit process heading is a suggestion, not authorization.
// Only user-selected preparation steps can run. Final output remains the stage's contract.
export function discoverSteps(markdown: string) {
  let scope = false, fence = false
  const steps = new Set<string>()
  for (const raw of markdown.replace(/^---\r?\n[\s\S]*?\r?\n---\s*/, '').split(/\r?\n/)) {
    const line = raw.trim()
    if (/^(```|~~~)/.test(line)) { fence = !fence; continue }
    if (fence) continue
    if (/^#{1,6}\s/.test(line)) {
      scope = /(?:流程|步骤|执行顺序|工作模式与阶段|\b(?:workflow|procedure|steps|process|execution order)\b)/i.test(line) && !/示例|example/i.test(line)
      continue
    }
    if (!scope) continue
    const match = /^(?:[-*+] |(?:step\s*)?\d{1,2}[、.):：]\s*|第[一二三四五六七八九十\d]+步[：: ]+)(.+)$/i.exec(line)
    if (match && match[1].length <= 400) steps.add(match[1].trim())
    const checkpoints = /(?:确认点|checkpoints)\s*[:：]\s*(.+)$/i.exec(line)
    if (checkpoints && /[①-⑳]/.test(checkpoints[1])) {
      for (const title of checkpoints[1].split(/[。.!！]/)[0].split(/[①-⑳]/).map(t=>t.replace(/[；;、]+$/, '').trim()).filter(Boolean)) {
        if (title.length <= 80 && steps.size < 32) steps.add(`核对${title}（需要确认时询问用户）`)
      }
    }
    if (steps.size >= 32) break
  }
  return [...steps]
}
export type StepResult = { step: string; finding: string; quote: string }
export async function runSteps(steps: string[], source: string, invoke: (request: string, index: number) => Promise<Record<string,unknown>>, results: StepResult[] = []) {
  for (const [index, step] of steps.entries()) {
    const request = JSON.stringify({ step, source, previous: results })
    const { result, finding, quote } = await invoke(request, index)
    if (result !== 'pass' || typeof finding !== 'string' || finding.trim().length < 4 || finding.length > 1800 ||
        typeof quote !== 'string' || quote.trim().length < 4 || quote.length > 400 || !source.includes(quote)) {
      throw Error(`准备步骤 ${index+1} 未通过或缺少可定位的原文证据，已停止后续生成。`)
    }
    results.push({step,finding,quote})
  }
  return results
}
