import { beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'

interface FreezeFixture {
  userId: string
  taskId: string
  status: string
}

interface TaskFixture {
  id: string
  userId: string
  status: string
  billingInfo: unknown
}

const auth = vi.hoisted(() => ({
  requireUserAuth: vi.fn(),
  isErrorResponse: (value: unknown) => value instanceof Response,
}))

const access = vi.hoisted(() => ({
  getWorkspaceActor: vi.fn(),
  isProjectHiddenFromActor: vi.fn(async () => false),
}))

const service = vi.hoisted(() => ({
  getBatchRunById: vi.fn(),
}))

const enterpriseStore = vi.hoisted(() => ({
  withCustomerPrice: vi.fn(async (_userId: string, fn: () => unknown) => fn()),
}))

const costEstimate = vi.hoisted(() => ({
  buildRunCostSummary: vi.fn(() => ({
    currency: 'CNY',
    total: 0,
    byStage: {},
    items: {},
    taskCosts: {},
    estimates: {},
    pendingCny: 0,
    unpricedModels: [],
    generatedAt: '2026-12-21T00:00:00.000Z',
  })),
}))

const fixtures = vi.hoisted(() => ({
  tasks: [] as TaskFixture[],
  freezes: [] as FreezeFixture[],
}))

const prismaMock = vi.hoisted(() => ({
  task: {
    findMany: vi.fn(async ({ where }: { where: { id?: { in?: string[] }; userId?: string } }) =>
      fixtures.tasks.filter((task) => {
        if (where.userId && task.userId !== where.userId) return false
        if (where.id?.in && !where.id.in.includes(task.id)) return false
        return true
      }),
    ),
  },
  balanceFreeze: {
    findMany: vi.fn(async ({ where }: { where: { userId?: string; taskId?: { in?: string[] } } }) =>
      fixtures.freezes
        .filter((freeze) => {
          if (where.userId && freeze.userId !== where.userId) return false
          if (where.taskId?.in && !where.taskId.in.includes(freeze.taskId)) return false
          return true
        })
        .map(({ taskId, status }) => ({ taskId, status })),
    ),
  },
}))

vi.mock('@/lib/api-auth', () => auth)
vi.mock('@/lib/collaboration/access', () => access)
vi.mock('@/lib/batch-workflow/service', () => service)
vi.mock('@/lib/billing/enterprise-store', () => enterpriseStore)
vi.mock('@/lib/batch-workflow/cost-estimate', () => costEstimate)
vi.mock('@/lib/prisma', () => ({ prisma: prismaMock }))
vi.mock('@/lib/account/request-context', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/account/request-context')>()),
  setAccountActorContext: vi.fn(),
}))

import { GET } from '@/app/api/batch-workflow/runs/[runId]/cost/route'

describe('GET /api/batch-workflow/runs/[runId]/cost rollbackTaskIds', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    auth.requireUserAuth.mockResolvedValue({
      session: { user: { id: 'member-1', role: 'member', permissions: [] } },
    })
    access.getWorkspaceActor.mockReturnValue({
      actorId: 'member-1',
      workspaceOwnerId: 'ws-owner-1',
    })
    access.isProjectHiddenFromActor.mockResolvedValue(false)
    service.getBatchRunById.mockResolvedValue({
      id: 'run-1',
      projectId: 'project-1',
      modelConfig: {},
      items: [
        {
          stageStates: {
            asset_extraction: {
              taskIds: [
                'task-member-rolled-back',
                'task-owner-rolled-back',
                'task-member-pending',
                'task-member-confirmed',
                'task-member-mixed',
                'task-member-no-freeze',
                'task-other-workspace',
                'task-completed',
              ],
              historicalTaskIds: [],
            },
          },
          stageOutputs: {},
        },
      ],
    })
    fixtures.tasks = [
      { id: 'task-member-rolled-back', userId: 'ws-owner-1', status: 'failed', billingInfo: null },
      { id: 'task-owner-rolled-back', userId: 'ws-owner-1', status: 'failed', billingInfo: null },
      { id: 'task-member-pending', userId: 'ws-owner-1', status: 'failed', billingInfo: null },
      { id: 'task-member-confirmed', userId: 'ws-owner-1', status: 'failed', billingInfo: null },
      { id: 'task-member-mixed', userId: 'ws-owner-1', status: 'failed', billingInfo: null },
      { id: 'task-member-no-freeze', userId: 'ws-owner-1', status: 'failed', billingInfo: null },
      { id: 'task-other-workspace', userId: 'other-ws', status: 'failed', billingInfo: null },
      { id: 'task-completed', userId: 'ws-owner-1', status: 'completed', billingInfo: null },
    ]
    fixtures.freezes = [
      { userId: 'member-1', taskId: 'task-member-rolled-back', status: 'rolled_back' },
      { userId: 'ws-owner-1', taskId: 'task-owner-rolled-back', status: 'rolled_back' },
      { userId: 'member-1', taskId: 'task-member-pending', status: 'pending' },
      { userId: 'member-1', taskId: 'task-member-confirmed', status: 'confirmed' },
      { userId: 'member-1', taskId: 'task-member-mixed', status: 'rolled_back' },
      { userId: 'member-1', taskId: 'task-member-mixed', status: 'pending' },
      { userId: 'other-member', taskId: 'task-other-workspace', status: 'rolled_back' },
      { userId: 'member-1', taskId: 'task-completed', status: 'rolled_back' },
    ]
  })

  it('includes rolled_back freezes belonging to team member payers and excludes pending/confirmed/non-workspace tasks', async () => {
    const request = new NextRequest('http://localhost/api/batch-workflow/runs/run-1/cost')
    const response = await GET(request, { params: Promise.resolve({ runId: 'run-1' }) })

    expect(response.status).toBe(200)
    const body = await response.json()
    expect(body.cost.rollbackTaskIds).toEqual([
      'task-member-rolled-back',
      'task-owner-rolled-back',
    ])

    expect(prismaMock.task.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ userId: 'ws-owner-1' }),
      }),
    )
    expect(prismaMock.balanceFreeze.findMany).toHaveBeenCalledWith({
      where: {
        taskId: {
          in: [
            'task-member-rolled-back',
            'task-owner-rolled-back',
            'task-member-pending',
            'task-member-confirmed',
            'task-member-mixed',
            'task-member-no-freeze',
          ],
        },
      },
      select: { taskId: true, status: true },
    })
  })
})
