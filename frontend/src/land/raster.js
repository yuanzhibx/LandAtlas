import { fromArrayBuffer } from 'geotiff'
import { pilot, classifyGrid } from './analysis'

import { sample, sampleName } from './localSample.js'
export { sampleName }
export const years = Object.keys(sample)
  .map(Number)
  .sort((a, b) => a - b)
export async function readTif(buffer, base, raw = false) {
  const tif = await fromArrayBuffer(buffer),
    im = await tif.getImage()
  const keys = im.getGeoKeys(),
    epsg = keys?.ProjectedCSTypeGeoKey
  if (!epsg || epsg === 32767 || (keys.ProjLinearUnitsGeoKey && keys.ProjLinearUnitsGeoKey !== 9001))
    throw Error('请将影像投影到以米为单位的已知平面坐标系后再导入。')
  const trans = im.getFileDirectory().getValue('ModelTransformation')
  if (trans && (trans[1] || trans[4])) throw Error('请先校正旋转网格。')
  const [x, y] = im.getOrigin(),
    [dx, dy] = im.getResolution()
  const w = im.getWidth(),
    h = im.getHeight(),
    bands = im.getSamplesPerPixel()
  if (!(dx > 0 && dy < 0)) throw Error('仅支持北向上、横向为正的影像。')
  if (w * h > 16000000 || w * h * bands > 40000000 || w > 10000 || h > 10000)
    throw Error('影像较大，请先裁剪研究区。')
  if (!raw && bands !== 1) throw Error('分类成果应为单波段，请检查数据入口。')
  const grid = { epsg, x, y, dx, dy, w, h, bands, area: Math.abs(dx * dy) / 10000 }
  if (base && Object.keys(grid).some((k) => Math.abs(grid[k] - base[k]) > 1e-6))
    throw Error('各期的投影、尺寸、分辨率、波段数量及网格原点必须一致。')
  const nd = im.getGDALNoData(),
    layers = await im.readRasters()
  const valid = new Uint8Array(w * h).fill(1)
  for (const band of layers)
    for (let k = 0; k < band.length; k++) if (!Number.isFinite(band[k]) || band[k] === nd) valid[k] = 0
  if (!raw) {
    const values = Float64Array.from(layers[0])
    for (let k = 0; k < values.length; k++) {
      if (!valid[k]) values[k] = NaN
      else if (!Number.isSafeInteger(values[k])) throw Error('分类栅格必须为整数编码。')
    }
    return { grid, values }
  }
  return { grid, layers, valid }
}
export function demo() {
  const cache = new Map()
  const project = {
    name: sampleName,
    years,
    classes: structuredClone(pilot),
    source: 'GLC_FCS30D · GADM 4.1',
    sample: true,
  }
  project.load = async (year) => {
    if (cache.has(year)) return cache.get(year)
    const response = await fetch(sample[year])
    if (!response.ok) throw Error('本地示例影像读取失败')
    const { grid, values } = await readTif(await response.arrayBuffer(), project.grid)
    project.grid = grid
    for (let i = 0; i < values.length; i++) if (values[i] === 0 || values[i] === 250) values[i] = NaN
    const data = classifyGrid(values, project.classes)
    if (cache.size >= 5) cache.delete(cache.keys().next().value)
    cache.set(year, data)
    return data
  }
  return project
}
