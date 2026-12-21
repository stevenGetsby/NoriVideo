import assert from 'node:assert/strict'

// BW_ONLY=workflow-safety node tests/browser/batch-workflow-ui.browser.mjs
export async function checkWorkflowSafety({ open, run, fullItem, snapshot, asset, skills }) {
  const item = structuredClone(fullItem)
  const out = item.stageOutputs
  out.script_analysis.chapters = Array.from({ length: 80 }, (_, i) => ({ chapterIndex: i + 1, title: `章节${i + 1}`, timecode: '00:00' }))
  const list = out.asset_extraction.items
  list.splice(4, 1, asset('blank', 'prop', '空资产', '', '', 'pending'))
  list.push(asset('ref', 'location', '场景反打', '', '', 'pending', { referenceImageUrl: 'ref' }))
  const skill = { ...skills.find(s => s.stage === 'storyboard'), stage: 'storyboard', id: 'stored', slug: 'stored', version: 2,
    persistedPackage: true, packageOrigin: 'stored', skillPackage: undefined }
  const templateSnapshot = { ...snapshot, stages: snapshot.stages.map(s => s.stage === 'storyboard'
    ? { ...s, skillId: skill.id, skillSlug: skill.slug, gateMode: 'manual_review' } : s) }
  const model = run({ items: [item], templateSnapshot })
  const posts = []
  const page = await open({ posts, handler: ({ p, method, body }) => {
    if (p.endsWith('/skills')) return { skills: [skill, ...skills] }
    if (p.endsWith('/runs')) return { runs: [model] }
    if (p.endsWith('/run-1') || p.endsWith('/sync')) return { run: model }
    if (method === 'POST' && p.endsWith('/assets') && JSON.parse(body).action === 'delete_imageless') {
      assert.deepEqual(JSON.parse(body), { action: 'delete_imageless', assetItemIds: ['blank'], confirmed: true, expectedRevision: 3 })
      out.asset_extraction.items = list.filter(a => a.id !== 'blank')
      item.revision++
      return { run: model, removed: 1 }
    }
  } })
  page.setDefaultTimeout(4000)
  const stage = name => page.locator(`.wf-stage-node[data-stage="${name}"]`).click()
  await stage('script_rewrite')
  await page.getByRole('button', { name: '重新洗稿', exact: true }).first().click()
  const chapters = page.locator('.wf-chapter-range')
  for (const width of [1440, 390, 320]) {
    await page.setViewportSize({ width, height: 820 })
    const last = chapters.getByText('第80章', { exact: true })
    await last.click()
    assert.equal(await last.getAttribute('aria-pressed'), 'true')
    assert.equal(await chapters.locator('button').count(), 81)
    assert.ok(await chapters.evaluate(el => {
      const pills = el.querySelector('.wf-param-pills')
      const parent = el.closest('.wf-stage-params-bar').getBoundingClientRect()
      const button = pills.lastElementChild.getBoundingClientRect()
      return pills.scrollWidth <= pills.clientWidth + 1 && button.right <= Math.min(parent.right, innerWidth) + 1 &&
        button.left >= Math.max(0, parent.left) - 1 && document.documentElement.scrollWidth <= innerWidth + 1
    }), `chapter overflow at ${width}`)
    await chapters.getByText('整剧', { exact: true }).click()
    assert.equal(await last.getAttribute('aria-pressed'), 'false')
    console.log('chapters', width, 'passed')
  }
  await page.setViewportSize({ width: 1440, height: 900 })
  await stage('asset_extraction')
  const cleanup = page.getByTestId('wf-clean-imageless')
  const dialog = page.getByRole('alertdialog')
  await cleanup.click()
  assert.match(await dialog.innerText(), /无法撤销/)
  await dialog.getByText('取消', { exact: true }).click()
  assert.equal(posts.filter(p => p.path.endsWith('/assets')).length, 0)
  await cleanup.click()
  await dialog.getByText('确认删除 1 个').click()
  await page.waitForFunction(() => document.querySelector('[data-testid="wf-clean-imageless"]')?.textContent.includes('· 0'))
  assert.equal(posts.filter(p => p.path.endsWith('/assets')).length, 1)
  assert.equal(await page.getByTestId('wf-asset-reverse-angle').count(), 1)
  console.log('cleanup cancel/confirm and manual reverse passed')
  await stage('storyboard')
  const requests = []
  await page.route('**/items/item-1/step', route => {
    requests.push(route.request().postDataJSON())
    return route.fulfill({ status: 403, json: { error: { message: '执行设置被拒绝', code: 'FORBIDDEN' } } })
  })
  await page.getByTestId('wf-s4-regenerate').click()
  await dialog.getByText('确认按量生成').click()
  await page.getByText(/执行失败：/).first().waitFor()
  assert.equal(requests.length, 1)
  assert.equal(requests[0].stageParamsOverride.packageAgentV2.parallelScenes, true)
  assert.equal(await page.getByText('重试保存').count(), 0)
  console.log('member S4 and execution error passed')
  await page.route('**/items/item-1/review', route => route.fulfill({ status: 400, json: { error: { message: '草稿保存被拒绝', code: 'INVALID_PARAMS' } } }))
  await page.getByTestId('wf-s4-bottom-add-shot').click()
  await page.getByTestId('wf-s4-regenerate').click()
  await dialog.getByText('保存并重跑').click()
  await page.getByText('重试保存').click()
  await page.getByText(/有未保存修改/).first().waitFor()
  assert.equal(requests.length, 1)
  console.log('failed save retained edits and retry did not run a step')
  await page.close()
}
