import { Prisma } from '@prisma/client'
import { isVoiceClipMaterial } from './material-inherit'

// Workflow references live in JSON independently of the library image's metadata.
export async function workflowClipConflicts(
  tx: Prisma.TransactionClient, userId: string,
  materials: { id: string; source: string; type: string; metadata: unknown }[],
) {
  const ids = materials.filter(isVoiceClipMaterial).map((row) => row.id)
  const conflicts = new Map<string, string>()
  if (!ids.length) return conflicts
  const rows = await tx.$queryRaw<{ id: string; bound: number | bigint }[]>`
    SELECT m.id, MAX(JSON_SEARCH(i.stageOutputs, 'one', m.id, NULL, '$.asset_extraction.items[*].voiceMaterialId') IS NOT NULL) AS bound
    FROM frameos_materials m JOIN batch_runs r ON r.userId = m.userId AND r.deletedAt IS NULL
    JOIN batch_items i ON i.batchRunId = r.id
    WHERE m.userId = ${userId} AND m.id IN (${Prisma.join(ids)})
      AND (JSON_SEARCH(i.stageOutputs, 'one', m.id) IS NOT NULL OR JSON_SEARCH(i.inputPayload, 'one', m.id) IS NOT NULL)
    GROUP BY m.id`
  for (const row of rows) conflicts.set(row.id, Number(row.bound)
    ? '音频仍绑定在工作流角色上，请先在 S3 更换或解绑音色。'
    : '工作流仍在引用这段音频，请先移除引用。')
  return conflicts
}
