# Domain Naming & Materials API Alias Design

## 1. Terminology Contract (`Work` vs `Project`)

In LanmiaoTV / NoriVideo, historical naming differs between the UI and database/URLs:

| UI 中文名 | Prisma Model | DB Table | Route / Query Param | Meaning |
| :--- | :--- | :--- | :--- | :--- |
| **项目** | `Work` | `works` | `workId` | Top-level container grouping works, members, and shared assets |
| **作品** | `Project` | `projects` | `projectId` | Single episode / canvas / batch-workflow instance |

### Policy
- Do **not** rename `works` / `projects` tables or `projectId` URL parameters in-place.
- New code should import semantic types (`WorkId`, `EpisodeProjectId`) and reference `DOMAIN_TERMINOLOGY` from `src/lib/domain/terminology.ts`.
- Any API doc or UI copy must explicitly state whether an ID is `workId` (项目) or `projectId` (作品).

## 2. Materials API Alias (`/api/materials` ← `/api/frameos/materials`)

### Current State
- Legacy route: `GET/POST /api/frameos/materials` (contains historical `frameos` prefix).
- Nginx explicitly disables upload/response buffering on `location ^~ /api/frameos/materials`.

### Zero-Breaking-Change Migration Plan
1. **Phase 1 (Implemented)**: Add semantic alias `src/app/api/materials/route.ts` delegating directly to the existing handlers in `src/app/api/frameos/materials/route.ts` (zero logic duplication, identical auth/validation/storage contract).
2. **Phase 2 (Infra)**: Mirror `proxy_request_buffering off; proxy_buffering off;` on `location ^~ /api/materials` in Nginx.
3. **Phase 3 (Gradual Cutover)**: Migrate new frontend callers and docs to `/api/materials` (and optionally add `/api/materials/[materialId]` aliases).
4. **Phase 4 (Deprecation)**: Only remove `/api/frameos/materials` after zero production traffic is confirmed over a full release cycle.
