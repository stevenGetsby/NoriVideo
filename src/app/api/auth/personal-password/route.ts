import bcrypt from 'bcryptjs'
import { NextRequest, NextResponse } from 'next/server'
import { ApiError, apiHandler } from '@/lib/api-errors'
import { getAuthSession } from '@/lib/api-auth'
import { prisma } from '@/lib/prisma'
import { AUTH_LOGIN_LIMIT, checkRateLimit, getClientIp } from '@/lib/rate-limit'
import { consumeSmsCaptchaTicket } from '@/lib/auth/slider-captcha'
import {
  decryptPhone,
  hashPhone,
  maskPhone,
  normalizeChinesePhone,
  PERSONAL_PASSWORD_MIN_LENGTH,
  PERSONAL_PASSWORD_MAX_LENGTH,
  sendPersonalSmsCode,
  tryNormalizeChinesePhone,
  verifyAndConsumeSmsCode,
} from '@/lib/auth/personal-signup'

const personal = { role: 'personal', status: 'active', parentAccountId: null, passwordChangeRequired: false }
const purpose = 'reset_password'
async function currentAccount() {
  const session = await getAuthSession()
  const id = session?.user?.actorId || session?.user?.id
  if (!id || session?.user?.status !== 'active' || typeof session.user.sessionVersion !== 'number') {
    throw new ApiError('UNAUTHORIZED', { message: '登录已失效，请重新登录。' })
  }
  const user = await prisma.user.findFirst({
    where: { ...personal, id, sessionVersion: session.user.sessionVersion },
    select: {
      id: true,
      phoneHash: true,
      phoneEncrypted: true,
      phoneMasked: true,
      password: true,
      sessionVersion: true,
    },
  })
  if (!user?.phoneHash) throw new ApiError('FORBIDDEN', { message: '仅限已绑定手机的个人账号。' })
  const plain = tryNormalizeChinesePhone(decryptPhone(user.phoneEncrypted))
  const boundPhone = plain && hashPhone(plain) === user.phoneHash ? plain : null
  return {
    id: user.id,
    phoneHash: user.phoneHash,
    sessionVersion: user.sessionVersion,
    boundPhone,
    masked: boundPhone ? maskPhone(boundPhone) : user.phoneMasked,
    hasPassword: Boolean(user.password),
  }
}

export const GET = apiHandler(async () => {
  const account = await currentAccount()
  return NextResponse.json(
    { hasPassword: account.hasPassword, phoneMasked: account.masked, needsPhone: !account.boundPhone },
    { headers: { 'Cache-Control': 'private, no-store' } },
  )
})

export const POST = apiHandler(async (request: NextRequest) => {
  const ip = getClientIp(request)
  if (
    !request.headers.get('content-type')?.includes('application/json') ||
    request.headers.get('sec-fetch-site') === 'cross-site'
  )
    throw new ApiError('FORBIDDEN')
  const body = await request.json().catch(() => null)
  if (!body || !['settings', 'recovery'].includes(body.mode) || !['send', 'save'].includes(body.action))
    throw new ApiError('INVALID_PARAMS')
  const rate = await checkRateLimit(`auth:personal-password:${body.action}`, ip, AUTH_LOGIN_LIMIT)
  if (rate.limited) throw new ApiError('RATE_LIMIT', { message: '尝试次数过多，请稍后再试。' })
  const account = body.mode === 'settings' ? await currentAccount() : null
  const phone = account?.boundPhone || normalizeChinesePhone(body.phone)
  if (account && hashPhone(phone) !== account.phoneHash)
    throw new ApiError('INVALID_PARAMS', { message: '请输入当前账号绑定的手机号。' })
  if (body.action === 'send') {
    await consumeSmsCaptchaTicket({
      ticket: typeof body.captchaTicket === 'string' ? body.captchaTicket : '',
      clientIp: ip,
      purpose,
    })
    // Do not disclose registration status before the phone is verified.
    const result = await sendPersonalSmsCode({ phone, clientIp: ip, purpose })
    return NextResponse.json({ success: true, cooldownSec: result.cooldownSec, phoneMasked: result.phoneMasked })
  }
  const next = typeof body.newPassword === 'string' ? body.newPassword : ''
  if (!next.trim() || next.length < PERSONAL_PASSWORD_MIN_LENGTH || next.length > PERSONAL_PASSWORD_MAX_LENGTH)
    throw new ApiError('INVALID_PARAMS', { message: '密码需为 8–128 个字符，不能全为空格。' })
  if (Buffer.byteLength(next, 'utf8') > 72)
    throw new ApiError('INVALID_PARAMS', { message: '密码不能超过 72 字节，请缩短后重试。' })
  if (next !== body.confirmPassword) throw new ApiError('INVALID_PARAMS', { message: '两次输入的密码不一致。' })
  const verified = await verifyAndConsumeSmsCode(phone, body.smsCode, purpose)
  const user =
    account ||
    (await prisma.user.findFirst({
      where: { ...personal, phoneHash: verified.phoneHash },
      select: { id: true, sessionVersion: true },
    }))
  if (!user)
    throw new ApiError('INVALID_PARAMS', { message: '该手机号未绑定可用的个人账号。工作账号请联系团队管理员。' })
  const password = await bcrypt.hash(next, 12)
  const version = user.sessionVersion
  await prisma.$transaction(async (tx) => {
    const updated = await tx.user.updateMany({
      where: { ...personal, id: user.id, phoneHash: verified.phoneHash, sessionVersion: version },
      data: { password, sessionVersion: { increment: 1 } },
    })
    if (updated.count !== 1) throw new ApiError('CONFLICT', { message: '账号状态已变化，请重新验证。' })
    await tx.session.deleteMany({ where: { userId: user.id } })
  })
  return NextResponse.json({ success: true })
})
