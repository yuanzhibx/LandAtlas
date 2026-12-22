import { rasterError } from './importChecks.js'
import { fromArrayBuffer, fromBlob } from 'geotiff'

const names = ['耕地', '林地', '灌木地', '草地', '水体', '冰雪', '裸地', '不透水面', '湿地']
const colors = [
  '#e8bf58',
  '#287657',
  '#579b4b',
  '#a4c96e',
  '#2889be',
  '#a6cee3',
  '#be9a76',
  '#d6674d',
  '#39b79f',
]

export function clcdClasses() {
  return names.map((name, i) => ({ code: i + 1, name, color: colors[i], values: [i + 1] }))
}

// 大网格通道只接受 CLCD 原生投影及九类编码，普通 GeoTIFF 仍走通用导入。
export function checkClcdGrid(image, grid) {
  const keys = image.getGeoKeys()
  const [x, y] = image.getOrigin()
  const [dx, dy] = image.getResolution()
  const transform = image.getFileDirectory().getValue('ModelTransformation')
  if (
    (transform && (transform[1] || transform[4])) ||
    !Number.isFinite(x) ||
    !Number.isFinite(y) ||
    image.getWidth() !== grid.w ||
    image.getHeight() !== grid.h ||
    grid.w * grid.h > 60000000 ||
    image.getSamplesPerPixel() !== 1 ||
    image.getBitsPerSample() !== 8 ||
    image.getSampleFormat() !== 1 ||
    image.getGDALNoData() !== 0 ||
    Math.abs(x - grid.x) > 1e-6 ||
    Math.abs(y - grid.y) > 1e-6 ||
    dx !== 30 ||
    dy !== -30 ||
    grid.dx !== dx ||
    grid.dy !== dy ||
    grid.area !== 0.09 ||
    keys?.GeographicTypeGeoKey !== 4326 ||
    keys.ProjCoordTransGeoKey !== 11 ||
    keys.ProjLinearUnitsGeoKey !== 9001 ||
    keys.ProjStdParallel1GeoKey !== 25 ||
    keys.ProjStdParallel2GeoKey !== 47 ||
    keys.ProjNatOriginLongGeoKey !== 105 ||
    keys.ProjNatOriginLatGeoKey !== 0 ||
    keys.ProjFalseEastingGeoKey !== 0 ||
    keys.ProjFalseNorthingGeoKey !== 0
  )
    throw Error('请使用原生 Albers 投影、30 米分辨率、网格一致的 CLCD 单波段字节栅格，NoData 设为 0。')
}

export async function readClcd(buffer, grid) {
  const image = await (await fromArrayBuffer(buffer)).getImage()
  checkClcdGrid(image, grid)
  // 0 是 NoData，1 至 9 对应九个地类。复用原字节缓冲区，避免中转为浮点数组。
  const [raw] = await image.readRasters()
  const data = new Int8Array(raw.buffer, raw.byteOffset, raw.length)
  let any = false
  for (let k = 0; k < raw.length; k++) {
    if (raw[k] > 9) throw Error('CLCD 含未知地类编码 ' + raw[k] + '。')
    if (raw[k]) any = true
    data[k] = raw[k] - 1
  }
  if (!any) throw Error('本期全部为 NoData，请核对研究区和裁剪范围。')
  return data
}

// 先检查各期文件头，实际切换年份时再解码，最多缓存三期。
export async function openClcd(name, entries) {
  if (!name.trim()) throw Error('请填写研究区名称。')
  const files = new Map(entries.map(({ year, file }) => [year, file]))
  const years = [...files.keys()].sort((a, b) => a - b)
  let grid
  for (const year of years) {
    try {
      const image = await (await fromBlob(files.get(year))).getImage()
      const w = image.getWidth(),
        h = image.getHeight()
      if (w * h > 60000000) throw Error('单期超过 6000 万像元，请先按相同范围裁剪各年影像。')
      if (!grid) {
        const [x, y] = image.getOrigin()
        grid = { w, h, x, y, dx: 30, dy: -30, bands: 1, area: 0.09, projection: 'CLCD Albers 等积' }
      }
      checkClcdGrid(image, grid)
    } catch (e) {
      throw rasterError(files.get(year), year, e)
    }
  }
  const cache = new Map()
  return {
    name: name.trim(),
    years,
    grid,
    source: 'CLCD · 本地分类图',
    clcd: true,
    classes: clcdClasses(),
    async load(year) {
      if (cache.has(year)) return cache.get(year)
      try {
        const data = await readClcd(await files.get(year).arrayBuffer(), grid)
        if (cache.size >= 3) cache.delete(cache.keys().next().value)
        cache.set(year, data)
        return data
      } catch (e) {
        throw rasterError(files.get(year), year, e)
      }
    },
  }
}
