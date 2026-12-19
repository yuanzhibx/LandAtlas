// 路径只在发生变化时创建节点，用同一索引表示相同前缀，避免每个像元都保存多年字符串。
export async function sequence(project, years, z, id, progress = () => {}, cancel = () => false) {
  const n = project.classes.length,
    nodes = [null]
  const keys = new Uint32Array(project.grid.w * project.grid.h)
  const first = await project.load(years[0])
  for (let i = 0; i < n; i++) nodes.push({ last: i, initial: i, parent: 0, step: 0, first: 0, changes: 0 })
  for (let k = 0; k < keys.length; k++) if (!id || z.mask[k] === id) keys[k] = first[k] + 1
  for (let j = 1; j < years.length; j++) {
    if (cancel()) throw Error('计算已取消。')
    progress(j, years[j])
    await new Promise((r) => setTimeout(r, 0))
    const data = await project.load(years[j])
    const next = new Map()
    for (let k = 0; k < keys.length; k++) {
      const parent = keys[k]
      if (!parent) continue
      const last = data[k]
      if (last < 0) {
        keys[k] = 0
        continue
      }
      const old = nodes[parent]
      if (old.last === last) continue
      const code = parent * n + last
      let index = next.get(code)
      if (index === undefined) {
        index = nodes.length
        if (index > 2000000) throw Error('独立路径过多，请缩小研究范围或减少期数。')
        nodes.push({
          last,
          initial: old.initial,
          parent,
          step: j,
          first: old.first || j,
          changes: old.changes + 1,
        })
        next.set(code, index)
      }
      keys[k] = index
    }
  }
  const histogram = new Uint32Array(nodes.length)
  for (let k = 0; k < keys.length; k++) histogram[keys[k]]++
  function path(key) {
    const p = new Array(years.length)
    let end = p.length
    for (let i = key; i; i = nodes[i].parent) {
      const node = nodes[i]
      p.fill(node.last, node.step, end)
      end = node.step
    }
    return p
  }
  const rows = []
  let stable = 0,
    returned = 0,
    repeat = 0
  histogram.forEach((count, key) => {
    if (!count || !key) return
    const node = nodes[key]
    if (!node.changes) stable += count
    if (node.changes >= 2) repeat += count
    if (node.changes && node.initial === node.last) returned += count
    rows.push({ key, count, ...node })
  })
  rows.sort((a, b) => b.count - a.count)
  const total = keys.length - histogram[0]
  if (!total) throw Error('各期没有共同有效像元。')
  return { keys, rows, nodes, path, total, stable, repeat, returned, years }
}
export function statusOf(r) {
  return !r.changes ? 0 : r.changes === 1 ? 1 : r.initial === r.last ? 2 : 3
}
export const statuses = ['持续稳定', '变化一次', '反复变化后回到初类', '多次变化且首末不同']
export function threeType(p) {
  const [a, b, c] = p
  return a === b ? (b === c ? 'AAA' : 'AAB') : b === c ? 'ABB' : a === c ? 'ABA' : 'ABC'
}
export function pathRows(s, classes, area, unit) {
  return [
    ['像元数', '面积(' + unit + ')', '次数', '首次观测到变化', '最后观测到变化', '模式', ...s.years],
    ...s.rows.map((r) => {
      const p = s.path(r.key)
      return [
        r.count,
        +(r.count * area).toFixed(8),
        r.changes,
        r.first ? s.years[r.first] : '—',
        r.step ? s.years[r.step] : '—',
        p.length === 3 ? threeType(p) : statuses[statusOf(r)],
        ...p.map((i) => classes[i].name),
      ]
    }),
  ]
}
export async function batch(p, mask, id, area, unit, progress, cancel) {
  const yearly = [['年份', '地类编码', '地类', '像元数', '面积(' + unit + ')', '占比']],
    pairs = [
      [
        '初期',
        '末期',
        '初期编码',
        '末期编码',
        '来源',
        '去向',
        '像元数',
        '面积(' + unit + ')',
        '转移概率',
        '贡献率',
      ],
    ]
  let prev
  const n = p.classes.length
  for (const [j, y] of p.years.entries()) {
    if (cancel()) throw Error('计算已取消。')
    progress(j, y)
    await new Promise((r) => setTimeout(r, 0))
    const b = await p.load(y),
      counts = new Uint32Array(n),
      from = new Uint32Array(n),
      matrix = new Uint32Array(n * n)
    let total = 0,
      changed = 0
    for (let k = 0; k < b.length; k++) {
      if ((id && mask[k] !== id) || b[k] < 0) continue
      counts[b[k]]++
      total++
      if (prev && prev[k] >= 0) {
        from[prev[k]]++
        matrix[prev[k] * n + b[k]]++
        if (prev[k] !== b[k]) changed++
      }
    }
    const pct = (v, t) => (t ? ((v * 100) / t).toFixed(6) + '%' : '—')
    p.classes.forEach((c, i) => {
      yearly.push([y, c.code, c.name, counts[i], +(area * counts[i]).toFixed(8), pct(counts[i], total)])
      if (prev)
        p.classes.forEach((d, l) => {
          const v = matrix[i * n + l]
          pairs.push([
            p.years[j - 1],
            y,
            c.code,
            d.code,
            c.name,
            d.name,
            v,
            +(v * area).toFixed(8),
            pct(v, from[i]),
            i === l ? '—' : pct(v, changed),
          ])
        })
    })
    prev = b
  }
  return { yearly, pairs }
}
