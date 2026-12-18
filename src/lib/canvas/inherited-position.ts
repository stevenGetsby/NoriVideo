// Positions are node centres. Leave room for the title and media controls.
export function inheritedPosition(index: number, count: number) {
  const columns = Math.ceil(Math.sqrt(count))
  return { x: 220 + (index % columns) * 400, y: 200 + Math.floor(index / columns) * 340 }
}
