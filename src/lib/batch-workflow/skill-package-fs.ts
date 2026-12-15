import { createHash } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import {
  normalizeSkillPackage,
  normalizeSkillPackageRelativePath,
  SKILL_MD_FILENAME,
} from './skill-package'
import type { WorkflowSkillPackage, WorkflowStage } from './types'

const IGNORED_ENTRY_NAMES = new Set([
  '.DS_Store',
  '.git',
  '__pycache__',
  'node_modules',
  '.pytest_cache',
])

export const WORKFLOW_SKILLS_DISK_ROOT = path.resolve(process.cwd(), 'standards', 'workflow-skills')

export function sha256Text(content: string): string {
  return createHash('sha256').update(content.replace(/\r\n?/g, '\n'), 'utf8').digest('hex')
}

function walkSkillDirectory(rootDir: string, currentDir: string, files: Record<string, string>): void {
  const realRoot = fs.realpathSync(rootDir)
  const entries = fs.readdirSync(currentDir, { withFileTypes: true })
  for (const entry of entries) {
    if (IGNORED_ENTRY_NAMES.has(entry.name) || entry.name.startsWith('._')) continue
    const fullPath = path.join(currentDir, entry.name)
    const realEntry = fs.realpathSync(fullPath)
    const relFromRoot = path.relative(realRoot, realEntry).replace(/\\/g, '/')
    if (!relFromRoot || relFromRoot.startsWith('..') || path.isAbsolute(relFromRoot)) {
      continue
    }
    const stat = fs.statSync(realEntry)
    if (stat.isDirectory()) {
      walkSkillDirectory(rootDir, realEntry, files)
    } else if (stat.isFile()) {
      const normalizedRel = normalizeSkillPackageRelativePath(relFromRoot)
      files[normalizedRel] = fs.readFileSync(realEntry, 'utf8')
    }
  }
}

export function readSkillPackageFromDirectory(
  skillDirPath: string,
  defaults: {
    slug: string
    name: string
    stage: WorkflowStage
    track?: string
    version?: number
    description?: string | null
  },
): WorkflowSkillPackage | null {
  try {
    if (!fs.existsSync(skillDirPath)) return null
    const stat = fs.statSync(skillDirPath)
    if (!stat.isDirectory()) return null
    const rawFiles: Record<string, string> = {}
    walkSkillDirectory(skillDirPath, skillDirPath, rawFiles)
    if (!rawFiles[SKILL_MD_FILENAME] && Object.keys(rawFiles).length === 0) {
      return null
    }
    return normalizeSkillPackage(
      {
        dirName: path.basename(skillDirPath),
        files: rawFiles,
      },
      defaults,
    )
  } catch {
    return null
  }
}

export function loadAllDiskSkillPackages(
  rootDir: string = WORKFLOW_SKILLS_DISK_ROOT,
): Map<string, WorkflowSkillPackage> {
  const map = new Map<string, WorkflowSkillPackage>()
  if (!fs.existsSync(rootDir)) return map
  let entries: fs.Dirent[] = []
  try {
    entries = fs.readdirSync(rootDir, { withFileTypes: true })
  } catch {
    return map
  }
  for (const entry of entries) {
    if (!entry.isDirectory() || IGNORED_ENTRY_NAMES.has(entry.name)) continue
    const dirPath = path.join(rootDir, entry.name)
    const pkg = readSkillPackageFromDirectory(dirPath, {
      slug: entry.name,
      name: entry.name,
      stage: 'script_analysis',
    })
    if (pkg) {
      map.set(pkg.frontmatter.slug || entry.name, pkg)
    }
  }
  return map
}

let cachedTrustedScriptDigests: Set<string> | null = null

export function clearTrustedBuiltinScriptDigestCache(): void {
  cachedTrustedScriptDigests = null
}

/**
 * Computes SHA-256 digests of all built-in `scripts/*` files under `standards/workflow-skills/`.
 * Workspace-cloned scripts whose content matches an audited platform script remain runnable even
 * for non-super-admin workspace admins without allowing untrusted arbitrary code injection.
 */
export function getTrustedBuiltinScriptDigests(
  rootDir: string = WORKFLOW_SKILLS_DISK_ROOT,
): Set<string> {
  if (rootDir === WORKFLOW_SKILLS_DISK_ROOT && cachedTrustedScriptDigests) {
    return cachedTrustedScriptDigests
  }
  const digests = new Set<string>()
  const packages = loadAllDiskSkillPackages(rootDir)
  for (const pkg of packages.values()) {
    for (const [relPath, content] of Object.entries(pkg.files)) {
      if (relPath.startsWith('scripts/')) {
        digests.add(sha256Text(content))
      }
    }
  }
  if (rootDir === WORKFLOW_SKILLS_DISK_ROOT) {
    cachedTrustedScriptDigests = digests
  }
  return digests
}
