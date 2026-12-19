'use client'
import { AppIcon } from '@/components/ui/icons'
import { useState } from 'react'
import { apiFetch } from '@/lib/api-fetch'
import { ViewportDialogLayer } from '@/components/frameos/ViewportDialogLayer'
import { STEP_SKILL_LABELS } from '@/lib/batch-workflow/skill-source'
import { MAX_SKILL_FILE_CHARS } from '@/lib/batch-workflow/skill-package'
import { ENGINE_LABELS, type StageEngine } from '@/lib/batch-workflow/stage-engine'
import type { BatchStageState, SkillSourceMode, WorkflowSkillDTO } from '@/lib/batch-workflow/types'
import { SkillPackageUploadControl } from './skill-studio/SkillPackageUploadControl'

export function SkillSourcePicker({
  value,
  change,
}: {
  value: SkillSourceMode
  change: (v: SkillSourceMode) => void
}) {
  return (
    <div className="wf-source-choice" role="group" aria-label="执行方式">
      {(['skill_package', 'system_prompt'] as const).map((mode) => (
        <button type="button" aria-pressed={value === mode} key={mode} onClick={() => change(mode)}>
          <strong>{mode === 'skill_package' ? '标准 Skill 包' : 'System Prompt'}</strong>
          <span>
            {mode === 'skill_package' ? 'ZIP 或文件夹 · 主指令与参考资料' : '系统提示词 · 仅使用提示词和范例'}
          </span>
        </button>
      ))}
    </div>
  )
}

type Props = {
  stage: keyof typeof STEP_SKILL_LABELS
  source?: SkillSourceMode
  engine?: StageEngine
  lastRun?: BatchStageState
  current: WorkflowSkillDTO | null
  skills: WorkflowSkillDTO[]
  manage: boolean
  onApply: (mode: SkillSourceMode, skill?: WorkflowSkillDTO) => Promise<void>
  notify: (text: string, tone?: 'error' | 'info' | 'success') => void
}
export function StageSkillSource({ stage, source, engine, lastRun, current, skills, manage, onApply, notify }: Props) {
  const initial = engine === 'legacy' && !current?.persistedPackage ? 'system_prompt' :
    source ??
    (current?.packageOrigin === 'stored' || current?.packageOrigin === 'builtin' || current?.persistedPackage
      ? 'skill_package'
      : 'system_prompt')
  const [open, setOpen] = useState(false),
    [mode, setMode] = useState(initial),
    [id, setId] = useState(''),
    [busy, setBusy] = useState(false)
  const [name, setName] = useState(''),
    [text, setText] = useState(''),
    [creating, setCreating] = useState(false)
  const selected = skills.find((s) => s.id === id) ?? current
  const label = STEP_SKILL_LABELS[stage]
  async function apply(skill?: WorkflowSkillDTO) {
    if (busy) return
    setBusy(true)
    try {
      let next = skill
      if (creating && mode === 'system_prompt') {
        const response = await apiFetch('/api/batch-workflow/skills', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            stage,
            name: name.trim(),
            systemPrompt: text.trim(),
            track: current?.track,
          }),
        })
        const body = await response.json()
        if (!response.ok || !body.skill)
          throw Error(body.error?.message || body.message || '创建系统提示词失败')
        next = body.skill
        setCreating(false)
        setName('')
        setText('')
      }
      await onApply(mode, next)
      setOpen(false)
    } catch (e) {
      notify(e instanceof Error ? e.message : '保存失败', 'error')
    } finally {
      setBusy(false)
    }
  }
  return (
    <>
      <button
        type="button"
        className="wf-ctrl-chip is-source"
        aria-haspopup="dialog" aria-expanded={open}
        title={manage ? '切换执行方式、上传 Skill 或填写系统提示词' : '查看和切换执行方式'}
        data-testid="wf-stage-source"
        onClick={() => {
          setId(current?.id ?? '')
          setMode(initial)
          setOpen(true)
        }}
      >
        <AppIcon name="folder" className="h-3.5 w-3.5 wf-ctrl-icon" />
        <span>{stage === 'script_analysis' ? '视频理解 / 原稿解析' : engine ? ENGINE_LABELS[engine] : '执行方式'}</span>
        {manage && <span className="wf-source-action">{initial === 'skill_package' ? '上传 / 切换' : '填写 / 切换'}</span>}
        <AppIcon name="chevronDown" className="h-3 w-3 wf-ctrl-caret" />
      </button>
      {open && (
        <ViewportDialogLayer>
          <div className="wf-modal-backdrop">
            <section
              className="wf-modal is-create"
              role="dialog"
              aria-modal="true"
              aria-label={`${label}执行方式`}
            >
              <div className="wf-modal-head">
                <strong className="wf-modal-title">{label} · 执行方式</strong>
                <button
                  type="button"
                  className="wf-btn wf-btn-xs"
                  disabled={busy}
                  onClick={() => setOpen(false)}
                >
                  关闭
                </button>
              </div>
              <div className="wf-modal-body wf-source-settings">
                <SkillSourcePicker
                  value={mode}
                  change={(m) => {
                    setMode(m)
                    setCreating(false)
                  }}
                />
                <p>仅修改当前工作流的{label}步骤，保存设置不会重新生成。</p>
                {lastRun?.startedAt && <section className="wf-engine-summary">
                  <strong>{lastRun.status === 'running' ? '本次执行' : '上次执行'} · {stage === 'script_analysis' ? '视频理解 / 原稿解析' : lastRun.executionEngine ? ENGINE_LABELS[lastRun.executionEngine] : '历史任务未记录引擎'}</strong>
                  <p>{lastRun.skillName} · {lastRun.modelKey || '模型未记录'} · {lastRun.usage?.calls ?? '未记录'} 次调用</p>
                  <p>平台规则检查 · {lastRun.qcStatus === 'passed' ? '通过（不含独立复核）' : lastRun.qcStatus === 'failed' ? '未通过' : '未记录'}</p>
                </section>}
                {manage && (
                  <label>
                    本步使用的技巧
                    <select
                      className="wf-select"
                      value={id}
                      onChange={(e) => {
                        setId(e.target.value)
                        setCreating(false)
                      }}
                    >
                      {!skills.some((s) => s.id === current?.id) && (
                        <option value={current?.id ?? ''}>{current?.name || '模板默认技巧'}</option>
                      )}
                      {skills.map((s) => (
                        <option key={s.id} value={s.id}>
                          {s.name} · V{s.version}
                          {s.packageOrigin === 'stored' ? ' · 已安装' : ''}
                        </option>
                      ))}
                    </select>
                  </label>
                )}
                {mode === 'skill_package' ? (
                  <>
                    {selected?.packageOrigin === 'generated' && (
                      <p>当前技巧使用平台从提示词生成的兼容包。可上传专业包替换。</p>
                    )}
                    {manage ? (
                      <SkillPackageUploadControl
                        key={stage}
                        mode="create"
                        stage={stage}
                        track={current?.track}
                        compact
                        bindToStage
                        disabled={busy}
                        onNotify={notify}
                        onImported={async (result) => {
                          if (!result.skill) throw Error('上传未返回可绑定的 Skill')
                          await apply(result.skill)
                        }}
                      />
                    ) : (
                      <p>当前使用 {current?.name || '模板默认技巧'}。上传和更换绑定需要工作流管理员权限。</p>
                    )}
                    {stage === 'script_analysis' && (
                      <p>上传视频后使用视频反推 Skill。直接粘贴剧本时跳过视频理解。</p>
                    )}
                  </>
                ) : (
                  <>
                    {manage && (
                      <button
                        type="button"
                        className="wf-btn wf-btn-sm"
                        onClick={() => setCreating(!creating)}
                      >
                        {creating ? '使用已有提示词' : '＋ 新建系统提示词'}
                      </button>
                    )}
                    {creating ? (
                      <>
                        <input
                          className="wf-input"
                          placeholder="提示词名称"
                          aria-label="提示词名称"
                          maxLength={80}
                          value={name}
                          onChange={(e) => setName(e.target.value)}
                        />
                        <textarea
                          className="wf-input"
                          rows={8}
                          aria-label="系统提示词"
                          placeholder="输入本步的系统提示词"
                          value={text}
                          onChange={(e) => setText(e.target.value)}
                        />
                        <span>
                          {text.length.toLocaleString()} / {MAX_SKILL_FILE_CHARS.toLocaleString()} 字符
                        </span>
                      </>
                    ) : (
                      <p>
                        使用「{selected?.name || '模板默认技巧'}」的系统提示词，不加载包内参考文件或脚本。
                      </p>
                    )}
                  </>
                )}
                <button
                  type="button"
                  className="wf-btn wf-btn-primary"
                  disabled={
                    busy || (creating && (!name.trim() || !text.trim() || text.length > MAX_SKILL_FILE_CHARS))
                  }
                  onClick={() =>
                    void apply(selected?.id !== current?.id && manage ? (selected ?? undefined) : undefined)
                  }
                >
                  {busy ? '正在保存…' : creating ? '创建并应用到本步' : '保存本步设置'}
                </button>
              </div>
            </section>
          </div>
        </ViewportDialogLayer>
      )}
    </>
  )
}
