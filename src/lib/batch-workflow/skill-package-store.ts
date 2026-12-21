import type { Prisma } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { BUILTIN_WORKFLOW_SKILLS, isStaticBuiltinSkillSlug } from './builtin-presets'
import {
  normalizeSkillPackage,
  resolveSkillPackage,
} from './skill-package'
import { loadAllDiskSkillPackages } from './skill-package-fs'
import type { WorkflowSkillDTO, WorkflowSkillPackage } from './types'

type PrismaLike = Prisma.TransactionClient | typeof prisma

let warnedMissingPackageTable = false

export function isMissingSkillPackageTableError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false
  const rec = err as { code?: unknown; message?: unknown }
  const msg = typeof rec.message === 'string' ? rec.message : ''
  return (
    rec.code === 'P2021'
    || rec.code === 'P2022'
    || msg.includes('workflow_skill_packages')
    || msg.includes("doesn't exist")
  )
}

function getPackageDelegate(client: PrismaLike) {
  return (client as unknown as { workflowSkillPackage?: typeof prisma.workflowSkillPackage }).workflowSkillPackage
}

function coerceStoredFilesRecord(raw: unknown): Record<string, string> | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
  const out: Record<string, string> = {}
  for (const [key, val] of Object.entries(raw)) {
    if (typeof val === 'string') out[key] = val
  }
  return Object.keys(out).length > 0 ? out : null
}

export async function loadPersistedSkillPackagesMap(
  skillIds: readonly string[],
): Promise<Map<string, { dirName: string; files: Record<string, string> }>> {
  const result = new Map<string, { dirName: string; files: Record<string, string> }>()
  const uniqueIds = Array.from(new Set(skillIds.map((id) => id.trim()).filter(Boolean)))
  if (uniqueIds.length === 0) return result

  const delegate = getPackageDelegate(prisma)
  if (!delegate || typeof delegate.findMany !== 'function') {
    return result
  }

  try {
    const rows = await delegate.findMany({
      where: { skillId: { in: uniqueIds } },
      select: { skillId: true, dirName: true, files: true },
    })
    for (const row of rows) {
      const files = coerceStoredFilesRecord(row.files)
      if (files) {
        result.set(row.skillId, { dirName: row.dirName, files })
      }
    }
  } catch (err) {
    if (!isMissingSkillPackageTableError(err)) throw err
    if (!warnedMissingPackageTable) {
      warnedMissingPackageTable = true
    }
  }

  return result
}

export async function savePersistedSkillPackage(
  client: PrismaLike,
  skillId: string,
  pkg: WorkflowSkillPackage,
): Promise<void> {
  const delegate = getPackageDelegate(client)
  if (!delegate || typeof delegate.upsert !== 'function') return

  try {
    await delegate.upsert({
      where: { skillId },
      create: {
        skillId,
        dirName: pkg.dirName,
        files: pkg.files as Prisma.InputJsonValue,
      },
      update: {
        dirName: pkg.dirName,
        files: pkg.files as Prisma.InputJsonValue,
      },
    })
  } catch (err) {
    if (!isMissingSkillPackageTableError(err)) throw err
  }
}

export async function deletePersistedSkillPackages(
  client: PrismaLike,
  skillIds: readonly string[],
): Promise<void> {
  const uniqueIds = Array.from(new Set(skillIds.map((id) => id.trim()).filter(Boolean)))
  if (uniqueIds.length === 0) return
  const delegate = getPackageDelegate(client)
  if (!delegate || typeof delegate.deleteMany !== 'function') return

  try {
    await delegate.deleteMany({
      where: { skillId: { in: uniqueIds } },
    })
  } catch (err) {
    if (!isMissingSkillPackageTableError(err)) throw err
  }
}

export async function hydrateWorkflowSkillsWithPackages(
  skills: WorkflowSkillDTO[],
): Promise<WorkflowSkillDTO[]> {
  if (skills.length === 0) return skills
  const dbIds = skills.map((s) => s.id).filter((id) => id && !id.startsWith('builtin-skill:'))
  const persistedMap = await loadPersistedSkillPackagesMap(dbIds)
  const diskMap = loadAllDiskSkillPackages()

  return skills.map((skill) => {
    // Platform aliases have already been hydrated under their database ID.
    // Rebuilding from the prompt here would silently discard their references.
    if (skill.id.startsWith('builtin-skill:') && skill.packageOrigin === 'stored' && skill.skillPackage) return skill
    const persisted = persistedMap.get(skill.id)
    if (persisted) {
      const normalized = normalizeSkillPackage(
        { dirName: persisted.dirName, files: persisted.files },
        skill,
      )
      return { ...skill, packageOrigin: 'stored', skillPackage: normalized, persistedPackage: Boolean(persisted.files['SKILL.md']?.trim()) }
    }

    if (skill.isBuiltin && isStaticBuiltinSkillSlug(skill.slug, skill.stage)) {
      const staticMatch = BUILTIN_WORKFLOW_SKILLS.find((b) => b.slug === skill.slug && b.stage === skill.stage)
      const diskPkg = diskMap.get(skill.slug)
      // Preserve promoted custom DB prompt edits when DB systemPrompt differs from static baseline
      if (staticMatch && skill.systemPrompt.trim() !== staticMatch.systemPrompt.trim()) {
        return { ...skill, packageOrigin: 'generated', skillPackage: resolveSkillPackage(skill) }
      }
      if (diskPkg) {
        const normalized = normalizeSkillPackage(diskPkg, skill)
        return { ...skill, packageOrigin: 'builtin', skillPackage: normalized }
      }
    }

    return {
      ...skill,
      packageOrigin: 'generated',
      skillPackage: resolveSkillPackage(skill),
    }
  })
}

export async function hydrateWorkflowSkillWithPackage(
  skill: WorkflowSkillDTO | null,
): Promise<WorkflowSkillDTO | null> {
  if (!skill) return null
  const [hydrated] = await hydrateWorkflowSkillsWithPackages([skill])
  return hydrated ?? skill
}
