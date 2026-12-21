import { readdirSync } from 'node:fs'
import { join, relative, sep } from 'node:path'
import { expect, it } from 'vitest'
import { scripts } from '../../../package.json'

function collect(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
    const file = join(dir, entry.name)
    if (entry.isDirectory()) return collect(file)
    return /\.test\.tsx?$/.test(file) ? [relative(process.cwd(), file).split(sep).join('/')] : []
  })
}

it('keeps every integration test reachable from test:all and each test path nonempty', () => {
  const files = collect('tests/integration')
  const commands = scripts['test:all'].split(' && ').map(s => scripts[s.replace(/^npm run /, '') as keyof typeof scripts])
  const targets = commands.flatMap(cmd => cmd.match(/tests\/integration\/[\w./-]+/g) || [])
  const matches = (target: string, path: string) => path === target || path.startsWith(`${target}/`)
  expect(files.filter(path => !targets.some(target => matches(target, path)))).toEqual([])
  expect(targets.filter(target => !files.some(path => matches(target, path)))).toEqual([])
  expect(commands.find(cmd => cmd.includes('tests/integration/projects'))).toContain('NORI_ASSETS_DB_TEST=1')
  expect(commands.find(cmd => cmd.includes('tests/integration/projects'))).toContain('NORI_CORNER_DB_TEST=1')
})
