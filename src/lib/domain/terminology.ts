/**
 * Canonical domain terminology mapping for NoriVideo / LanmiaoTV.
 *
 * Historical note:
 * The database and URL routes use `Work` for what the UI calls "项目" (top-level folder/campaign)
 * and `Project` (`projectId`) for what the UI calls "作品" (an episode/canvas/workflow project).
 * Do NOT rename database tables or public URL params in-place without a phased migration.
 */

/** UI「项目」/ DB `Work.id` / API `workId`. */
export type WorkId = string

/** UI「作品」/ DB `Project.id` / API & URL `projectId`. */
export type EpisodeProjectId = string

export const DOMAIN_TERMINOLOGY = {
  work: {
    uiLabel: '项目',
    prismaModel: 'Work',
    tableName: 'works',
    idParam: 'workId',
    description: '顶层容器，包含多个作品（Project），用于归集项目成员与共享资产。',
  },
  project: {
    uiLabel: '作品',
    prismaModel: 'Project',
    tableName: 'projects',
    idParam: 'projectId',
    description: '单个剧集 / 画布 / 工作流实例；URL 与 API 中的 `projectId` 指的是作品 ID。',
  },
} as const
