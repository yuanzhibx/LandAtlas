// 有数据的地类超过十种时，图表按两期面积之和保留前九类，其余合并展示，原始转移矩阵保持完整。
export function chartData(r, classes, styles = {}) {
  const n = classes.length
  let ids = classes.map((_, i) => i).filter((i) => r.from[i] + r.to[i])
  const grouped = ids.length > 10
  if (grouped)
    ids = ids
      .sort((a, b) => r.from[b] + r.to[b] - r.from[a] - r.to[a])
      .slice(0, 9)
      .sort((a, b) => a - b)
  const cats = ids.map((i) => ({ ...classes[i], ...styles['class-' + i], a: 0, b: 0 }))
  if (grouped) cats.push({ name: '其他地类', color: '#84949c', a: 0, b: 0 })
  const index = new Map(ids.map((id, i) => [id, i]))
  const links = new Map()
  for (const [key, v] of r.cells) {
    const a = Math.floor(key / n),
      b = key % n,
      i = index.get(a) ?? 9,
      j = index.get(b) ?? 9
    cats[i].a += v
    cats[j].b += v
    // 结构图计入保持量。筛选转移时比较原地类 a、b，避免把两种“其他地类”之间的变化误算为保持。
    if (a === b) continue
    const k = i * 10 + j
    links.set(k, (links.get(k) || 0) + v)
  }
  return {
    cats,
    grouped,
    classes: classes.map((c, i) => ({ ...c, ...styles['class-' + i] })),
    flows: [...links].sort(([a], [b]) => a - b).map(([k, v]) => ({ i: Math.floor(k / 10), j: k % 10, v })),
  }
}
const esc = (s) =>
  String(s).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;')
const txt = (x, y, s, size = 13, anchor = 'start', color = '#25465a', weight = 400) =>
  `<text x="${x}" y="${y}" text-anchor="${anchor}" font-size="${size}" fill="${color}" font-weight="${weight}">${esc(s)}</text>`
const rect = (x, y, w, h, c) => `<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="${esc(c)}"/>`
const tip = (name, body) => `<g data-tip="${esc(name)}">${body}</g>`
const path = (d, color, o = 1) => `<path d="${d}" fill="${esc(color)}" opacity="${o}"/>`
const point = (a, r = 98) => [300 + r * Math.cos(a), 178 + r * Math.sin(a)]
const arc = (a, b, r) => `A${r},${r} 0 ${b - a > Math.PI ? 1 : 0} 1 ${point(b, r)}`
export const titles = [
  '转移桑基图',
  '转移矩阵热力图',
  '地类转移弦图',
  '土地利用结构',
  '地类转入与转出',
  '地类面积变化',
  '主要转移方向排名',
]
const short = (s, n = 6) => (s.length > n ? s.slice(0, n - 1) + '…' : s)
export function chartTitle(i, trend) {
  return i < 0 ? '六图总览' : titles[i === 5 && !trend ? 6 : i]
}
export function draw(data, p, view = -1, columns = 3) {
  const { cats: c, flows: f, grouped } = data,
    n = c.length,
    { area, unit, years, result: r } = p
  const fmt = (v) => (v * area).toLocaleString('zh-CN', { maximumFractionDigits: 5 })
  const pct = (v) => ((100 * v) / r.total).toFixed(2) + '%'
  const name = (i, max = 6) => short(c[i].name, max)
  const desc = ({ i, j, v }) => c[i].name + ' → ' + c[j].name + ' · ' + fmt(v) + ' ' + unit
  const out = c.map(() => 0),
    inc = out.slice()
  for (const { i, j, v } of f) {
    out[i] += v
    inc[j] += v
  }
  function sankey() {
    let s = '',
      nodes = ''
    const scale =
      (231 - 7 * (Math.max(out.filter(Boolean).length, inc.filter(Boolean).length) - 1)) / r.changed
    const offsets = [out, inc].map((arr, k) => {
      let y = 80
      const x = k ? 466 : 124

      return arr.map((v, i) => {
        if (!v) return 0
        const start = y,
          h = v * scale
        nodes += tip(c[i].name + ' · ' + fmt(v) + ' ' + unit, rect(x, y, 10, Math.max(0.6, h), c[i].color))
        y += h + 7
        return start
      })
    })
    for (const k of [0, 1]) {
      const arr = k ? inc : out
      const labels = arr.flatMap((v, i) => (v ? [{ i, y: offsets[k][i] + (v * scale) / 2 }] : []))
      let end = 64
      for (const l of labels) end = l.pos = Math.max(end + 19, l.y)
      end = 329
      for (const l of labels.reverse()) {
        end = Math.min(end - 19, l.pos)
        nodes +=
          `<path d="M${k ? 476 : 124} ${l.y} L${k ? 486 : 114} ${end}" stroke="#96aab3"/>` +
          txt(k ? 490 : 110, end + 4, name(l.i), 14, k ? 'start' : 'end')
      }
    }
    // 每画一条流带，左右两端的起点都下移当前带宽，让同一节点的各条流带依次排列。
    for (const link of f) {
      const { i, j, v } = link,
        a = offsets[0][i],
        b = offsets[1][j],
        h = v * scale
      s += tip(
        desc(link),
        path(
          `M134 ${a} C300 ${a} 300 ${b} 466 ${b} v${h} C300 ${b + h} 300 ${a + h} 134 ${a + h}Z`,
          c[i].color,
          0.64,
        ),
      )
      offsets[0][i] += h
      offsets[1][j] += h
    }
    return s + nodes
  }
  function chord() {
    const active = c.map((_, i) => i).filter((i) => inc[i] + out[i])
    // 一笔转移在来源和去向各占一段弧，所以分配圆周时要用变化像元数的两倍。
    const step = (2 * Math.PI - 0.055 * active.length) / (2 * r.changed)
    let a = -Math.PI / 2,
      s = '',
      labels = ''
    const sides = [[], []]
    const starts = [],
      ends = []
    for (const i of active) {
      const b = a + (out[i] + inc[i]) * step,
        m = (a + b) / 2
      starts[i] = a
      ends[i] = a + out[i] * step
      s += path(
        `M${point(a, 108)}${arc(a, b, 108)}L${point(b, 100)}A100,100 0 ${b - a > Math.PI ? 1 : 0} 0 ${point(a, 100)}Z`,
        c[i].color,
      )
      const [x, y] = point(m, 110)
      sides[Number(x > 300)].push({ x, y, i })
      a = b + 0.055
    }
    for (const link of f) {
      const { i, j, v } = link,
        a = starts[i],
        b = ends[j],
        w = v * step
      s += tip(
        desc(link),
        path(
          `M${point(a)}${arc(a, a + w, 98)} Q300 178 ${point(b, 89)} L${point(b + w / 2)} L${point(b + w, 89)} Q300 178 ${point(a)}Z`,
          c[i].color,
          0.65,
        ),
      )
      starts[i] += w
      ends[j] += w
    }
    // 两侧分别避让标签，细小扇区的引线依次排开。
    for (const [side, items] of sides.entries()) {
      items.sort((a, b) => a.y - b.y)
      let prev = 53
      const sign = side ? 1 : -1
      items.forEach(({ x, y, i }, k) => {
        const pos = Math.min(292 - 22 * (items.length - 1 - k), Math.max(prev + 22, y))
        prev = pos
        labels +=
          `<path d="M${x} ${y} L${300 + sign * 128} ${pos} h${sign * 12}" fill="none" stroke="#93acb8"/>` +
          tip(
            c[i].name,
            txt(300 + sign * 145, pos + 5, name(i, 9), 14, side ? 'start' : 'end', '#183646', 550),
          )
      })
    }
    return s + labels
  }
  function heat() {
    const w = Math.min(112, 484 / n),
      h = Math.min(65, 216 / n),
      x = 339 - (w * n) / 2,
      y = 191 - (h * n) / 2
    let s = ''
    const max = Math.max(...f.map((l) => l.v), 1)
    for (let i = 0; i < n; i++) {
      s += tip(
        c[i].name,
        txt(x - 9, y + (i + 0.5) * h + 4, name(i, 5), 14, 'end') +
          txt(x + (i + 0.5) * w, y - 10, name(i, Math.floor(w / 14)), 14, 'middle'),
      )
      for (let j = 0; j < n; j++) {
        const link = f.find((l) => l.i === i && l.j === j),
          v = link?.v || 0,
          t = Math.sqrt(v / max)
        const color = v
          ? `rgb(${Math.round(216 - t * 209)},${Math.round(241 - t * 133)},${Math.round(239 - t * 134)})`
          : '#f0f4f6'
        const value = Number((v * area).toPrecision(w < 55 ? 3 : 4))
        const label = !v
          ? '–'
          : value >= 10000
            ? (value / 10000).toFixed(1) + '万'
            : value < 0.01
              ? '<0.01'
              : String(value)
        const cell =
          rect(x + j * w, y + i * h, w - 2, h - 2, color) +
          txt(
            x + (j + 0.5) * w,
            y + (i + 0.5) * h + 3,
            label,
            w < 55 ? 12 : 14,
            'middle',
            t > 0.62 ? 'white' : '#244658',
          )
        s += link ? tip(desc(link), cell) : cell
      }
    }
    return s
  }
  function bars() {
    let s = ''
    for (const t of [0, 25, 50, 75, 100]) {
      const x = 84 + t * 4.84
      s += rect(x, 74, 1, 193, '#dae5e9') + txt(x, 290, t + '%', 14, 'middle')
    }
    years.forEach((year, k) => {
      let x = 84,
        y = 89 + k * 100
      s += txt(70, y + 35, year, 15, 'end')
      c.forEach((item, i) => {
        const v = k ? item.b : item.a,
          w = (v * 484) / r.total
        if (!v) return
        s += tip(
          year + ' · ' + item.name + ' · ' + fmt(v) + ' ' + unit + ' · ' + pct(v),
          rect(x, y, w, 62, item.color) +
            (w > 52
              ? rect(x + w / 2 - 24, y + 20, 48, 22, '#ffffffed') +
                txt(x + w / 2, y + 35, ((100 * v) / r.total).toFixed(1) + '%', 13, 'middle')
              : ''),
        )
        x += w
      })
    })
    return s
  }
  function balance() {
    const zero = 284,
      scale = 151 / Math.max(1, ...out, ...inc)
    const number = (v) => {
      const a = Math.abs(v * area)
      const val =
        a >= 1e6
          ? +(a / 10000).toFixed(1) + '万'
          : a >= 1000
            ? Math.round(a).toLocaleString('zh-CN')
            : a > 0 && a < 0.01
              ? '<0.01'
              : String(+a.toFixed(2))
      return (v < 0 ? '−' : '') + val
    }
    let s =
      txt(204, 74, '转出', 14, 'middle', '#784685', 600) +
      txt(363, 74, '转入', 14, 'middle', '#08776e', 600) +
      txt(576, 74, '净变化', 14, 'end', '#254557', 600) +
      rect(zero, 84, 1, 219, '#a8bdc6')
    c.forEach((item, i) => {
      const y = 84 + ((i + 0.5) * 218) / n,
        loss = out[i],
        gain = inc[i],
        delta = gain - loss
      const label =
        item.name + ' · 转出 ' + fmt(loss) + ' · 转入 ' + fmt(gain) + ' · 净变化 ' + fmt(delta) + ' ' + unit
      s += tip(
        label,
        rect(12, y - 10, 578, 20, 'transparent') +
          txt(18, y + 5, name(i, 4), 14) +
          rect(zero - loss * scale, y - 7, loss * scale, 14, '#81588e') +
          rect(zero + 1, y - 7, gain * scale, 14, '#09867c') +
          txt(zero - loss * scale - 6, y + 5, number(loss), 13, 'end') +
          txt(zero + gain * scale + 7, y + 5, number(gain), 13) +
          txt(576, y + 5, (delta > 0 ? '+' : '') + number(delta), 14, 'end', '#153748', 600),
      )
    })
    return s
  }
  function ranks() {
    // 按原始地类排序，累计占比的分母包括未展示的转移。
    let s =
      txt(20, 74, '来源 → 去向', 14) + txt(445, 74, '贡献率', 14, 'end') + txt(575, 74, '累计占比', 14, 'end')
    r.sorted.slice(0, 6).forEach(({ i, j, count, cumulative }, k) => {
      const y = 103 + k * 36,
        a = data.classes[i],
        b = data.classes[j]
      const pct = (v) => ((100 * v) / r.changed).toFixed(2) + '%'
      const label =
        a.name +
        ' → ' +
        b.name +
        ' · ' +
        fmt(count) +
        ' ' +
        unit +
        ' · ' +
        pct(count) +
        ' · 累计 ' +
        pct(cumulative)
      s += tip(
        label,
        rect(12, y - 12, 576, 24, 'transparent') +
          txt(20, y + 5, short(a.name, 5) + ' → ' + short(b.name, 5), 14) +
          rect(194, y - 8, 172, 16, '#ebf2f4') +
          rect(194, y - 8, (172 * count) / r.sorted[0].count, 16, b.color) +
          txt(445, y + 5, pct(count), 14, 'end') +
          txt(575, y + 5, pct(cumulative), 14, 'end', '#125954', 600),
      )
    })
    return s
  }
  const { trend, series, selected = [] } = p
  const chosen = selected.filter((i) => data.classes[i])
  if (!chosen.length) chosen.push(0)
  const lineTitle = chosen.length === 1 ? short(data.classes[chosen[0]].name, 9) + '面积变化' : '地类面积变化'
  let lineUnit = unit
  function lines() {
    if (!series) return txt(300, 179, p.progress || '正在统计各期面积…', 16, 'middle')
    const { years: dates, counts } = series
    const values = chosen.flatMap((i) => counts.map((row) => row[i] * area))
    const max = Math.max(...values),
      min = Math.min(...values),
      factor = max >= 100000 ? 10000 : 1
    lineUnit = (factor === 1 ? '' : '万') + unit
    const range = max - min || max * 0.1 || 1
    const scale = 10 ** Math.floor(Math.log10(range / 5))
    const step = [1, 2, 2.5, 5, 10].find((d) => d * scale >= range / 5) * scale
    const low = Math.max(0, Math.floor((min - 0.05 * range) / step) * step)
    const high = Math.ceil((max + 0.05 * range) / step) * step
    const x = (year) => 81 + (478 * (year - dates[0])) / (dates.at(-1) - dates[0])
    const y = (v) => 264 - (180 * (v - low)) / (high - low)
    let s = ''
    for (let j = 0; j <= Math.round((high - low) / step); j++) {
      const v = low + j * step
      s += rect(81, y(v), 478, 1, '#e0e8eb') + txt(70, y(v) + 5, +(v / factor).toPrecision(7), 13, 'end')
    }
    const tick = [1, 2, 5, 10, 20, 25, 50, 100].find((d) => d * 7 >= dates.at(-1) - dates[0])
    const regular = dates.every((year, k) => year === dates[0] + k)
    let prev = -100
    dates.forEach((year, k) => {
      if (
        k === 0 ||
        k === dates.length - 1 ||
        ((!regular || !tick || year % tick === 0) && x(year) - prev > 55 && x(year) < 504)
      ) {
        s += txt(x(year), 290, year, 14, 'middle')
        prev = x(year)
      }
    })
    chosen.forEach((id, k) => {
      const item = data.classes[id],
        color = item.color
      const pts = dates.map((year, t) => [x(year), y(counts[t][id] * area)])
      const d = 'M' + pts.join(' L')
      if (chosen.length === 1) s += path(d + ' V264 H81Z', color, 0.12)
      else {
        const left = 20 + (k * 560) / chosen.length
        s += rect(left, 59, 12, 12, color) + txt(left + 17, 70, short(item.name, 7), 13)
      }
      s +=
        '<path d="' +
        d +
        '" fill="none" stroke="' +
        esc(color) +
        '" stroke-width="3" stroke-linejoin="round"/>'
      pts.forEach(([cx, cy], t) => {
        const value = counts[t][id]
        let mark =
          '<circle cx="' + cx + '" cy="' + cy + '" r="3.6" fill="' + esc(color) + '" stroke="white"/>'
        if (chosen.length === 1 && (t === 0 || t === dates.length - 1)) {
          const v = (value * area) / factor
          mark += txt(
            cx,
            cy - 10,
            v > 0 && v < 0.01 ? '<0.01' : +v.toFixed(2),
            14,
            t ? 'end' : 'start',
            '#183646',
            600,
          )
        }
        s += tip(
          dates[t] + ' 年 · ' + item.name + ' · ' + fmt(value) + ' ' + unit,
          rect(cx - 6, cy - 6, 12, 12, 'transparent') + mark,
        )
      })
    })
    return s
  }
  const all = view < 0,
    cols = all ? columns : 1,
    W = cols * 612 + 12
  const legendCols = Math.max(1, Math.min(n, cols * 4)),
    foot = 12 + Math.ceil((all ? 6 : 1) / cols) * 334
  const H = foot + Math.ceil(n / legendCols) * 28 + 6 + (grouped ? 24 : 0)
  let s = rect(0, 0, W, H, '#edf3f5')
  const render = [sankey, heat, chord, bars, balance, trend ? lines : ranks]
  for (const i of all ? [0, 1, 2, 3, 4, 5] : [view]) {
    const x = 12 + (all ? (i % cols) * 612 : 0),
      y = 12 + (all ? Math.floor(i / cols) * 334 : 0)
    const empty = !r.changed && (i < 3 || (i === 5 && !trend))
    const body = empty ? txt(300, 179, '两期未发生地类转移', 16, 'middle') : render[i]()
    const title = i === 5 && trend ? lineTitle : chartTitle(i, trend)
    const subtitle = [
      years.join(' 年 → ') + ' 年',
      '行 ' + years[0] + ' 年 · 列 ' + years[1] + ' 年 / ' + unit,
      '弦色表示来源，尖端指向去向',
      '各地类面积占比',
      years.join(' — ') + ' 年 / ' + unit,
      trend ? years.join(' — ') + ' 年 / ' + lineUnit : '前六位 · 按转移面积排序',
    ][i]
    s +=
      '<g data-panel="' +
      i +
      '" role="button" tabindex="0" aria-label="' +
      esc(all ? '放大' + title : '返回六图总览') +
      '" transform="translate(' +
      x +
      ' ' +
      y +
      ')">' +
      '<rect width="600" height="322" rx="10" fill="white"/>' +
      txt(19, 33, title, 19, 'start', '#11394a', 650) +
      txt(581, 32, subtitle, 14, 'end', '#52727a') +
      rect(19, 49, 562, 1, '#dfeaec') +
      body +
      '</g>'
  }
  const gap = Math.min(176, (W - 24) / legendCols)
  c.forEach((item, i) => {
    const x = (W - gap * legendCols) / 2 + gap * (i % legendCols) + gap * 0.22,
      y = foot + 5 + 28 * Math.floor(i / legendCols)
    s += tip(item.name, rect(x, y, 15, 15, item.color) + txt(x + 23, y + 13, name(i), 15))
  })
  if (grouped)
    s += txt(
      W / 2,
      H - 10,
      '按两期面积之和保留前九类，其余合并。其他地类内部的跨类转移仍计入变化。',
      12,
      'middle',
    )
  return (
    '<svg xmlns="http://www.w3.org/2000/svg" width="' +
    W +
    '" height="' +
    H +
    '" viewBox="0 0 ' +
    W +
    ' ' +
    H +
    '" font-family="Arial, PingFang SC, Microsoft YaHei, sans-serif">' +
    s +
    '</svg>'
  )
}
