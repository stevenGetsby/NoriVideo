import type { Session } from 'next-auth'
import { getServerSession } from 'next-auth/next'
import { redirect } from 'next/navigation'
import { LeaderCreditsClient } from '@/components/team/LeaderCreditsClient'
import { memberControls } from '@/lib/account/member-controls'
import { isSubaccountRole, normalizeAccountRole } from '@/lib/account/permissions'
import { authOptions } from '@/lib/auth'

export default async function LeaderCreditsPage({
  params,
}: {
  params: Promise<{ locale: string }>
}) {
  const { locale } = await params
  const session = (await getServerSession(authOptions)) as Session | null

  if (!session?.user) redirect(`/${locale}/auth/signin`)
  const role = normalizeAccountRole(session.user.role)
  const isLeaderSubaccount =
    isSubaccountRole(role)
    && session.user.projectLeader === true
    && !memberControls(session.user.permissions).viewer
  if (!isLeaderSubaccount) redirect(`/${locale}/works`)

  return <LeaderCreditsClient />
}
