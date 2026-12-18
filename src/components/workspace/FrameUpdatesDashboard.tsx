'use client'
import { useState } from 'react'
import { FosShell } from '@/components/frameos/FosShell'
import { useFeed } from '@/components/UpgradeStatus'
export function FrameUpdatesDashboard() {
  const { feed } = useFeed(),
    [tab, choose] = useState<'log' | 'inbox'>('log')
  const items = feed?.items.filter((item) => item.placements.includes(tab))
  return (
    <FosShell activeKey="updates">
      <main className="lm-ops lm-feed">
        <h1>产品动态</h1>
        <div className="lm-line">
          <button className="fos-btn" aria-pressed={tab === 'log'} onClick={() => choose('log')}>
            更新日志
          </button>
          <button className="fos-btn" aria-pressed={tab === 'inbox'} onClick={() => choose('inbox')}>
            站内消息
          </button>
        </div>
        {feed?.error
          ? '暂时无法获取内容，请稍后再试。'
          : !items
            ? '正在加载…'
            : !items.length
              ? '暂无内容'
              : items.map((n) => (
                  <article key={n.id}>
                    <time>{new Date(n.publishedAt).toLocaleDateString('zh-CN', { timeZone: 'Asia/Shanghai' })}</time>
                    <h2>{n.title}</h2>
                    <p>{n.body}</p>
                  </article>
                ))}
      </main>
    </FosShell>
  )
}
