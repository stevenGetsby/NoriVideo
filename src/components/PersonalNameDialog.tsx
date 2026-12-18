'use client'

import { useEffect, useRef, useState } from 'react'
import { useSession, signOut } from 'next-auth/react'
import { generatedUsername, validatePersonalUsername } from '@/lib/auth/personal-username'
import { apiFetch } from '@/lib/api-fetch'


export function PersonalNameDialog() {
  const { data, update } = useSession()
  const dialog = useRef<HTMLDialogElement>(null)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const required = data?.user?.accountLayer === 'personal_user' && generatedUsername.test(data.user.name ?? '')
  useEffect(() => {
    if (required && dialog.current && !dialog.current.open && typeof dialog.current.showModal === 'function') dialog.current.showModal()
  }, [required, data?.user?.id])
  if (!required) return null
  return <dialog key={data.user.id} ref={dialog} className="personal-name" aria-labelledby="personal-name-title" onCancel={e => e.preventDefault()}>
    <form onSubmit={async e => {
      e.preventDefault()
      if (saving) return
      const result = validatePersonalUsername(new FormData(e.currentTarget).get('username'))
      if (!result.ok) return setError(result.message)
      if (generatedUsername.test(result.username)) return setError('请选择一个容易辨认的用户名，避开系统默认格式。')
      setSaving(true)
      setError('')
      try {
        const response = await apiFetch('/api/user/profile', { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: result.username }) })
        if (!response.ok) {
          const body = await response.json().catch(() => ({}))
          throw new Error(body.error?.message || body.message || '未能保存，请稍后重试。')
        }
        const session = await update()
        if (session?.user?.name !== result.username) window.location.reload()
      } catch (err) { setError(err instanceof Error ? err.message : '请检查网络后重试。') }
      finally { setSaving(false) }
    }}>
      <h2 id="personal-name-title">设置你的用户名</h2>
      <p>用一个熟悉的昵称替换「{data.user.name}」，方便老师和管理员找到你。手机号登录保持不变。</p>
      <label>用户名<input name="username" className="fos-input" autoFocus required minLength={2} maxLength={64} placeholder="2–64 个字符，请勿填写手机号" disabled={saving} /></label>
      {error && <p role="alert">{error}</p>}
      <footer><button type="button" className="fos-btn fos-btn-ghost" disabled={saving} onClick={() => void signOut()}>退出登录</button>
      <button type="submit" className="fos-btn fos-btn-primary" disabled={saving}>{saving ? '正在保存…' : '保存并继续'}</button></footer>
    </form>
  </dialog>
}
