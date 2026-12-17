import type { BatchItemDTO, BatchStageState, WorkflowStage } from './types'
import type { PackageAudit } from './package-agent'

// The successful report belongs to the visible artifact, not the most recent attempt.
export function keepReviewedOutput(item:BatchItemDTO, stage:WorkflowStage, executionKey:string) {
  const state = item.stageStates[stage]
  const report = item.stageOutputs.packageReports?.[stage]
  if (!report || report.question || report.failure || !item.stageOutputs[stage] || state.status !== 'waiting_review' || state.stale ||
      state.executionEngine !== 'package_agent' || state.skillId !== report.skillId || state.skillVersion !== report.version) return {}
  return {stageOutputs:{...item.stageOutputs, packageFallback:{...item.stageOutputs.packageFallback,[stage]:{executionKey,state}}}}
}

export function restoreReviewedOutput(item:BatchItemDTO, stage:WorkflowStage, executionKey:string | null | undefined,
  failed:PackageAudit | undefined, message:string, cost:Partial<BatchStageState>, otherRunning:boolean) {
  const current = item.stageStates[stage]
  const saved = item.stageOutputs.packageFallback?.[stage]
  const report = item.stageOutputs.packageReports?.[stage]
  if (!saved || !executionKey || saved.executionKey !== executionKey || current.stale || !item.stageOutputs[stage] ||
      !report || report.question || report.failure || saved.state.status !== 'waiting_review' || saved.state.stale ||
      report.skillId !== saved.state.skillId || report.version !== saved.state.skillVersion) return null
  const fallback = {...item.stageOutputs.packageFallback}
  delete fallback[stage]
  const state = {...saved.state, executionKey:null, costCnyTotal:cost.costCnyTotal ?? current.costCnyTotal,
    historicalTaskIds:[...new Set([...(saved.state.historicalTaskIds || []),...(current.taskIds || [])])]}
  return {
    ...(otherRunning ? {} : {currentStage:stage, status:'waiting_review' as const, errorMessage:null}),
    ...(item.executionKey === executionKey ? {executionKey:null} : {}),
    stageStates:{...item.stageStates,[stage]:state},
    stageOutputs:{...item.stageOutputs, packageFallback:fallback,
      ...(failed ? {packageFailures:{...item.stageOutputs.packageFailures,[stage]:{...failed, failure:message}}} : {})},
  }
}
