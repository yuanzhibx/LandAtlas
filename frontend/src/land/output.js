import { download } from './analysis.js'
import { renderWindow } from './colors.js'
// 单波段、无压缩 GeoTIFF。像元值用有符号整型，超过范围的地类编码改用双精度存储。
export function geoTiff(grid, at, noData = -2147483648, wide = false) {
  const { w, h, x, y, dx, dy, epsg } = grid,
    header = new Uint8Array(1024),
    d = new DataView(header.buffer)
  const short = (k, v) => d.setUint16(k, v, true),
    long = (k, v) => d.setUint32(k, v, true)
  short(0, 0x4949)
  short(2, 42)
  long(4, 8)
  let i = 10,
    off = 288
  function tag(id, type, values) {
    short(i, id)
    short(i + 2, type)
    long(i + 4, values.length)
    const width = { 2: 1, 3: 2, 4: 4, 12: 8 }[type],
      len = values.length * width
    const p = len > 4 ? off : i + 8
    if (len > 4) {
      long(i + 8, off)
      off += Math.ceil(len / 8) * 8
    }
    values.forEach((v, j) => {
      const k = p + j * width
      if (type === 2) header[k] = v
      else if (type === 3) short(k, v)
      else if (type === 4) long(k, v)
      else d.setFloat64(k, v, true)
    })
    i += 12
  }
  const width = wide ? 8 : 4
  tag(256, 4, [w])
  tag(257, 4, [h])
  tag(258, 3, [width * 8])
  tag(259, 3, [1])
  tag(262, 3, [1])
  tag(273, 4, [1024])
  tag(277, 3, [1])
  tag(278, 4, [h])
  tag(279, 4, [w * h * width])
  tag(284, 3, [1])
  tag(339, 3, [wide ? 3 : 2])
  tag(33550, 12, [dx, -dy, 0])
  tag(33922, 12, [0, 0, 0, x, y, 0])
  const keys = [1024, 0, 1, 1, 1025, 0, 1, 1]
  if (epsg) keys.push(3072, 0, 1, epsg, 3076, 0, 1, 9001)
  else {
    keys.push(
      2048,
      0,
      1,
      4326,
      2054,
      0,
      1,
      9102,
      3072,
      0,
      1,
      32767,
      3074,
      0,
      1,
      32767,
      3075,
      0,
      1,
      11,
      3076,
      0,
      1,
      9001,
    )
    for (let j = 0; j < 6; j++) keys.push(3078 + j, 34736, 1, j)
  }
  tag(34735, 3, [1, 1, 0, keys.length / 4, ...keys])
  if (!epsg) tag(34736, 12, [25, 47, 105, 0, 0, 0])
  tag(42113, 2, new TextEncoder().encode(String(noData) + '\0'))
  short(8, (i - 10) / 12)
  const blocks = [header]
  for (let pos = 0; pos < w * h; pos += 1048576) {
    const n = Math.min(1048576, w * h - pos),
      part = new DataView(new ArrayBuffer(n * width))
    for (let j = 0; j < n; j++) {
      const value = at(pos + j) ?? noData
      if (wide) part.setFloat64(j * width, value, true)
      else part.setInt32(j * width, value, true)
    }
    blocks.push(new Blob([part]))
  }
  return new Blob(blocks, { type: 'image/tiff' })
}
export function exportRaster({ grid, a, b, result }, mode, classes, start, title, mask, id) {
  const n = classes.length,
    annual = mode === 'annual',
    transfer = mode === 'transfer',
    triple = mode === 'pattern'
  const codes = classes.map((c) => c.code)
  const wide = !transfer && !triple && codes.some((v) => v <= -2147483648 || v > 2147483647)
  const at = (k) => {
    if ((id && mask[k] !== id) || a[k] < 0 || b[k] < 0) return null
    if (annual) return codes[b[k]]
    if (transfer) return result.keys[k] + 1
    if (triple) return result.types[k] < 0 || (start >= 0 && a[k] !== start) ? null : result.types[k] + 1
    if (a[k] === b[k]) return null
    return codes[mode === 'gain' ? b[k] : a[k]]
  }
  download(geoTiff(grid, at, wide ? NaN : undefined, wide), title + '.tif')
}
// 导出时写入真实的 PNG 物理分辨率，保留图像数据和原始校验。
export async function png(canvas, dpi) {
  const raw = await new Promise((r) => canvas.toBlob(r, 'image/png'))
  if (!raw) throw Error('画布过大，请减小导出尺寸。')
  const bytes = new Uint8Array(await raw.arrayBuffer()),
    d = new DataView(bytes.buffer)
  const chunk = new Uint8Array(21),
    v = new DataView(chunk.buffer),
    ppm = Math.round(dpi / 0.0254)
  v.setUint32(0, 9)
  v.setUint32(4, 0x70485973)
  v.setUint32(8, ppm)
  v.setUint32(12, ppm)
  chunk[16] = 1
  let crc = 0xffffffff
  for (let i = 4; i < 17; i++) {
    crc ^= chunk[i]
    for (let j = 0; j < 8; j++) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0)
  }
  v.setUint32(17, ~crc)
  const out = [bytes.slice(0, 33), chunk]
  for (let i = 33; i < bytes.length;) {
    const end = i + d.getUint32(i) + 12
    if (d.getUint32(i + 4) !== 0x70485973) out.push(bytes.subarray(i, end))
    i = end
  }
  return new Blob(out, { type: 'image/png' })
}
export function drawSheet({ grid, pixels, title, source, legend }, options = {}) {
  const c = document.createElement('canvas'),
    ctx = c.getContext('2d')
  const { w, h, dx, epsg } = grid
  const designH = Math.max(2450, 490 + legend.length * 70)
  c.width = options.width || 3000
  c.height = options.height || designH
  const factor = Math.min(c.width / 3000, c.height / designH)
  ctx.fillStyle = 'white'
  ctx.fillRect(0, 0, c.width, c.height)
  ctx.translate((c.width - 3000 * factor) / 2, (c.height - designH * factor) / 2)
  ctx.scale(factor, factor)
  ctx.fillStyle = '#163245'
  ctx.font = 'bold 62px sans-serif'
  ctx.fillText(title, 110, 120, 2760)
  const f = Math.min(1910 / w, 1880 / h),
    ow = Math.max(1, Math.round(w * f * factor)),
    oh = Math.max(1, Math.round(h * f * factor))
  const img = document.createElement('canvas')
  img.width = ow
  img.height = oh
  const rgba = renderWindow(pixels.colorAt ? pixels : { colorAt: (k) => pixels[k] }, grid, ow, oh, 0, 0, w, h)
  img.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(rgba.buffer), ow, oh), 0, 0)
  ctx.imageSmoothingEnabled = false
  ctx.drawImage(img, 1060 - (f * w) / 2, designH / 2 - (f * h) / 2, w * f, h * f)
  ctx.font = 'bold 42px sans-serif'
  ctx.fillText('N', 2000, 255)
  ctx.beginPath()
  ctx.moveTo(2015, 270)
  ctx.lineTo(1986, 360)
  ctx.lineTo(2015, 338)
  ctx.lineTo(2044, 360)
  ctx.fill()
  ctx.fillText('图例', 2170, 285)
  legend.forEach((item, i) => {
    const y = 355 + i * 70
    ctx.fillStyle = item.color
    ctx.fillRect(2170, y - 33, 46, 35)
    ctx.fillStyle = '#182d40'
    ctx.font = '36px sans-serif'
    ctx.fillText(item.name, 2240, y, 695)
  })
  const metres = 10 ** Math.floor(Math.log10((560 * dx) / f)),
    width = (metres * f) / dx
  ctx.fillRect(110, designH - 145, width, 10)
  ctx.font = '30px sans-serif'
  ctx.fillText((metres >= 1000 ? metres / 1000 + ' km' : metres + ' m') + '（投影距离）', 110, designH - 160)
  ctx.fillText(
    source +
      '    ' +
      (grid.projection ? grid.projection + ' · 网格北' : 'EPSG:' + epsg) +
      '    ' +
      dx +
      ' m × ' +
      Math.abs(grid.dy) +
      ' m',
    110,
    designH - 65,
    2800,
  )
  return c
}
