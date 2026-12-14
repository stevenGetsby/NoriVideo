import { stripCanvasGlobalStylePrompt, stripCanvasVideoPrefixPrompt } from '@/lib/canvas/global-style-prompt'
import type { CanvasGenerationHistoryItem, CanvasNodeData } from './types'

export function historyPromptPatch(item: CanvasGenerationHistoryItem, type: string): Pick<CanvasNodeData, 'prompt'> {
  const prompt = item.prompt
  if (typeof prompt !== 'string' || prompt === '本地替换内容' || (item.source && item.source !== 'generation')) return {}
  // History stores the final request. The canvas supplies these blocks dynamically.
  if (type === 'video') return { prompt: stripCanvasGlobalStylePrompt(stripCanvasVideoPrefixPrompt(prompt)) }
  return { prompt: type === 'image' ? stripCanvasGlobalStylePrompt(prompt) : prompt }
}
