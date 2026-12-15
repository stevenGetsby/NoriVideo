/**
 * Built-in 5-Stage Workflow Presets:
 * - 3 Track Templates: `short_drama_commerce` (default), `drama_remake`, `film_style_remake`
 * - Unified System Default Skills across all tracks (promoted from caoshuang's production-proven S1–S4 skills):
 *     S1 script_analysis  (1, shared across all tracks) — S1-视频剧本分析与台词说话人校正
 *     S2 script_rewrite   (1, shared across all tracks) — S2-带货短剧洗稿
 *     S3 asset_extraction (1, shared across all tracks) — S3-实体归并与无限数量视觉资产提取
 *     S4 storyboard       (1, shared across all tracks) — 标准分镜与视频提示词（场景景别融合版）
 * - S5 video_gen runs directly on S4 storyboard prompts and global video model settings (no Skill needed).
 *
 * All tracks share the exact same 5-stage engine and unified system default skills;
 * workspace custom skills/templates merge on top.
 */

import { BUILTIN_SKILL_PACKAGE_FILES } from './builtin-skill-packages.generated'
import { normalizeSkillPackage, trySyncStructuredAssetsFromPackage } from './skill-package'
import {
  WORKFLOW_TRACK_DRAMA_REMAKE,
  WORKFLOW_TRACK_FILM_STYLE_REMAKE,
  WORKFLOW_TRACK_SHORT_DRAMA_COMMERCE,
  type WorkflowSkillDTO,
  type WorkflowSkillModelPreferences,
  type WorkflowSkillQcRules,
  type WorkflowStage,
  type WorkflowTemplateDTO,
} from './types'

const BUILTIN_TIMESTAMP = '2026-11-27T00:00:00.000Z'

export const BUILTIN_SKILL_ID_PREFIX = 'builtin-skill:'
export const BUILTIN_TEMPLATE_ID_PREFIX = 'builtin-template:'

export function isBuiltinSkillId(id: string): boolean {
  return id.startsWith(BUILTIN_SKILL_ID_PREFIX)
}

export function isBuiltinTemplateId(id: string): boolean {
  return id.startsWith(BUILTIN_TEMPLATE_ID_PREFIX)
}

function buildBuiltinSkillFromPackage(params: {
  slug: string
  name: string
  track: string
  stage: WorkflowStage
  version: number
  changeNote: string
  isDefault: boolean
  description: string
  outputSchema: Record<string, unknown>
  modelPreferences: WorkflowSkillModelPreferences
  qcRules: WorkflowSkillQcRules
}): WorkflowSkillDTO {
  const files = BUILTIN_SKILL_PACKAGE_FILES[params.slug] || {}
  const skillPackage = normalizeSkillPackage(
    { dirName: params.slug, files },
    {
      slug: params.slug,
      name: params.name,
      track: params.track,
      stage: params.stage,
      version: params.version,
      description: params.description,
      outputSchema: params.outputSchema,
      qcRules: params.qcRules,
    },
  )
  const syncedAssets = trySyncStructuredAssetsFromPackage(skillPackage)
  const schemaWithRequired = syncedAssets.outputSchema
    ? {
        ...params.outputSchema,
        ...(Array.isArray(syncedAssets.outputSchema.required)
          ? { required: syncedAssets.outputSchema.required }
          : {}),
      }
    : params.outputSchema

  return {
    id: `${BUILTIN_SKILL_ID_PREFIX}${params.slug}`,
    userId: null,
    isBuiltin: true,
    slug: params.slug,
    name: skillPackage.frontmatter.name || params.name,
    track: params.track,
    stage: params.stage,
    version: params.version,
    parentSkillId: null,
    changeNote: params.changeNote,
    isDefault: params.isDefault,
    description: skillPackage.frontmatter.description || params.description,
    systemPrompt: skillPackage.instructions,
    fewShotExamples: syncedAssets.fewShotExamples ?? [],
    outputSchema: schemaWithRequired,
    modelPreferences: params.modelPreferences,
    qcRules: params.qcRules,
    skillPackage,
    createdAt: BUILTIN_TIMESTAMP,
    updatedAt: BUILTIN_TIMESTAMP,
  }
}

export const BUILTIN_WORKFLOW_SKILLS: readonly WorkflowSkillDTO[] = [
  // STAGE 1: script_analysis (1 Unified Builtin Skill shared across all tracks)
  buildBuiltinSkillFromPackage({
    slug: 'sa-commerce-viral-deconstruct',
    name: 'S1-视频剧本分析与台词说话人校正',
    track: WORKFLOW_TRACK_SHORT_DRAMA_COMMERCE,
    stage: 'script_analysis',
    version: 2,
    changeNote: '统一 S1 剧本分析为标准 Agent Skill 包结构（SKILL.md + references + assets + scripts/helper.py）',
    isDefault: true,
    description: '忠实逐镜拆解原视频剧情、人物、场景、物品与视听信息，按五级声源口型证据严格校正每句台词的 speaker、delivery、span 与时间戳，供 S2/S3/S4 直接消费。',
    outputSchema: {
      type: 'object',
      required: ['title', 'summary', 'estimatedDurationSec', 'characters', 'locations', 'props', 'beats', 'fullScriptText'],
    },
    modelPreferences: {
      temperature: 0.25,
      defaultStageParams: {
        samplingPreset: 'standard',
        detectSceneCuts: true,
      },
    },
    qcRules: {
      checklist: ['每句输入台词逐字保留无删改', '按五级证据准确校正说话人与发声方式', '角色/场景/物品仅保留实际出镜实体'],
    },
  }),

  // STAGE 2: script_rewrite (1 Unified Builtin Skill shared across all tracks)
  buildBuiltinSkillFromPackage({
    slug: 'rw-commerce-twist-hook',
    name: 'S2-带货短剧洗稿',
    track: WORKFLOW_TRACK_SHORT_DRAMA_COMMERCE,
    stage: 'script_rewrite',
    version: 3,
    changeNote: 'v3：采用标准 Agent Skill 包结构，拆出换皮/实拍规范、对照范例与时长校验脚本',
    isDefault: true,
    description: '保留原视频剧情骨架、情绪曲线、景别推进与自然时长，按洗稿强度（轻/中/重）全片统一换皮人物/场景/道具与口语台词，直接输出可审校、可开拍的标准分段剧本。',
    outputSchema: {
      type: 'object',
      required: ['title', 'styleTag', 'rewriteSummary', 'changeHighlights', 'hookLine3s', 'estimatedDurationSec', 'conflictArc', 'characters', 'scenes', 'fullScriptText'],
    },
    modelPreferences: {
      temperature: 0.65,
      defaultStageParams: {
        rewriteIntensity: 'medium',
        targetDurationSec: null,
        tone: '爽感快节奏',
      },
    },
    qcRules: {
      minShots: 1,
      forbiddenKeywords: ['绝对第一', '国家级', '根治', '100%有效', '永久治愈'],
      checklist: ['全片人名/地名/道具统一换皮零旧名泄露', '每段 visualAction 含景别动作链且 dialogue 逐句口语化', '总时长与主要节拍守恒', '无违规极限词'],
    },
  }),

  // STAGE 3: asset_extraction (1 Unified Builtin Skill shared across all tracks)
  buildBuiltinSkillFromPackage({
    slug: 'ae-commerce-product-cast',
    name: 'S3-实体归并与无限数量视觉资产提取',
    track: WORKFLOW_TRACK_SHORT_DRAMA_COMMERCE,
    stage: 'asset_extraction',
    version: 5,
    changeNote: 'v5：采用标准 Agent Skill 包结构，将三视图模板、三类因果变体规则与拓扑校验脚本模块化拆分',
    isDefault: true,
    description: '完整提取剧本中所有实际出场的独立角色、场景和关键物品（不限数量），对人物、物品、环境三类全部执行「主体图文生图定型 + 因果变体必经 sourceAssetId 图生图锁一致」主次限制，防后续视频因果穿帮；所有角色采用 16:9 左侧 3:4 正面人脸特写 + 右侧纯白方块遮脸正/侧/背全身三视图标准构图。',
    outputSchema: {
      type: 'object',
      required: ['styleBible', 'colorPalette', 'lightingDirection', 'items'],
    },
    modelPreferences: {
      temperature: 0.35,
      defaultStageParams: {
        artStyle: '商业短剧高质感实拍',
        preferWorkspaceReuse: false,
        autoGenerateImages: false,
      },
    },
    qcRules: {
      maxChars: 900,
      checklist: [
        '角色图严格执行 16:9 左侧大脸特写 + 右侧纯白方块遮脸三视图构图',
        '人物/物品/环境三类均按主体（文生图）+ 因果变体（sourceAssetId 图生图）严格主次拆分，前后隔离不穿帮',
        '全量提取不限数量且 aliases=[]，所有 imagePrompt <= 900 字符且场景空镜无人物',
      ],
    },
  }),

  // STAGE 4: storyboard (1 Unified Builtin Skill shared across all tracks)
  buildBuiltinSkillFromPackage({
    slug: 'sb-seedance-fast-commerce',
    name: '标准分镜与视频提示词（无穿帮连续性融合版）',
    track: WORKFLOW_TRACK_SHORT_DRAMA_COMMERCE,
    stage: 'storyboard',
    version: 3,
    changeNote: 'v3：采用标准 Agent Skill 包结构，拆出六段式防穿帮规范、13秒4切镜范例与分镜脚本校验器',
    isDefault: true,
    description: '工业级防穿帮多切镜分镜标准：强制锁定[出镜角色-物品-场景]、角色-声线绑定、【素材与场景状态】画面左右站位、单人运动隔离、逐字台词、【表演】汇总与【关键锁定】跨镜交接，杜绝角色变脸/分身/换装穿帮与道具瞬移。',
    outputSchema: {
      type: 'object',
      required: ['aspectRatio', 'pacingStyle', 'shots'],
    },
    modelPreferences: {
      temperature: 0.4,
      aspectRatio: '9:16',
      defaultStageParams: {},
    },
    qcRules: {
      minShots: 1,
      checklist: [
        '包含[出镜角色-物品-场景]、角色-声线绑定、【素材与场景状态】、【表演】与【关键锁定】防穿帮结构',
        '单人运动隔离防漂移，人物/物品/环境三类因果变体精准切换不穿帮',
        '所有出画资产均使用 S3 精确 @资产名 绑定且台词逐字准确无花字',
      ],
    },
  }),
]

// =========================================================================
// 3 Built-in Track Templates (all running on the unified 5-stage engine)
// =========================================================================

export const BUILTIN_SHORT_DRAMA_COMMERCE_TEMPLATE: WorkflowTemplateDTO = {
  id: `${BUILTIN_TEMPLATE_ID_PREFIX}short-drama-commerce-v2`,
  userId: null,
  isBuiltin: true,
  slug: 'short-drama-commerce-v2',
  name: '短剧带货',
  track: WORKFLOW_TRACK_SHORT_DRAMA_COMMERCE,
  description: '拆解爆款带货视频（或直接粘贴剧本）→ 爽文反转/闺蜜种草洗稿 → 角色/场景/商品定妆与批量出图 → Seedance 2.5 @资产快节奏分镜 → 批量多 Take 出片并一键展开至无限画布。',
  isDefault: true,
  stages: [
    {
      stage: 'script_analysis',
      label: 'S1 剧本解析',
      skillSlug: 'sa-commerce-viral-deconstruct',
      skillId: `${BUILTIN_SKILL_ID_PREFIX}sa-commerce-viral-deconstruct`,
      gateMode: 'manual_review',
      enabled: true,
      modelKey: null,
      options: { samplingPreset: 'standard', detectSceneCuts: true },
    },
    {
      stage: 'script_rewrite',
      label: 'S2 剧本洗稿',
      skillSlug: 'rw-commerce-twist-hook',
      skillId: `${BUILTIN_SKILL_ID_PREFIX}rw-commerce-twist-hook`,
      gateMode: 'manual_review',
      enabled: true,
      modelKey: null,
      options: { rewriteIntensity: 'medium', targetDurationSec: null, tone: '爽感快节奏' },
    },
    {
      stage: 'asset_extraction',
      label: 'S3 解析资产 & 出图',
      skillSlug: 'ae-commerce-product-cast',
      skillId: `${BUILTIN_SKILL_ID_PREFIX}ae-commerce-product-cast`,
      gateMode: 'manual_review',
      enabled: true,
      modelKey: null,
      options: { artStyle: '商业短剧高质感实拍', preferWorkspaceReuse: false, autoGenerateImages: false },
    },
    {
      stage: 'storyboard',
      label: 'S4 处理分镜',
      skillSlug: 'sb-seedance-fast-commerce',
      skillId: `${BUILTIN_SKILL_ID_PREFIX}sb-seedance-fast-commerce`,
      gateMode: 'manual_review',
      enabled: true,
      modelKey: null,
      options: {},
    },
    {
      stage: 'video_gen',
      label: 'S5 批量生视频',
      skillSlug: '',
      skillId: null,
      gateMode: 'auto',
      enabled: true,
      modelKey: null,
      options: {},
    },
  ],
  createdAt: BUILTIN_TIMESTAMP,
  updatedAt: BUILTIN_TIMESTAMP,
}

export const BUILTIN_DRAMA_REMAKE_TEMPLATE: WorkflowTemplateDTO = {
  id: `${BUILTIN_TEMPLATE_ID_PREFIX}drama-remake-v1`,
  userId: null,
  isBuiltin: true,
  slug: 'drama-remake-v1',
  name: '爆款短剧 / 漫剧二创',
  track: WORKFLOW_TRACK_DRAMA_REMAKE,
  description: '拉片拆解爆款剧作节拍 → 高能二创人设换皮与反转加码 → 漫剧/国漫角色场景资产出图 → 高张力正反打分镜 → 批量生视频与抽卡选片。',
  isDefault: false,
  stages: [
    {
      stage: 'script_analysis',
      label: 'S1 剧本解析',
      skillSlug: 'sa-commerce-viral-deconstruct',
      skillId: `${BUILTIN_SKILL_ID_PREFIX}sa-commerce-viral-deconstruct`,
      gateMode: 'manual_review',
      enabled: true,
      modelKey: null,
      options: { samplingPreset: 'standard', detectSceneCuts: true },
    },
    {
      stage: 'script_rewrite',
      label: 'S2 剧本洗稿',
      skillSlug: 'rw-commerce-twist-hook',
      skillId: `${BUILTIN_SKILL_ID_PREFIX}rw-commerce-twist-hook`,
      gateMode: 'manual_review',
      enabled: true,
      modelKey: null,
      options: { rewriteIntensity: 'medium', targetDurationSec: null, tone: '高能强反转' },
    },
    {
      stage: 'asset_extraction',
      label: 'S3 解析资产 & 出图',
      skillSlug: 'ae-commerce-product-cast',
      skillId: `${BUILTIN_SKILL_ID_PREFIX}ae-commerce-product-cast`,
      gateMode: 'manual_review',
      enabled: true,
      modelKey: null,
      options: { artStyle: '高精国漫剧场版厚涂', preferWorkspaceReuse: false, autoGenerateImages: false },
    },
    {
      stage: 'storyboard',
      label: 'S4 处理分镜',
      skillSlug: 'sb-seedance-fast-commerce',
      skillId: `${BUILTIN_SKILL_ID_PREFIX}sb-seedance-fast-commerce`,
      gateMode: 'manual_review',
      enabled: true,
      modelKey: null,
      options: {},
    },
    {
      stage: 'video_gen',
      label: 'S5 批量生视频',
      skillSlug: '',
      skillId: null,
      gateMode: 'auto',
      enabled: true,
      modelKey: null,
      options: {},
    },
  ],
  createdAt: BUILTIN_TIMESTAMP,
  updatedAt: BUILTIN_TIMESTAMP,
}

export const BUILTIN_FILM_STYLE_REMAKE_TEMPLATE: WorkflowTemplateDTO = {
  id: `${BUILTIN_TEMPLATE_ID_PREFIX}film-style-remake-v1`,
  userId: null,
  isBuiltin: true,
  slug: 'film-style-remake-v1',
  name: '影视风格翻拍',
  track: WORKFLOW_TRACK_FILM_STYLE_REMAKE,
  description: '精细解析原片视听调度与影调 → 电影美学迁移与对白精简重构 → 35mm 电影级定妆与置景出图 → 长镜头推轨分镜 → 高清视频生成与画布精修。',
  isDefault: false,
  stages: [
    {
      stage: 'script_analysis',
      label: 'S1 剧本解析',
      skillSlug: 'sa-commerce-viral-deconstruct',
      skillId: `${BUILTIN_SKILL_ID_PREFIX}sa-commerce-viral-deconstruct`,
      gateMode: 'manual_review',
      enabled: true,
      modelKey: null,
      options: { samplingPreset: 'detailed', detectSceneCuts: true },
    },
    {
      stage: 'script_rewrite',
      label: 'S2 剧本洗稿',
      skillSlug: 'rw-commerce-twist-hook',
      skillId: `${BUILTIN_SKILL_ID_PREFIX}rw-commerce-twist-hook`,
      gateMode: 'manual_review',
      enabled: true,
      modelKey: null,
      options: { rewriteIntensity: 'heavy', targetDurationSec: null, tone: '电影感高级克制' },
    },
    {
      stage: 'asset_extraction',
      label: 'S3 解析资产 & 出图',
      skillSlug: 'ae-commerce-product-cast',
      skillId: `${BUILTIN_SKILL_ID_PREFIX}ae-commerce-product-cast`,
      gateMode: 'manual_review',
      enabled: true,
      modelKey: null,
      options: { artStyle: '35mm电影胶片实拍质感', preferWorkspaceReuse: false, autoGenerateImages: false },
    },
    {
      stage: 'storyboard',
      label: 'S4 处理分镜',
      skillSlug: 'sb-seedance-fast-commerce',
      skillId: `${BUILTIN_SKILL_ID_PREFIX}sb-seedance-fast-commerce`,
      gateMode: 'manual_review',
      enabled: true,
      modelKey: null,
      options: {},
    },
    {
      stage: 'video_gen',
      label: 'S5 批量生视频',
      skillSlug: '',
      skillId: null,
      gateMode: 'auto',
      enabled: true,
      modelKey: null,
      options: { aspectRatio: '16:9' },
    },
  ],
  createdAt: BUILTIN_TIMESTAMP,
  updatedAt: BUILTIN_TIMESTAMP,
}

export const BUILTIN_WORKFLOW_TEMPLATES: readonly WorkflowTemplateDTO[] = [
  BUILTIN_SHORT_DRAMA_COMMERCE_TEMPLATE,
]

const LEGACY_BUILTIN_WORKFLOW_TEMPLATES: readonly WorkflowTemplateDTO[] = [
  BUILTIN_SHORT_DRAMA_COMMERCE_TEMPLATE,
  BUILTIN_DRAMA_REMAKE_TEMPLATE,
  BUILTIN_FILM_STYLE_REMAKE_TEMPLATE,
]

const LEGACY_BUILTIN_SKILL_SLUG_ALIASES: Readonly<Record<string, string>> = {
  'sa-drama-beat-extract': 'sa-commerce-viral-deconstruct',
  'sa-film-cinematography-parse': 'sa-commerce-viral-deconstruct',
  'skill-s1-fui894': 'sa-commerce-viral-deconstruct',
  'rw-commerce-bestie-talk': 'rw-commerce-twist-hook',
  'rw-drama-plot-remake': 'rw-commerce-twist-hook',
  'rw-film-style-transfer': 'rw-commerce-twist-hook',
  'skill-s2-ockr9r': 'rw-commerce-twist-hook',
  'ae-anime-manhua-assets': 'ae-commerce-product-cast',
  'ae-cinematic-realism-assets': 'ae-commerce-product-cast',
  'skill-s3-cplsdu': 'ae-commerce-product-cast',
  'ae-commerce-product-cast-custom-juhq': 'ae-commerce-product-cast',
  'ae-commerce-product-cast-custom-iau6': 'ae-commerce-product-cast',
  'sb-drama-cinematic-cuts': 'sb-seedance-fast-commerce',
  'sb-film-longtake-grammar': 'sb-seedance-fast-commerce',
  'skill-s4-sdn2je': 'sb-seedance-fast-commerce',
}

export const UNIFIED_CROSS_TRACK_STAGES: readonly WorkflowStage[] = [
  'script_analysis',
  'script_rewrite',
  'asset_extraction',
  'storyboard',
] as const

export function canonicalBuiltinSkillSlug(slug: string): string {
  return LEGACY_BUILTIN_SKILL_SLUG_ALIASES[slug] || slug
}

/**
 * True ONLY when `slug` (and optional `stage`) directly matches a static built-in
 * baseline Skill in `BUILTIN_WORKFLOW_SKILLS` (ignoring legacy alias redirects).
 */
export function isStaticBuiltinSkillSlug(slug: string, stage?: WorkflowStage): boolean {
  const trimmed = slug.trim()
  if (!trimmed) return false
  return BUILTIN_WORKFLOW_SKILLS.some(
    (skill) => skill.slug === trimmed && (!stage || skill.stage === stage),
  )
}

export function getBuiltinWorkflowSkills(filter?: {
  track?: string
  stage?: WorkflowStage
}): WorkflowSkillDTO[] {
  return BUILTIN_WORKFLOW_SKILLS
    .filter((skill) => (
      (!filter?.track || skill.track === filter.track || UNIFIED_CROSS_TRACK_STAGES.includes(skill.stage))
      && (!filter?.stage || skill.stage === filter.stage)
    ))
    .map((skill) => structuredClone(skill))
}

export function getBuiltinWorkflowSkillById(skillId: string): WorkflowSkillDTO | null {
  const direct = BUILTIN_WORKFLOW_SKILLS.find((skill) => skill.id === skillId)
  if (direct) return structuredClone(direct)
  if (skillId.startsWith(BUILTIN_SKILL_ID_PREFIX)) {
    const slug = skillId.slice(BUILTIN_SKILL_ID_PREFIX.length)
    const canonical = canonicalBuiltinSkillSlug(slug)
    if (canonical !== slug) {
      const aliased = BUILTIN_WORKFLOW_SKILLS.find((skill) => skill.slug === canonical)
      return aliased ? structuredClone(aliased) : null
    }
  }
  return null
}

export function getBuiltinWorkflowSkillBySlug(slug: string, stage?: WorkflowStage): WorkflowSkillDTO | null {
  const canonical = canonicalBuiltinSkillSlug(slug)
  const found = BUILTIN_WORKFLOW_SKILLS.find(
    (skill) => skill.slug === canonical && (!stage || skill.stage === stage),
  )
  return found ? structuredClone(found) : null
}

export function getBuiltinWorkflowTemplates(track?: string): WorkflowTemplateDTO[] {
  return BUILTIN_WORKFLOW_TEMPLATES
    .filter((tpl) => !track || tpl.track === track)
    .map((tpl) => structuredClone(tpl))
}

export function getBuiltinWorkflowTemplateById(templateId: string): WorkflowTemplateDTO | null {
  const direct = BUILTIN_WORKFLOW_TEMPLATES.find((tpl) => tpl.id === templateId || tpl.slug === templateId)
  if (direct) return structuredClone(direct)
  const legacy = LEGACY_BUILTIN_WORKFLOW_TEMPLATES.find((tpl) => tpl.id === templateId || tpl.slug === templateId)
  return legacy ? structuredClone(BUILTIN_SHORT_DRAMA_COMMERCE_TEMPLATE) : null
}
