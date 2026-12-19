'use client'

import { useEffect, useMemo, useRef, useState } from 'react'
import { useSession } from 'next-auth/react'
import { useSearchParams } from 'next/navigation'
import { Link, useRouter } from '@/i18n/navigation'
import { AppIcon } from '@/components/ui/icons'
import { StudioGallery, type GalleryEntry } from './StudioGallery'
import { apiFetch } from '@/lib/api-fetch'
import { readApiErrorMessage } from '@/lib/api/read-error-message'
import { notifyProjectChanged } from '@/lib/projects/change-client'
import { canEditInfiniteCanvas } from '@/features/canvas/permissions'
import { CanvasWorkspace } from '@/features/canvas/CanvasWorkspace'
import type { CanvasProjectOption, CanvasWorkOption } from '@/features/canvas/types'
import { FosShell, type FosProjectNavigation } from './FosShell'
import { fetchAllWorks } from './works/fetch-all-works'
import { UNASSIGNED_WORK_ID } from './works/types'
import { canvasNavigationSurfaceKey } from '@/lib/frameos/navigation-surface-key'
import { createWorkInProjectHref } from '@/lib/projects/hierarchy'
import { projectBatchWorkflowHref } from '@/lib/projects/navigation'

const TEST_MODE = process.env.NEXT_PUBLIC_NORI_TEST_MODE === 'true'

function createProjectHref(workId: string) {
  return createWorkInProjectHref(workId)
}

function CanvasProjectChooser({
  works,
  projects,
  selectedWork,
  canCreateProjects,
  loading,
  error,
  onRetry,
  onSelectWork,
  onSelect,
}: {
  works: CanvasWorkOption[]
  projects: (CanvasProjectOption & GalleryEntry)[]
  selectedWork: CanvasWorkOption | null
  canCreateProjects: boolean
  loading: boolean
  error: string | null
  onRetry: () => void
  onSelectWork: (workId: string) => void
  onSelect: (projectId: string) => void
}) {
  const [picker, setPicker] = useState<'work' | 'project' | null>(null)
  const [keyword, setKeyword] = useState('')
  const router = useRouter()
  const { data } = useSession()
  const [creating, setCreating] = useState(false)
  const rootRef = useRef<HTMLDivElement>(null)
  const workProjects = useMemo(
    () => selectedWork ? projects.filter((project) => project.workId === selectedWork.id) : [],
    [projects, selectedWork],
  )
  const directProjects = selectedWork ? workProjects : projects
  const visibleWorks = useMemo(() => {
    const query = keyword.trim().toLocaleLowerCase()
    if (!query || picker !== 'work') return works
    return works.filter((work) => work.name.toLocaleLowerCase().includes(query))
  }, [keyword, picker, works])
  const visibleProjects = useMemo(() => {
    const query = keyword.trim().toLocaleLowerCase()
    if (!query || picker !== 'project') return directProjects
    return directProjects.filter((project) => [project.name, project.workName].join(' ').toLocaleLowerCase().includes(query))
  }, [keyword, picker, directProjects])

  useEffect(() => {
    if (!picker) return
    const close = (event: PointerEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setPicker(null)
    }
    document.addEventListener('pointerdown', close)
    const escape = (event: KeyboardEvent) => { if (event.key === 'Escape') setPicker(null) }
    document.addEventListener('keydown', escape)
    return () => {
      document.removeEventListener('pointerdown', close)
      document.removeEventListener('keydown', escape)
    }
  }, [picker])

  const togglePicker = (next: 'work' | 'project') => {
    setKeyword('')
    setCreating(false)
    setPicker((current) => current === next ? null : next)
  }

  return (
    <StudioGallery title="无限画布" noun="画布" loading={loading} entries={error ? [] : directProjects}
      onOpen={onSelect}
      mutate={async (id, name) => {
        const response = await apiFetch(`/api/projects/${encodeURIComponent(id)}`, name === null ? { method: 'DELETE' } : {
          method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name }),
        })
        if (!response.ok) throw new Error(await readApiErrorMessage(response, name === null ? '删除作品失败' : '重命名作品失败'))
        notifyProjectChanged(id)
        onRetry()
      }}
      actions={<Link href={{pathname:'/projects'}}>管理项目</Link>}
      empty={error ? <section><strong>画布加载失败</strong><p role="alert">{error}</p><button type="button" onClick={onRetry}>重新加载</button></section>
        : selectedWork && !directProjects.length ? <section>
          <strong className="fos-display">这个项目还没有可用作品</strong>
          <p>切换到全部项目，查看其他可进入的作品。</p>
          <button type="button" onClick={() => onSelectWork('')}>查看全部项目</button>
        </section> : !directProjects.length ? <section>
        <strong>{canCreateProjects ? '暂无可用项目' : '暂无已分配作品'}</strong>
        <p>{canCreateProjects ? '在项目中创建一部作品，就可以开始使用画布了。' : '请联系管理员分配项目或作品，获得访问权限后即可查看。'}</p>
        <Link href={{pathname:'/projects'}}>{canCreateProjects ? '创建或管理项目' : '查看我的项目'}</Link>
      </section> : undefined}
      create={canEditInfiniteCanvas(data?.user) && directProjects.length ? () => { setKeyword(''); setCreating(true); setPicker('project') } : undefined}
      controls={<div className="sg-filter" ref={rootRef}>
        {error && <button type="button" onClick={onRetry} title={error}>加载失败 · 重新加载</button>}
        <button type="button" data-testid="global-canvas-work-picker" onClick={() => togglePicker('work')}>
          <span>{selectedWork?.name || '全部项目'}</span><AppIcon name="chevronDown" />
        </button>
        {selectedWork && <button type="button" data-testid="global-canvas-project-picker" onClick={() => togglePicker('project')}>选择作品<AppIcon name="chevronDown" /></button>}
        {picker === 'work' ? (
          <div className="sg-pop">
            <header><strong>选择项目</strong><span>{works.length} 个</span></header>
            <label><AppIcon name="search" /><input value={keyword} onChange={(event) => setKeyword(event.target.value)} placeholder="搜索项目" autoFocus /></label>
            <div>
              <button type="button" onClick={() => { onSelectWork(''); setPicker(null) }}>全部项目</button>
              {visibleWorks.map((work) => (
                <button type="button" key={work.id} className={work.id === selectedWork?.id ? 'is-active' : ''} onClick={() => { onSelectWork(work.id); setPicker(null) }}>
                  <span>{work.name}</span><small>{work.projectCount} 个作品</small>
                </button>
              ))}
              {visibleWorks.length === 0 ? <p>没有匹配的项目</p> : null}
            </div>
          </div>
        ) : null}
        {picker === 'project' ? (
          <div className="sg-pop">
            <header><strong>{creating ? '新建画布 · 先选择所属作品' : selectedWork?.name}</strong><span>{directProjects.length} 个</span></header>
            <label><AppIcon name="search" /><input value={keyword} onChange={(event) => setKeyword(event.target.value)} placeholder="搜索作品" autoFocus /></label>
            <div>
              {visibleProjects.map((project) => (
                <button type="button" key={project.id} onClick={() => creating ? router.push(`/canvas/${encodeURIComponent(project.id)}?new_canvas=1`) : onSelect(project.id)}>
                  <span>{project.name}</span><small>{project.workName}</small>
                </button>
              ))}
              {visibleProjects.length === 0 ? <p>{directProjects.length ? '没有匹配的作品' : '暂无可用作品'}</p> : null}
            </div>
            {selectedWork && canCreateProjects && selectedWork.id !== UNASSIGNED_WORK_ID ? (
              <div className="nori-canvas-hub-menu-actions">
                <Link href={createProjectHref(selectedWork.id)} data-testid="global-canvas-create-project"><AppIcon name="plus" />在此项目中新建作品</Link>
              </div>
            ) : null}
          </div>
        ) : null}
      </div>}
    />
  )
}

export function FosCanvasHubClient({
  initialProjectId,
  initialCanvasId,
}: {
  initialProjectId?: string
  initialCanvasId?: string
}) {
  const { status } = useSession()
  const router = useRouter()
  const searchParams = useSearchParams()
  const [works, setWorks] = useState<CanvasWorkOption[]>([])
  const [projects, setProjects] = useState<(CanvasProjectOption & GalleryEntry)[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [refreshKey, setRefreshKey] = useState(0)
  const authReady = status === 'authenticated' || TEST_MODE

  useEffect(() => {
    if (!authReady) {
      if (status !== 'loading') setLoading(false)
      return
    }
    const controller = new AbortController()
    setLoading(true)
    setError(null)
    void fetchAllWorks({ pageSize: 50, signal: controller.signal, fallbackErrorMessage: '加载作品失败' })
      .then((payload) => {
        const seen = new Set<string>()
        const nextWorks = payload.works.map((work) => ({
          id: work.id,
          name: work.virtual ? '未归属项目' : work.name,
          projectCount: work.projectCount,
          canCreateProjects: Boolean(work.canCreateProjects),
        }))
        const nextProjects = payload.works.flatMap((work) => work.projects.flatMap((project) => {
          if (seen.has(project.id)) return []
          seen.add(project.id)
          return [{
            id: project.id,
            name: project.name,
            workId: work.id,
            workName: work.virtual ? '未归属项目' : work.name,
            group: work.virtual ? '未归属项目' : work.name,
            createdById: project.createdById,
            canRename: project.canManage && (project.canDelete || work.canManage),
            canDelete: project.canDelete,
            updatedAt: project.updatedAt,
            fallbackUrl: work.sharedCoverUrl,
            coverImageUrl: project.coverImageUrl ?? null,
            creationMode: project.creationMode,
          }]
        }))
        setWorks(nextWorks)
        setProjects(nextProjects)
      })
      .catch((loadError) => {
        if (controller.signal.aborted) return
        setWorks([])
        setProjects([])
        setError(loadError instanceof Error ? loadError.message : '加载作品失败')
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false)
      })
    return () => controller.abort()
  }, [authReady, refreshKey, status])

  const selectedProject = projects.find((project) => project.id === initialProjectId) || null
  const requestedWorkId = searchParams?.get('work_id') || ''
  const selectedWork = works.find((work) => work.id === requestedWorkId) || null
  const selectWork = (workId: string) => {
    if (!workId) {
      router.replace('/canvas')
      return
    }
    router.replace(`/canvas?work_id=${encodeURIComponent(workId)}`)
  }
  const selectProject = (projectId: string) => router.push(`/canvas/${encodeURIComponent(projectId)}`)
  const canCreateProjects = Boolean(selectedWork?.canCreateProjects)
  const selectedProjectCreateHref = works.find((work) => work.id === selectedProject?.workId)?.canCreateProjects
    && selectedProject?.workId
    && selectedProject.workId !== UNASSIGNED_WORK_ID
    ? createProjectHref(selectedProject.workId)
    : undefined
  const navigationSurfaceKey = canvasNavigationSurfaceKey(selectedProject?.id)
  const selectedProjectBatchWorkflowHref = selectedProject?.creationMode === 'batch_workflow'
    ? projectBatchWorkflowHref(selectedProject.id)
    : undefined
  const selectedProjectNavigation: FosProjectNavigation | undefined = selectedProject
    ? {
        projectId: selectedProject.id,
        projectName: selectedProject.name,
        activeItem: 'canvas',
        ...(selectedProject.creationMode ? { creationMode: selectedProject.creationMode } : {}),
      }
    : undefined

  return (
    <FosShell
      activeKey="canvas"
      canvasShell={Boolean(selectedProject)}
      titlebarTitle={selectedProject?.name}
      projectNavigation={selectedProjectNavigation}
    >
      <div key={navigationSurfaceKey} className="contents">
        {selectedProject ? (
          <CanvasWorkspace
            mode="canvas"
            projectId={selectedProject.id}
            projectName={selectedProject.name}
            initialCanvasId={initialCanvasId}
            openCreate={!initialCanvasId && searchParams?.get('new_canvas') === '1'}
            routeBase={`/canvas/${encodeURIComponent(selectedProject.id)}`}
            projectOptions={projects}
            parentProjectId={selectedProject.workId}
            parentProjectName={selectedProject.workName}
            onSelectProject={selectProject}
            canvasHomeHref="/canvas"
            createProjectHref={selectedProjectCreateHref}
            batchWorkflowHref={selectedProjectBatchWorkflowHref}
          />
        ) : (
          <CanvasProjectChooser
            works={works}
            projects={projects}
            selectedWork={selectedWork}
            canCreateProjects={canCreateProjects}
            loading={loading}
            error={!loading && initialProjectId && !error ? '该作品不存在，或当前账号没有访问权限。' : error}
            onRetry={() => setRefreshKey((current) => current + 1)}
            onSelectWork={selectWork}
            onSelect={selectProject}
          />
        )}
      </div>
    </FosShell>
  )
}
