// OpenLux public reference, GPT Image 2 / 2.5 / 2.6 generations and edits.
// https://doc.openlux.ai/api/docs/public/apifox/leaves?keys=c:1790764474964,c:1790737398263,c:1790765112018,c:1790765179104,c:1793871933171,c:1793873785651
// Includes platform presets calculated under the documented custom-size constraints.
export const OPENLUX_IMAGE_SIZES: Readonly<Record<string, readonly string[]>> = {
  '16:9': ['2048x1152', '1536x864', '3840x2160'],
  '9:16': ['1152x2048', '864x1536', '2160x3840'],
  '21:9': ['2016x864', '1344x576'],
  '4:3': ['1024x768', '2048x1536'],
  '3:4': ['768x1024', '1536x2048'],
  '1:1': ['1024x1024', '2048x2048'],
  '3:2': ['1536x1024'],
  '2:3': ['1024x1536'],
}

export function openLuxSizeOptions(key: string) {
  return { sizes: OPENLUX_IMAGE_SIZES, limited: /-c$/i.test(key) }
}

export function experimentalSize(size: string) {
  const [width, height] = size.split('x').map(Number)
  return width * height > 2560 * 1440
}

export function checkImagePreset(ratio: string, size: unknown) {
  if (typeof size !== 'string' || !Object.hasOwn(OPENLUX_IMAGE_SIZES, ratio) || !OPENLUX_IMAGE_SIZES[ratio].includes(size)) {
    throw new Error('图片尺寸与所选比例不匹配，请在生成参数中重新选择。')
  }
  return size
}
