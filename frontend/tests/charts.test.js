import { areaSeries, defaultClass, subsetSeries } from '../src/land/chartTrend.js'
import test from 'node:test'
import assert from 'node:assert/strict'
import { example } from '../src/land/example.js'
import { analyze } from '../src/land/analysis.js'
import { chartData, draw } from '../src/land/charts.js'
import { writeFileSync } from 'node:fs'
const ex = example()
function verify(classes, a, b, preview = false) {
  const result = analyze(a, b, null, classes),
    data = chartData(result, classes, {})
  assert.equal(
    data.flows.reduce((v, x) => v + x.v, 0),
    result.changed,
  )
  for (const k of ['a', 'b'])
    assert.equal(
      data.cats.reduce((v, x) => v + x[k], 0),
      result.total,
    )
  for (const v of [-1, 0, 1, 2, 3, 4, 5]) {
    const svg = draw(data, { area: 0.09, unit: '公顷', years: [2000, 2025], region: ex.name, result }, v)
    assert.doesNotMatch(svg, /NaN|undefined|Infinity/)
    assert.equal(svg.match(/data-panel=/g).length, v < 0 ? 6 : 1)
    if (preview && v < 0 && process.env.CHART_SAMPLE) writeFileSync(process.env.CHART_SAMPLE, svg)
  }
}
test('six charts with simulated project', () => verify(ex.classes, ex.load(2000), ex.load(2025), true))
test('stable land and missing cells', () => verify(ex.classes, [0, 1, -1], [0, 1, 0]))
test('grouping preserves internal changes', () =>
  verify(
    Array.from({ length: 14 }, (_, i) => ({ ...ex.classes[0], name: 'class' + i })),
    Array.from({ length: 14 }, (_, i) => i),
    Array.from({ length: 14 }, (_, i) => (i + 1) % 14),
  ))

const classes = ex.classes.slice(0, 3)
const a = [0, 0, 1, 0, 1, 0, 0],
  b = [1, 1, 0, 0, 0, 1, -1]
const result = analyze(a, b, null, classes, [1, 1, 1, 1, 1, 2, 1], 1)
const frame = { a, b, result }
const args = { area: 1, unit: '公顷', years: [2000, 2025], result }
const data = chartData(result, classes)
test('六图不重复摘要，转出转入排除保持，排名按所有变化归一化', () => {
  const svg = draw(data, args)
  assert.doesNotMatch(svg, /共同有效面积|转移面积  /)
  assert.match(svg, /耕地 · 转出 2 · 转入 2 · 净变化 0/)
  assert.match(svg, /耕地 → 林地 · 2 公顷 · 50.00% · 累计 50.00%/)
  assert.match(svg, /林地 → 耕地 · 2 公顷 · 50.00% · 累计 100.00%/)
  assert.equal(defaultClass(classes, result), 0)
})
test('时序交集处理分区、中间期缺测及只在中途出现的地类', async () => {
  const years = [2000, 2004, 2020, 2025]
  const project = { load: (y) => (y === 2004 ? [2, 1, 1, -1, 1, 1, 1] : [1, -1, 1, 0, 0, 1, 0]) }
  const series = await areaSeries(project, frame, years)
  assert.equal(series.common, 3)
  assert.deepEqual(
    series.counts.map((row) => [...row]),
    [
      [1, 2, 0],
      [0, 2, 1],
      [1, 2, 0],
      [2, 1, 0],
    ],
  )
  assert.equal(result.total, 5)
  const svg = draw(data, { ...args, series, trend: true, selected: [0, 2] }, 5)
  assert.match(svg, /2004 年 · 草地 · 1 公顷/)
  assert.equal(svg.match(/<circle/g).length, 8)
  assert.doesNotMatch(svg, /NaN|Infinity|undefined/)
})
test('两期不加载中期，快速切换可取消，无共同像元不生成虚假零值', async () => {
  const project = { load: () => a.map(() => -1) }
  assert.equal(await areaSeries(project, frame, args.years), null)
  await assert.rejects(areaSeries(project, frame, [2000, 2010, 2025]), /没有共同有效/)
  await assert.rejects(
    areaSeries(
      project,
      frame,
      [2000, 2010, 2025],
      () => {},
      () => true,
    ),
    /已取消/,
  )
})
test('前六名之外的转移仍保留在贡献率分母', () => {
  const r = analyze([0, 0, 0, 1, 1, 1, 2], [1, 2, 3, 0, 2, 3, 0], null, ex.classes)
  const svg = draw(chartData(r, ex.classes), { ...args, result: r }, 5)
  assert.match(svg, /累计 85.71%/)
  assert.doesNotMatch(svg, /累计 100.00%/)
})

test('仅在缩小时段且共同有效范围未变时复用时序', () => {
  const s = {
    years: [2000, 2005, 2010, 2015],
    common: 4,
    counts: [
      [4, 0],
      [3, 1],
      [2, 2],
      [1, 3],
    ],
  }
  assert.deepEqual(subsetSeries(s, [2005, 2010, 2015], 4).counts, s.counts.slice(1))
  assert.equal(subsetSeries(s, [2000, 2005, 2010], 5), null)
  assert.equal(subsetSeries(s, [2000, 2008, 2010], 4), null)
})
