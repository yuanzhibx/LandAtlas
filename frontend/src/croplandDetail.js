import { fromLonLat, transformExtent } from 'ol/proj.js'
import { cellAt } from './viewportStats.js'

export function drawCroplandDetail(context, bounds, scale, grid, snapshot) {
  const [west, south, east, north] = transformExtent(bounds, 'EPSG:3857', 'EPSG:4326')
  const left = Math.max(0, Math.floor((west - grid.x) / grid.dx))
  const right = Math.min(grid.width, Math.ceil((east - grid.x) / grid.dx))
  const top = Math.max(0, Math.floor((north - grid.y) / grid.dy))
  const bottom = Math.min(grid.height, Math.ceil((south - grid.y) / grid.dy))
  if (left >= right || top >= bottom) return

  const width = right - left
  const xEdges = new Int32Array(width + 1)
  const gridColumns = new Uint16Array(width)
  const firstX = fromLonLat([grid.x + left * grid.dx, 0])[0]
  const lastX = fromLonLat([grid.x + right * grid.dx, 0])[0]
  const xStep = (lastX - firstX) / width
  let column = cellAt(grid.colStarts, left)
  for (let i = 0; i < width; i++) {
    while (left + i >= grid.colStarts[column + 1]) column++
    gridColumns[i] = column
    xEdges[i] = Math.round((firstX + i * xStep - bounds[0]) * scale)
  }
  xEdges[width] = Math.round((lastX - bounds[0]) * scale)

  const styles = new Map(snapshot.stats.map(stat => [stat.code, stat]))
  const codes = snapshot.gradeCodes
  let gridRow = cellAt(grid.rowStarts, top)
  let y0 = Math.round((bounds[3] - fromLonLat([0, grid.y + top * grid.dy])[1]) * scale)

  // 耕地像元按中心点归属年度网格，相邻且同级的像元合并绘制。
  for (let y = top; y < bottom; y++) {
    const y1 = Math.round((bounds[3] - fromLonLat([0, grid.y + (y + 1) * grid.dy])[1]) * scale)
    while (y >= grid.rowStarts[gridRow + 1]) gridRow++
    if (y1 === y0) continue
    const codeOffset = gridRow * grid.columns
    const maskOffset = y * grid.rowBytes
    let start = 0
    let lastCode = 0
    for (let i = 0; i <= width; i++) {
      const x = left + i
      const cropped = i < width && (grid.mask[maskOffset + (x >>> 3)] & (1 << (x & 7)))
      const code = cropped ? codes.charCodeAt(codeOffset + gridColumns[i]) - 48 : 0
      if (code === lastCode) continue
      const style = styles.get(lastCode)
      if (style?.mapOpacity && xEdges[i] > xEdges[start]) {
        context.fillStyle = style.color
        context.globalAlpha = style.mapOpacity
        context.fillRect(xEdges[start], y0, xEdges[i] - xEdges[start], y1 - y0)
      }
      start = i
      lastCode = code
    }
    y0 = y1
  }
  context.globalAlpha = 1
}
