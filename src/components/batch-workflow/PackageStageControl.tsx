'use client'
import { AppIcon } from '@/components/ui/icons'
import { useEffect, useMemo, useState } from 'react'
import { ViewportDialogLayer } from '@/components/frameos/ViewportDialogLayer'
import type { BatchItemDTO, WorkflowSkillDTO, StageParams } from '@/lib/batch-workflow/types'
import { inspectRequiredReferences } from '@/lib/batch-workflow/stage-engine'
import { hasProgressiveSkillResources } from '@/lib/batch-workflow/skill-package'

export function PackageStageControl({
  skill,
  item,
  manual,
  onRun,
}: {
  skill: WorkflowSkillDTO
  item: BatchItemDTO
  manual: boolean
  onRun: (options: StageParams) => Promise<void>
}) {
  const pkg = skill.skillPackage
  const files = pkg?.files
  const instructions = pkg?.instructions || files?.['SKILL.md'] || ''
  const { required, missing: missingRequired } = useMemo(
    () => inspectRequiredReferences(instructions, files),
    [instructions, files],
  )
  const fileSignature = useMemo(() => {
    if (!files) return ''
    return Object.keys(files)
      .sort()
      .map((key) => `${key}:${Boolean(files[key]?.trim()) ? '1' : '0'}`)
      .join('|')
  }, [files])
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [instruction, setInstruction] = useState('')
  const [limit, setLimit] = useState(16)
  const [paths, setPaths] = useState<string[]>(required)
  useEffect(() => {
    setPaths(required)
    setInstruction('')
    setLimit(16)
  }, [skill.id, skill.version, item.id, instructions, fileSignature, required])
  useEffect(() => {
    setOpen(false)
  }, [item.id])
  if (
    !skill.persistedPackage ||
    !pkg ||
    !hasProgressiveSkillResources(pkg) ||
    !['script_rewrite', 'asset_extraction', 'storyboard'].includes(skill.stage)
  )
    return null
  const existing = item.stageOutputs.packageReports?.[skill.stage]
  const report = existing?.skillId === skill.id && existing.version === skill.version ? existing : null
  const active = item.stageStates[skill.stage]?.status === 'running'
  const question = report?.question
  const validSelectedPaths = paths.filter(
    (path) => Boolean(files && Object.hasOwn(files, path) && files[path]?.trim()),
  )
  const submit = async () => {
    setBusy(true)
    try {
      await onRun({
        packageAgentV2: {
          id: skill.id,
          version: skill.version,
          limit,
          paths: question ? report!.preloaded : validSelectedPaths,
          instruction,
          replyTo: question?.id,
        },
      } as StageParams)
      setInstruction('')
      setOpen(false)
    } catch {
      /* Original stage runner displays the error. */
    } finally {
      setBusy(false)
    }
  }
  return (
    <>
      <button type="button" className={`wf-ctrl-chip is-package-report${question || report?.issues.length ? ' needs-review' : ''}`}
        aria-haspopup="dialog" aria-expanded={open} title="查看核对提示、选择参考资料或运行安装包" onClick={() => setOpen(true)}>
        <AppIcon name={question || report?.issues.length ? 'alert' : 'folder'} className="h-3.5 w-3.5" />
        {question ? '回答问题' : report?.issues.length ? `${report.issues.length} 项待核对` : report ? '执行记录' : '资料与执行'}
      </button>
      {open && (
        <ViewportDialogLayer>
          <div className="wf-modal-backdrop" onClick={() => setOpen(false)}>
            <section
              className="wf-modal is-create"
              role="dialog"
              aria-modal="true"
              aria-label="安装包执行"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="wf-modal-head">
                <strong className="wf-modal-title">
                  {skill.name} · V{skill.version}
                </strong>
                <button type="button" className="wf-btn wf-btn-xs" onClick={() => setOpen(false)}>
                  关闭
                </button>
              </div>
              <div className="wf-modal-body space-y-4 overflow-auto text-sm">
                {report && (
                  <section className="space-y-2">
                    <strong>
                      {report.requests ? `安装包 Agent · ${report.requests} 次请求 · ${report.preloaded.length} 个预载文件` : '历史回放 · 无请求记录'}
                    </strong>
                    <p>预载表示资料已加入上下文。文件调用和程序检查以记录为准，不代表已完成独立专业审核。</p>
                    {report.requests > 0 && <div className="wf-engine-summary">
                      <strong>执行步骤</strong>
                      {[...new Set(report.turns.map(turn => turn.action))].map(action => <p key={action}>{action} · {report.turns.filter(turn => turn.action === action).length} 次返回</p>)}
                      {report.events.map((event, index) => <p key={index}>{event}</p>)}
                      {skill.stage === 'script_rewrite' && /G1/.test(pkg.instructions) && <p>G1–G4 独立审核 · 无独立审核记录，请人工复核。</p>}
                    </div>}
                    {report.issues.map((line, i) => (
                      <p key={i}>{line}</p>
                    ))}
                    <details>
                      <summary>读取与转换记录</summary>
                      <pre className="whitespace-pre-wrap break-all">
                        {[...report.preloaded, ...report.events].join('\n')}
                      </pre>
                    </details>
                    <details>
                      <summary>模型原始返回（{report.turns.length}）</summary>
                      {report.turns.map(({ action, text }, i) => (
                        <details key={i}>
                          <summary>{action}</summary>
                          <pre className="whitespace-pre-wrap break-all">{text}</pre>
                        </details>
                      ))}
                    </details>
                  </section>
                )}
                {question ? (
                  <div className="space-y-1">
                    <p>等待答复 · {question.text}（沿用已预载的资料，请求上限需要大于已用次数）</p>
                    {(report?.questions?.length ?? 0) > 1 && (
                      <ul className="list-disc pl-5 text-xs opacity-80">
                        {report!.questions!.slice(1).map((q) => (
                          <li key={q.id}>
                            {q.action}：{q.text}
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                ) : (
                  <details>
                    <summary>随主指令预载 {validSelectedPaths.length} 份资料</summary>
                    <p>主指令中识别出的 {required.length} 份必读资料将自动加入。可补充其他参考文件，脚本不会执行。</p>
                    {missingRequired.length > 0 && (
                      <p role="alert" className="py-1 text-xs text-[var(--fos-danger-text,#f59e0b)]">
                        以下声明的必读资料在当前安装包中缺失或为空，已自动跳过，不会阻断执行：
                        {missingRequired.join('、')}
                      </p>
                    )}
                    {Object.keys(pkg.files)
                      .filter((path) => path !== 'SKILL.md')
                      .map((path) => {
                        const nonEmpty = Boolean(pkg.files[path]?.trim())
                        const isRequired = required.includes(path)
                        return (
                          <label key={path} className="block break-all py-1">
                            <input
                              type="checkbox"
                              className="wf-agent-check"
                              disabled={isRequired || !nonEmpty}
                              checked={nonEmpty && validSelectedPaths.includes(path)}
                              onChange={(e) =>
                                setPaths(
                                  e.target.checked
                                    ? Array.from(new Set([...validSelectedPaths, path]))
                                    : validSelectedPaths.filter((k) => k !== path),
                                )
                              }
                            />{' '}
                            {path}
                            {isRequired ? ' · 必读' : !nonEmpty ? ' · 空文件（跳过）' : ''}
                          </label>
                        )
                      })}
                  </details>
                )}
                <label className="block">
                  补充要求或答复
                  <textarea
                    className="block w-full rounded border bg-transparent p-2"
                    rows={3}
                    maxLength={4000}
                    value={instruction}
                    onChange={(e) => setInstruction(e.target.value)}
                  />
                </label>
                <label>
                  阶段请求上限　
                  <input
                    type="number"
                    className="w-20 rounded border bg-transparent p-1"
                    min={1}
                    max={48}
                    value={limit}
                    onChange={(e) => setLimit(Number(e.target.value))}
                  />
                </label>
                <p>
                  {manual
                    ? '只对本次运行生效。沿用本阶段模型和计费，结果进入原审核页。S3 仅提取资产，确认后手动出图。'
                    : '此版本需要项目和当前阶段开启人工审核。'}
                </p>
                <button
                  type="button"
                  disabled={
                    !manual ||
                    active ||
                    busy ||
                    (Boolean(question) && (!instruction.trim() || limit <= (report?.requests ?? 0))) ||
                    !Number.isInteger(limit) ||
                    limit < 1 ||
                    limit > 48
                  }
                  className="wf-btn wf-btn-primary"
                  onClick={submit}
                >
                  {active
                    ? '执行中'
                    : question
                      ? '答复并继续执行'
                      : item.stageOutputs[skill.stage]
                        ? '按安装包重新生成本阶段'
                        : '按安装包运行本阶段'}
                </button>
              </div>
            </section>
          </div>
        </ViewportDialogLayer>
      )}
    </>
  )
}
