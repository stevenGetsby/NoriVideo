// https://api.huimengi.com/api/v1/models → parameters_schema.properties.ratio.enum
// Legacy 5.0-lite retains the adapter's previous contract until republished.
export const IMAGE_RATIOS: Readonly<Record<string, readonly string[]>> = {
  'seedream-5.0-pro': ['1:1', '4:3', '3:4', '16:9', '9:16', '3:2', '2:3', '21:9'],
  'seedream-5.0-lite': ['1:1', '4:3', '3:4', '16:9', '9:16', '3:2', '2:3', '21:9'],
  'qwen-image-3.0-pro': ['1:1', '16:9', '9:16', '4:3', '3:4', '3:2', '2:3'],
  'qwen-image-3.0': ['1:1', '16:9', '9:16', '4:3', '3:4', '3:2', '2:3'],
  'nb-2.1': ['auto', '1:1', '16:9', '9:16', '4:3', '3:4', '3:2', '2:3', '5:4', '4:5', '21:9', '1:4', '4:1', '1:8', '8:1'],
}

export function huimengiRatios(key: unknown) {
  if (typeof key !== 'string' || !key.startsWith('huimengi::')) return undefined
  const id = key.slice('huimengi::'.length)
  return Object.hasOwn(IMAGE_RATIOS, id) ? IMAGE_RATIOS[id] : undefined
}
