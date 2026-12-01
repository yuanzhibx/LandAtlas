let pending

async function readCropland() {
  const response = await fetch(import.meta.env.BASE_URL + 'spatial/cropland.bin.gz')
  if (!response.ok) throw new Error('无法读取视野耕地面积，请重试。')
  const file = await response.blob()
  const prefix = new Uint8Array(await file.slice(0, 2).arrayBuffer())
  const buffer = prefix[0] === 31 && prefix[1] === 139
    ? await new Response(file.stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer()
    : await file.arrayBuffer()
  const headerBytes = new DataView(buffer).getUint32(0, true)
  const grid = JSON.parse(new TextDecoder().decode(new Uint8Array(buffer, 4, headerBytes)))
  const count = grid.columns * grid.rows
  grid.areas = new Uint32Array(buffer, 4 + headerBytes, count)
  grid.mask = new Uint8Array(buffer, 4 + headerBytes + count * 4)
  if (grid.mask.length !== grid.height * grid.rowBytes) throw new Error('耕地面积文件不完整。')
  return grid
}

export function loadCropland() {
  if (!pending) pending = readCropland().catch(error => { pending = undefined; throw error })
  return pending
}

// 返回包含指定 WorldCover 像元的年度网格行号或列号。
export function cellAt(starts, pixel) {
  let low = 0
  let high = starts.length - 1
  while (low + 1 < high) {
    const mid = (low + high) >>> 1
    if (starts[mid] <= pixel) low = mid
    else high = mid
  }
  return low
}

function pixelLimit(coordinate, origin, step, size) {
  return Math.max(0, Math.min(size, Math.ceil((coordinate - origin) / step - 0.5)))
}

function edgeArea(grid, x0, x1, y0, y1) {
  let ha = 0
  for (let y = y0; y < y1; y++) {
    let count = 0
    for (let x = x0; x < x1; x++) {
      count += (grid.mask[y * grid.rowBytes + (x >>> 3)] >>> (x & 7)) & 1
    }
    ha += count * grid.rowHa[y]
  }
  return Math.round(ha * 10000)
}

export function croplandCell(grid, region, coordinate) {
  const x = Math.floor((coordinate[0] - grid.x) / grid.dx)
  const y = Math.floor((coordinate[1] - grid.y) / grid.dy)
  if (x < 0 || y < 0 || x >= grid.width || y >= grid.height) return null
  if (!(grid.mask[y * grid.rowBytes + (x >>> 3)] & (1 << (x & 7)))) return null
  const col = cellAt(grid.colStarts, x), row = cellAt(grid.rowStarts, y)
  return describeCell(grid, region, row, col, coordinate)
}

export function cellById(grid, region, id) {
  if (!/^S\d{10}$/.test(id)) return null
  const [west, south, east, north] = region.bounds
  const dx = (east - west) / grid.columns, dy = (north - south) / grid.rows
  const row = Number(id.slice(1, 6)) - Math.round((90 - north) / dy)
  const col = Number(id.slice(6)) - Math.round((west + 180) / dx)
  if (row < 0 || col < 0 || row >= grid.rows || col >= grid.columns || !grid.areas[row * grid.columns + col]) return null
  return describeCell(grid, region, row, col)
}

function describeCell(grid, region, row, col, coordinate) {
  const index = row * grid.columns + col
  const [west, south, east, north] = region.bounds
  const dx = (east - west) / grid.columns, dy = (north - south) / grid.rows
  const x0 = west + col * dx, y1 = north - row * dy
  const globalRow = Math.round((90 - north) / dy) + row
  const globalCol = Math.round((west + 180) / dx) + col
  const id = 'S' + String(globalRow).padStart(5, '0') + String(globalCol).padStart(5, '0')
  const center = [x0 + dx / 2, y1 - dy / 2]
  return { id, index, row, gridKey: grid.gridKey, coordinate: coordinate ?? center, areaHa: grid.areas[index] / 10000,
    bounds: [x0, y1 - dy, x0 + dx, y1], center }
}

export function visibleStats(snapshot, bounds, grid) {
  if (snapshot.gridKey !== grid.gridKey || snapshot.gradeCodes.length !== grid.areas.length) {
    throw new Error('地图和面积文件版本不一致。')
  }
  const [west, south, east, north] = bounds
  const left = pixelLimit(west, grid.x, grid.dx, grid.width)
  const right = pixelLimit(east, grid.x, grid.dx, grid.width)
  const top = pixelLimit(north, grid.y, grid.dy, grid.height)
  const bottom = pixelLimit(south, grid.y, grid.dy, grid.height)
  const sums = new Array(snapshot.stats.length + 1).fill(0)
  if (left < right && top < bottom) {
    const lastCol = cellAt(grid.colStarts, right - 1)
    const firstCol = cellAt(grid.colStarts, left)
    const lastRow = cellAt(grid.rowStarts, bottom - 1)
    for (let row = cellAt(grid.rowStarts, top); row <= lastRow; row++) {
      const y0 = grid.rowStarts[row], y1 = grid.rowStarts[row + 1]
      for (let col = firstCol; col <= lastCol; col++) {
        const index = row * grid.columns + col
        if (!grid.areas[index]) continue
        const x0 = grid.colStarts[col], x1 = grid.colStarts[col + 1]
        const whole = left <= x0 && x1 <= right && top <= y0 && y1 <= bottom
        const area = whole ? grid.areas[index] : edgeArea(grid, Math.max(x0, left),
          Math.min(x1, right), Math.max(y0, top), Math.min(y1, bottom))
        sums[snapshot.gradeCodes.charCodeAt(index) - 48] += area
      }
    }
  }
  return areaSummary(snapshot.stats, sums)
}

function areaSummary(levels, sums) {
  const total = sums.reduce((sum, value) => sum + value, 0)
  return {
    totalAreaHa: total / 10000,
    stats: levels.map(stat => ({ ...stat, areaHa: sums[stat.code] / 10000,
      percent: total ? Math.round(1000 * sums[stat.code] / total) / 10 : 0 }))
  }
}

export function cityStats(snapshot, weights) {
  const sums = new Array(snapshot.stats.length + 1).fill(0)
  for (let i = 0; i < weights.indices.length; i++) {
    const code = snapshot.gradeCodes.charCodeAt(weights.indices[i]) - 48
    sums[code] += weights.areaUnits[i]
  }
  return areaSummary(snapshot.stats, sums)
}

export function filterTransition(snapshot, pair, grid, label) {
  const { gradeCodes, transitionCodes } = snapshot
  if (grid.gridKey !== snapshot.gridKey || transitionCodes?.length !== grid.areas.length
      || gradeCodes.length !== grid.areas.length) throw new Error('等级变化数据与耕地网格不匹配。')
  const from = Math.floor((pair - 1) / 5) + 1, to = (pair - 1) % 5 + 1
  const color = to < from ? '#137e75' : to > from ? '#b23e32' : '#645099'
  const levels = [
    { code: 1, grade: 'MATCH', label, color, mapOpacity: 1 },
    { code: 2, grade: 'OTHER', label: '其他可比较耕地', color: '#dcded3', mapOpacity: 0 },
    { code: 3, grade: 'UNAVAILABLE', label: '无法比较', color: '#747b84', mapOpacity: 0 }
  ]
  const sums = [0, 0, 0, 0]
  const codes = new Uint8Array(gradeCodes.length).fill(48)
  for (let i = 0; i < codes.length; i++) {
    if (!grid.areas[i]) continue
    const transition = transitionCodes.charCodeAt(i) - 48
    const code = transition === pair ? 1 : transition === 0 ? 3 : 2
    codes[i] += code
    sums[code] += grid.areas[i]
  }
  return { ...snapshot, gradeCodes: new TextDecoder().decode(codes), ...areaSummary(levels, sums) }
}
