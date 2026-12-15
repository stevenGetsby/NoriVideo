'use client'

import { useEffect, useMemo, useState } from 'react'
import { useReactFlow, useStore } from '@xyflow/react'
import { pauseOtherMedia } from '../media-playback'
import { boardClips } from '@/lib/interactive/board-clips'
import { SequencePreview } from '@/features/interactive/SequencePreview'
import { AlertTriangle, ArrowUpRight, CheckCircle2, LayoutGrid, Play, SlidersHorizontal, Sparkles, X } from '@/components/ui/icons'
import { Link } from '@/i18n/navigation'
import { compileChapter, isStoryNodeType } from '@/lib/interactive/compile'
import type { StoryChapterGraph, StoryProgram } from '@/lib/interactive/types'
import { countIssues, isFreshStoryChapter, validateChapter } from '@/lib/interactive/validate'
import { InteractivePlayer } from '@/features/interactive/InteractivePlayer'
import { StoryGameplaySettings } from '@/features/interactive/StoryGameplaySettings'
import { useStoryCanvasContext, type StoryCanvasContextValue } from './StoryCanvasContext'

/** The chapter as the player sees it, recompiled only when story-relevant content changes. */
function useLiveChapter(projectId: string, title: string): StoryChapterGraph {
  const json = useStore((state) => JSON.stringify(compileChapter(
    { projectId, title },
    state.nodes.map((node) => ({ id: node.id, type: node.type ?? '', data: node.data })),
    state.edges.map((edge) => ({ id: edge.id, source: edge.source, target: edge.target, sourceHandle: edge.sourceHandle, role: (edge.data as { role?: string } | undefined)?.role })),
  )))
  return useMemo(() => JSON.parse(json) as StoryChapterGraph, [json])
}

const TIPS_KEY = 'nori.story.tips.v1'
const TIPS = [
  { title: '先写剧情文字', text: '剧情片段卡片里直接写动作、台词和旁白，文字就是主稿' },
  { title: '接下来发生什么', text: '点卡片右侧的 +，或从圆点拖出连线，选择下一步' },
  { title: '画面与分支', text: '需要画面时在制作层连接视频或图片；选项和条件各有自己的出口' },
]

/** First-run guide for a near-empty chapter; it retires itself once dismissed or the chapter grows. */
function StoryTips() {
  const sparse = useStore((state) => state.nodes.filter((node) => isStoryNodeType(node.type)).length <= 3)
  const [dismissed, setDismissed] = useState(true)
  useEffect(() => { setDismissed(window.localStorage.getItem(TIPS_KEY) === '1') }, [])
  if (dismissed || !sparse) return null
  const dismiss = () => { window.localStorage.setItem(TIPS_KEY, '1'); setDismissed(true) }
  return (
    <aside className="nori-story-tips" aria-label="影游画布上手提示">
      <header><Sparkles /><strong>三步搭起一段互动剧情</strong><button type="button" aria-label="关闭提示" onClick={dismiss}><X /></button></header>
      <ol>
        {TIPS.map((tip, index) => <li key={tip.title}><b>{index + 1}</b><span><strong>{tip.title}</strong>{tip.text}</span></li>)}
      </ol>
      <footer><span>「整理剧情」会按剧情走向自动排版</span><button type="button" onClick={dismiss}>知道了</button></footer>
    </aside>
  )
}

function Overlay({ story, onFocusNode }: { story: StoryCanvasContextValue; onFocusNode: (nodeId: string) => void }) {
  const chapterName = story.story.chapters.find((chapter) => chapter.projectId === story.projectId)?.name || '本章'
  const chapter = useLiveChapter(story.projectId, chapterName)
  const { shop, achievements, personality, map, playback } = story.story.config
  const issues = useMemo(() => validateChapter(chapter, story.variables, shop), [chapter, shop, story.variables])
  const { errors, warnings } = countIssues(issues)
  // D5: remain neutral until the chapter has content or the user has tried it.
  const [trialled, setTrialled] = useState(false)
  const { getNodes } = useReactFlow()
  const [clips, setClips] = useState<ReturnType<typeof boardClips>>([])
  const playingOverlay = clips.length > 0 || story.trialEntryId !== undefined
  useEffect(() => {
    // Overlay players are separate from the canvas media registry.
    if (playingOverlay) pauseOtherMedia()
  }, [playingOverlay])
  const clipOnly = useStore(state => !state.nodes.some(n => isStoryNodeType(n.type)) && state.nodes.some(n =>
    (n.type === 'video' || n.type === 'production_video') && !!(n.data.videoUrl || n.data.contentUrl)))
  const nextSteps = isFreshStoryChapter(chapter) && !trialled
  const program = useMemo<StoryProgram>(
    () => ({
      variables: story.variables,
      chapters: [chapter],
      links: [],
      start: null,
      ...(shop ? { shop } : {}),
      ...(achievements?.length ? { achievements } : {}),
      ...(personality ? { personality } : {}),
      ...(map ? { map } : {}),
      ...(playback ? { playback } : {}),
    }),
    [achievements, chapter, map, personality, playback, shop, story.variables],
  )
  const togglePanel = (panel: 'gameplay' | 'checks') => story.setPanel(story.panel === panel ? null : panel)

  return (
    <>
      <div className="nori-story-bar" role="toolbar" aria-label="影游章节工具">
        <span className="nori-story-bar-title"><i />影游<strong>{story.story.name}</strong><small>{chapterName}</small></span>
        <span className="nori-story-bar-format">{story.story.aspectRatio === '9:16' ? '竖屏' : '横屏'} · {story.story.resolution}</span>
        {story.readOnly ? null : <button type="button" title="按剧情走向自动排版" onClick={story.actions.organize}><LayoutGrid />整理剧情</button>}
        <button type="button" className={story.panel === 'gameplay' ? 'is-open' : ''} onClick={() => togglePanel('gameplay')}>
          <SlidersHorizontal />玩法设置<b>{story.variables.length}</b>
        </button>
        <button type="button" className={`${story.panel === 'checks' ? 'is-open ' : ''}${nextSteps ? 'is-next' : errors ? 'is-error' : warnings ? 'is-warning' : 'is-ok'}`} onClick={() => togglePanel('checks')}>
          {nextSteps ? <Sparkles /> : errors || warnings ? <AlertTriangle /> : <CheckCircle2 />}
          {nextSteps ? '下一步' : errors ? `${errors} 个问题` : warnings ? `${warnings} 个提醒` : '检查通过'}
        </button>
        <button type="button" className="is-primary" onClick={() => {
          setTrialled(true)
          const videos = clipOnly ? boardClips(getNodes(), story.projectId, chapterName) : []
          if (videos.length) setClips(videos)
          else story.openTrial(null)
        }}><Play />{clipOnly ? '连播本章视频' : '试玩本章'}</button>
        <Link href={`/interactive/${story.story.workId}`} className="nori-story-bar-link">故事总览<ArrowUpRight /></Link>
      </div>

      {story.readOnly ? null : <StoryTips />}

      {story.panel === 'gameplay' ? (
        <section className="nori-story-panel" aria-label="玩法设置">
          <header><strong>玩法设置</strong><button type="button" aria-label="关闭" onClick={() => story.setPanel(null)}><X /></button></header>
          <StoryGameplaySettings
            variables={story.variables}
            shop={shop}
            chapters={[chapter]}
            achievements={achievements}
            personality={personality}
            map={map}
            playback={playback}
            workId={story.story.workId}
            readOnly={story.readOnly}
            onSaveConfig={story.saveConfig}
          />
        </section>
      ) : null}

      {story.panel === 'checks' ? (
        <section className="nori-story-panel" aria-label="本章检查">
          <header><strong>本章检查</strong><button type="button" aria-label="关闭" onClick={() => story.setPanel(null)}><X /></button></header>
          {nextSteps ? (
            <ul className="nori-story-next">
              <li><b>1</b><span><strong>写第一段剧情</strong>在片段卡片里写动作、台词和旁白。</span></li>
              <li><b>2</b><span><strong>连到下一步</strong>点卡片右侧的 +，或从圆点拖出连线。</span></li>
              <li><b>3</b><span><strong>用出口或结局收尾</strong>本章收尾后再去总览检查跨章连线。</span></li>
            </ul>
          ) : issues.length === 0 ? <p className="nori-story-checks-ok"><CheckCircle2 />本章没有发现问题，可以试玩。</p> : (
            <ul className="nori-story-checks">
              {issues.map((issue, index) => (
                <li key={`${issue.code}:${issue.nodeId}:${index}`} className={`is-${issue.level}`}>
                  <button type="button" disabled={!issue.nodeId} onClick={() => issue.nodeId && onFocusNode(issue.nodeId)}>
                    <span>{issue.level === 'error' ? '问题' : '提醒'}</span>{issue.message}
                  </button>
                </li>
              ))}
            </ul>
          )}
          <p className="nori-story-checks-foot">跨章节的出口、入口与结局检查在故事总览中进行。</p>
        </section>
      ) : null}

      {clips.length > 0 && <SequencePreview items={clips} title={`${chapterName} · 暂无剧情节点，按画布位置连播`}
        aspectRatio={story.story.aspectRatio} onClose={() => setClips([])} />}
      {story.trialEntryId !== undefined ? (
        <InteractivePlayer
          program={program}
          mode="chapter"
          aspectRatio={story.story.aspectRatio}
          title={`${story.story.name} · ${chapterName}`}
          storageKey={story.story.workId}
          projectId={story.projectId}
          entryNodeId={story.trialEntryId}
          onClose={story.closeTrial}
          onLocate={(_projectId, nodeId) => onFocusNode(nodeId)}
        />
      ) : null}
    </>
  )
}

export function StoryCanvasOverlay({ onFocusNode }: { onFocusNode: (nodeId: string) => void }) {
  const story = useStoryCanvasContext()
  return story ? <Overlay story={story} onFocusNode={onFocusNode} /> : null
}
