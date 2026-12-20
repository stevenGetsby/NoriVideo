import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { projectEntryHref } from '@/lib/projects/navigation'
import { normalizeWorkProject } from '@/components/frameos/works/types'

function readSource(relativePath: string): string {
  return fs.readFileSync(path.join(process.cwd(), relativePath), 'utf8')
}

describe('work covers follow the project creation mode', () => {
  it('normalizes creationMode and falls back to the workflow default', () => {
    expect(normalizeWorkProject({ id: 'p1', creationMode: 'canvas' })?.creationMode).toBe('canvas')
    expect(normalizeWorkProject({ id: 'p1', creation_mode: 'canvas' })?.creationMode).toBe('canvas')
    expect(normalizeWorkProject({ id: 'p1', creationMode: 'workflow' })?.creationMode).toBe('workflow')
    expect(normalizeWorkProject({ id: 'p1' })?.creationMode).toBe('workflow')
    expect(normalizeWorkProject({ id: 'p1', creationMode: 'unknown' })?.creationMode).toBe('workflow')
  })

  it('keeps the API select and the panel entry links aligned with creationMode', () => {
    const service = readSource('src/lib/works/service.ts')
    const panels = readSource('src/components/frameos/works/FosWorkPanels.tsx')

    expect(service).toContain('creationMode: true')

    expect(projectEntryHref('a b', 'workflow')).toBe('/workflow/a%20b/workbench-premium2')
    expect(projectEntryHref('a b', 'canvas')).toBe('/workflow/a%20b/workbench-premium2/canvas')
    expect(projectEntryHref('a b', 'batch_workflow')).toBe('/workflow/a%20b/batch')
    expect(panels).toContain('const entryHref = projectEntryHref(project.id, project.creationMode)')
    expect(panels).toContain('<Link href={{ pathname: entryHref }} className="works-project-running-enter">进入作品</Link>')
    expect(panels).toContain('href={{ pathname: entryHref }}\n        className="works-project-main"')

    expect(panels).toContain("const isCanvas = project.creationMode === 'canvas'")
    expect(panels).toContain('href={{ pathname: isCanvas ? workbenchHref : canvasHref }}')
    expect(panels).toContain("data-testid={isCanvas ? 'project-card-workbench-entry' : 'project-card-canvas-entry'}")
    expect(panels).toContain("{isCanvas ? '工作台' : '进入画布'}")
    expect(panels).toContain('data-testid="project-card-canvas-menu-entry"')
  })
})
