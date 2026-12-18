'use client'

import { useMemo, useState, type CSSProperties } from 'react'
import { confirmAction, notify } from '@/lib/ui/feedback'
import { useSession } from 'next-auth/react'
import type { Connection } from '@xyflow/react'
import { FosShell } from '@/components/frameos/FosShell'
import { ArrowLeft, Loader2, Play, Plus, RefreshCw, Send, UsersRound, X } from '@/components/ui/icons'
import { Link } from '@/i18n/navigation'
import { hasAccountPermissions } from '@/lib/account/permissions'
import type { StoryChapterMeta, StoryIssue } from '@/lib/interactive/types'
import { sortIssues, validateSequence, validateStory } from '@/lib/interactive/validate'
import { coverMonogram, generativeCoverStyle } from '@/lib/ui/generative-cover'
import { MemberManagerDialog, workMemberCandidatesEndpoint, workMembersEndpoint } from '@/components/frameos/works/FosWorksDialogs'
import { InteractivePlayer } from './InteractivePlayer'
import { StoryChapterMap } from './StoryChapterMap'
import { StoryLayerNav } from './StoryLayerNav'
import type { ChapterMapActions } from './StoryChapterNode'
import { StoryOverviewSide } from './StoryOverviewSide'
import { buildStoryProgram, connectChapters, readChapterConnection, withConfig } from './story-overview-model'
import { useStoryOverview } from './useStoryOverview'
import { workSequenceGroups } from './work-canvas-model'
import './interactive.css'

const quiet = (promise: Promise<void>) => { void promise.catch(() => undefined) }

export function StoryOverview({ workId }: { workId: string }) {
  const overview = useStoryOverview(workId)
  const { data, patch } = overview
  const { data: session } = useSession()
  const readOnly = !hasAccountPermissions(session?.user || {}, ['canvasWrite'])
  const [focusedId, setFocusedId] = useState<string | null>(null)
  const [trial, setTrial] = useState(false)
  const [membersOpen, setMembersOpen] = useState(false)
  const program = useMemo(() => (data ? buildStoryProgram(data) : null), [data])
  const issues = useMemo(() => {
    if (!program) return []
    const sequence = data?.story.config.sequence
    return sequence ? sortIssues([...validateStory(program), ...validateSequence(sequence, program.chapters)]) : validateStory(program)
  }, [data, program])
  const stats = useMemo(() => (data ? workSequenceGroups(data).stats : null), [data])

  if (!data || !program) {
    return (
      <FosShell activeKey="interactive">
        <div className="nori-ix nori-ix-overview is-loading">
          {overview.loadError ? (
            <div className="nori-ix-empty is-error">
              <p>{overview.loadError}</p>
              <div>
                <Link href="/interactive" className="fos-btn fos-btn-ghost"><ArrowLeft />返回影游列表</Link>
                <button type="button" className="fos-btn fos-btn-ghost" onClick={() => void overview.reload()}><RefreshCw />重试</button>
              </div>
            </div>
          ) : <Loader2 className="nori-ix-spin" aria-label="加载中" />}
        </div>
      </FosShell>
    )
  }

  const { story } = data
  const { config } = story
  const saveChapters = (update: (chapter: StoryChapterMeta) => StoryChapterMeta) => {
    const chapters = config.chapters.map(update)
    quiet(patch({ config: { chapters } }, (current) => withConfig(current, { chapters })))
  }
  const actions: ChapterMapActions = {
    readOnly,
    workId: story.workId,
    start: config.start,
    onStatus: (projectId, status) => saveChapters((chapter) => (chapter.projectId === projectId ? { ...chapter, status } : chapter)),
    onSetStart: (projectId, entryNodeId) => {
      const start = { projectId, entryNodeId }
      quiet(patch({ config: { start } }, (current) => withConfig(current, { start })))
    },
    onEdit: (projectId, input) => overview.updateChapter(projectId, input),
    onDelete: (projectId) => { void deleteChapters([projectId]) },
  }
  const connect = (connection: Connection) => {
    const link = readChapterConnection(connection)
    const links = link ? connectChapters(config.links, link, `l_${crypto.randomUUID().slice(0, 8)}`) : null
    if (links) quiet(patch({ config: { links } }, (current) => withConfig(current, { links })))
  }
  const deleteLinks = (ids: string[]) => {
    const links = config.links.filter((link) => !ids.includes(link.id))
    if (links.length !== config.links.length) quiet(patch({ config: { links } }, (current) => withConfig(current, { links })))
  }
  const deleteChapters = async (projectIds: string[]) => {
    for (const projectId of projectIds) {
      if (data.chapters.length <= 1) { notify('影游至少需要保留一个章节。','warning'); return }
      const chapter = data.chapters.find((item) => item.projectId === projectId)
      if (!chapter || !await confirmAction({title:'删除章节？',message:`「${chapter.name}」及其画布将移入回收站，相关章节连线也会移除。`,danger:true,confirmLabel:'删除章节'})) continue
      const deleted = await overview.deleteChapter(projectId)
      if (!deleted) return
      if (focusedId === projectId) setFocusedId(null)
    }
  }
  const focusIssue = (issue: StoryIssue) => { if (issue.projectId) setFocusedId(issue.projectId) }
  const addChapter = async () => {
    const projectId = await overview.createChapter()
    if (projectId) setFocusedId(projectId)
  }
  const isPortrait = story.aspectRatio === '9:16'

  return (
    <FosShell activeKey="interactive" titlebarTitle={story.name}>
      <div className="nori-ix nori-ix-overview">
        <header className="nori-ix-ov-head">
          <Link href="/interactive" className="nori-ix-back" aria-label="返回影游列表"><ArrowLeft /></Link>
          <span className="nori-ix-ov-cover nori-gen-cover" style={generativeCoverStyle(story.workId) as CSSProperties} aria-hidden="true">
            <b>{coverMonogram(story.name)}</b>
          </span>
          <div className="nori-ix-ov-title">
            <h1>{story.name}</h1>
            <span>
              <i className={isPortrait ? 'is-portrait' : 'is-landscape'} aria-hidden="true" />
              {isPortrait ? '竖屏' : '横屏'} {story.aspectRatio} · {story.resolution} · {data.chapters.length} 章 · {config.variables.length} 个变量
              {stats ? ` · ${stats.cut} 个线性片段` : ''}
            </span>
          </div>
          <div className="nori-ix-ov-actions">
            <span className={`nori-ix-save-state${overview.saving ? ' is-saving' : ''}`} aria-live="polite">
              {overview.saving ? '保存中…' : '已同步'}
            </span>
            {story.canManageMembers === true ? (
              <button type="button" className="fos-btn fos-btn-ghost" onClick={() => setMembersOpen(true)}>
                <UsersRound />协作成员
              </button>
            ) : null}
            {story.canCreateChapters && !readOnly ? (
              <button type="button" className="fos-btn fos-btn-ghost" disabled={overview.creatingChapter} onClick={() => void addChapter()}>
                {overview.creatingChapter ? <Loader2 className="nori-ix-spin" /> : <Plus />}新建章节
              </button>
            ) : null}
            {story.canManage === true ? (
              <Link href={`/interactive/${encodeURIComponent(story.workId)}/publish`} className="fos-btn fos-btn-ghost"><Send />发布到小程序</Link>
            ) : null}
            <button type="button" className="fos-btn fos-btn-primary" onClick={() => setTrial(true)}><Play />全剧试玩</button>
          </div>
        </header>
        <StoryLayerNav workId={workId} active="story" />
        {overview.saveError ? (
          <div className="nori-ix-banner" role="alert">
            {overview.saveError}
            <button type="button" aria-label="关闭提示" onClick={overview.dismissError}><X /></button>
          </div>
        ) : null}
        <div className="nori-ix-ov-body">
          <StoryChapterMap
            data={data}
            issues={issues}
            focusedId={focusedId}
            actions={actions}
            onConnect={connect}
            onDeleteLinks={deleteLinks}
            onDeleteChapters={(projectIds) => { void deleteChapters(projectIds) }}
            onMove={(projectId, position) => saveChapters((chapter) => (chapter.projectId === projectId ? { ...chapter, position } : chapter))}
            onFocus={setFocusedId}
          />
          <StoryOverviewSide story={story} chapters={data.chapters} issues={issues} readOnly={readOnly} onFocusIssue={focusIssue} onSave={(body) => patch(body)} />
        </div>
      </div>
      {trial ? (
        <InteractivePlayer
          program={program}
          mode="story"
          aspectRatio={story.aspectRatio}
          title={story.name}
          storageKey={story.workId}
          onClose={() => setTrial(false)}
          onLocate={(projectId) => { setTrial(false); setFocusedId(projectId) }}
        />
      ) : null}
      {membersOpen ? (
        <MemberManagerDialog
          title={`${story.canManageMembers === true ? '设置' : '查看'}协作成员 · ${story.name}`}
          endpoint={workMembersEndpoint(story.workId)}
          candidatesPath={workMemberCandidatesEndpoint(story.workId)}
          readOnly={story.canManageMembers !== true}
          note={story.canManageMembers === true
            ? '被添加的成员可以在「影游画布」里看到这个项目，一起编辑每一章；改名、画幅和成员管理仍然只有项目组长可以操作。'
            : '只有被管理员设为项目组长的账号可以增删成员；需要调整请联系管理员。'}
          emptyHint="没有可添加的账号。请先在「账号管理」里创建子账号，再回到这里添加。"
          onClose={() => setMembersOpen(false)}
          onChanged={() => void overview.reload()}
        />
      ) : null}
    </FosShell>
  )
}
