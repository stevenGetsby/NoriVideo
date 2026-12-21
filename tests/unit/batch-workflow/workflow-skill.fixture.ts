import type { WorkflowSkillDTO, WorkflowSkillPackage } from '@/lib/batch-workflow/types'

type SkillFixture = Pick<WorkflowSkillDTO, 'stage'> & Partial<Omit<WorkflowSkillDTO, 'skillPackage'>> & {
  skillPackage: Pick<WorkflowSkillPackage, 'files'> & Partial<WorkflowSkillPackage>
}

export function workflowSkill({ skillPackage, ...skill }: SkillFixture): WorkflowSkillDTO {
  const slug = skill.slug ?? skill.id ?? 'test-skill'
  const name = skill.name ?? slug
  return {
    id: slug, slug, name, version: 1, track: 'test', userId: null, isBuiltin: false,
    parentSkillId: null, changeNote: null, isDefault: false, description: null,
    systemPrompt: '', fewShotExamples: [], outputSchema: null, modelPreferences: null, qcRules: null,
    createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-01T00:00:00Z',
    ...skill,
    // Keep persistence opt-in and preserve legacy packages without a SKILL.md entry.
    skillPackage: {
      dirName: slug,
      frontmatter: { name, slug, stage: skill.stage, description: '' },
      instructions: '',
      skillMd: skillPackage.files['SKILL.md'] ?? '',
      ...skillPackage,
    },
  }
}
