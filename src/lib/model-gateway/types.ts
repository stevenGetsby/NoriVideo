import type OpenAI from 'openai'

export type ModelGatewayRoute = 'official' | 'openai-compat'

export type CompatibleProviderKey = 'openlux'

export interface OpenAICompatClientConfig {
  providerId: string
  baseUrl: string
  apiKey: string
}

export type OpenAICompatMessageContent =
  | string
  | Array<
    | { type: 'text'; text: string }
    | { type: 'image_url'; image_url: { url: string } }
  >

export type OpenAICompatChatMessage =
  | { role: 'user' | 'system'; content: OpenAICompatMessageContent }
  | {
      role: 'assistant'
      content: OpenAICompatMessageContent | null
      tool_calls?: OpenAI.Chat.Completions.ChatCompletionMessageToolCall[]
    }
  | { role: 'tool'; tool_call_id: string; content: string }

export interface OpenAICompatChatRequest {
  userId: string
  providerId: string
  modelId: string
  messages: OpenAICompatChatMessage[]
  temperature: number
  maxTokens?: number
  reasoning?: boolean
  reasoningEffort?: 'minimal' | 'low' | 'medium' | 'high'
  tools?: OpenAI.Chat.Completions.ChatCompletionTool[]
  toolChoice?: OpenAI.Chat.Completions.ChatCompletionToolChoiceOption
}
