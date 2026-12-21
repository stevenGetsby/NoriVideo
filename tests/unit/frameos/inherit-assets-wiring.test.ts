import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { INHERITED_FROM_KEY, inheritedMaterialMetadata, materialOrigin } from '@/lib/frameos/material-inherit'
import { replacementMaterialMetadata } from '@/lib/frameos/material-supersede'

function source(file: string): string {
  return fs.readFileSync(path.join(process.cwd(), file), 'utf8')
}

describe('inherited copies in staff statistics', () => {
  it('excludes inherited rows from every upload and retention query', () => {
    const stats = source('src/lib/account/activity-stats.ts')
    const guarded = new RegExp(`m\\.source (?:=|<>) 'upload'\\s+AND JSON_EXTRACT\\(m\\.metadata, '\\$\\.${INHERITED_FROM_KEY}'\\) IS NULL`, 'g')
    // Upload totals, retention (produced assets) and the per-person detail scope.
    expect(stats.match(guarded)).toHaveLength(3)
    expect(stats.match(new RegExp(`'\\$\\.${INHERITED_FROM_KEY}'`, 'g'))).toHaveLength(3)
  })
})

describe('who may change an inherited copy', () => {
  it('keeps replacement restricted while allowing clip trash with a workflow reference check', () => {
    for (const file of [
      'src/app/api/frameos/materials/[materialId]/route.ts',
      'src/app/api/frameos/materials/bulk-delete/route.ts',
      'src/lib/frameos/material-replace-image.ts',
    ]) {
      const text = source(file)
      if (file.endsWith('material-replace-image.ts')) {
        expect(text).toContain('isUserManagedMaterial(')
        expect(text).not.toContain('canTrashMaterial(')
      } else {
        expect(text).toContain('canTrashMaterial(')
        expect(text).toContain('workflowClipConflicts(')
      }
      expect(text, file).not.toMatch(/material\.source !== 'upload'/)
    }
    expect(source('src/app/api/frameos/materials/[materialId]/route.ts')).toContain('workflowMediaLinks(')
    expect(source('src/app/api/frameos/materials/bulk-delete/route.ts')).toContain('workflowMediaLinks(')
  })

  it('turns a replaced inherited picture into a fresh upload', () => {
    const copy = inheritedMaterialMetadata(
      { assetCategory: 'character', voiceMaterialId: 'voice-1' },
      { projectId: 'p1', projectName: '第一集', materialId: 'm1' },
      'voice-copy',
    )
    expect(materialOrigin({ source: 'creative', metadata: copy })).toBe('inherited')

    const replaced = replacementMaterialMetadata(
      copy,
      'copy-1',
      { originalName: '新形象.png', mimeType: 'image/png', sizeBytes: 10, width: 1, height: 1 },
      'voice-copy',
    )
    expect(replaced).not.toHaveProperty(INHERITED_FROM_KEY)
    expect(replaced).toMatchObject({ assetCategory: 'character', voiceMaterialId: 'voice-copy' })
    expect(materialOrigin({ source: 'upload', metadata: replaced })).toBe('uploaded')
  })
})

describe('origin badges and duplicate collapsing in the pickers', () => {
  it('collapses duplicates in the canvas assets panel and the picker, but never in the trash or the management library', () => {
    const panel = source('src/features/canvas/components/CanvasProjectAssets.tsx')
    expect(panel).toContain("deduplicate: '1'")
    expect(panel).toContain('${total} 项可用素材')
    const picker = source('src/components/frameos/materials/MaterialPickerDialog.tsx')
    expect(picker).toContain("activeScope === 'trash'")
    expect(picker).toMatch(/if \(activeScope !== 'trash'\) \{\s*params\.set\('deduplicate', '1'\)/)
    expect(picker).toContain("['pinnedId', id]")
    expect(picker).toContain('nori-origin-inherited')
    expect(source('src/components/frameos/views/FosMaterialLibrary.tsx')).not.toMatch(/collapseInheritedDuplicates|deduplicate/)
    expect(source('src/components/frameos/views/FosAssetLibrary.tsx')).not.toMatch(/collapseInheritedDuplicates|deduplicate/)
  })

  it('paints the inherited badge with a solid colour', () => {
    const css = source('src/styles/frameos-replica.css')
    const rule = css.match(/\.nori-origin-inherited\s*\{[^}]*\}/)?.[0] ?? ''
    expect(rule).toMatch(/background: (?:#123a36|rgb\(var\(--nori-t-123a36\)\));/)
    expect(rule).toMatch(/color: (?:#5eead4|rgb\(var\(--nori-t-5eead4\)\));/)
    expect(rule).not.toMatch(/gradient/i)
  })
})

describe('create dialog wiring', () => {
  it('offers inheritance for canvas and batch workflow and blocks an incomplete choice', () => {
    const dialog = source('src/components/frameos/CreateProjectDialog.tsx')
    expect(dialog.match(/<InheritAssetsSection inherit=\{inherit\} sources=\{inheritSources\} \/>/g)).toHaveLength(2)
    expect(dialog).toContain("if ((draft.creationMode === 'canvas' || draft.creationMode === 'batch_workflow') && inherit.issue)")
    expect(dialog).toContain('setError(inherit.issue)')
    expect(dialog).toContain('inheritSourceProjectId: inherit.request.sourceProjectId, inheritMaterialIds: inherit.request.materialIds')
  })

  it('posts the choice for supported modes with at least one asset', () => {
    const client = source('src/components/frameos/FosProjectsClient.tsx')
    expect(client).toContain("(draft.creationMode === 'canvas' || draft.creationMode === 'batch_workflow') && draft.inheritSourceProjectId")
    expect(client).toContain('if (draft.inheritSourceProjectId && inheritMaterialIds.length > 0) {')
    expect(client).toContain("form.set('inheritSourceProjectId', draft.inheritSourceProjectId)")
    expect(client).toContain("form.set('inheritMaterialIds', JSON.stringify(inheritMaterialIds))")
  })

  it('reads the source library through the shared paginated helper', () => {
    const hook = source('src/components/frameos/works/useInheritAssets.ts')
    expect(hook).toContain("scope: 'project'")
    expect(hook).toContain("sync: '1'")
    expect(hook).toContain('fetchAllFrameosMaterials(params, controller.signal)')
    expect(hook).toContain('items.filter(isInheritableMaterial)')
  })
})
