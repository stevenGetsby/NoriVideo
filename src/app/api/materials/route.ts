import { NextRequest } from 'next/server'
import { apiHandler } from '@/lib/api-errors'
import { isErrorResponse, requireUserAuth } from '@/lib/api-auth'
import { GET as legacyGetMaterials, POST as legacyPostMaterial } from '@/app/api/frameos/materials/route'

/**
 * Semantic alias for the legacy `/api/frameos/materials` endpoint.
 * Keeps full auth, upload, and listing parity without duplicating business logic.
 * Existing `/api/frameos/materials` callers and Nginx streaming rules remain intact.
 */
export const GET = apiHandler(async (request: NextRequest) => {
  const auth = await requireUserAuth()
  if (isErrorResponse(auth)) return auth
  return legacyGetMaterials(request, { params: Promise.resolve({}) })
})

export const POST = apiHandler(async (request: NextRequest) => {
  const auth = await requireUserAuth()
  if (isErrorResponse(auth)) return auth
  return legacyPostMaterial(request, { params: Promise.resolve({}) })
})
