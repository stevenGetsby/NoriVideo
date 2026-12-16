'use client'

import { useState } from 'react'
import Image from 'next/image'
import { CoverPixels } from './CoverPixels'
import { GrayCover } from './GrayCover'
import type { WorkProject } from './types'

export function WorkCover({ project, fallbackUrl, compact = false }: {
  project: Pick<WorkProject, 'id' | 'coverImageUrl'> & Partial<Pick<WorkProject, 'name' | 'aspectRatio' | 'novelPromotionData'>>
  fallbackUrl?: string | null
  compact?: boolean
}) {
  const [failed, setFailed] = useState<string[]>([])
  const imageUrl = [project.coverImageUrl?.trim(), fallbackUrl?.trim()].find(url => url && !failed.includes(url))
  return (
    <span className={`work-cover${compact ? ' is-compact' : ''}${imageUrl ? ' has-cover' : ''}`}
      data-testid="work-generative-cover" aria-hidden="true">
      {imageUrl ? (
        <Image className="work-cover-image works-project-cover-image" key={imageUrl} src={imageUrl}
          onError={() => setFailed(list => [...list, imageUrl])} alt="" fill unoptimized sizes="320px" />
      ) : <GrayCover />}
      {!compact && <CoverPixels />}
    </span>
  )
}
