import { getOpenLuxModelDefinition } from '@/lib/providers/openlux/catalog'
import type { PlatformModelRouteEntry } from '@/lib/service-config'
import { VIDEO_UNDERSTANDING_MODEL_OPTIONS } from '@/lib/batch-workflow/types'

export const defaultGroups = [
  {
    id: 'workflow',
    title: '视频工作流',
    hint: '新建工作流生效。未指定视频模型时优先使用可用的 HappyWan 特价版。',
    fields: [
      ['videoUnderstandingModel', 'S1 视频视觉理解', 'vision'],
      ['textModel', 'S2–S4 文本推理', 'llm'],
      ['imageModel', 'S3 资产出图', 'image'],
      ['videoModel', 'S5 视频生成', 'video'],
    ],
  },
  {
    id: 'canvas',
    title: '无限画布',
    hint: '用于新节点，已有节点保留选定模型。喵导对话沿用独立设置。',
    fields: [
      ['textModel', '文本生成', 'llm'],
      ['imageModel', '图片生成', 'image'],
      ['editModel', '图片编辑', 'image'],
      ['storyboardModel', '分镜出图', 'image'],
      ['videoModel', '视频生成', 'video'],
    ],
  },
  {
    id: 'toolbox',
    title: '工具箱',
    hint: '没有已保存草稿时生效。',
    fields: [
      ['imageModel', '图片生成', 'image'],
      ['videoModel', '视频生成', 'video'],
    ],
  },
  {
    id: 'production',
    title: '剧集制作',
    hint: '剧本和资产环节优先保留作品及个人设置。分镜视频用于镜头制作页。',
    fields: [
      ['analysisModel', '剧本分析与资产提取', 'llm'],
      ['characterModel', '角色出图', 'image'],
      ['locationModel', '场景出图', 'image'],
      ['storyboardModel', '分镜出图', 'image'],
      ['editModel', '图片编辑', 'image'],
      ['videoModel', '分镜视频', 'video'],
    ],
  },
  {
    id: 'assets',
    title: '素材库',
    hint: '角色和场景分开设置，已有个人选择优先。',
    fields: [
      ['analysisModel', '素材设计与分析', 'llm'],
      ['characterModel', '角色出图', 'image'],
      ['locationModel', '场景出图', 'image'],
      ['editModel', '素材改图', 'image'],
    ],
  },
  {
    id: 'writing',
    title: '创作辅助',
    hint: '用于故事扩写和参考画风分析，已有个人选择优先。',
    fields: [
      ['analysisModel', '故事扩写', 'llm'],
      ['styleModel', '画风分析', 'llm'],
    ],
  },
] as const
export type ModuleDefaults = Record<string, string>
export type RouteChoice = Pick<PlatformModelRouteEntry, 'key' | 'type' | 'enabled' | 'targetModelKey'>
export function supportsSlot(slot: string, route: RouteChoice) {
  if (slot !== 'writing.styleModel') return true
  if (!route.targetModelKey.startsWith('openlux::')) return false
  try {
    return !!getOpenLuxModelDefinition(route.targetModelKey.slice('openlux::'.length), 'llm').supportsVision
  } catch {
    return false
  }
}
export function validateModuleDefaults(
  input: unknown,
  routes: readonly RouteChoice[],
  previous: ModuleDefaults = {},
): ModuleDefaults {
  if (!input || typeof input !== 'object' || Array.isArray(input))
    throw Error('SERVICE_CONFIG_INVALID: 模块默认模型格式无效')
  const slots = new Map<string, string>()
  for (const group of defaultGroups)
    for (const [field, , type] of group.fields) slots.set(`${group.id}.${field}`, type)
  const result: ModuleDefaults = {}
  for (const [slot, key] of Object.entries(input)) {
    const type = slots.get(slot)
    if (!type || typeof key !== 'string') throw Error('SERVICE_CONFIG_INVALID: 未知模块或模型类型')
    if (!key) continue
    const valid =
      type === 'vision'
        ? VIDEO_UNDERSTANDING_MODEL_OPTIONS.some((opt) => opt.id === key)
        : routes.some(
            (r) => r.key === key && r.type === type && r.enabled && !!r.targetModelKey && supportsSlot(slot, r),
          )
    if (valid) result[slot] = key
    else if (previous[slot] !== key) throw Error('SERVICE_CONFIG_INVALID: 请为各模块选择已上架且类型匹配的模型')
  }
  return result
}

type Choice = { modelKey: string; available?: boolean; configured?: boolean; mappedTargetModelKey?: string }
export function viewerDefaults(
  scope: string | null,
  saved: ModuleDefaults | undefined,
  routes: readonly RouteChoice[],
  internal: boolean,
  lists: Record<'image' | 'video' | 'llm' | 'vision', Choice[]>,
) {
  const result: ModuleDefaults = {}
  const group = defaultGroups.find((g) => g.id === scope)
  if (!group || !saved) return result
  for (const [field, , type] of group.fields) {
    const key = saved[`${group.id}.${field}`]
    if (!key) continue
    const route = routes.find((r) => r.key === key && r.type === type && r.enabled && r.targetModelKey)
    if (type !== 'vision' && !route) continue
    const candidates = lists[type].filter((m) => m.available !== false && m.configured !== false)
    const match =
      candidates.find((m) => m.modelKey === key) ??
      candidates.find((m) => m.mappedTargetModelKey === key) ??
      (internal && route ? candidates.find((m) => m.modelKey === route.targetModelKey) : undefined)
    if (match) result[field] = match.modelKey
  }
  return result
}
