// 将颜色转换为画布像元，区外透明、缺测和保持分别处理。
export function rgba(hex) {
  const v = parseInt(hex.slice(1), 16)
  return (0xff000000 | ((v & 255) << 16) | (v & 0xff00) | (v >> 16)) >>> 0
}
export function paint(result, b, mode, items, focus, n, start, windowed = false) {
  const keep = rgba('#d7dfdb'),
    other = rgba('#87989e')
  const colors = new Map(items.map((x) => [x.key, rgba(x.color)]))
  if (mode === 'pattern' && focus === 0 && colors.get(0) === keep) colors.set(0, rgba('#386478'))
  const colorByPair = new Map()
  for (const [key] of result.cells) {
    const i = Math.floor(key / n),
      j = key % n
    const id = mode === 'gain' ? j : mode === 'loss' ? i : key
    const color =
      focus !== null
        ? focus === id && (mode === 'transfer' || i !== j)
          ? (colors.get(id) ?? rgba('#126fb8'))
          : keep
        : i === j
          ? keep
          : (colors.get(id) ?? other)
    colorByPair.set(key, color)
  }
  // 大范围图谱只给可见像元查色，统计仍使用全部原始像元。
  function at(k) {
    if (result.keys[k] < 0) return 0
    if (mode === 'annual' || mode === 'pattern') {
      const id = mode === 'annual' ? b[k] : result.types[k]
      if (id < 0) return 0
      if (
        (focus !== null && id !== focus) ||
        (mode === 'pattern' && start >= 0 && Math.floor(result.keys[k] / n) !== start)
      )
        return keep
      return colors.get(id) ?? 0
    }
    return result.keys[k] < 0 ? 0 : colorByPair.get(result.keys[k])
  }
  if (windowed) return { colorAt: at }
  const output = new Uint32Array(b.length)
  for (let k = 0; k < b.length; k++) output[k] = at(k)
  return output
}

// 按目标像素中心取最近邻，放大与导出均从原始分类网格取色。
export function renderWindow(pixels, grid, width, height, x, y, spanX, spanY) {
  const rgba = new Uint32Array(width * height)
  const cols = Int32Array.from({ length: width }, (_, col) => Math.floor(x + ((col + 0.5) * spanX) / width))
  for (let row = 0; row < height; row++) {
    const sy = Math.floor(y + ((row + 0.5) * spanY) / height)
    if (sy < 0 || sy >= grid.h) continue
    for (let col = 0; col < width; col++) {
      const sx = cols[col]
      if (sx >= 0 && sx < grid.w) rgba[row * width + col] = pixels.colorAt(sy * grid.w + sx)
    }
  }
  return rgba
}
