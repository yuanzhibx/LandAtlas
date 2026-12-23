// 矩阵使用内部索引，原始地类编码、展示编码和缺测值彼此独立。
export const palette = [
  '#167cba',
  '#dc633c',
  '#10a68b',
  '#9463ba',
  '#de9b18',
  '#3565c8',
  '#cf5786',
  '#638530',
  '#816247',
  '#358899',
]
export const patterns = [
  ['三期保持', '#d7dfdb'],
  ['前期变化', '#278d79'],
  ['后期变化', '#dd8632'],
  ['反复变化', '#7955b3'],
  ['持续变化', '#d74959'],
]
export const pilot = [
  [1, '林地', '#287657', [51, 52, 61, 62, 71, 72, 81, 82, 91, 92, 120, 121, 122]],
  [2, '草地', '#95b850', [130]],
  [3, '建设用地', '#d96a4c', [190]],
  [4, '水域', '#2d87ba', [210]],
  [5, '裸地或稀疏植被', '#c5a082', [150, 152, 153, 200, 201, 202]],
  [6, '雨养草本耕地', '#eac65b', [10, 11]],
  [9, '湿地或其他覆被', '#55bca9', [140, 181, 182, 183, 184, 185, 186, 187, 220]],
  [10, '灌溉耕地', '#a1bb24', [20]],
  [11, '园地', '#9764bb', [12]],
].map(([code, name, color, values]) => ({ code, name, color, values }))

export function classifyGrid(raw, classes) {
  // 多个原始值可归入同一地类。索引 0 代表第一类，缺测另记为 -1。
  const map = new Map()
  classes.forEach(({ values }, i) => values.forEach((v) => map.set(v, i)))
  const data = new Int32Array(raw.length)
  for (let k = 0; k < raw.length; k++) {
    const x = raw[k]
    if (!Number.isFinite(x)) data[k] = -1
    else {
      const idx = map.get(x)
      if (idx === undefined) throw Error('发现未映射的分类值 ' + x)
      data[k] = idx
    }
  }
  return data
}

export function flowColor(i, j, n) {
  const key = i * n + j
  if (key < palette.length) return palette[key]
  const hue = (key * 137.508 + 21) % 360
  const f = (t) => {
    const k = (t + hue / 30) % 12
    return Math.round(255 * (0.45 - 0.29 * Math.max(-1, Math.min(k - 3, 9 - k, 1))))
      .toString(16)
      .padStart(2, '0')
  }
  return '#' + f(0) + f(8) + f(4)
}
export function analyze(a, b, m, classes, mask = null, zone = 0) {
  const n = classes.length,
    cells = new Map(),
    from = new Float64Array(n),
    to = new Float64Array(n)
  const modes = [0, 0, 0, 0, 0],
    modesByClass = classes.map(() => [0, 0, 0, 0, 0])
  let total = 0,
    changed = 0,
    missing = 0
  // 小型地类字典使用有符号字节保存配对编码，-1 专用于无效位置。
  const PairIndex = n * n <= 128 ? Int8Array : n * n <= 32768 ? Int16Array : Int32Array
  const keys = new PairIndex(a.length).fill(-1)
  // 地类少时用数组直接计数，地类多时用 Map 只记录实际出现的组合，避免分配 n² 个计数器。
  const counts = n <= 256 ? new Uint32Array(n * n) : null
  const types = m ? new Int8Array(a.length).fill(-1) : null
  for (let k = 0; k < a.length; k++) {
    if (zone && mask[k] !== zone) continue
    const i = a[k],
      j = b[k]
    // 只有首末期都有效的像元才进入矩阵。missing 单独记录仅一期有效的位置。
    if (i < 0 || j < 0) {
      if (i !== j) missing++
      continue
    }
    // 矩阵按行展开，行是初期地类，列是末期地类。地图用同一个 key 反查每个像元的转移方向。
    const key = i * n + j
    keys[k] = key
    if (counts) counts[key]++
    else cells.set(key, (cells.get(key) || 0) + 1)
    total++
    from[i]++
    to[j]++
    if (i !== j) changed++
    // 中期缺测只影响三期模式，保留上面的两期统计。模式编号依次对应 AAA、ABB、AAB、ABA、ABC。
    if (m && m[k] >= 0) {
      const t = m[k],
        v = i === t ? (t === j ? 0 : 2) : t === j ? 1 : i === j ? 3 : 4
      types[k] = v
      modes[v]++
      modesByClass[i][v]++
    }
  }
  if (counts)
    counts.forEach((v, k) => {
      if (v) cells.set(k, v)
    })
  // 矩阵对角线表示地类保持不变，转移排名和累计贡献只统计非对角线。
  const sorted = [...cells]
    .map(([key, count]) => {
      const i = Math.floor(key / n),
        j = key % n
      return { key, i, j, count, name: classes[i].name + ' → ' + classes[j].name }
    })
    .filter((x) => x.i !== x.j)
    .sort((x, y) => y.count - x.count || x.key - y.key)
  let cumulative = 0
  sorted.forEach((item, index) => {
    item.cumulative = cumulative += item.count
    item.color = flowColor(item.i, item.j, n)
  })
  const summary = classes.map((c, i) => {
    // 末期总量减去保持量得到新增，初期总量减去保持量得到减少，两者之差为净变化。
    const keep = cells.get(i * n + i) || 0
    return { ...c, key: i, keep, gain: to[i] - keep, loss: from[i] - keep, delta: to[i] - from[i] }
  })
  return { keys, cells, sorted, summary, total, missing, changed, from, to, types, modes, modesByClass }
}

export const percent = (v, s) => (s ? ((100 * v) / s).toFixed(2) + '%' : '—')
export const number = (v) => v.toLocaleString('zh-CN', { maximumFractionDigits: 2 })
export function download(blob, name) {
  const a = document.createElement('a')
  a.href = URL.createObjectURL(blob)
  a.download = name
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 5000)
}
export function csv(rows, name) {
  const text = rows
    .map((row) =>
      row
        .map((v) => {
          let s = String(v)
          if (typeof v === 'string' && /^[=+@\-\t\r]/.test(s)) s = "'" + s
          return '"' + s.replaceAll('"', '""') + '"'
        })
        .join(','),
    )
    .join('\r\n')
  download(new Blob(['\uFEFF', text], { type: 'text/csv;charset=utf-8' }), name + '.csv')
}
