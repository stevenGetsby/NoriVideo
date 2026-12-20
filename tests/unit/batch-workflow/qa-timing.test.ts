import { expect, it } from 'vitest'
import { buildOriginalScriptFromPastedText } from '@/lib/batch-workflow/types'
import { formatDurationMs } from '@/components/batch-workflow/stages/Stage5ExportModal'

const parse = (range: string) => buildOriginalScriptFromPastedText({ pastedScript: `Shot 2 ${range}\n动作：起身` })
it('preserves the same ten seconds in long mm:ss and hh:mm:ss scripts', () => {
  const pad = (n: number) => String(n).padStart(2, '0')
  for (let i = 0; i <= 120; i++) {
    for (const stamp of [pad(i), `${pad(Math.floor(i / 60))}:${pad(i % 60)}`]) {
      const result = parse(`${stamp}:00-${stamp}:10`)
      expect(result.beats[0], stamp).toMatchObject({ startSec: i * 60, endSec: i * 60 + 10, explicitTiming: true })
      expect(result.estimatedDurationSec).toBe(10)
    }
  }
})
it.each(['00:02-00:02','00:03-00:02','00:75-00:80','00:61:00-00:61:02'])('flags invalid shot timing %s', range => {
  expect(parse(range).groupIssue).toContain('时间码')
})
it('rounds before splitting minutes and seconds', () => {
  for (let i = 2; i <= 60; i++) {
    expect(formatDurationMs(i * 60000 - 501)).toBe(`${i - 1}分59秒`)
    expect(formatDurationMs(i * 60000 - 500)).toBe(`${i}分00秒`)
  }
})
