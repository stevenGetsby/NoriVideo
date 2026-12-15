import { NextRequest } from 'next/server'
import { describe, expect, it, vi, beforeEach } from 'vitest'
import bcrypt from 'bcryptjs'
const m = vi.hoisted(() => ({
  session: vi.fn(),
  find: vi.fn(),
  update: vi.fn(),
  remove: vi.fn(),
  sms: vi.fn(),
  captcha: vi.fn(),
  limit: vi.fn(),
}))
vi.mock('@/lib/api-auth', () => ({ getAuthSession: m.session }))
vi.mock('@/lib/prisma', () => ({
  prisma: {
    user: { findFirst: m.find },
    $transaction: async (fn: (tx: unknown) => Promise<unknown>) =>
      fn({ user: { updateMany: m.update }, session: { deleteMany: m.remove } }),
  },
}))
vi.mock('@/lib/redis', () => ({ redis: { status: 'offline' } }))
vi.mock('@/lib/sms', () => ({ dispatchVerificationSms: m.sms }))
vi.mock('@/lib/auth/slider-captcha', () => ({ consumeSmsCaptchaTicket: m.captcha }))
vi.mock('@/lib/rate-limit', () => ({
  getClientIp: () => '127.0.0.1',
  AUTH_LOGIN_LIMIT: {},
  checkRateLimit: m.limit,
}))
import { GET, POST } from '@/app/api/auth/personal-password/route'
import {
  _resetSmsMemoryStoreForTest,
  hashPhone,
  sendPersonalSmsCode,
  tryEncryptPhone,
  verifyAndConsumeSmsCode,
} from '@/lib/auth/personal-signup'
import { ApiError } from '@/lib/api-errors'
const url = 'http://localhost/api/auth/personal-password',
  ctx = { params: Promise.resolve({}) },
  phone = '13900004444'
const row = {
  id: 'person',
  phoneHash: hashPhone(phone),
  phoneMasked: '139****4444',
  sessionVersion: 3,
  password: null,
  phoneEncrypted: null,
}
const secret = 'Example-测试-9988'
function post(extra: Record<string, unknown> = {}) {
  return POST(
    new NextRequest(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        mode: 'recovery',
        action: 'save',
        phone,
        newPassword: secret,
        confirmPassword: secret,
        smsCode: m.sms.mock.calls[0]?.[0].code,
        ...extra,
      }),
    }),
    ctx,
  )
}
async function issue(mode = 'recovery') {
  const result = await post({ mode, action: 'send', captchaTicket: 'ticket' })
  expect(result.status).toBe(200)
  expect(m.captcha).toHaveBeenCalledWith({ purpose: 'reset_password', ticket: 'ticket', clientIp: '127.0.0.1' })
  expect(m.sms.mock.calls[0][0].purpose).toBe('reset_password')
  expect(await result.json()).toEqual({ success: true, cooldownSec: 60, phoneMasked: row.phoneMasked })
}
beforeEach(() => {
  vi.clearAllMocks()
  _resetSmsMemoryStoreForTest()
  m.session.mockResolvedValue({ user: { id: 'person', status: 'active', sessionVersion: 3 } })
  m.find.mockResolvedValue(row)
  m.update.mockResolvedValue({ count: 1 })
  m.sms.mockResolvedValue({ provider: 'sandbox', sandboxPreviewCode: 'test' })
  m.limit.mockResolvedValue({ limited: false })
})
describe('C端短信密码设置和找回', () => {
  it('derives the phone from the encrypted binding and ignores a different submitted number', async () => {
    vi.stubEnv('API_ENCRYPTION_KEY', '0'.repeat(64))
    try {
      const phoneEncrypted = tryEncryptPhone(phone)
      expect(phoneEncrypted).toBeTruthy()
      m.find.mockResolvedValue({ ...row, phoneEncrypted, password: 'existing' })
      const res = await GET(new NextRequest(url), ctx)
      expect(await res.json()).toEqual({ phoneMasked: row.phoneMasked, needsPhone: false, hasPassword: true })
      const send = await post({ mode: 'settings', phone: '13900005555', action: 'send', captchaTicket: 'ticket' })
      expect(send.status).toBe(200)
      expect(m.sms.mock.calls[0][0].phone).toBe(phone)
      expect((await post({ mode: 'settings', phone: undefined })).status).toBe(200)
    } finally { vi.unstubAllEnvs() }
  })
  it('rejects throttled requests before dispatch', async () => {
    m.limit.mockResolvedValue({ limited: true })
    expect((await post({ action: 'send' })).status).toBe(429)
    expect(m.sms).not.toHaveBeenCalled()
  })
  it('only exposes password presence and masked phone to the active session', async () => {
    const res = await GET(new NextRequest(url), ctx)
    expect(await res.json()).toEqual({ phoneMasked: row.phoneMasked, needsPhone: true, hasPassword: false })
    expect(m.find.mock.calls[0][0].where).toMatchObject({
      id: 'person',
      role: 'personal',
      parentAccountId: null,
      status: 'active',
      sessionVersion: 3,
    })
  })
  it.each(['settings', 'recovery'])(
    'saves password, revokes prior sessions and rejects code replay in %s',
    async (mode) => {
      if (mode === 'recovery') {
        m.session.mockResolvedValue(null)
        m.find.mockResolvedValue({ ...row, password: 'existing' })
      }
      await issue(mode)
      expect((await post({ mode })).status).toBe(200)
      const query = m.update.mock.calls[0][0]
      expect(query.where).toMatchObject({
        id: 'person',
        phoneHash: row.phoneHash,
        role: 'personal',
        status: 'active',
        sessionVersion: 3,
        parentAccountId: null,
        passwordChangeRequired: false,
      })
      expect(query.data.sessionVersion).toEqual({ increment: 1 })
      expect(await bcrypt.compare(secret, query.data.password)).toBe(true)
      expect(m.remove).toHaveBeenCalledWith({ where: { userId: row.id } })
      expect((await post({ mode })).status).toBe(400)
      expect(m.update).toHaveBeenCalledTimes(1)
    },
  )
  it('rejects weak or unequal passwords before consuming a code', async () => {
    await issue()
    for (const v of [
      { newPassword: 'abc' },
      { confirmPassword: 'no' },
      { newPassword: ' '.repeat(10) },
      { newPassword: '中'.repeat(25) },
    ])
      expect((await post(v)).status).toBe(400)
    expect((await post()).status).toBe(200)
  })
  it('does not accept settings requests for another phone or a stale session', async () => {
    expect((await post({ mode: 'settings', action: 'send', phone: '13900005555' })).status).toBe(400)
    m.session.mockResolvedValue(null)
    expect((await post({ mode: 'settings' })).status).toBe(401)
    expect(m.sms).not.toHaveBeenCalled()
    expect(m.update).not.toHaveBeenCalled()
  })
  it('does not reveal missing accounts at send or write an ineligible account', async () => {
    m.find.mockResolvedValue(null)
    await issue()
    expect(m.find).not.toHaveBeenCalled()
    expect((await post()).status).toBe(400)
    expect(m.update).not.toHaveBeenCalled()
  })
  it.each(['register', 'login'] as const)('rejects %s codes', async (purpose) => {
    await sendPersonalSmsCode({ phone, purpose })
    expect((await post()).status).toBe(400)
    expect(m.update).not.toHaveBeenCalled()
  })
  it('isolates reset codes from login, and locks after five mistakes', async () => {
    await issue()
    await expect(verifyAndConsumeSmsCode(phone, m.sms.mock.calls[0][0].code, 'login')).rejects.toThrow()
    for (let i = 0; i < 5; i++) expect((await post({ smsCode: '000000' })).status).toBe(400)
    expect((await post()).status).toBe(400)
    expect(m.update).not.toHaveBeenCalled()
  })
  it('rejects expired codes', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    try {
      await issue()
      vi.setSystemTime(Date.now() + 301000)
      expect((await post()).status).toBe(400)
      expect(m.update).not.toHaveBeenCalled()
    } finally {
      vi.useRealTimers()
    }
  })
  it('rejects invalid captcha before dispatch', async () => {
    m.captcha.mockRejectedValueOnce(new ApiError('INVALID_PARAMS'))
    expect((await post({ action: 'send' })).status).toBe(400)
    expect(m.sms).not.toHaveBeenCalled()
  })
  it('rejects concurrent account changes', async () => {
    m.update.mockResolvedValue({ count: 0 })
    await issue()
    expect((await post()).status).toBe(409)
    expect(m.remove).not.toHaveBeenCalled()
  })
})
