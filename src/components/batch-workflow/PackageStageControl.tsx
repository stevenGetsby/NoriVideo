'use client'
import { AppIcon } from '@/components/ui/icons'
import { useState } from 'react'
import { ViewportDialogLayer } from '@/components/frameos/ViewportDialogLayer'
import type { BatchItemDTO, WorkflowSkillDTO, StageParams } from '@/lib/batch-workflow/types'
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
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [instruction, setInstruction] = useState('')
  const [limit, setLimit] = useState(16)
  const [paths, setPaths] = useState(() =>
    Object.keys(pkg?.files ?? {}).filter(
      (key) =>
        key.startsWith('references/') &&
        pkg?.instructions
          .split(/[。；\n]/)
          .some((line) => line.includes(key) && /必读|必须(?:先)?读取|强制(?:先)?读取|must read/i.test(line)),
    ),
  )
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
  const submit = async () => {
    setBusy(true)
    try {
      await onRun({
        packageAgentV2: {
          id: skill.id,
          version: skill.version,
          limit,
          paths: question ? report!.preloaded : paths,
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
        {question ? '回答问题' : report?.issues.length ? `${report.issues.length} 项待核对` : '安装包执行'}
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
                      最近一次执行 · {report.requests} 次请求 · {report.preloaded.length} 个预载文件
                    </strong>
                    <p>预载表示已加入请求。以下程序提示需要人工核对，语速按 6 字/秒初筛。</p>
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
                  <p>等待答复 · {question.text}（沿用已预载的资料，请求上限需要大于已用次数）</p>
                ) : (
                  <details>
                    <summary>随主指令预载 {paths.length} 份资料</summary>
                    <p>按主指令措辞初选，请核对条件资料。其余文件可按需读取，脚本不会执行。</p>
                    {Object.keys(pkg.files)
                      .filter((path) => path !== 'SKILL.md')
                      .map((path) => (
                        <label key={path} className="block break-all py-1">
                          <input
                            type="checkbox"
                            checked={paths.includes(path)}
                            onChange={(e) =>
                              setPaths(e.target.checked ? [...paths, path] : paths.filter((k) => k !== path))
                            }
                          />{' '}
                          {path}
                        </label>
                      ))}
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
