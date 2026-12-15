'use client'

import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { signOut } from 'next-auth/react'
import { useLocale } from 'next-intl'
import { SliderCaptchaModal } from '@/components/auth/SliderCaptchaModal'
import { PasswordInput } from '@/components/ui/PasswordInput'
import { KeyRound, X } from '@/components/ui/icons'
import './personal-password.css'

const endpoint = '/api/auth/personal-password'
type State = { hasPassword: boolean; phoneMasked: string; needsPhone: boolean }
export function PersonalPassword({
  recovery = false,
  initialPhone = '',
  onRecovered,
}: {
  recovery?: boolean
  initialPhone?: string
  onRecovered?: (phone: string) => void
}) {
  const locale = useLocale()
  const en = locale === 'en'
  const [account, setAccount] = useState<State | null>(null)
  const [failed, setFailed] = useState(false)
  const [open, setOpen] = useState(false)
  const [retry, refresh] = useState(0)
  useEffect(() => {
    if (recovery) return
    const abort = new AbortController()
    fetch(endpoint, { cache: 'no-store', signal: abort.signal })
      .then(async (r) => {
        if (!r.ok) throw Error()
        const state = await r.json()
        if (!abort.signal.aborted) setAccount(state)
      })
      .catch(() => {
        if (!abort.signal.aborted) setFailed(true)
      })
    return () => abort.abort()
  }, [recovery, retry])
  const title = recovery
    ? en
      ? 'Reset password'
      : '找回密码'
    : account?.hasPassword
      ? en
        ? 'Change password'
        : '修改密码'
      : en
        ? 'Set password'
        : '设置密码'
  const trigger = (
    <button className="lm-password-link" type="button" onClick={() => setOpen(true)}>
      {recovery ? (en ? 'Forgot password?' : '忘记密码？') : title}
    </button>
  )
  return (
    <>
      {recovery ? (
        trigger
      ) : (
        <div className="lm-password-row fos-viewport-theme">
          <div>
            <strong>{en ? 'Login password' : '登录密码'}</strong>
            <p>
              {failed
                ? '暂时无法读取密码状态'
                : !account
                  ? '正在读取…'
                  : account.hasPassword
                    ? '已设置，可用手机号和密码登录'
                    : '尚未设置，目前仅能用短信验证码登录'}
            </p>
          </div>
          {account
            ? trigger
            : failed && (
                <button
                  type="button"
                  className="lm-password-link"
                  onClick={() => {
                    setFailed(false)
                    refresh((n) => n + 1)
                  }}
                >
                  重试
                </button>
              )}
        </div>
      )}
      {open &&
        createPortal(
          <PasswordDialog
            title={title}
            locale={locale}
            account={account}
            initial={initialPhone}
            close={() => setOpen(false)}
            onRecovered={onRecovered}
          />,
          document.body,
        )}
    </>
  )
}

function PasswordDialog({
  title,
  locale,
  account,
  initial,
  close,
  onRecovered,
}: {
  title: string
  locale: string
  account: State | null
  initial: string
  close: () => void
  onRecovered?: (phone: string) => void
}) {
  const en = locale === 'en',
    manual = !account || account.needsPhone
  const modal = useRef<HTMLDialogElement>(null)
  const [phone, setPhone] = useState(/^1[3-9]\d{9}$/.test(initial.trim()) ? initial.trim() : '')
  const [smsCode, setCode] = useState(''),
    [newPassword, setNew] = useState(''),
    [confirmPassword, setConfirm] = useState('')
  const [captcha, setCaptcha] = useState(false),
    [busy, setBusy] = useState(false),
    [seconds, setSeconds] = useState(0)
  const [error, setError] = useState(''),
    [sent, setSent] = useState(''),
    [saved, setSaved] = useState(false)
  useEffect(() => {
    const el = modal.current!
    el.showModal()
    return () => el.close()
  }, [])
  useEffect(() => {
    if (seconds <= 0) return
    const t = setTimeout(() => setSeconds((n) => n - 1), 1000)
    return () => clearTimeout(t)
  }, [seconds])
  function validPhone() {
    if (manual && !/^1[3-9]\d{9}$/.test(phone)) {
      setError(en ? 'Enter a valid mobile number.' : '请输入绑定账号的 11 位手机号。')
      return false
    }
    return true
  }
  async function request(action: 'send' | 'save', captchaTicket?: string) {
    if (busy || !validPhone()) return
    setCaptcha(false)
    setError('')
    if (action === 'save') {
      if (!/^\d{6}$/.test(smsCode)) return setError(en ? 'Enter the 6-digit code.' : '请输入 6 位短信验证码。')
      if (newPassword.length < 8 || !newPassword.trim() || new TextEncoder().encode(newPassword).length > 72)
        return setError(
          en
            ? 'Use at least 8 characters and at most 72 bytes.'
            : '密码至少 8 个字符，最多 72 字节，不能全为空格。',
        )
      if (newPassword !== confirmPassword)
        return setError(en ? 'Passwords do not match.' : '两次输入的密码不一致。')
    }
    setBusy(true)
    try {
      const response = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          mode: account ? 'settings' : 'recovery',
          phone: manual ? phone : undefined,
          action,
          ...(action === 'send' ? { captchaTicket } : { smsCode, newPassword, confirmPassword }),
        }),
      })
      const result = await response.json().catch(() => ({}))
      if (!response.ok || !result.success) {
        setError(result.error?.message || result.message || (en ? 'Please try again.' : '操作失败，请稍后重试。'))
        return
      }
      if (action === 'send') {
        setCode('')
        setSent(result.phoneMasked)
        setSeconds(result.cooldownSec || 60)
      } else {
        setSaved(true)
        setCode('')
        setNew('')
        setConfirm('')
      }
    } catch {
      setError(en ? 'Network error. Please try again.' : '网络异常，请稍后重试。')
    } finally {
      setBusy(false)
    }
  }
  function finish() {
    if (busy) return
    if (!saved) return close()
    if (!account) {
      onRecovered?.(phone)
      close()
      return
    }
    const callbackUrl = `/${locale}/auth/signin`
    void signOut({ callbackUrl }).catch(() => window.location.assign(callbackUrl))
  }
  return (
    <dialog
      className="lm-password-dialog fos-viewport-theme"
      ref={modal}
      aria-label={title}
      onCancel={(event) => {
        event.preventDefault()
        if (captcha) setCaptcha(false)
        else finish()
      }}
      onMouseDown={(e) => e.stopPropagation()}
      onClick={(e) => e.stopPropagation()}
    >
      <header>
        <KeyRound size={19} />
        <h2>{title}</h2>
        <button disabled={busy} type="button" aria-label={en ? 'Close' : '关闭'} onClick={finish}>
          <X size={18} />
        </button>
      </header>
      {saved ? (
        <div role="status">
          <p>
            {en
              ? 'Password saved. Sign in again with your phone number and new password.'
              : '密码已保存。请使用手机号和新密码重新登录。'}
          </p>
          <button type="button" className="lm-password-submit" onClick={finish}>
            {en ? 'Back to sign-in' : '返回登录'}
          </button>
        </div>
      ) : (
        <form
          onSubmit={(e) => {
            e.preventDefault()
            e.stopPropagation()
            void request('save')
          }}
        >
          <p>
            {account
              ? en
                ? 'Verify your linked phone. No old password needed.'
                : '通过绑定手机验证身份，无需输入旧密码。'
              : en
                ? 'For personal accounts only. Team members should contact their admin.'
                : '适用于手机号注册的个人账号。工作账号请联系团队管理员。'}
          </p>
          {manual ? (
            <label>
              {en ? 'Mobile phone' : '绑定手机号'}
              {account?.phoneMasked && ` · ${account.phoneMasked}`}
              <input
                type="tel"
                autoComplete="tel"
                inputMode="numeric"
                placeholder={en ? '11-digit mobile number' : '请输入 11 位手机号'}
                value={phone}
                disabled={busy}
                maxLength={11}
                onChange={(e) => {
                  setPhone(e.target.value.replace(/\D/g, ''))
                  setCode('')
                  setSent('')
                  setError('')
                }}
              />
            </label>
          ) : (
            <strong>
              {en ? 'Linked phone' : '绑定手机号'}　{account.phoneMasked}
            </strong>
          )}
          <div>
            <label htmlFor="lm-password-otp">{en ? 'SMS code' : '短信验证码'}</label>
            <div className="lm-password-code">
              <input
                id="lm-password-otp"
                autoComplete="one-time-code"
                inputMode="numeric"
                value={smsCode}
                maxLength={6}
                placeholder={en ? '6 digits' : '6 位数字验证码'}
                disabled={busy}
                onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))}
              />
              <button
                type="button"
                disabled={busy || seconds > 0}
                onClick={() => {
                  if (validPhone()) {
                    setError('')
                    setCaptcha(true)
                  }
                }}
              >
                {seconds ? `${seconds}s` : en ? 'Send code' : '获取验证码'}
              </button>
            </div>
            {sent && (
              <p role="status">
                {en ? `Sent to ${sent}. Valid for 5 minutes.` : `验证码已发至 ${sent}，5 分钟内有效。`}
              </p>
            )}
          </div>
          <div>
            <label htmlFor="lm-password-new">{en ? 'New password' : '新密码'}</label>
            <PasswordInput
              id="lm-password-new"
              autoComplete="new-password"
              value={newPassword}
              disabled={busy}
              placeholder={en ? 'At least 8 characters' : '至少 8 个字符'}
              onChange={(e) => setNew(e.target.value)}
            />
          </div>
          <div>
            <label htmlFor="lm-password-confirm">{en ? 'Confirm new password' : '确认新密码'}</label>
            <PasswordInput
              id="lm-password-confirm"
              autoComplete="new-password"
              value={confirmPassword}
              disabled={busy}
              placeholder={en ? 'Repeat new password' : '再次输入新密码'}
              onChange={(e) => setConfirm(e.target.value)}
            />
          </div>
          {error && <div role="alert">{error}</div>}
          <p>{en ? 'Saving signs you out on all devices.' : '保存后，所有设备都需要重新登录。'}</p>
          <button type="submit" className="lm-password-submit" disabled={busy}>
            {busy ? (en ? 'Please wait…' : '处理中…') : en ? 'Save password' : '验证并保存密码'}
          </button>
        </form>
      )}
      <SliderCaptchaModal
        open={captcha}
        purpose="reset_password"
        english={en}
        onClose={() => setCaptcha(false)}
        onSuccess={(ticket) => void request('send', ticket)}
      />
    </dialog>
  )
}
