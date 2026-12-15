import { BRAND_ASSETS } from '@/lib/brand'

export function GrayCover() {
  const mask = `url("${BRAND_ASSETS.mark}") center / contain no-repeat`
  return (
    <span className="lm-gray-cover" aria-hidden="true">
      <span style={{ mask, WebkitMask: mask }} />
    </span>
  )
}
