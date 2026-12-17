import { useEffect, useState } from 'react'
import { apiFetch } from '@/lib/api-fetch'
import { readApiErrorMessage } from '@/lib/api/read-error-message'
import type { workflowGallery } from '@/lib/batch-workflow/gallery'

type Page = Awaited<ReturnType<typeof workflowGallery>>
const scopes = { mine: '我的工作流', joined: '参与协作', team: '团队工作流', trash: '回收站' }
const initial = { scope: 'mine', creator: '', stage: '', status: '', days: '', q: '', page: '1' }
export const runLabels = { draft:'草稿', running:'制作中', waiting_review:'待审核', completed:'已完成', failed:'失败', paused:'已暂停' }
const stages = { script_analysis:'S1 视频分析', script_rewrite:'S2 剧本改编', asset_extraction:'S3 资产提取', storyboard:'S4 分镜', video_gen:'S5 视频生成' }

export function useWorkflowGallery(visible: boolean, account?: string) {
  const [filters, setFilters] = useState(initial)
  const [revision, setRevision] = useState(0)
  const refresh = () => setRevision(n => n + 1)
  const [result, setResult] = useState<{ key: string; page?: Page; error?: string }>()
  const [team, setTeam] = useState<string>()
  const [restoring,setRestoring] = useState(false)
  const query = new URLSearchParams(filters).toString()
  const key = `${account}:${revision}:${query}`
  const current = result?.key === key ? result : undefined
  const page = current?.page
  const trash = filters.scope === 'trash'
  useEffect(() => {
    if (!visible || !account) return
    let alive = true
    const timer = setTimeout(async () => {
      try {
        const response = await apiFetch(`/api/batch-workflow/gallery?${query}`, { cache: 'no-store' })
        if (!response.ok) throw new Error(await readApiErrorMessage(response,'加载工作流失败'))
        const data: Page = await response.json()
        if (!alive) return
        setTeam(data.team ? account : undefined)
        if (!data.entries.length && filters.page !== '1') setFilters(f => ({...f,page:'1'}))
        else setResult({ key, page: data })
      } catch (e) { if (alive) setResult({key,error:e instanceof Error ? e.message : '加载失败'}) }
    }, filters.q ? 220 : 0)
    return () => { alive = false; clearTimeout(timer) }
  },[visible,account,key,query,filters.q,filters.page])
  const change = (values: Partial<typeof initial>) => setFilters(f => ({ ...f, page:'1', ...values }))
  const select = (field: 'creator'|'stage'|'days'|'status', title: string, options: Record<string,string>) => (
    <select aria-label={title} value={filters[field]} onChange={e => change({[field]:e.target.value})}>
      <option value="">{title}</option>{Object.entries(options).map(([id,label]) => <option key={id} value={id}>{label}</option>)}
    </select>)
  const tabs = Object.entries(scopes).filter(([scope]) => scope !== 'team' || (account && team === account)).map(([scope,label]) => (
    <button key={scope} type="button" aria-pressed={scope === filters.scope} onClick={() => setFilters({...initial,scope})}>{label}</button>))
  const controls = <div className="wf-gallery-filters">
    <input type="search" aria-label="搜索工作流、项目或作品" placeholder="搜索工作流、项目或作品" value={filters.q} onChange={e => change({q:e.target.value})}/>
    {filters.scope !== 'mine' && select('creator','全部创建人',Object.fromEntries((page?.names || []).map(n => [n.id,n.name || '未命名'])))}
    {select('stage','全部阶段',stages)}{select('status','全部状态',runLabels)}{select('days','更新时间',{'7':'近 7 天','30':'近 30 天','90':'近 90 天'})}
    <button type="button" disabled={filters.page === '1'} onClick={() => change({page:String(Number(filters.page)-1)})}>上一页</button>
    <span>第 {filters.page} 页</span><button type="button" disabled={!page?.more} onClick={() => change({page:String(Number(filters.page)+1)})}>下一页</button>
  </div>
  async function restore(id:string) {
    if (restoring) return
    setRestoring(true)
    try {
      const res = await apiFetch(`/api/batch-workflow/gallery?restore=${encodeURIComponent(id)}`, {method:'POST'})
      if (!res.ok) throw new Error(await readApiErrorMessage(res,'恢复失败，请检查所属作品是否可用'))
      refresh()
    } finally { setRestoring(false) }
  }
  return { tabs, controls, trash, refresh, restore, entries:page?.entries || [], loading: !current,
    empty: current?.error ? <div role="alert">{current.error} <button type="button" onClick={refresh}>重试</button></div> : <p>{trash ? '暂无可恢复的批次。已删除的作品请先在项目回收站恢复。' : '当前范围内没有符合条件的工作流。'}</p> }
}
