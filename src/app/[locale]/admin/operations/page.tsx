import type { Session } from 'next-auth'
import { getServerSession } from 'next-auth'
import { redirect } from 'next/navigation'
import { authOptions } from '@/lib/auth'
import { PlatformAdminShell } from '@/components/admin/PlatformAdminShell'
import { OperationsPanel } from '@/components/admin/OperationsPanel'

export default async function OperationsPage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params
  const session = (await getServerSession(authOptions)) as Session | null
  if (session?.user?.role !== 'super_admin') redirect(`/${locale}/admin/signin`)
  return (
    <PlatformAdminShell
      active="operations"
      eyebrow="系统管理"
      title="系统维护与更新"
      description="安排维护时间，查看内部版本，独立审核并发布用户更新。"
    >
      <OperationsPanel />
    </PlatformAdminShell>
  )
}
