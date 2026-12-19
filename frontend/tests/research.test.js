import test from 'node:test'
import assert from 'node:assert/strict'
import { fromArrayBuffer } from 'geotiff'
import { analyze, flowColor } from '../src/land/analysis.js'
import { pack, unpack } from '../src/land/archive.js'
import { classify, assessment, checkSamples, polygonCells } from '../src/land/training.js'
import { zonesFrom, partition, zonalRows } from '../src/land/regions.js'
import { sequence, batch, threeType, pathRows } from '../src/land/sequence.js'
import { geoTiff } from '../src/land/output.js'
import { example } from '../src/land/example.js'
const classes = [
  { name: '陆地', code: 0 },
  { name: '水体', code: 37 },
]
const grid = { w: 4, h: 2, bands: 2, x: 100, y: 200, dx: 30, dy: -30, area: 0.09, epsg: 32650 }
const frame = {
  year: 2000,
  grid,
  layers: [
    [0, 1, 9, 10, 0, 1, 10, 9],
    [1, 0, 10, 9, 1, 0, 9, 10],
  ],
  valid: [1, 1, 1, 1, 1, 1, 1, 0],
}
const samples = Array.from({ length: 7 }, (_, k) => ({
  k,
  year: 2000,
  code: k % 4 < 2 ? 0 : 37,
  test: k >= 4,
}))
test('非对称混淆矩阵按参考行及预测列分别计算，缺类不报虚假精度', () => {
  const r = assessment([
    [8, 2, 0],
    [1, 9, 0],
    [0, 0, 0],
  ])
  assert.equal(r.oa, 0.85)
  assert.equal(r.kappa, 0.7)
  assert.deepEqual(r.pa, [0.8, 0.9, null])
  assert.deepEqual(r.ua, [8 / 9, 9 / 11, null])
  assert.equal(assessment([[0]]).oa, null)
  assert.equal(assessment([[2]]).kappa, null)
})
for (const key of ['nearest', 'forest', 'gaussian']) {
  test(key + ' 使用全波段，隔离验证样本并保持缺测', async () => {
    const { data, report } = await classify(frame, samples, classes, key)
    assert.deepEqual(Array.from(data), [0, 0, 1, 1, 0, 0, 1, -1])
    assert.deepEqual(report.matrix, [
      [2, 0],
      [0, 1],
    ])
    const moved = samples.map((s) => (s.test ? { ...s, code: 37 } : s))
    const other = await classify(frame, moved, classes, key)
    assert.deepEqual(other.data, data)
    assert.equal(other.report.oa, 1 / 3)
  })
}
test('拒绝重复、越界、跨年份和不在字典内的样本', () => {
  assert.deepEqual(checkSamples(samples, [frame], classes), samples)
  for (const patch of [{ test: true }, { k: 7 }, { year: 2002 }, { code: 14 }])
    assert.throws(() => checkSamples([...samples, { ...samples[0], ...patch }], [frame], classes))
  assert.deepEqual(polygonCells([0, 3, 7, 4], grid, frame.valid), [0, 1, 2])
})
test('连续路径保留中途变化，按每个像元去重，三期分型和缺测正确', async () => {
  const years = [1990, 1999, 2002, 2019]
  const frames = [
    [0, 0, 1, 1, 1, 0, 1, 1],
    [0, 1, 1, 0, 1, -1, 1, 0],
    [0, 1, 0, 0, 0, 0, 1, 1],
    [0, 0, 1, 0, 0, 0, -1, 0],
  ]
  const project = { grid, classes, load: (y) => frames[years.indexOf(y)], years }
  const r = await sequence(project, years, null, 0)
  assert.deepEqual([r.total, r.stable, r.repeat, r.returned], [6, 1, 3, 2])
  for (const k of [0, 1, 2, 3, 4, 7])
    assert.deepEqual(
      r.path(r.keys[k]),
      frames.map((f) => f[k]),
    )
  assert.equal(r.nodes[r.keys[1]].first, 1)
  assert.equal(r.nodes[r.keys[1]].step, 3)
  assert.equal(pathRows(r, classes, 0.09, '公顷')[0].length, 10)
  assert.deepEqual(
    [
      [1, 1, 1],
      [0, 1, 1],
      [1, 1, 0],
      [0, 1, 0],
      [1, 2, 3],
    ].map(threeType),
    ['AAA', 'ABB', 'AAB', 'ABA', 'ABC'],
  )
  const t = await batch(
    project,
    null,
    0,
    0.09,
    '公顷',
    () => {},
    () => false,
  )
  assert.equal(t.yearly.length, 9)
  assert.equal(t.pairs.length, 13)
  assert.equal(
    t.pairs.slice(1, 5).reduce((a, v) => a + v[6], 0),
    7,
  )
  await assert.rejects(
    sequence(
      project,
      years,
      null,
      0,
      () => {},
      () => true,
    ),
    /取消/,
  )
})
test('分区洞、重叠优先级和像元归属与统计保持一致', () => {
  const box = (x1, y1, x2, y2) => [
    [x1, y1],
    [x2, y1],
    [x2, y2],
    [x1, y2],
    [x1, y1],
  ]
  const shapes = [[box(100, 140, 190, 200), box(130, 140, 160, 170)], [box(160, 140, 220, 200)]]
  const z = zonesFrom(
    {
      features: shapes.map((coordinates, i) => ({
        properties: { name: '区' + i },
        geometry: { type: 'Polygon', coordinates },
      })),
    },
    grid,
    false,
  )
  assert.deepEqual([...z.mask], [1, 1, 1, 2, 1, 0, 1, 2])
  assert.equal(z.overlap, 2)
  const a = [0, 0, 1, 0, 1, 0, 0, 1],
    b = [0, 1, 0, 0, 0, 1, 1, -1]
  const list = partition(a, b, 2, z),
    r = analyze(a, b, null, classes, z.mask, 1)
  assert.deepEqual(r.cells, list[0].matrix)
  assert.equal(r.total, 5)
  assert.equal(list[1].valid, 1)
  const { data, matrix } = zonalRows(list, classes, 0.09, '公顷', [2000, 2025])
  assert.equal(data.length, 5)
  assert.equal(matrix.length, 9)
  assert.equal(data[1][11], '40.00%')
})
test('相同转移跨期颜色不随排序改变', () => {
  assert.equal(
    analyze([0, 0, 1], [1, 1, 0], null, classes).sorted[0].color,
    analyze([0, 1, 1], [1, 0, 0], null, classes).sorted[1].color,
  )
  assert.notEqual(flowColor(0, 1, 2), flowColor(1, 0, 2))
})
test('带空间参考的 GeoTIFF 往返保留网格、负值、零值和无数据值', async () => {
  const values = [0, 2, 3, null, 0, -7, 8, 9]
  for (const epsg of [32650, undefined]) {
    const image = await (
      await fromArrayBuffer(await geoTiff({ ...grid, epsg }, (i) => values[i]).arrayBuffer())
    ).getImage()
    assert.deepEqual(image.getOrigin().slice(0, 2), [100, 200])
    assert.deepEqual(image.getResolution().slice(0, 2), [30, -30])
    assert.equal(image.getGeoKeys().ProjectedCSTypeGeoKey, epsg || 32767)
    if (!epsg) assert.equal(image.getGeoKeys().ProjStdParallel2GeoKey, 47)
    assert.deepEqual(Array.from((await image.readRasters())[0]), [0, 2, 3, -2147483648, 0, -7, 8, 9])
  }
})
test('完整项目可跨设备传输，拒绝被截断的清单和影像', async () => {
  const p = example(),
    b = pack(p),
    again = await unpack(b)
  assert.deepEqual(again.meta, p.meta)
  assert.equal(again.files.length, 6)
  assert.deepEqual(await again.files[1].file.arrayBuffer(), await p.files[1].file.arrayBuffer())
  await assert.rejects(unpack(b.slice(0, b.size - 4)))
})
