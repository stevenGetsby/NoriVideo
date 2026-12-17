import { useEffect, useState } from 'react'
import { apiFetch } from '@/lib/api-fetch'
import type { WriterScript } from '@/components/frameos/views/screenwriterModels'

export function scriptChoices(scripts: WriterScript[]) {
  return scripts.filter(s => s.status === 'available').flatMap(s =>
    (s.layout === 'documents' ? s.episodes.slice(0,1) : s.episodes).filter(e => e.body.trim()).map(e => ({
      id:s.id, episode:e.id, title:`${s.title} · ${e.title}`, body:e.body,
    })))
}

export function ScriptImport({initialId,episodeId,disabled,apply}: {
  initialId?:string|null; episodeId?:string|null; disabled:boolean; apply:(title:string,body:string)=>void
}) {
  const [choices,setChoices] = useState<ReturnType<typeof scriptChoices>>([])
  const [index,setIndex] = useState(-1)
  const [message,setMessage] = useState('正在读取个人剧本库…')
  const selected = choices[index]
  useEffect(() => {
    let alive = true
    void (async () => {
      try {
        const res = await apiFetch('/api/video-repaint/scripts',{cache:'no-store'})
        if (!res.ok) throw new Error()
        const list = scriptChoices((await res.json()).scripts)
        if (!alive) return
        const match = list.findIndex(e => e.id === initialId && (!episodeId || e.episode === episodeId))
        setChoices(list); setIndex(match)
        setMessage(initialId && match < 0 ? '所选剧本已不可用，请重新选择' : list.length ? '选择可用剧本或分集' : '暂无可用剧本')
      } catch { if (alive) setMessage('剧本库读取失败，可继续粘贴剧本') }
    })()
    return () => { alive=false }
  },[initialId,episodeId])
  return <div className="wf-gallery-filters">
    <select aria-label="个人剧本库" disabled={disabled} value={index} onChange={e=>setIndex(Number(e.target.value))}>
      <option value={-1}>{message}</option>{choices.map((option,i)=><option key={i} value={i}>{option.title}</option>)}
    </select>
    {selected && <><details><summary>预览 · {selected.body.length} 字</summary><pre>{selected.body}</pre></details>
      <button type="button" className="wf-btn" disabled={disabled} onClick={()=>apply(selected.title.slice(0,120),selected.body)}>替换输入并从 S3 开始</button>
      <small>仅复制已保存正文到当前作品。需要改编时可取消跳过 S2。</small></>}
  </div>
}
