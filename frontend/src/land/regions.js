import proj4 from 'proj4'
import { scan } from './training.js'
import { percent } from './analysis.js'
export const albers = '+proj=aea +lat_1=25 +lat_2=47 +lat_0=0 +lon_0=105 +ellps=WGS84 +units=m +no_defs'
export function zonesFrom(doc, g, geographic = true) {
  if (!Array.isArray(doc.features) || !doc.features.length || doc.features.length > 65534)
    throw Error('请使用含 1 至 65534 个分区的 GeoJSON 要素集。')
  let convert
  if (geographic) {
    try {
      convert = proj4('EPSG:4326', g.projection ? albers : 'EPSG:' + g.epsg)
    } catch {
      throw Error('当前投影无法自动转换，请先将矢量投影到栅格坐标系。')
    }
  }
  const mask = doc.features.length <= 255 ? new Uint8Array(g.w * g.h) : new Uint16Array(g.w * g.h)
  const zones = [{ name: '全研究区', id: 0 }],
    counts = new Uint32Array(doc.features.length + 1)
  let overlap = 0
  for (const [i, feat] of doc.features.entries()) {
    const geom = feat.geometry,
      info = feat.properties || {},
      id = i + 1
    const name = String(info.name || info.NAME || info['区县'] || info['名称'] || info.adcode || '分区 ' + id)
    if (!['Polygon', 'MultiPolygon'].includes(geom?.type)) throw Error(name + ' 不是多边形。')
    zones.push({ id, name, code: String(info.code || info.adcode || id) })
    for (const poly of geom.type === 'Polygon' ? [geom.coordinates] : geom.coordinates) {
      const rings = poly.map((ring) =>
        ring.map(([a, b]) => {
          if (geographic && (Math.abs(a) > 180 || Math.abs(b) > 90))
            throw Error('坐标超出经纬度范围，请核对坐标选项。')
          const [x, y] = convert ? convert.forward([a, b]) : [a, b]
          if (!Number.isFinite(x) || !Number.isFinite(y)) throw Error('边界含无效坐标。')
          return [(x - g.x) / g.dx, (y - g.y) / g.dy]
        }),
      )
      scan(rings, g, (start, end) => {
        for (let k = start; k < end; k++) {
          if (!mask[k]) {
            mask[k] = id
            counts[id]++
          } else if (mask[k] !== id) overlap++
        }
      })
    }
  }
  if (!counts.some(Boolean)) throw Error('分区与栅格没有交集，请检查投影和边界。')
  return { mask, zones, counts, overlap }
}
// 各区单独保存稀疏矩阵，强度分母为边界在栅格范围内覆盖的像元数。
export function partition(a, b, n, z) {
  const list = z.zones.map(({ name, id, code }) => ({
    name,
    id,
    code,
    size: z.counts[id],
    from: new Uint32Array(n),
    to: new Uint32Array(n),
    matrix: new Map(),
    valid: 0,
    changed: 0,
  }))
  for (let k = 0; k < a.length; k++) {
    const id = z.mask[k],
      i = a[k],
      j = b[k]
    if (!id || i < 0 || j < 0) continue
    const c = list[id],
      key = i * n + j
    c.valid++
    c.from[i]++
    c.to[j]++
    if (i !== j) c.changed++
    c.matrix.set(key, (c.matrix.get(key) || 0) + 1)
  }
  return list.slice(1)
}
export function zonalRows(list, classes, area, unit, years) {
  const data = [
    [
      '区县',
      '编号',
      '初期',
      '末期',
      '地类',
      '覆盖面积(' + unit + ')',
      '共同有效面积',
      '初期面积',
      '末期面积',
      '新增',
      '减少',
      '涨势强度',
      '落势强度',
      '有效率',
    ],
  ]
  const matrix = [
    ['区县', '编号', '初期', '末期', '转出地类', '转入地类', '面积(' + unit + ')', '行转移概率'],
  ]
  const ha = (v) => +(area * v).toFixed(8)
  for (const z of list)
    classes.forEach((c, i) => {
      const keep = z.matrix.get(i * classes.length + i) || 0
      const gain = z.to[i] - keep,
        loss = z.from[i] - keep
      data.push([
        z.name,
        z.code,
        ...years,
        c.name,
        ...[z.size, z.valid, z.from[i], z.to[i], gain, loss].map(ha),
        percent(gain, z.size),
        percent(loss, z.size),
        percent(z.valid, z.size),
      ])
      classes.forEach((d, j) => {
        const v = z.matrix.get(i * classes.length + j) || 0
        matrix.push([z.name, z.code, ...years, c.name, d.name, ha(v), percent(v, z.from[i])])
      })
    })
  return { data, matrix }
}
