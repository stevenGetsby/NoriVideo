import React from 'react'
import { createRoot } from 'react-dom/client'
import { ConfirmHost } from '../../src/components/ui/ConfirmHost'
import { BatchWorkflowClient } from '../../src/components/batch-workflow/BatchWorkflowClient'
import '../../src/styles/frameos-replica.css'

const params = new URLSearchParams(location.search)
window.__fixturePathname = '/batch-workflow'
const theme = params.get('theme') === 'dark' ? 'dark' : 'light'
document.documentElement.dataset.noriThemePref = theme
document.documentElement.dataset.noriTheme = theme

createRoot(document.getElementById('root')!).render(
  <><ConfirmHost /><BatchWorkflowClient canManageSkills={params.has('admin')} projectId={params.get('project') || undefined} /></>,
)
