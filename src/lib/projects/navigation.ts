export type ProjectCreationModeRoute = 'workflow' | 'canvas' | 'batch_workflow'

export function projectHref(projectId: string) {
  return `/projects?work_id=${encodeURIComponent(projectId)}`
}

export function projectLinkProps(projectId: string) {
  return { pathname: '/projects', query: { work_id: projectId } } as const
}

/**
 * Splits a relative URL such as `/projects?work_id=abc` into `{ pathname, query }`
 * so `next-intl`'s `<Link>` never URL-encodes `?` into `%3F` (which causes 404s).
 */
export function toNavigationLinkHref(href: string): { pathname: string; query?: Record<string, string> } {
  const trimmed = href.trim()
  const qIndex = trimmed.indexOf('?')
  if (qIndex === -1) {
    return { pathname: trimmed || '/projects' }
  }
  const pathname = trimmed.slice(0, qIndex) || '/projects'
  const search = trimmed.slice(qIndex + 1)
  const query: Record<string, string> = {}
  const params = new URLSearchParams(search)
  params.forEach((value, key) => {
    query[key] = value
  })
  return Object.keys(query).length > 0 ? { pathname, query } : { pathname }
}

export function projectWorkbenchHref(projectId: string) {
  return `/workflow/${encodeURIComponent(projectId)}/workbench-premium2`
}

export function projectCanvasHref(projectId: string) {
  return `/workflow/${encodeURIComponent(projectId)}/workbench-premium2/canvas`
}

export function projectBatchWorkflowHref(projectId: string) {
  return `/workflow/${encodeURIComponent(projectId)}/batch`
}

export function projectEntryHref(
  projectId: string,
  creationMode?: string | null,
) {
  if (creationMode === 'canvas') return projectCanvasHref(projectId)
  if (creationMode === 'batch_workflow') return projectBatchWorkflowHref(projectId)
  return projectWorkbenchHref(projectId)
}
