import { NextResponse } from 'next/server'
import { apiHandler } from '@/lib/api-errors'
import { availability } from '@/lib/system/maintenance'
export const dynamic = 'force-dynamic'
export const GET = apiHandler(async () => {
  const headers = { 'Cache-Control': 'no-store' }
  try {
    return NextResponse.json(await availability(), { headers })
  } catch {
    return NextResponse.json({ phase: 'unavailable' }, { headers, status: 503 })
  }
})
