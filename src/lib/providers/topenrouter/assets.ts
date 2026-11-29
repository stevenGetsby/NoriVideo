import { createHash } from 'node:crypto'
import type {
  SeedanceAssetGroupListResult,
  SeedanceAssetGroupResult,
  SeedanceAssetResult,
  SeedanceAssetsApi,
} from '@/lib/volcengine/seedance-assets-contract'
import { sanitizePublicError } from '@/lib/errors/sanitize-public-error'
import {
  TopenrouterHttpError,
  asRecord,
  buildTopenrouterUrl,
  readString,
  requestTopenrouter,
} from './client'

export const TOPENROUTER_ASSETS_PATH = '/v1/api/assets/'
export const TOPENROUTER_ASSETS_VERSION = '2024-01-01'
export const TOPENROUTER_AUTO_ASSET_GROUP_NAME = 'nori-topenrouter-auto-assets'

const ASSET_ID_PATTERN = /^[A-Za-z0-9_-]{1,128}$/
const ASSET_URI_PATTERN = /^asset:\/\/([A-Za-z0-9_-]{1,128})$/
const DEFAULT_POLL_INTERVAL_MS = 1_500
const DEFAULT_READY_TIMEOUT_MS = 180_000
const IMAGE_CACHE_TTL_MS = 6 * 60 * 60 * 1_000
const IMAGE_CACHE_MAX_ENTRIES = 500
const RETRYABLE_HTTP_STATUSES = new Set([429, 502, 503, 504])
const MAX_TRANSIENT_RETRIES = 3

export type TopenrouterAssetType = 'Image' | 'Video' | 'Audio'

export interface TopenrouterAssetListResult {
  TotalCount?: number
  PageNumber?: number
  PageSize?: number
  Items?: SeedanceAssetResult[]
}

export interface TopenrouterVisualValidateSessionResult {
  BytedToken?: string
  [key: string]: unknown
}

export interface TopenrouterVisualValidateResult {
  Status?: string
  GroupId?: string
  [key: string]: unknown
}

export class TopenrouterAssetApiError extends Error {
  readonly code: string
  readonly status?: number
  readonly requestId?: string

  constructor(message: string, options: { code: string; status?: number; requestId?: string }) {
    super(message)
    this.name = 'TopenrouterAssetApiError'
    this.code = options.code
    this.status = options.status
    this.requestId = options.requestId
  }
}

export function requireTopenrouterAssetId(value: unknown): string {
  // Reject non-strings (including numbers that could lose precision) and unsafe paths.
  if (typeof value !== 'string') throw new Error('TOPENROUTER_ASSET_ID_INVALID')
  const trimmed = value.trim()
  if (!ASSET_ID_PATTERN.test(trimmed)) throw new Error('TOPENROUTER_ASSET_ID_INVALID')
  return trimmed
}

export function isTopenrouterAssetUri(value: string): boolean {
  return ASSET_URI_PATTERN.test(value.trim())
}

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  if (ms <= 0) return Promise.resolve()
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(signal.reason instanceof Error ? signal.reason : new Error('TOPENROUTER_ASSET_ABORTED'))
      return
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort)
      resolve()
    }, ms)
    const onAbort = () => {
      clearTimeout(timer)
      reject(signal?.reason instanceof Error ? signal.reason : new Error('TOPENROUTER_ASSET_ABORTED'))
    }
    signal?.addEventListener('abort', onAbort, { once: true })
  })
}

function assetErrorDetail(asset: SeedanceAssetResult): string {
  return sanitizePublicError([asset.Error?.Code, asset.Error?.Message].filter(Boolean).join(': '))
}

export class TopenrouterAssetsClient implements SeedanceAssetsApi {
  private readonly retryBaseDelayMs: number

  constructor(private readonly config: { apiKey: string; baseUrl?: string; retryBaseDelayMs?: number }) {
    this.retryBaseDelayMs = config.retryBaseDelayMs ?? 1_500
  }

  private async call<T>(
    action: string,
    body: Record<string, unknown>,
    options?: { signal?: AbortSignal; timeoutMs?: number },
  ): Promise<T> {
    const path = `${TOPENROUTER_ASSETS_PATH}?Action=${encodeURIComponent(action)}&Version=${TOPENROUTER_ASSETS_VERSION}`
    let lastError: unknown
    for (let attempt = 0; attempt <= MAX_TRANSIENT_RETRIES; attempt += 1) {
      try {
        const raw = await requestTopenrouter({
          apiKey: this.config.apiKey,
          baseUrl: this.config.baseUrl,
          path,
          method: 'POST',
          body,
          timeoutMs: options?.timeoutMs,
          signal: options?.signal,
        })
        const payload = asRecord(raw)
        const metadata = asRecord(payload?.ResponseMetadata)
        const error = asRecord(metadata?.Error)
        if (error) {
          const code = readString(error.Code) || 'UnknownError'
          const msg = sanitizePublicError(readString(error.Message) || code)
          throw new TopenrouterAssetApiError(`TOPENROUTER_ASSET_ERROR(${code}): ${msg}`, {
            code,
            requestId: readString(metadata?.RequestId) || undefined,
          })
        }
        const result = asRecord(payload?.Result)
        if (!result) throw new Error(`TOPENROUTER_ASSET_RESULT_MISSING: ${action}`)
        return result as T
      } catch (error) {
        lastError = error
        const retryable = error instanceof TopenrouterHttpError && RETRYABLE_HTTP_STATUSES.has(error.status)
        if (!retryable || attempt >= MAX_TRANSIENT_RETRIES) {
          throw error
        }
        const backoffMs = this.retryBaseDelayMs * (2 ** attempt)
        await sleep(backoffMs, options?.signal)
      }
    }
    throw lastError
  }

  async createAssetGroup(input: Parameters<SeedanceAssetsApi['createAssetGroup']>[0] & {
    groupType?: string
    signal?: AbortSignal
  }): Promise<SeedanceAssetGroupResult> {
    const description = readString(input.description)
    const result = await this.call<SeedanceAssetGroupResult>('CreateAssetGroup', {
      Name: input.name.slice(0, 64),
      ...(description ? { Description: description.slice(0, 300) } : {}),
      GroupType: readString(input.groupType) || 'AIGC',
    }, { signal: input.signal })
    result.Id = requireTopenrouterAssetId(result.Id)
    return result
  }

  async listAssetGroups(input: Parameters<SeedanceAssetsApi['listAssetGroups']>[0] & {
    page?: number
    signal?: AbortSignal
  }): Promise<SeedanceAssetGroupListResult> {
    const result = await this.call<SeedanceAssetGroupListResult>('ListAssetGroups', {
      Page: Math.max(1, Math.floor(input.page ?? 1)),
      PageSize: Math.max(1, Math.min(Math.floor(input.pageSize ?? 20), 200)),
    }, { signal: input.signal })
    for (const group of result.Items || []) {
      group.Id = requireTopenrouterAssetId(group.Id)
    }
    return result
  }

  async getAssetGroup(input: { groupId: string; signal?: AbortSignal }): Promise<SeedanceAssetGroupResult> {
    const result = await this.call<SeedanceAssetGroupResult>('GetAssetGroup', {
      Id: requireTopenrouterAssetId(input.groupId),
    }, { signal: input.signal })
    result.Id = requireTopenrouterAssetId(result.Id)
    return result
  }

  async updateAssetGroup(input: {
    groupId: string
    name?: string
    description?: string
    signal?: AbortSignal
  }): Promise<SeedanceAssetGroupResult> {
    const result = await this.call<SeedanceAssetGroupResult>('UpdateAssetGroup', {
      Id: requireTopenrouterAssetId(input.groupId),
      ...(input.name !== undefined ? { Name: input.name.slice(0, 64) } : {}),
      ...(input.description !== undefined ? { Description: input.description.slice(0, 300) } : {}),
    }, { signal: input.signal })
    if (result.Id !== undefined) result.Id = requireTopenrouterAssetId(result.Id)
    return result
  }

  async deleteAssetGroup(input: { groupId: string; signal?: AbortSignal }): Promise<Record<string, unknown>> {
    return await this.call<Record<string, unknown>>('DeleteAssetGroup', {
      Id: requireTopenrouterAssetId(input.groupId),
    }, { signal: input.signal })
  }

  async createAsset(input: {
    url: string
    assetType: TopenrouterAssetType
    name?: string
    groupId?: string
    moderation?: Record<string, unknown>
    signal?: AbortSignal
  }): Promise<SeedanceAssetResult> {
    const groupId = readString(input.groupId)
    const name = readString(input.name)
    const result = await this.call<SeedanceAssetResult>('CreateAsset', {
      URL: input.url,
      AssetType: input.assetType,
      ...(name ? { Name: name.slice(0, 64) } : {}),
      ...(groupId ? { GroupId: requireTopenrouterAssetId(groupId) } : {}),
      ...(input.moderation ? { Moderation: input.moderation } : {}),
    }, { signal: input.signal })
    result.Id = requireTopenrouterAssetId(result.Id)
    return result
  }

  async createImageAsset(input: Parameters<SeedanceAssetsApi['createImageAsset']>[0] & {
    signal?: AbortSignal
  }): Promise<SeedanceAssetResult> {
    return await this.createAsset({
      url: input.url,
      assetType: 'Image',
      name: input.name,
      groupId: input.groupId,
      signal: input.signal,
    })
  }

  async getAsset(input: Parameters<SeedanceAssetsApi['getAsset']>[0] & {
    signal?: AbortSignal
  }): Promise<SeedanceAssetResult> {
    const result = await this.call<SeedanceAssetResult>('GetAsset', {
      Id: requireTopenrouterAssetId(input.assetId),
    }, { signal: input.signal })
    result.Id = requireTopenrouterAssetId(result.Id)
    return result
  }

  async listAssets(input?: {
    groupIds?: string[]
    page?: number
    pageSize?: number
    signal?: AbortSignal
  }): Promise<TopenrouterAssetListResult> {
    const groupIds = (input?.groupIds || []).map(requireTopenrouterAssetId)
    const result = await this.call<TopenrouterAssetListResult>('ListAssets', {
      ...(groupIds.length ? { GroupIds: groupIds } : {}),
      Page: Math.max(1, Math.floor(input?.page ?? 1)),
      PageSize: Math.max(1, Math.min(Math.floor(input?.pageSize ?? 20), 200)),
    }, { signal: input?.signal })
    for (const item of result.Items || []) {
      item.Id = requireTopenrouterAssetId(item.Id)
    }
    return result
  }

  async updateAsset(input: { assetId: string; name?: string; signal?: AbortSignal }): Promise<SeedanceAssetResult> {
    const result = await this.call<SeedanceAssetResult>('UpdateAsset', {
      Id: requireTopenrouterAssetId(input.assetId),
      ...(input.name !== undefined ? { Name: input.name.slice(0, 64) } : {}),
    }, { signal: input.signal })
    if (result.Id !== undefined) result.Id = requireTopenrouterAssetId(result.Id)
    return result
  }

  async deleteAsset(input: { assetId: string; signal?: AbortSignal }): Promise<Record<string, unknown>> {
    return await this.call<Record<string, unknown>>('DeleteAsset', {
      Id: requireTopenrouterAssetId(input.assetId),
    }, { signal: input.signal })
  }

  async createVisualValidateSession(input?: {
    callbackUrl?: string
    signal?: AbortSignal
  }): Promise<TopenrouterVisualValidateSessionResult> {
    const callbackUrl = readString(input?.callbackUrl)
    return await this.call<TopenrouterVisualValidateSessionResult>('CreateVisualValidateSession', {
      ...(callbackUrl ? { CallbackURL: callbackUrl } : {}),
    }, { signal: input?.signal })
  }

  async getVisualValidateResult(input: {
    bytedToken: string
    signal?: AbortSignal
  }): Promise<TopenrouterVisualValidateResult> {
    const token = readString(input.bytedToken)
    if (!token) throw new Error('TOPENROUTER_VISUAL_VALIDATE_TOKEN_REQUIRED')
    return await this.call<TopenrouterVisualValidateResult>('GetVisualValidateResult', {
      BytedToken: token,
    }, { signal: input.signal })
  }

  async waitForActiveAsset(input: {
    assetId: string
    pollIntervalMs?: number
    timeoutMs?: number
    signal?: AbortSignal
  }): Promise<SeedanceAssetResult> {
    const pollIntervalMs = Math.max(1_000, input.pollIntervalMs ?? DEFAULT_POLL_INTERVAL_MS)
    const timeoutMs = Math.max(pollIntervalMs, input.timeoutMs ?? DEFAULT_READY_TIMEOUT_MS)
    const startedAt = Date.now()
    while (true) {
      const asset = await this.getAsset({
        assetId: input.assetId,
        projectName: '',
        signal: input.signal,
      })
      const status = asset.Status || 'Processing'
      if (status === 'Active') return asset
      if (status === 'Failed') {
        throw new Error(`TOPENROUTER_ASSET_CREATE_FAILED: ${assetErrorDetail(asset) || '素材审核未通过'}`)
      }
      if (Date.now() - startedAt >= timeoutMs) {
        throw new Error('TOPENROUTER_ASSET_CREATE_TIMEOUT: 素材审核超时，请稍后重试')
      }
      await sleep(pollIntervalMs, input.signal)
    }
  }
}

type CachedImageAsset = {
  assetUri: string
  expiresAt: number
}

const autoGroupIdCache = new Map<string, string>()
const autoGroupInFlight = new Map<string, Promise<string | undefined>>()
const imageAssetCache = new Map<string, CachedImageAsset>()
const imageAssetInFlight = new Map<string, Promise<string>>()

function accountScopeHash(apiKey: string, baseUrl?: string): string {
  const endpoint = buildTopenrouterUrl(baseUrl, TOPENROUTER_ASSETS_PATH)
  return createHash('sha256').update(JSON.stringify([endpoint, apiKey])).digest('hex')
}

export function canonicalTopenrouterImageCacheKey(imageUrl: string): string {
  const trimmed = imageUrl.trim()
  try {
    const parsed = new URL(trimmed)
    const params = parsed.searchParams
    const isSignedStorageUrl = params.has('X-Tos-Signature')
      || params.has('X-Amz-Signature')
      || params.has('Signature')
      || params.has('OSSAccessKeyId')
      || params.has('X-Tos-Algorithm')
      || params.has('X-Amz-Algorithm')
    if (isSignedStorageUrl) {
      return `${parsed.origin}${parsed.pathname}`
    }
    return parsed.toString()
  } catch {
    return trimmed
  }
}

function setBoundedImageCache(key: string, assetUri: string) {
  if (imageAssetCache.size >= IMAGE_CACHE_MAX_ENTRIES) {
    const now = Date.now()
    for (const [k, entry] of imageAssetCache) {
      if (entry.expiresAt <= now) imageAssetCache.delete(k)
    }
    while (imageAssetCache.size >= IMAGE_CACHE_MAX_ENTRIES) {
      const oldest = imageAssetCache.keys().next().value
      if (!oldest) break
      imageAssetCache.delete(oldest)
    }
  }
  imageAssetCache.set(key, {
    assetUri,
    expiresAt: Date.now() + IMAGE_CACHE_TTL_MS,
  })
}

async function ensureDefaultAutoAssetGroup(
  client: TopenrouterAssetsClient,
  scopeKey: string,
  signal?: AbortSignal,
): Promise<string | undefined> {
  const cached = autoGroupIdCache.get(scopeKey)
  if (cached) return cached

  const pending = autoGroupInFlight.get(scopeKey)
  if (pending) return await pending

  const promise = (async (): Promise<string | undefined> => {
    try {
      const listed = await client.listAssetGroups({
        projectName: '',
        page: 1,
        pageSize: 50,
        signal,
      })
      const items = listed.Items || listed.AssetGroups || listed.Groups || []
      const matched = items.find((group) => group.Name === TOPENROUTER_AUTO_ASSET_GROUP_NAME)
      if (matched?.Id) {
        autoGroupIdCache.set(scopeKey, matched.Id)
        return matched.Id
      }
      const created = await client.createAssetGroup({
        name: TOPENROUTER_AUTO_ASSET_GROUP_NAME,
        description: 'Auto-managed Seedance image asset group for TopenRouter video generation',
        groupType: 'AIGC',
        projectName: '',
        signal,
      })
      if (created.Id) {
        autoGroupIdCache.set(scopeKey, created.Id)
        return created.Id
      }
      return undefined
    } catch {
      // Per doc §3.1, CreateAsset accepts omitting GroupId to fall back to the default group.
      return undefined
    } finally {
      autoGroupInFlight.delete(scopeKey)
    }
  })()

  autoGroupInFlight.set(scopeKey, promise)
  return await promise
}

export async function resolveTopenrouterImageToAssetUri(input: {
  apiKey: string
  baseUrl?: string
  imageUrl: string
  name?: string
  groupId?: string
  forceRefresh?: boolean
  signal?: AbortSignal
  pollIntervalMs?: number
  timeoutMs?: number
  retryBaseDelayMs?: number
}): Promise<{ assetUri: string; fromCache: boolean; cacheKey: string | null }> {
  const trimmed = input.imageUrl.trim()
  if (isTopenrouterAssetUri(trimmed)) {
    return { assetUri: trimmed, fromCache: false, cacheKey: null }
  }
  if (!/^https?:\/\//i.test(trimmed)) {
    throw new Error('TOPENROUTER_ASSET_PUBLIC_URL_REQUIRED: 素材过人脸需要公网可访问的图片地址')
  }

  const scopeKey = accountScopeHash(input.apiKey, input.baseUrl)
  const cacheKey = createHash('sha256')
    .update(JSON.stringify([scopeKey, canonicalTopenrouterImageCacheKey(trimmed), readString(input.groupId)]))
    .digest('hex')

  if (!input.forceRefresh) {
    const cached = imageAssetCache.get(cacheKey)
    if (cached && cached.expiresAt > Date.now()) {
      return { assetUri: cached.assetUri, fromCache: true, cacheKey }
    }
    if (cached) imageAssetCache.delete(cacheKey)
  } else {
    imageAssetCache.delete(cacheKey)
  }

  const existingInFlight = !input.forceRefresh ? imageAssetInFlight.get(cacheKey) : undefined
  if (existingInFlight) {
    const assetUri = await existingInFlight
    return { assetUri, fromCache: false, cacheKey }
  }

  const registrationPromise = (async (): Promise<string> => {
    const client = new TopenrouterAssetsClient({
      apiKey: input.apiKey,
      baseUrl: input.baseUrl,
      retryBaseDelayMs: input.retryBaseDelayMs,
    })
    const groupId = readString(input.groupId)
      || await ensureDefaultAutoAssetGroup(client, scopeKey, input.signal)

    const createPayload = {
      url: trimmed,
      assetType: 'Image' as const,
      name: readString(input.name) || `nori-img-${cacheKey.slice(0, 12)}`,
      ...(groupId ? { groupId } : {}),
      signal: input.signal,
    }
    let created: SeedanceAssetResult
    try {
      created = await client.createAsset(createPayload)
    } catch (error) {
      const isMissingGroup = groupId
        && !readString(input.groupId)
        && (
          (error instanceof TopenrouterAssetApiError && error.code === 'NotFound.group_id')
          || (error instanceof TopenrouterHttpError && error.errorCode === 'NotFound.group_id')
        )
      if (!isMissingGroup) throw error
      autoGroupIdCache.delete(scopeKey)
      const recreatedGroupId = await ensureDefaultAutoAssetGroup(client, scopeKey, input.signal)
      created = await client.createAsset({
        ...createPayload,
        ...(recreatedGroupId ? { groupId: recreatedGroupId } : { groupId: undefined }),
      })
    }

    if (created.Status === 'Failed') {
      throw new Error(`TOPENROUTER_ASSET_CREATE_FAILED: ${assetErrorDetail(created) || '素材审核未通过'}`)
    }
    const active = created.Status === 'Active'
      ? created
      : await client.waitForActiveAsset({
          assetId: created.Id,
          pollIntervalMs: input.pollIntervalMs,
          timeoutMs: input.timeoutMs,
          signal: input.signal,
        })
    const assetUri = `asset://${active.Id || created.Id}`
    setBoundedImageCache(cacheKey, assetUri)
    return assetUri
  })().finally(() => {
    imageAssetInFlight.delete(cacheKey)
  })

  imageAssetInFlight.set(cacheKey, registrationPromise)
  const assetUri = await registrationPromise
  return { assetUri, fromCache: false, cacheKey }
}

export function evictTopenrouterImageAssetCache(cacheKeys: Array<string | null | undefined>): void {
  for (const key of cacheKeys) {
    if (key) imageAssetCache.delete(key)
  }
}

export function clearTopenrouterAssetCachesForTests(): void {
  autoGroupIdCache.clear()
  autoGroupInFlight.clear()
  imageAssetCache.clear()
  imageAssetInFlight.clear()
}
