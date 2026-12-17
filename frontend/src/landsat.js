import { fromLonLat } from 'ol/proj.js'
import { unpackSnapshot } from './api'

const asset = file => `${import.meta.env.BASE_URL}landsat/${file}`
const missing = 65535
export const spectralLegend = [
  { label: '低于 0.08', color: '#63a6c3' },
  { label: '0.08 至 <0.12', color: '#e6d68e' },
  { label: '0.12 至 <0.16', color: '#e99455' },
  { label: '0.16 及以上', color: '#a7393a' }
]

async function fetchAsset(file, signal) {
  const response = await fetch(asset(file), { signal })
  if (!response.ok) throw new Error('影像数据暂时无法加载，请重试。')
  return response
}

export async function loadLandsatBase(_, signal) {
  const info = await (await fetchAsset('base.json', signal)).json()
  if (!info.extent?.every(Number.isFinite) || info.extent.length !== 4) throw new Error('Landsat 底图范围无效。')
  return { ...info, url: asset(info.image) }
}

async function decodeImage(file, signal) {
  const response = await fetchAsset(file, signal)
  return createImageBitmap(await response.blob())
}

async function decodeValues(file, signal) {
  const response = await fetchAsset(file, signal)
  const bytes = await (await unpackSnapshot(response)).arrayBuffer()
  return new Uint16Array(bytes)
}

export async function loadLandsatPilot(year, signal) {
  const info = await (await fetchAsset(`${year}.json`, signal)).json()
  if (info.year !== year || info.extent?.length !== 4 || !info.extent.every(Number.isFinite) || info.shape?.length !== 2) {
    throw new Error('东营试点的年份或图层范围不匹配。')
  }
  const [rgb, overlay, values] = await Promise.all([
    decodeImage(info.trueColor, signal), decodeImage(info.index, signal), decodeValues(info.values, signal)
  ])
  const [rows, columns] = info.shape
  if (rgb.width !== columns || rgb.height !== rows || overlay.width !== columns || overlay.height !== rows
      || values.length !== rows * columns) {
    throw new Error('东营试点的影像、指数和像元数据网格不匹配。')
  }
  return { ...info, rgb, overlay, values }
}

export function spectralPixel(raster, coordinate) {
  const [west, south, east, north] = raster.extent
  const [rows, columns] = raster.shape
  const [x, y] = fromLonLat(coordinate)
  const col = Math.floor((x - west) / (east - west) * columns)
  const row = Math.floor((north - y) / (north - south) * rows)
  if (row < 0 || row >= rows || col < 0 || col >= columns) return { outside: true }
  const value = raster.values[row * columns + col]
  return { value: value === missing ? null : value / 10000 }
}
