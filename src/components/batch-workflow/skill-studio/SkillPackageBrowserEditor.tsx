'use client'

import React, { useEffect, useMemo, useState } from 'react'
import { AppIcon } from '@/components/ui/icons'
import { apiFetch } from '@/lib/api-fetch'
import {
  classifySkillPackagePath,
  compareSkillPackagePaths,
  normalizeSkillPackageRelativePath,
  SKILL_MD_FILENAME,
} from '@/lib/batch-workflow/skill-package'
import type { WorkflowSkillFileCategory, WorkflowStage } from '@/lib/batch-workflow/types'
import {
  exportSkillPackageZip,
  SkillPackageImportSummaryBanner,
  SkillPackageUploadControl,
  type SkillPackageImportResult,
  type SkillPackageImportSummary,
} from './SkillPackageUploadControl'

export interface SkillPackageBrowserEditorProps {
  skillId?: string | null
  dirName: string
  files: Record<string, string>
  stage?: WorkflowStage
  track?: string
  disabled?: boolean
  defaultImportOpen?: boolean
  openImportSignal?: number
  onChangeFiles: (nextFiles: Record<string, string>) => void
  onImportPackage?: (result: SkillPackageImportResult) => void
  onNotify: (msg: string, tone?: 'success' | 'error' | 'info') => void
}

const CATEGORY_LABELS: Record<WorkflowSkillFileCategory, { title: string; badge: string }> = {
  skill_md: { title: 'SKILL.md（元数据 + 核心指令）', badge: '必需' },
  references: { title: 'references/（按需参考文档）', badge: '参考' },
  assets: { title: 'assets/（模板 / Schema / 范例）', badge: '资源' },
  scripts: { title: 'scripts/（可执行脚本）', badge: '脚本' },
  other: { title: '其他扩展文件与目录（...）', badge: '扩展' },
}

const STARTER_CONTENT: Record<'references' | 'assets' | 'scripts' | 'other', { path: string; body: string }> = {
  references: {
    path: 'references/custom-guide.md',
    body: '# 领域细则补充\n\n- 在此编写由 LLM 按需调用 read_skill_file 读取的详细规则。\n',
  },
  assets: {
    path: 'assets/template.txt',
    body: '# 可复用模板内容\n',
  },
  scripts: {
    path: 'scripts/check.py',
    body: '#!/usr/bin/env python3\nimport json\nimport sys\n\nif __name__ == "__main__":\n    payload = json.loads(sys.stdin.read().strip() or "{}")\n    print(json.dumps({"ok": True, "keys": list(payload.keys())}, ensure_ascii=False))\n',
  },
  other: {
    path: 'notes/readme.md',
    body: '# 补充说明\n',
  },
}

interface ScriptRunState {
  running: boolean
  ok?: boolean
  exitCode?: number | null
  durationMs?: number
  engine?: string
  stdout?: string
  stderr?: string
  error?: string
}

export function SkillPackageBrowserEditor({
  skillId,
  dirName,
  files,
  stage,
  track,
  disabled = false,
  defaultImportOpen = false,
  openImportSignal = 0,
  onChangeFiles,
  onImportPackage,
  onNotify,
}: SkillPackageBrowserEditorProps) {
  const sortedPaths = useMemo(
    () => Object.keys(files).sort((a, b) => compareSkillPackagePaths(a, b)),
    [files],
  )
  const [selectedPath, setSelectedPath] = useState<string>(SKILL_MD_FILENAME)
  const activePath = files[selectedPath] !== undefined ? selectedPath : (sortedPaths[0] || SKILL_MD_FILENAME)
  const activeContent = files[activePath] ?? ''
  const isScriptSelected = activePath.startsWith('scripts/') && /\.(?:py|mjs|js)$/i.test(activePath)

  const [newFilePath, setNewFilePath] = useState('')
  const [addingMode, setAddingMode] = useState(false)
  const [importPanelOpen, setImportPanelOpen] = useState<boolean>(defaultImportOpen)
  const [importedSummary, setImportedSummary] = useState<SkillPackageImportSummary | null>(null)
  const [exportingZip, setExportingZip] = useState(false)
  const [scriptInputJson, setScriptInputJson] = useState('{}')
  const [scriptResult, setScriptResult] = useState<ScriptRunState>({ running: false })

  useEffect(() => {
    if (openImportSignal > 0 && !disabled) {
      setImportPanelOpen(true)
    }
  }, [openImportSignal, disabled])

  const grouped = useMemo(() => {
    const groups: Record<WorkflowSkillFileCategory, string[]> = {
      skill_md: [],
      references: [],
      assets: [],
      scripts: [],
      other: [],
    }
    for (const p of sortedPaths) {
      groups[classifySkillPackagePath(p)].push(p)
    }
    return groups
  }, [sortedPaths])

  const handleAddFile = (preset?: 'references' | 'assets' | 'scripts' | 'other') => {
    if (disabled) return
    if (preset) {
      const starter = STARTER_CONTENT[preset]
      let candidate = starter.path
      let idx = 2
      while (files[candidate] !== undefined) {
        const dot = starter.path.lastIndexOf('.')
        candidate = dot >= 0
          ? `${starter.path.slice(0, dot)}-${idx}${starter.path.slice(dot)}`
          : `${starter.path}-${idx}`
        idx += 1
      }
      onChangeFiles({ ...files, [candidate]: starter.body })
      setSelectedPath(candidate)
      return
    }
    try {
      const normalized = normalizeSkillPackageRelativePath(newFilePath)
      if (files[normalized] !== undefined) {
        setSelectedPath(normalized)
        setAddingMode(false)
        setNewFilePath('')
        return
      }
      const starterBody = normalized.endsWith('.json')
        ? '{\n  \n}\n'
        : normalized.endsWith('.py')
          ? STARTER_CONTENT.scripts.body
          : `# ${normalized}\n\n`
      onChangeFiles({ ...files, [normalized]: starterBody })
      setSelectedPath(normalized)
      setNewFilePath('')
      setAddingMode(false)
    } catch (err) {
      onNotify(err instanceof Error ? err.message : '文件路径无效', 'error')
    }
  }

  const handleDeleteFile = (targetPath: string) => {
    if (disabled || targetPath === SKILL_MD_FILENAME) return
    const next = { ...files }
    delete next[targetPath]
    onChangeFiles(next)
    if (activePath === targetPath) setSelectedPath(SKILL_MD_FILENAME)
  }

  const handlePackageImported = (result: SkillPackageImportResult) => {
    onChangeFiles(result.skillPackage.files)
    setSelectedPath(SKILL_MD_FILENAME)
    setScriptResult({ running: false })
    setImportedSummary(result.summary)
    setImportPanelOpen(false)
    onImportPackage?.(result)
    onNotify(
      `已导入标准包「${result.summary.dirName}/」（共 ${result.summary.fileCount} 个文件），请确认后点击底部保存/发布。`,
      'success',
    )
  }

  const handleExportZip = async () => {
    if (!skillId || exportingZip) return
    setExportingZip(true)
    try {
      const { fileName } = await exportSkillPackageZip({
        skillId,
        fallbackDirName: dirName,
      })
      onNotify(`已导出标准 Skill 包「${fileName}」`, 'success')
    } catch (err) {
      onNotify(err instanceof Error ? err.message : '导出 Skill 压缩包失败', 'error')
    } finally {
      setExportingZip(false)
    }
  }

  const handleExportPackageJson = () => {
    const bundle = JSON.stringify({ dirName, files }, null, 2)
    void navigator.clipboard?.writeText(bundle).catch(() => {})
    onNotify(`已复制标准包「${dirName}/」（${sortedPaths.length} 个文件）JSON 清单`, 'info')
  }

  const handleRunSelectedScript = async () => {
    if (!skillId || !isScriptSelected || scriptResult.running) return
    let parsedInput: unknown = {}
    if (scriptInputJson.trim()) {
      try {
        parsedInput = JSON.parse(scriptInputJson)
      } catch {
        onNotify('测试输入须为合法 JSON 对象。', 'error')
        return
      }
    }
    setScriptResult({ running: true })
    try {
      const res = await apiFetch(`/api/batch-workflow/skills/${encodeURIComponent(skillId)}/run-script`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          scriptPath: activePath,
          inputJson: parsedInput,
          skillPackage: { dirName, files },
        }),
      })
      const payload = await res.json().catch(() => ({})) as {
        result?: {
          ok: boolean
          exitCode: number | null
          durationMs: number
          engine: string
          stdout: string
          stderr: string
          error?: string
        }
        error?: { message?: string }
        message?: string
      }
      if (!res.ok || !payload.result) {
        setScriptResult({
          running: false,
          ok: false,
          error: payload.error?.message || payload.message || '脚本执行失败',
        })
        return
      }
      setScriptResult({
        running: false,
        ...payload.result,
      })
    } catch (err) {
      setScriptResult({
        running: false,
        ok: false,
        error: err instanceof Error ? err.message : '脚本请求失败',
      })
    }
  }

  return (
    <div className="wf-studio-pane-stack" data-testid="wf-skill-package-editor">
      <div className="wf-studio-notice is-info">
        <AppIcon name="sparkles" className="h-4 w-4 shrink-0" />
        <div className="flex-1 min-w-0">
          <strong>标准 Agent Skill 目录结构（{dirName}/ · 共 {sortedPaths.length} 个文件）</strong>
          <p>
            运行时仅将精简 <code>SKILL.md</code> 与目录清单注入模型上下文，由 LLM 按需通过工具读取
            <code>references/</code>、<code>assets/</code> 并运行 <code>scripts/</code> 校验脚本。
          </p>
        </div>
        <div className="flex items-center gap-1.5 shrink-0 flex-wrap">
          {!disabled ? (
            <button
              type="button"
              className={`wf-btn wf-btn-xs ${importPanelOpen ? 'wf-btn-primary' : 'wf-btn-stage'}`}
              data-testid="wf-skill-pkg-open-import"
              aria-expanded={importPanelOpen}
              onClick={() => setImportPanelOpen((prev) => !prev)}
            >
              <AppIcon name="upload" className="h-3 w-3" />
              <span>导入技能包 (.zip / 文件夹)</span>
            </button>
          ) : null}
          {skillId ? (
            <button
              type="button"
              className="wf-btn wf-btn-xs wf-btn-subtle"
              data-testid="wf-skill-pkg-export-zip"
              disabled={exportingZip}
              onClick={() => void handleExportZip()}
            >
              {exportingZip ? <span className="wf-spinner" style={{ width: 11, height: 11 }} /> : <AppIcon name="download" className="h-3 w-3" />}
              <span>{exportingZip ? '导出中…' : '导出 .zip'}</span>
            </button>
          ) : null}
          <button
            type="button"
            className="wf-btn wf-btn-xs wf-btn-ghost"
            data-testid="wf-skill-pkg-copy-json"
            onClick={handleExportPackageJson}
          >
            复制包 JSON
          </button>
        </div>
      </div>

      {importPanelOpen && !disabled ? (
        <SkillPackageUploadControl
          mode="parse"
          stage={stage}
          track={track}
          disabled={disabled}
          compact
          onImported={handlePackageImported}
          onClose={() => setImportPanelOpen(false)}
          onNotify={onNotify}
        />
      ) : null}

      {importedSummary ? (
        <SkillPackageImportSummaryBanner
          summary={importedSummary}
          title={`已载入标准 Skill 包「${importedSummary.dirName}/」至编辑器`}
          onDismiss={() => setImportedSummary(null)}
        />
      ) : null}

      <div className="grid grid-cols-1 md:grid-cols-12 gap-3">
        {/* Left Tree */}
        <div className="md:col-span-4 wf-card p-2.5 flex flex-col gap-2">
          <div className="flex items-center justify-between gap-1">
            <span className="wf-label mb-0 text-xs">{dirName}/</span>
            {!disabled ? (
              <div className="flex items-center gap-1">
                <button type="button" className="wf-btn wf-btn-xs wf-btn-ghost" onClick={() => handleAddFile('references')}>+ref</button>
                <button type="button" className="wf-btn wf-btn-xs wf-btn-ghost" onClick={() => handleAddFile('assets')}>+asset</button>
                <button type="button" className="wf-btn wf-btn-xs wf-btn-ghost" onClick={() => handleAddFile('scripts')}>+py</button>
                <button type="button" className="wf-btn wf-btn-xs wf-btn-subtle" onClick={() => setAddingMode((v) => !v)}>+</button>
              </div>
            ) : null}
          </div>

          {addingMode && !disabled ? (
            <div className="flex items-center gap-1">
              <input
                className="wf-input wf-input-sm flex-1 wf-mono"
                placeholder="如 templates/note.md"
                value={newFilePath}
                onChange={(e) => setNewFilePath(e.target.value)}
              />
              <button type="button" className="wf-btn wf-btn-xs wf-btn-primary" onClick={() => handleAddFile()}>
                添加
              </button>
            </div>
          ) : null}

          <div className="flex flex-col gap-2 max-h-[380px] overflow-y-auto pr-1">
            {(['skill_md', 'references', 'assets', 'scripts', 'other'] as const).map((cat) => {
              const list = grouped[cat]
              if (list.length === 0) return null
              const meta = CATEGORY_LABELS[cat]
              return (
                <div key={cat} className="flex flex-col gap-1">
                  <div className="text-[11px] opacity-75 px-1 flex items-center justify-between" style={{ color: 'var(--fos-text-3)' }}>
                    <span>{meta.title}</span>
                    <span className="wf-badge is-muted">{meta.badge}</span>
                  </div>
                  {list.map((p) => {
                    const isActive = p === activePath
                    return (
                      <div
                        key={p}
                        className="flex items-center justify-between gap-1 rounded px-2 py-1 text-xs cursor-pointer transition-colors"
                        style={
                          isActive
                            ? {
                                background: 'color-mix(in srgb, var(--fos-primary) 14%, transparent)',
                                color: 'var(--fos-primary-text)',
                                fontWeight: 600,
                              }
                            : {
                                color: 'var(--fos-text-2)',
                              }
                        }
                        onClick={() => {
                          setSelectedPath(p)
                          setScriptResult({ running: false })
                        }}
                      >
                        <span className="wf-mono truncate">{p}</span>
                        {!disabled && p !== SKILL_MD_FILENAME ? (
                          <button
                            type="button"
                            className="opacity-70 hover:opacity-100 px-1"
                            style={{ color: 'var(--fos-danger-text)' }}
                            aria-label={`删除 ${p}`}
                            onClick={(e) => {
                              e.stopPropagation()
                              handleDeleteFile(p)
                            }}
                          >
                            ×
                          </button>
                        ) : null}
                      </div>
                    )
                  })}
                </div>
              )
            })}
          </div>
        </div>

        {/* Right File Editor */}
        <div className="md:col-span-8 flex flex-col gap-2">
          <div className="wf-card p-2.5 flex flex-col gap-2">
            <div className="flex items-center justify-between gap-2">
              <span className="wf-mono text-xs font-medium">{activePath}</span>
              <span className="wf-field-hint wf-num">
                {activeContent.length} 字符 · {activeContent ? activeContent.split('\n').length : 0} 行
              </span>
            </div>
            <textarea
              className="wf-textarea wf-mono"
              rows={isScriptSelected ? 11 : 16}
              disabled={disabled}
              value={activeContent}
              data-testid="wf-skill-package-file-editor"
              onChange={(e) => {
                onChangeFiles({ ...files, [activePath]: e.target.value })
              }}
            />
          </div>

          {isScriptSelected ? (
            <div className="wf-card p-2.5 flex flex-col gap-2">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-medium">沙箱脚本试运行（stdin JSON → {activePath}）</span>
                <button
                  type="button"
                  className="wf-btn wf-btn-xs wf-btn-primary"
                  disabled={!skillId || scriptResult.running}
                  onClick={() => void handleRunSelectedScript()}
                >
                  {scriptResult.running ? '运行中…' : '运行脚本'}
                </button>
              </div>
              <textarea
                className="wf-textarea wf-mono"
                rows={3}
                value={scriptInputJson}
                onChange={(e) => setScriptInputJson(e.target.value)}
                placeholder='输入传给脚本 stdin 的 JSON，例如 {"shots":[]}'
              />
              {(scriptResult.error || scriptResult.stdout || scriptResult.stderr) ? (
                <pre
                  className="wf-mono text-xs p-2 rounded overflow-x-auto max-h-36 whitespace-pre-wrap"
                  style={{
                    background: 'var(--fos-bg-1)',
                    border: '1px solid var(--fos-border-soft)',
                    color: 'var(--fos-text-1)',
                  }}
                >
                  {`[${scriptResult.ok ? 'PASS' : 'FAIL'} · engine=${scriptResult.engine || 'n/a'} · exit=${scriptResult.exitCode ?? 'n/a'} · ${scriptResult.durationMs ?? 0}ms]\n`}
                  {scriptResult.error ? `error: ${scriptResult.error}\n` : ''}
                  {scriptResult.stdout ? `stdout:\n${scriptResult.stdout}\n` : ''}
                  {scriptResult.stderr ? `stderr:\n${scriptResult.stderr}` : ''}
                </pre>
              ) : null}
            </div>
          ) : null}
        </div>
      </div>
    </div>
  )
}
