import { createRequire } from 'node:module'
import { mkdir, readFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import path from 'node:path'
import postcss from 'postcss'
import tailwindcss from '@tailwindcss/postcss'
import { build } from 'esbuild'

const root = process.cwd()
const { chromium } = createRequire(path.join(process.env.NORI_BROWSER_TOOLS_DIR || root, 'package.json'))('playwright-core')
const requireTs = createRequire(import.meta.url)
requireTs('tsx/cjs')
const { BUILTIN_WORKFLOW_SKILLS, BUILTIN_WORKFLOW_TEMPLATES, BUILTIN_SHORT_DRAMA_COMMERCE_TEMPLATE } = requireTs('../../src/lib/batch-workflow/builtin-presets')
const { DEFAULT_WORKFLOW_MODEL_CONFIG } = requireTs('../../src/lib/batch-workflow/types')
const artifacts = path.join(root, process.env.BW_OUT || 'test-results/batch-workflow-ui')
await mkdir(artifacts, { recursive: true })

const bundle = await build({
  entryPoints: ['tests/browser/batch-workflow-ui.fixture.tsx'], bundle: true, splitting: true, write: false,
  format: 'esm', jsx: 'automatic', platform: 'browser', outdir: '/fixture', external: ['tailwindcss'],
  alias: {
    '@': path.join(root, 'src'),
    '@/i18n/navigation': path.join(root, 'tests/browser/stubs/navigation.tsx'),
    'next/navigation': path.join(root, 'tests/browser/stubs/navigation.tsx'),
    'next-auth/react': path.join(root, 'tests/browser/stubs/next-auth-react.ts'),
    'next-intl': path.join(root, 'tests/browser/stubs/next-intl.ts'),
    'next/image': path.join(root, 'tests/browser/stubs/next-image.tsx'),
  },
  define: { 'process.env.NODE_ENV': '"production"', 'process.env': '{}' },
})
const assets = new Map(bundle.outputFiles.filter((asset) => asset.path.endsWith('.js')).map((asset) => [asset.path, asset.contents]))
const globalCss = await readFile('src/app/globals.css', 'utf8')
const bundleCss = bundle.outputFiles.filter((asset) => asset.path.endsWith('.css')).map((asset) => asset.text).join('\n')
const styles = (await postcss([tailwindcss()]).process(`${globalCss}\n${bundleCss}`, { from: path.join(root, 'src/app/globals.css'), map: false })).css

const swatch = (label, bg, fg = '#fff', ratio = '9:16') => {
  const [w, h] = ratio === '16:9' ? [960, 540] : ratio === '1:1' ? [720, 720] : [540, 960]
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}"><rect width="100%" height="100%" fill="${bg}"/><circle cx="${w / 2}" cy="${h * 0.38}" r="${Math.min(w, h) * 0.16}" fill="${fg}" fill-opacity=".22"/><rect x="${w * 0.28}" y="${h * 0.56}" width="${w * 0.44}" height="${h * 0.3}" rx="${w * 0.12}" fill="${fg}" fill-opacity=".16"/><text x="50%" y="${h - 48}" text-anchor="middle" font-family="PingFang SC, sans-serif" font-size="${Math.round(w / 16)}" fill="${fg}" fill-opacity=".8">${label}</text></svg>`
}
const media = {
  'lin.svg': swatch('林晚 · 女主', '#7d6b5d'),
  'gu.svg': swatch('顾沉 · 男主', '#3e4a5c'),
  'mom.svg': swatch('婆婆 · 反派', '#6b4e4e'),
  'office.svg': swatch('总裁办公室', '#4c5d58', '#fff', '16:9'),
  'bedroom.svg': swatch('主卧', '#8a7a68', '#fff', '16:9'),
  'pillow.svg': swatch('云感蚕丝枕', '#c8bfb2', '#3a332b', '1:1'),
  ...Object.fromEntries(Array.from({ length: 8 }, (_, i) => [`shot-${i + 1}.svg`, swatch(`镜 ${i + 1}`, ['#4b5563', '#5b4b43', '#3f5149', '#584a5c', '#4a4f5f', '#5f5440', '#3d4f5e', '#5c4747'][i])])),
}

const server = createServer(async (request, response) => {
  const url = new URL(request.url, 'http://fixture')
  if (assets.has(url.pathname)) return response.writeHead(200, { 'Content-Type': 'text/javascript' }).end(assets.get(url.pathname))
  if (url.pathname === '/fixture.css') return response.writeHead(200, { 'Content-Type': 'text/css' }).end(styles)
  if (url.pathname.startsWith('/fixture-media/')) {
    const body = media[url.pathname.slice('/fixture-media/'.length)]
    if (body) return response.writeHead(200, { 'Content-Type': 'image/svg+xml' }).end(body)
    return response.writeHead(404).end()
  }
  if (url.pathname.startsWith('/public/')) {
    try { return response.writeHead(200).end(await readFile(path.join(root, decodeURIComponent(url.pathname)))) } catch { return response.writeHead(404).end() }
  }
  response.writeHead(200, { 'Content-Type': 'text/html' }).end('<!doctype html><html lang="zh"><meta charset="utf-8"><link rel="stylesheet" href="/fixture.css"><div id="root"></div><script type="module" src="/fixture/batch-workflow-ui.fixture.js"></script>')
})
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
const base = `http://127.0.0.1:${server.address().port}`
const m = (name) => `${base}/fixture-media/${name}`

const now = Date.now()
const iso = (offsetMin) => new Date(now - offsetMin * 60_000).toISOString()
const skillFor = (stage) => BUILTIN_WORKFLOW_SKILLS.find((s) => s.stage === stage && s.track === 'short_drama_commerce') || BUILTIN_WORKFLOW_SKILLS.find((s) => s.stage === stage)
const stageState = (stage, status, extra = {}) => {
  const skill = skillFor(stage)
  return { status, skillSlug: skill?.slug || stage, skillId: skill?.id || null, skillName: skill?.name || null, skillVersion: skill?.version || 1, qcStatus: status === 'pending' ? undefined : 'passed', attempt: status === 'pending' ? 0 : 1, startedAt: status === 'pending' ? null : iso(40), finishedAt: ['approved', 'completed', 'waiting_review'].includes(status) ? iso(38) : null, durationMs: 41000, ...extra }
}

const s1 = {
  sourceMode: 'video_analysis', title: '婆婆嫌我乱花钱，结果老公一句话让她闭嘴', genre: '家庭反转 · 带货',
  summary: '女主网购一只蚕丝枕被婆婆当众数落败家，男主回家后揭穿婆婆偷偷用了一整晚，反转后自然带出产品卖点。',
  estimatedDurationSec: 46, hookAnalysis: '前 3 秒用婆婆摔快递的冲突镜头抓注意力，第 18 秒反转，第 38 秒自然露出产品与价格。',
  characters: [
    { name: '林晚', role: '女主 / 儿媳', traits: '隐忍、聪明，会过日子', visualNote: '米色家居服，低马尾' },
    { name: '顾沉', role: '男主 / 丈夫', traits: '护妻、冷幽默', visualNote: '深灰西装，刚下班' },
    { name: '婆婆', role: '反派 / 喜剧担当', traits: '嘴硬心软，爱面子', visualNote: '碎花衬衫，老花镜' },
  ],
  locations: [{ name: '客厅', description: '暖色调中式客厅，傍晚' }, { name: '主卧', description: '清晨柔光，床品整洁' }],
  props: [{ name: '云感蚕丝枕', description: '白色，带金色包边，快递盒包装' }, { name: '快递盒', description: '印有品牌 logo' }],
  beats: [
    { beatIndex: 0, timecode: '00:00–00:03', sceneHeading: '客厅 · 傍晚', visualAction: '婆婆把快递盒重重摔在茶几上', dialogue: '婆婆：三百多一个枕头？你当钱是大风刮来的！', hookNote: '冲突开场' },
    { beatIndex: 1, timecode: '00:03–00:11', sceneHeading: '客厅 · 傍晚', visualAction: '林晚低头解释，婆婆不依不饶', dialogue: '林晚：妈，这是蚕丝的，对颈椎好。', voiceover: '' },
    { beatIndex: 2, timecode: '00:11–00:18', sceneHeading: '客厅 · 傍晚', visualAction: '顾沉推门进来，看了一眼快递盒', dialogue: '顾沉：妈，昨晚睡得好吗？' },
    { beatIndex: 3, timecode: '00:18–00:27', sceneHeading: '主卧 · 闪回', visualAction: '闪回：婆婆半夜偷偷抱走枕头', dialogue: '', voiceover: '原来她早就试过了', hookNote: '反转' },
    { beatIndex: 4, timecode: '00:27–00:38', sceneHeading: '客厅 · 傍晚', visualAction: '婆婆脸红，嘴硬说“一般般”', dialogue: '婆婆：……也就那样吧，再给我买一个。' },
    { beatIndex: 5, timecode: '00:38–00:46', sceneHeading: '主卧 · 清晨', visualAction: '产品特写，林晚微笑', dialogue: '', voiceover: '云感蚕丝枕，今天下单第二个半价', hookNote: 'CTA' },
  ],
  fullScriptText: '【客厅·傍晚】婆婆把快递盒重重摔在茶几上……',
}
const s2 = {
  title: '三百块的枕头，婆婆偷偷睡了一夜', styleTag: '家庭反转 · 强冲突', rewriteSummary: '把“被数落”改成“当众审判”，冲突提前到第 1 秒；反转改为婆婆的打呼声被录下，喜剧感更强。',
  changeHighlights: ['开场冲突提前到第 1 秒', '新增“录音反转”桥段', '产品卖点改为婆婆亲口说出', 'CTA 改成限时第二件半价'],
  hookLine3s: '“三百多一个枕头？你当钱是大风刮来的！”', estimatedDurationSec: 44,
  conflictArc: { hook: '婆婆当众摔快递', escalation: '亲戚视频通话围观', twistOrReveal: '老公放出婆婆的打呼录音', climaxOrDemo: '婆婆抱着枕头不撒手', ctaOrEnding: '第二件半价，今晚下单' },
  characters: [
    { name: '林晚', role: '女主', persona: '表面隐忍，实则留了一手', voiceTone: '温柔克制' },
    { name: '顾沉', role: '男主', persona: '护妻、冷幽默', voiceTone: '低沉、带笑意' },
    { name: '婆婆', role: '反派', persona: '嘴硬心软', voiceTone: '大嗓门、方言感' },
  ],
  scenes: [
    { sceneIndex: 0, location: '客厅', beat: '冲突', visualAction: '婆婆举起快递盒当众质问', dialogue: '婆婆：三百多一个枕头？你当钱是大风刮来的！', durationSec: 6, highlightNote: '开场冲突提前' },
    { sceneIndex: 1, location: '客厅', beat: '升级', visualAction: '婆婆打开视频通话给亲戚看', dialogue: '婆婆：大家评评理！', durationSec: 8 },
    { sceneIndex: 2, location: '客厅', beat: '反转', visualAction: '顾沉掏出手机放出打呼录音', dialogue: '顾沉：妈，这是您昨晚在主卧的录音。', durationSec: 10, highlightNote: '新增录音反转' },
    { sceneIndex: 3, location: '主卧', beat: '高潮', visualAction: '婆婆抱着枕头不撒手', dialogue: '婆婆：这枕头……我先替你们试试。', durationSec: 10 },
    { sceneIndex: 4, location: '主卧', beat: 'CTA', visualAction: '产品特写 + 价格贴片', dialogue: '', voiceover: '云感蚕丝枕，第二件半价', onscreenText: '今晚下单 第二件半价', durationSec: 10 },
  ],
  fullScriptText: '……',
}
const asset = (id, kind, name, roleOrUsage, file, status = 'ready', extra = {}) => ({
  id, kind, name, aliases: [], roleOrUsage, description: `${name}的标准形象`, imagePrompt: `${name}，写实电影感，柔和自然光`, aspectRatio: kind === 'location' ? '16:9' : '9:16',
  status, materialId: status === 'ready' ? `mat-${id}` : null, imageUrl: status === 'ready' ? m(file) : null, storageKey: null,
  versions: status === 'ready' ? [{ versionIndex: 0, materialId: `mat-${id}`, imageUrl: m(file), prompt: `${name}`, aspectRatio: '9:16', source: 'generated', status: 'ready', createdAt: iso(30) }] : [],
  selectedVersionIndex: 0, ...extra,
})
const s3 = {
  styleBible: '写实电影感，暖色家居，浅景深；人物皮肤质感自然，避免过度磨皮。', colorPalette: '米白 / 胡桃木 / 暖橙点缀', lightingDirection: '傍晚侧逆光 + 室内暖光',
  items: [
    asset('a-lin', 'character', '林晚', '女主 · 儿媳', 'lin.svg', 'ready', { voiceProfile: '温柔女声', voiceMaterialTitle: '温柔女声 02' }),
    asset('a-gu', 'character', '顾沉', '男主 · 丈夫', 'gu.svg'),
    asset('a-mom', 'character', '婆婆', '反派 · 喜剧担当', 'mom.svg'),
    asset('a-living', 'location', '客厅', '主场景', 'office.svg'),
    asset('a-bedroom', 'location', '主卧', '反转与 CTA', 'bedroom.svg', 'processing'),
    asset('a-pillow', 'prop', '云感蚕丝枕', '带货主角', 'pillow.svg'),
  ],
  readyCount: 5, totalCount: 6, pendingCount: 1, failedCount: 0,
}
const shotTitles = ['婆婆摔快递', '视频通话围观', '录音反转', '婆婆抱枕不撒手', '产品特写', '价格贴片']
const s4 = {
  aspectRatio: '9:16', totalDurationSec: 44, pacingStyle: '快切 · 强冲突', videoModelKey: 'nori::norivideo2.5', supportsFirstLastFrame: true, allowedDurationRange: { min: 4, max: 12 },
  shots: shotTitles.map((title, i) => ({
    shotId: `shot-${i + 1}`, shotIndex: i, sceneIndex: Math.min(i, 4), title, durationSec: [6, 8, 10, 8, 6, 6][i], shotType: ['中景', '近景', '特写', '中景', '特写', '全景'][i],
    cameraMovement: ['缓推', '手持跟拍', '固定', '环绕', '微距推进', '固定'][i], visualDescription: `${title}的画面`,
    videoPrompt: `@婆婆 在 @客厅 ${title}，手持镜头轻微晃动，暖色侧逆光，电影感`, dialogue: i === 0 ? '婆婆：三百多一个枕头？' : '', referencedAssetIds: ['a-mom', 'a-living'], referencedAssetNames: ['婆婆', '客厅'], inputMode: 'image', negativeConstraints: '不要字幕水印',
  })),
}
const take = (i, status, extra = {}) => ({ takeIndex: 0, taskId: `task-${i}`, prompt: s4.shots[i].videoPrompt, modelKey: 'nori::norivideo2.5', inputMode: 'image', aspectRatio: '9:16', resolution: '720p', durationSec: s4.shots[i].durationSec, generateAudio: true, status, posterUrl: status === 'ready' ? m(`shot-${i + 1}.svg`) : null, videoUrl: null, submittedAt: iso(20), completedAt: status === 'ready' ? iso(12) : null, ...extra })
const s5 = {
  modelKey: 'nori::norivideo2.5', aspectRatio: '9:16', resolution: '720p', generateAudio: true, inputMode: 'image',
  shots: s4.shots.map((shot, i) => ({ shotId: shot.shotId, shotIndex: i, title: shot.title, durationSec: shot.durationSec, prompt: shot.videoPrompt, referencedAssetIds: shot.referencedAssetIds,
    takes: i < 4 ? [take(i, 'ready')] : i === 4 ? [take(i, 'processing')] : [take(i, 'failed', { errorMessage: '上游超时，可重试' })], selectedTakeIndex: 0 })),
  readyCount: 4, totalCount: 6, pendingCount: 1, failedCount: 1,
}

const snapshot = { ...BUILTIN_SHORT_DRAMA_COMMERCE_TEMPLATE, modelConfig: DEFAULT_WORKFLOW_MODEL_CONFIG, stageParams: {} }
const item = (id, index, title, currentStage, states, outputs, status = 'waiting_review') => ({
  id, batchRunId: 'run-1', revision: 3, executionKey: null, index, title, currentStage, status,
  inputPayload: { sourceType: 'video', sourceVideoUrl: null, sourceVideoFileName: `${title}.mp4` },
  stageStates: Object.fromEntries(['script_analysis', 'script_rewrite', 'asset_extraction', 'storyboard', 'video_gen'].map((stage) => [stage, stageState(stage, states[stage] || 'pending')])),
  stageOutputs: outputs, errorMessage: null, hasPendingAsyncTasks: false, createdAt: iso(90), updatedAt: iso(5),
})
const fullItem = item('item-1', 0, '婆婆嫌我乱花钱', 'video_gen', { script_analysis: 'approved', script_rewrite: 'approved', asset_extraction: 'approved', storyboard: 'approved', video_gen: 'waiting_review' }, { script_analysis: s1, script_rewrite: s2, asset_extraction: s3, storyboard: s4, video_gen: s5 })
const items = [
  fullItem,
  item('item-2', 1, '闺蜜抢我男友反被打脸', 'script_rewrite', { script_analysis: 'approved', script_rewrite: 'waiting_review' }, { script_analysis: { ...s1, title: '闺蜜抢我男友反被打脸' }, script_rewrite: { ...s2, title: '闺蜜抢我男友反被打脸' } }),
  item('item-3', 2, '外卖小哥竟是隐藏富豪', 'script_analysis', {}, {}, 'queued'),
]
const run = (overrides = {}) => ({
  id: 'run-1', userId: 'user-1', createdById: 'user-1', workId: null, projectId: 'proj-1', templateId: snapshot.id, templateSnapshot: snapshot, modelConfig: DEFAULT_WORKFLOW_MODEL_CONFIG,
  title: '11 月 · 家庭反转带货', track: 'short_drama_commerce', runMode: 'gated', status: 'waiting_review', totalItems: items.length, completedItems: 0, failedItems: 0, hasPendingAsyncTasks: false,
  createdAt: iso(120), updatedAt: iso(5), items, ...overrides,
})
const videoModel = (key, name, extra = {}) => ({ modelKey: key, name, available: true, configured: true, firstLastFrame: true, supportGenerateAudio: true, options: { durationOptions: [4, 5, 6, 8, 10, 12], resolutionOptions: ['480p', '720p', '1080p'], aspectRatioOptions: ['9:16', '16:9', '1:1'] }, ...extra })
const genConfig = {
  textModels: [{ modelKey: 'nori::nori-gpt', name: 'Nori GPT', available: true, configured: true }, { modelKey: 'deepseek::deepseek-v3', name: 'DeepSeek V3', available: true }],
  imageModels: [{ modelKey: 'nori::nori-image', name: 'Nori Image', available: true, configured: true, options: { resolutionOptions: ['1K', '2K'] } }],
  videoModels: [videoModel('nori::norivideo2.5', 'NoriVideo 2.5'), videoModel('nori::seedance-pro', 'Seedance Pro')],
}

async function open({ admin = false, empty = false, theme = 'light', viewport = { width: 1440, height: 900 } } = {}) {
  const page = await browser.newPage({ viewport, deviceScaleFactor: 1 })
  page.on('pageerror', (error) => issues.push(`${admin ? 'admin' : 'student'}: ${error.message}`))
  page.on('console', (msg) => {
    if (process.env.BW_DEBUG) console.error('console', msg.type(), msg.text().slice(0, 400))
    if (msg.type() === 'error' && !/Failed to load resource/.test(msg.text())) issues.push(`console: ${msg.text()}`)
  })
  await page.route('**/*', async (route) => {
    const url = new URL(route.request().url())
    if (url.origin !== base) return route.abort()
    if (!url.pathname.startsWith('/api/')) return route.continue()
    const p = url.pathname
    if (process.env.BW_DEBUG) console.error('api', route.request().method(), p + url.search)
    let payload = {}
    if (p === '/api/batch-workflow/skills') payload = { skills: BUILTIN_WORKFLOW_SKILLS }
    else if (p === '/api/batch-workflow/templates') payload = { templates: BUILTIN_WORKFLOW_TEMPLATES }
    else if (p === '/api/batch-workflow/runs') payload = { runs: empty ? [] : [run({ items: undefined }), run({ id: 'run-2', title: '10 月 · 霸总系列', items: undefined, status: 'completed', createdAt: iso(60 * 24 * 9) })] }
    else if (/^\/api\/batch-workflow\/runs\/[^/]+(\/sync)?$/.test(p)) payload = { run: run() }
    else if (p === '/api/frameos/generation-config') payload = genConfig
    else if (p === '/api/projects') payload = { projects: [{ id: 'proj-1', name: '家庭反转带货' }, { id: 'proj-2', name: '霸总系列' }] }
    else if (p.startsWith('/api/projects/')) payload = { project: { name: '家庭反转带货' } }
    else if (p === '/api/frameos/materials') payload = { materials: [], items: [] }
    return route.fulfill({ status: 200, json: payload })
  })
  const query = new URLSearchParams({ theme, ...(admin ? { admin: '1' } : {}) })
  await page.goto(`${base}/?${query}`)
  try {
    await page.waitForSelector(empty ? '.wf-empty' : '.wf-stage-node', { timeout: 15000 })
  } catch (error) {
    await page.screenshot({ path: path.join(artifacts, 'failed-open.png') })
    console.error(issues.join('\n'), (await page.content()).slice(0, 3000))
    throw error
  }
  await page.waitForTimeout(400)
  return page
}

const browser = await chromium.launch({ headless: true, executablePath: process.env.NORI_CHROME_EXECUTABLE || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' })
const issues = []
const shots = []
const snap = async (page, name, options = {}) => { const file = path.join(artifacts, `${name}.png`); await page.screenshot({ path: file, ...options }); shots.push(file) }
const only = (process.env.BW_ONLY || '').split(',').filter(Boolean)
const want = (name) => only.length === 0 || only.some((prefix) => name.startsWith(prefix))
const stages = ['script_analysis', 'script_rewrite', 'asset_extraction', 'storyboard', 'video_gen']

try {
  if (want('student')) {
    const page = await open()
    for (const [i, stage] of stages.entries()) {
      await page.click(`.wf-stage-node[data-stage="${stage}"]`)
      await page.waitForTimeout(350)
      await snap(page, `student-s${i + 1}`)
    }
    const scroll = await page.$('.wf-workbench-scroll')
    if (scroll) { await page.click('.wf-stage-node[data-stage="video_gen"]'); await page.waitForTimeout(200); await snap(page, 'student-s5-full', { fullPage: false }) }
    for (const [stage, name] of [['script_analysis', 's1'], ['asset_extraction', 's3'], ['storyboard', 's4']]) {
      await page.click(`.wf-stage-node[data-stage="${stage}"] .wf-stage-title`)
      await page.waitForTimeout(250)
      await page.evaluate(() => { const el = document.querySelector('.wf-workbench-scroll'); if (el) el.scrollTop = 640 })
      await page.waitForTimeout(250)
      await snap(page, `student-${name}-scrolled`)
      await page.evaluate(() => { const el = document.querySelector('.wf-workbench-scroll'); if (el) el.scrollTop = 0 })
    }
    for (const [stage, name] of [['script_rewrite', 's2'], ['storyboard', 's4']]) {
      await page.click(`.wf-stage-node[data-stage="${stage}"] .wf-stage-title`)
      await page.waitForTimeout(250)
      const regen = page.locator('.wf-stage-toolbar button[aria-expanded]').first()
      if (await regen.count()) { await regen.click(); await page.waitForTimeout(250); await snap(page, `student-${name}-regen`); await regen.click() }
    }
    await page.click('.wf-stage-node[data-stage="script_rewrite"]')
    await page.locator('.wf-rail-item').nth(1).click().catch(() => {})
    await page.waitForTimeout(300)
    await snap(page, 'student-item2-s2')
    const modelTrigger = page.locator('.wf-model-trigger').first()
    if (await modelTrigger.count()) {
      await modelTrigger.click()
      await page.waitForTimeout(250)
      await snap(page, 'student-model-menu')
      await page.locator('.wf-model-menu-row').first().click()
      await page.waitForTimeout(300)
      await snap(page, 'student-model-config')
      await page.keyboard.press('Escape')
    }
    await page.close()
  }
  if (want('admin')) {
    const page = await open({ admin: true })
    await page.click('.wf-stage-node[data-stage="script_rewrite"] .wf-stage-title')
    await page.waitForTimeout(300)
    await snap(page, 'admin-s2')
    const dock = page.getByRole('button', { name: /调优/ }).first()
    if (await dock.count()) { await dock.click(); await page.waitForTimeout(500); await snap(page, 'admin-dock') }
    await page.close()
  }
  if (want('dark')) {
    const page = await open({ theme: 'dark' })
    await snap(page, 'dark-s5')
    await page.close()
  }
  if (want('empty')) {
    const page = await open({ empty: true })
    await snap(page, 'empty')
    const create = page.locator('.wf-empty-actions .wf-btn-primary').first()
    if (await create.count()) {
      await create.click(); await page.waitForTimeout(400); await snap(page, 'create-modal')
      const more = page.locator('.wf-modal .wf-disclosure').first()
      if (await more.count()) { await more.click(); await page.waitForTimeout(200); await snap(page, 'create-modal-more') }
    }
    await page.close()
  }
  if (want('narrow')) {
    const page = await open({ viewport: { width: 1180, height: 760 } })
    await snap(page, 'narrow-s5')
    await page.close()
  }
} finally {
  await browser.close()
  server.close()
}
console.log(JSON.stringify({ shots: shots.map((file) => path.relative(root, file)), issues }, null, 2))
