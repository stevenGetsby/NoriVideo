'use client'

import type { ComponentProps } from 'react'
import { useSession } from 'next-auth/react'
import { useTranslations } from 'next-intl'
import LanguageSwitcher from './LanguageSwitcher'
import { AppIcon } from '@/components/ui/icons'
import type { AppIconName } from '@/components/ui/icons'
import { Link } from '@/i18n/navigation'
import { buildAuthenticatedHomeTarget } from '@/lib/home/default-route'
import { NoriBrandMark } from '@/components/brand/NoriBrandMark'

const AUTH_NAV_LINKS: Array<{ href: ComponentProps<typeof Link>['href']; labelKey: string; icon: AppIconName }> = [
  { href: { pathname: '/projects' }, labelKey: 'workspace', icon: 'monitor' },
  { href: { pathname: '/asset-hub' }, labelKey: 'assetHub', icon: 'folderHeart' },
  { href: { pathname: '/toolbox' }, labelKey: 'toolbox', icon: 'settingsHexMinor' },
  { href: { pathname: '/service-records' }, labelKey: 'serviceRecords', icon: 'receipt' },
  { href: { pathname: '/profile' }, labelKey: 'profile', icon: 'userRoundCog' },
]

export default function Navbar() {
  const { data: session, status } = useSession()
  const t = useTranslations('nav')

  const renderAuthNavLink = (item: (typeof AUTH_NAV_LINKS)[number], compact = false) => (
    <Link
      key={item.labelKey}
      href={item.href}
      className={
        compact
          ? 'inline-flex h-10 shrink-0 items-center gap-2 rounded-md border border-white/10 bg-white/5 px-3 text-sm font-medium text-[var(--glass-text-secondary)] transition-colors hover:bg-white/8 hover:text-[var(--glass-text-primary)]'
          : 'inline-flex h-8 items-center gap-1.5 rounded px-2.5 text-sm font-medium text-[var(--glass-text-secondary)] transition-colors hover:bg-white/8 hover:text-[var(--glass-text-primary)]'
      }
    >
      <AppIcon name={item.icon} className="h-4 w-4 shrink-0" />
      <span className="whitespace-nowrap">{t(item.labelKey)}</span>
    </Link>
  )

  return (
    <>
      <nav className="glass-nav sticky top-0 z-50">
        <div className="mx-auto max-w-[1680px] px-4 sm:px-6 lg:px-8">
          <div className="flex h-16 min-w-0 items-center justify-between gap-3">
            <div className="flex min-w-0 items-center gap-2">
              <Link href={session ? buildAuthenticatedHomeTarget() : { pathname: '/' }} className="group flex items-center gap-2">
                <NoriBrandMark size={36} />
                <span className="hidden leading-tight sm:block">
                  <span className="block text-sm font-semibold text-[var(--glass-text-primary)]">LanmiaoTV</span>
                  <span className="block text-[11px] text-[var(--glass-text-tertiary)]">{t('console')}</span>
                </span>
              </Link>
              {session && <Link href={{pathname:'/updates'}} className="fos-btn fos-btn-ghost">更新日志</Link>}
            </div>
            <div className="hidden min-w-0 items-center gap-2 sm:flex">
              {status === 'loading' ? (
                /* Session 加载中骨架屏 */
                <div className="flex items-center gap-3">
                  <div className="h-4 w-16 rounded-full bg-[var(--glass-bg-muted)] animate-pulse" />
                  <div className="h-4 w-16 rounded-full bg-[var(--glass-bg-muted)] animate-pulse" />
                  <div className="h-8 w-20 rounded-lg bg-[var(--glass-bg-muted)] animate-pulse" />
                </div>
              ) : session ? (
                <>
                  <div className="flex min-w-0 items-center gap-1 rounded-md border border-white/10 bg-white/4 p-1">
                    {AUTH_NAV_LINKS.map((item) => renderAuthNavLink(item))}
                  </div>
                  <LanguageSwitcher />
                </>

              ) : (
                <>
                  <Link
                    href={{ pathname: '/auth/signin' }}
                    className="glass-btn-base glass-btn-primary px-4 py-2 text-sm font-medium"
                  >
                    {t('signin')}
                  </Link>
                  <LanguageSwitcher />
                </>
              )}
            </div>
            <div className="flex shrink-0 items-center gap-2 sm:hidden">
              {status === 'loading' ? (
                <div className="h-9 w-9 rounded-lg bg-[var(--glass-bg-muted)] animate-pulse" />
              ) : (
                <LanguageSwitcher compact />
              )}
            </div>
          </div>
          {status !== 'loading' && session ? (
            <nav className="-mx-1 flex gap-2 overflow-x-auto px-1 pb-3 sm:hidden">
              {AUTH_NAV_LINKS.map((item) => renderAuthNavLink(item, true))}
            </nav>
          ) : null}
        </div>
      </nav>
    </>
  )
}
