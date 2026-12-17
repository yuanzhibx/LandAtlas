export const publicAtlas = import.meta.env.MODE === 'pages'
export const YEARS = Array.from({ length: 10 }, (_, index) => 2015 + index)
export const MISSING = 'MISSING'
export const formatArea = new Intl.NumberFormat('zh-CN', { maximumFractionDigits: 2 }).format

async function request(path, options = {}) {
  let response
  try {
    response = await fetch('/api' + path, { cache: 'no-store', ...options })
  } catch (error) {
    if (error.name === 'AbortError') throw error
    throw new Error('连接失败，请确认后端服务已启动。')
  }
  if (!response.ok) {
    const error = await response.json().catch(() => ({}))
    throw new Error(error.message || '请求失败，请检查后端服务后重试。')
  }
  return response.status === 204 || response.status === 201 ? null : response.json()
}

async function mapQuery(path, signal) {
  if (!publicAtlas) return request(path, { signal })
  const response = await fetch(import.meta.env.BASE_URL + 'snapshots' + path + '.json.gz', { signal })
  if (!response.ok) throw new Error('公开地图数据加载失败，请重试。')
  return (await unpackSnapshot(response)).json()
}

export async function unpackSnapshot(response) {
  const file = await response.blob()
  const header = new Uint8Array(await file.slice(0, 2).arrayBuffer())
  // 某些服务器设置 Content-Encoding，浏览器会先自动解压。
  const stream = header[0] === 31 && header[1] === 139
    ? file.stream().pipeThrough(new DecompressionStream('gzip')) : file.stream()
  return new Response(stream)
}

export const fetchYear = (year, signal) => mapQuery('/years/' + year, signal)

export const GRADE_LABELS = ['无盐渍化', '微度', '轻度', '中度', '重度', '暂无数据']
let lastPublicBand

export async function fetchHistory(cell, signal) {
  // 服务端按 16 行分块，公开版可以复用刚读取的一块来查询邻近耕地。
  const band = Math.floor(cell.row / 16)
  let data = publicAtlas && lastPublicBand?.number === band ? lastPublicBand.data : null
  if (!data) data = await mapQuery('/history/' + band, signal)
  const offset = (cell.index - data.startIndex) * YEARS.length
  if (data.gridKey !== cell.gridKey || data.rowsPerBand !== 16 || data.firstYear !== YEARS[0]
      || data.lastYear !== YEARS.at(-1) || data.gradeCodes.length !== data.eceDsm.length
      || offset < 0 || offset + YEARS.length > data.eceDsm.length) {
    throw new Error('历史数据与当前网格版本不一致。')
  }
  if (publicAtlas && !signal.aborted) lastPublicBand = { number: band, data }
  return YEARS.map((year, i) => {
    const slot = offset + i
    const grade = Number(data.gradeCodes[slot])
    if (grade < 1 || grade > GRADE_LABELS.length) throw new Error('所选耕地网格缺少等级记录。')
    return { year, ece: data.eceDsm[slot], grade, manual: data.overrides.includes(slot) }
  })
}

export async function spatialJson(path, signal) {
  const response = await fetch(import.meta.env.BASE_URL + 'spatial/' + path, { signal })
  if (!response.ok) throw new Error('地市数据加载失败，请重试。')
  return response.json()
}

const jsonBody = (method, data) => ({
  method,
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify(data)
})

export const createRecord = (year, unitId, grade) =>
  request('/records', jsonBody('POST', { year, unitId, grade }))

export const updateRecord = (year, unitId, grade) =>
  request(`/records/${year}/${encodeURIComponent(unitId)}`, jsonBody('PUT', { grade }))

export const deleteRecord = (year, unitId) =>
  request(`/records/${year}/${encodeURIComponent(unitId)}`, { method: 'DELETE' })

export const fetchChange = ({ baseline, year }, signal) =>
  mapQuery(`/changes/${baseline}/${year}`, signal)

export const fetchRecords = ({ year, prefix, page }, signal) => {
  const query = new URLSearchParams({ prefix, page })
  return request(`/records/${year}?${query}`, { signal })
}

export const restoreRecord = (year, unitId) =>
  request(`/records/${year}/${encodeURIComponent(unitId)}/override`, { method: 'DELETE' })
