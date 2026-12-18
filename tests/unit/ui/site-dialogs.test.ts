import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, it } from 'vitest'

// Keep the common fallback under the same rule as feature code. Browser-owned
// file selection, permission requests and beforeunload are independent of this API.
it('uses the site confirmation, notification and text entry components across src', () => {
  const violations: string[] = []
  function inspect(dir: string) {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name)
      if (entry.isDirectory()) inspect(path)
      else if (/\.[jt]sx?$/.test(path)) {
        const text = readFileSync(path, 'utf8')
        if (
          /\b(?:window|globalThis|self)\s*(?:\?*\.\s*(?:alert|confirm|prompt)|\[['"](?:alert|confirm|prompt)['"]\])\s*(?:\?\.)?\s*\(/.test(
            text,
          )
        )
          violations.push(path)
      }
    }
  }
  inspect('src')
  expect(violations, 'Use confirmAction, promptText or notify from @/lib/ui/feedback').toEqual([])
})
