import { fromArrayBuffer } from 'geotiff'
import { checkGrid } from './importChecks.js'
import { readClcd } from './clcd.js'
import { pilot, classifyGrid } from './analysis'

import * as bundled from './localSample.js'

export async function localSample() {
  if (Object.keys(bundled.sample).length >= 2) return bundled
  if (import.meta.env.MODE === 'offline' || !['127.0.0.1', 'localhost'].includes(location.hostname))
    return null
  const response = await fetch('/api/local-sample', { signal: AbortSignal.timeout(5000) })
  if (!response.ok) return null
  const info = await response.json()
  if (!info) return null
  return {
    sampleInfo: info,
    sampleName: info.name,
    sample: Object.fromEntries(info.years.map((year) => [year, '/api/local-sample/' + year])),
  }
}

export async function readTif(buffer, base, raw = false, laiwu = false) {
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
  // 莱芜区两期本机成果为 10 米单波段编码。限制扩展仅适用于该规格，原始影像沿用原限制。
  const regional = laiwu && !raw && bands === 1 && epsg === 32650 && dx === 10 && dy === -10
  if (w * h > (regional ? 32000000 : 16000000) || w * h * bands > 40000000 || w > 10000 || h > 10000)
    throw Error('影像较大，请先裁剪研究区。')
  if (!raw && bands !== 1) throw Error('分类成果应为单波段，请检查数据入口。')
  // 北向上网格的 dy 为负。取绝对值后将平方米换算为公顷，例如 30 米见方的像元占 0.09 公顷。
  const grid = { epsg, x, y, dx, dy, w, h, bands, area: Math.abs(dx * dy) / 10000 }
  checkGrid(grid, base)
  const nd = im.getGDALNoData(),
    layers = await im.readRasters()
  // 各波段共用一张有效性掩膜，任一波段缺测就排除该像元。
  const valid = new Uint8Array(w * h).fill(1)
  for (const [i, band] of layers.entries()) {
    if (band.length !== w * h) throw Error('波段数据不完整，请重新导出影像。')
    for (let k = 0; k < band.length; k++) {
      if (band[k] === nd || (Number.isNaN(nd) && Number.isNaN(band[k]))) valid[k] = 0
      else if (!Number.isFinite(band[k])) {
        throw Error('第 ' + (i + 1) + ' 波段第 ' + (Math.floor(k / w) + 1) + ' 行、第 ' + (k % w + 1) + ' 列存在未声明的非有限值，请将缺测像元设为 NoData。')
      }
    }
  }
  if (!raw) {
    // 本机成果是 16 位无符号编码，单精度可无损表达，并能用 NaN 表示缺测。
    const values = regional && layers[0] instanceof Uint16Array ? Float32Array.from(layers[0]) : Float64Array.from(layers[0])
    for (let k = 0; k < values.length; k++) {
      if (!valid[k]) values[k] = NaN
      else if (!Number.isSafeInteger(values[k])) {
        const value = Number(values[k].toPrecision(7))
        const note = Number.isInteger(value) ? '地类值超出整数精度或含微小小数' : '发现非整数地类值 ' + value
        throw Error(note + '，请用整数编码的分类图。连续光谱数据请选“影像监督分类”。')
      }
    }
    return { grid, values, noData: nd }
  }
  return { grid, layers, valid }
}
export function demo({ sample, sampleName, sampleInfo }) {
  const years = Object.keys(sample).map(Number).sort((a, b) => a - b)
  const clcd = sampleInfo.product === 'CLCD'
  if (clcd && (sampleInfo.classes?.length !== 9 || sampleInfo.classes.some((c, i) => c.code !== i + 1)))
    throw Error('CLCD 分类字典应按编码 1 至 9 排列。')
  const cache = new Map()
  const project = {
    name: sampleName,
    clcd,
    years,
    classes: structuredClone(clcd ? sampleInfo.classes : pilot),
    grid: clcd ? { ...sampleInfo.grid, projection: sampleInfo.projection } : undefined,
    region: clcd ? sampleInfo : null,
    source: sampleInfo.source || 'GLC_FCS30D · GADM 4.1',
    sample: true,
    original: async (year) =>
      new File([await (await fetch(sample[year])).blob()], (clcd ? 'CLCD_' : '分类_') + year + '.tif', {
        type: 'image/tiff',
      }),
    meta: {
      name: sampleName,
      source: sampleInfo.source,
      clcd,
      complete: true,
      classes: clcd ? [] : pilot.map((c) => ({ ...c, mapping: c.values.join(',') })),
      samples: [],
      region: sampleInfo,
    },
  }
  project.load = async (year) => {
    if (cache.has(year)) return cache.get(year)
    const response = await fetch(sample[year])
    if (!response.ok) throw Error('本地示例影像读取失败')
    if (clcd) {
      const data = await readClcd(await response.arrayBuffer(), project.grid)
      if (cache.size >= 3) cache.delete(cache.keys().next().value)
      cache.set(year, data)
      return data
    }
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
