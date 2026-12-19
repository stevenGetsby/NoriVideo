import type { boardTimelines } from '@/lib/batch-workflow/board-source'
import type { StoryboardArtifact } from '@/lib/batch-workflow/types'

export function BoardDiagnostics({
  diagnostics,
  tracks,
  shots,
}: {
  diagnostics: string[]
  tracks: ReturnType<typeof boardTimelines>
  shots: StoryboardArtifact['shots']
}) {
  const fast = tracks.flatMap((track, i) => track.fast.map((w) => ({ ...w, shot: shots[i].shotIndex })))
  if (!diagnostics.length) return null
  return (
    <details className="wf-card wf-board-diagnostics">
      <summary>分镜核对 · {diagnostics.length} 条免费提示</summary>
      <p>
        按当前草稿检查，时间从每镜开头计算。语速按引语字数和可用时长估算，明确的跨镜续音合并计时。动作可与对白重叠，请结合成片判断。
      </p>
      {fast.length > 0 && (
        <details className="wf-group-preview">
          <summary>查看全部 {fast.length} 处语速提示 · 超过 6 字/秒</summary>
          <ol>
            {fast
              .sort((a, b) => a.shot - b.shot || a.start - b.start)
              .map((w, i) => (
                <li key={i}>
                  <strong>
                    第 {w.shot} 镜{w.id ? ` · 小镜 ${w.id}` : ''}　{w.start}–{w.end} 秒
                  </strong>
                  <p>
                    「{w.excerpt}
                    {w.excerpt.length === 14 ? '…' : ''}」 · {w.chars} 字 · 约 {w.rate.toFixed(1)} 字/秒
                  </p>
                </li>
              ))}
          </ol>
        </details>
      )}
      {diagnostics.map((line, i) => (
        <p key={i}>{line}</p>
      ))}
    </details>
  )
}
