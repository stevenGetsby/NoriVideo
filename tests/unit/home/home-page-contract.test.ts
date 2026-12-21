import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import path from 'node:path'

const source = (file: string) => readFileSync(path.join(process.cwd(), file), 'utf8')

describe('LanmiaoTV public home contracts', () => {
  it('routes workspace root directly to creator signin (or workspace when logged in) while isolating admin surface', () => {
    const page = source('src/app/[locale]/page.tsx')
    expect(page).toContain('getServerSession(')
    expect(page).toContain('AUTHENTICATED_HOME_PATHNAME')
    expect(page).toContain("'/auth/signin'")
    expect(page).toContain("resolveAppSurface() === 'admin'")
    expect(page).toContain("resolveAppSurface() === 'combined'")
    expect(page).toContain('resolveRequestSurface(')
    expect(page).toContain("requestHeaders.get('x-forwarded-port')")
  })
})
