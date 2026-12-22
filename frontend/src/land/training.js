// 所有样本以实际年份、网格像元和地类编码存档，顺序改变不影响标注。
export const algorithms = { nearest: '最小距离', forest: '随机森林', gaussian: '最大似然' }
export function polygonCells(vertices, grid, valid) {
  if (vertices.length < 3) throw Error('至少选择三个顶点。')
  const pts = vertices.map((k) => [(k % grid.w) + 0.5, Math.floor(k / grid.w) + 0.5])
  const out = []
  scan([pts], grid, (start, end) => {
    for (let k = start; k < end; k++) if (valid[k]) out.push(k)
  })
  if (!out.length) throw Error('范围内没有有效像元，请重新绘制。')
  return out
}
// 栅格化时使用像元中心，交点按奇偶规则配对，支持多边形内环。
export function scan(rings, grid, fill) {
  const rows = new Map()
  for (const ring of rings) {
    for (let i = 0; i < ring.length; i++) {
      let a = ring[i],
        b = ring[(i + 1) % ring.length]
      if (a[1] > b[1]) [a, b] = [b, a]
      const end = Math.min(grid.h, Math.ceil(b[1] - 0.5))
      for (let y = Math.max(0, Math.ceil(a[1] - 0.5)); y < end; y++) {
        if (!rows.has(y)) rows.set(y, [])
        rows.get(y).push(a[0] + ((y + 0.5 - a[1]) * (b[0] - a[0])) / (b[1] - a[1]))
      }
    }
  }
  for (const [y, xx] of rows) {
    xx.sort((a, b) => a - b)
    for (let i = 1; i < xx.length; i += 2) {
      const l = Math.max(0, Math.ceil(xx[i - 1] - 0.5)),
        r = Math.min(grid.w, Math.ceil(xx[i] - 0.5))
      if (l < r) fill(y * grid.w + l, y * grid.w + r)
    }
  }
}
export function checkSamples(samples, frames, classes) {
  const lookup = new Map(frames.map((f) => [f.year, f]))
  const ids = new Set(classes.map((c) => c.code)),
    seen = new Set()
  if (!Array.isArray(samples)) throw Error('样本格式不正确。')
  return samples.map((sample, i) => {
    const { year, code, k, test } = sample || {}
    const label = '第 ' + (i + 1) + ' 个样本'
    if (!Number.isInteger(k) || !lookup.get(year)?.valid[k] || !ids.has(code) || typeof test !== 'boolean')
      throw Error(label + '无效，请检查年份、编码、用途及位置是否落在有效像元内。')
    const key = year + '-' + k
    if (seen.has(key)) throw Error(label + '与已有样本重复，同一年、同一像元只能有一个样本。')
    seen.add(key)
    return { year, code, k, test }
  })
}
export function assessment(matrix) {
  const rows = matrix.map((row) => row.reduce((a, b) => a + b, 0))
  const cols = matrix.map((_, i) => matrix.reduce((s, row) => s + row[i], 0))
  const n = rows.reduce((a, b) => a + b, 0),
    correct = matrix.reduce((s, row, i) => s + row[i], 0)
  const expected = rows.reduce((s, v, i) => s + v * cols[i], 0)
  return {
    matrix,
    rows,
    cols,
    n,
    oa: n ? correct / n : null,
    kappa: n * n === expected ? null : (correct * n - expected) / (n * n - expected),
    pa: rows.map((v, i) => (v ? matrix[i][i] / v : null)),
    ua: cols.map((v, i) => (v ? matrix[i][i] / v : null)),
  }
}
export function reportRows(reports, classes) {
  const lines = [
    [
      '年份',
      '参考类别 / 预测类别',
      ...classes.map((c) => c.name),
      '验证数',
      '训练数',
      'PA',
      'UA',
      'OA',
      'Kappa',
    ],
  ]
  for (const r of reports)
    r.matrix.forEach((row, i) =>
      lines.push(
        [r.year, classes[i].name, ...row, r.rows[i], r.training[i], r.pa[i], r.ua[i], r.oa, r.kappa].map(
          (v) => v ?? '—',
        ),
      ),
    )
  return lines
}
// 等先验高斯判别，正则化协方差后用 Cholesky 分解求对数似然。
function gaussian(layers, indices, center, ridge) {
  if (indices.length < 2) throw Error('最大似然需要每期每类至少两个训练像元。')
  const L = layers.map(() => new Float64Array(layers.length))
  let log = 0
  for (let i = 0; i < L.length; i++)
    for (let j = 0; j <= i; j++) {
      let v = 0
      for (const k of indices) v += (layers[i][k] - center[i]) * (layers[j][k] - center[j])
      v = v / (indices.length - 1) + (i === j ? ridge : 0)
      for (let t = 0; t < j; t++) v -= L[i][t] * L[j][t]
      if (i === j) {
        L[i][i] = Math.sqrt(Math.max(v, ridge * 1e-6))
        log += 2 * Math.log(L[i][i])
      } else L[i][j] = v / L[j][j]
    }
  const buf = new Float64Array(L.length)
  return (k) => {
    let d = log
    for (let i = 0; i < L.length; i++) {
      let v = layers[i][k] - center[i]
      for (let j = 0; j < i; j++) v -= L[i][j] * buf[j]
      buf[i] = v / L[i][i]
      d += buf[i] ** 2
    }
    return d
  }
}
// 固定随机种子，每棵树有放回采样，每个节点抽取部分波段，以基尼不纯度选切分。
function forest(layers, groups) {
  let seed = 1234567
  const rnd = () => (seed = (Math.imul(1664525, seed) + 1013904223) >>> 0) / 4294967296
  const set = groups.flatMap((g, id) => g.map((k) => ({ k, id })))
  const n = groups.length,
    m = Math.max(1, Math.floor(Math.sqrt(layers.length)))
  function grow(items, depth) {
    const counts = new Uint32Array(n)
    for (const x of items) counts[x.id]++
    const major = counts.indexOf(Math.max(...counts))
    if (depth >= 14 || counts[major] === items.length) return major
    const features = layers.map((_, i) => i)
    let best = -Infinity,
      cut
    for (let t = 0; t < m; t++) {
      const band = features.splice(Math.floor(rnd() * features.length), 1)[0],
        v = layers[band]
      items.sort((a, b) => v[a.k] - v[b.k])
      const left = new Uint32Array(n),
        right = counts.slice()
      let l = 0,
        r = counts.reduce((a, x) => a + x * x, 0)
      for (let i = 1; i < items.length; i++) {
        const { id, k } = items[i - 1]
        l += 2 * left[id]++ + 1
        r += 1 - 2 * right[id]--
        if (v[k] === v[items[i].k]) continue
        const score = l / i + r / (items.length - i)
        if (score > best) {
          best = score
          cut = { band, value: v[k] }
        }
      }
    }
    if (!cut) return major
    const a = [],
      b = []
    for (const x of items) (layers[cut.band][x.k] <= cut.value ? a : b).push(x)
    return { ...cut, left: grow(a, depth + 1), right: grow(b, depth + 1) }
  }
  const trees = Array.from({ length: 51 }, () =>
    grow(
      set.map(() => set[Math.floor(rnd() * set.length)]),
      0,
    ),
  )
  const votes = new Uint16Array(n)
  return (k) => {
    votes.fill(0)
    for (let node of trees) {
      while (typeof node !== 'number') node = layers[node.band][k] <= node.value ? node.left : node.right
      votes[node]++
    }
    let id = 0
    for (let j = 1; j < n; j++) if (votes[j] > votes[id]) id = j
    return id
  }
}
export async function classify(frame, all, classes, algorithm, progress = () => {}) {
  const { layers, year, valid } = frame,
    points = all.filter((s) => s.year === year)
  const groups = classes.map((c) => {
    const train = points.filter((s) => s.code === c.code && !s.test).map((s) => s.k)
    if (!train.length) throw Error(year + ' 年还需选取「' + c.name + '」训练点。')
    return train
  })
  let predict
  if (algorithm === 'forest') predict = forest(layers, groups)
  else {
    const centers = groups.map((g) => layers.map((b) => g.reduce((s, k) => s + b[k], 0) / g.length))
    const ridge = Math.max(1e-10, ...centers.map((c) => Math.max(...c.map((x) => x * x)) * 1e-7))
    const scores = centers.map((c, i) =>
      algorithm === 'gaussian'
        ? gaussian(layers, groups[i], c, ridge)
        : (k) => {
            let d = 0
            for (let j = 0; j < layers.length; j++) d += (layers[j][k] - c[j]) ** 2
            return d
          },
    )
    predict = (k) => {
      let best = Infinity,
        id = 0
      for (let i = 0; i < scores.length; i++) {
        const d = scores[i](k)
        if (d < best) {
          id = i
          best = d
        }
      }
      return id
    }
  }
  const data = new Int32Array(valid.length).fill(-1)
  for (let k = 0; k < data.length; k++) {
    if (k % 131072 === 0) {
      progress(year, Math.floor((k * 100) / data.length))
      await new Promise((r) => setTimeout(r, 0))
    }
    if (valid[k]) data[k] = predict(k)
  }
  const matrix = classes.map(() => classes.map(() => 0))
  points
    .filter((s) => s.test)
    .forEach((s) => matrix[classes.findIndex((c) => c.code === s.code)][data[s.k]]++)
  return { data, report: { year, training: groups.map((g) => g.length), ...assessment(matrix) } }
}
