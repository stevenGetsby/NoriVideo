// Feed to node inside the active application. No commit text or user publication API.
const { PrismaClient } = require('@prisma/client')
const db = new PrismaClient()
const [command, sha, pr, previous, windowId] = process.argv.slice(2)
const scope = 'site_maintenance',
  targetId = 'site',
  targetType = 'maintenance'
const actor = 'system-release'
async function run() {
  if (
    !['drain', 'ready', 'finish', 'success', 'failed', 'rollback', 'release'].includes(command) ||
    !/^([a-f0-9]{40})$/.test(sha) ||
    !/^\d{1,8}$/.test(pr) ||
    !/^[a-f0-9]{40}$/.test(previous)
  )
    throw Error('Invalid release manifest')
  const id = `release-${command}-${sha}`
  if (command === 'ready') {
    const window = await db.opsAuditLog.findFirst({
      where: { scope, targetId, targetType },
      orderBy: { createdAt: 'desc' },
    })
    const w = window?.afterJson
    if (
      !windowId ||
      window?.id !== windowId ||
      window.operatorUserId !== actor ||
      w?.phase !== 'drain' ||
      w.scope !== 'all' ||
      Date.now() < w.start + 15000 ||
      w.end < Date.now() + 300000
    )
      throw Error('Window not ready')
    const [tasks, reservations] = await Promise.all([
      db.task.count({ where: { status: { in: ['queued', 'processing', 'running'] } } }),
      db.balanceFreeze.count({ where: { status: 'pending' } }),
    ])
    console.log(JSON.stringify({ tasks, reservations }))
    if (tasks || reservations) process.exitCode = 3
    return
  }
  await db.$transaction(
    async (tx) => {
      await tx.$queryRaw`SELECT id FROM user WHERE role='super_admin' ORDER BY id FOR UPDATE`
      const prior = await tx.opsAuditLog.findFirst({
        where: { scope, targetId, targetType },
        orderBy: { createdAt: 'desc' },
      })
      const now = Date.now(),
        stamp = new Date(Math.max(now, (prior?.createdAt.getTime() || 0) + 1))
      const event = { operatorUserId: actor, scope, targetId, targetType, createdAt: stamp }
      if (command === 'drain') {
        if (prior?.afterJson?.phase !== 'normal' && prior?.afterJson?.end > now)
          throw Error('Maintenance already scheduled')
        const saved = await tx.opsAuditLog.create({
          data: {
            ...event,
            action: 'drain',
            afterJson: { phase: 'drain', scope: 'all', lead: 5, start: now + 300000, end: now + 3900000 },
          },
        })
        console.log(saved.id)
        return
      }
      if (command === 'finish' || command === 'release') {
        if (!windowId || prior?.id !== windowId || prior.operatorUserId !== actor)
          throw Error('Maintenance changed, refusing to clear')
        await tx.opsAuditLog.create({
          data: {
            ...event,
            action: 'normal',
            afterJson: { phase: 'normal', scope: 'all', lead: 0, start: now, end: now },
          },
        })
        if (command === 'release') return
      }
      const action = command === 'finish' ? 'success' : command
      await tx.opsAuditLog.upsert({
        where: { id },
        update: {},
        create: {
          id,
          operatorUserId: actor,
          scope: 'internal_release',
          targetType: 'deployment',
          targetId: sha,
          action,
          afterJson: { commit: sha, pr: Number(pr), previous },
        },
      })
    },
    { isolationLevel: 'ReadCommitted' },
  )
}
run()
  .catch((e) => {
    console.error('Release hook failed', e.code || 'check manifest or current maintenance')
    process.exitCode = 1
  })
  .finally(() => db.$disconnect())
