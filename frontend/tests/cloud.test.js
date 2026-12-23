import test from 'node:test'
import assert from 'node:assert/strict'
import {
  initial,
  validRun,
  handoff,
  verifyCloud,
  stages,
  fingerprint,
  cleanGeometry,
} from '../src/land/cloud/flow.js'
import { geoTiff } from '../src/land/output.js'
import { pack, unpack } from '../src/land/archive.js'
import { classifyGrid, analyze } from '../src/land/analysis.js'
import { fromArrayBuffer } from 'geotiff'
const g = { w: 3, h: 2, x: 500000, y: 4000000, epsg: 32650, dx: 30, dy: -30 }
const plan = { ...initial(), area: { type: "Polygon", coordinates: [[[117,38],[118,38],[118,37],[117,38]]] } }
const cells = [
  [1, 1, 0, 2, 2, 1],
  [2, 1, 1, 2, 0, 2],
]
const runs = {}
for (const [i, { year }] of plan.periods.entries()) {
  const chain = (runs[year] = {})
  let parent = ''
  for (const stage of stages) {
    const id = year + stage
    chain[stage] = {
      year,
      id,
      parent,
      state: '成功',
      grid: g,
      result: { validPixels: 5 },
      signature: fingerprint(plan, year, stage),
    }
    parent = id
  }
}
test('只让变更年度和受影响阶段失效', () => {
  const next = structuredClone(plan)
  next.periods[0].seed++
  assert.ok(validRun(next, runs, 2020, 'preview'))
  assert.equal(validRun(next, runs, 2020, 'validate'), null)
  assert.ok(validRun(next, runs, 2025, 'export'))
  next.scale = 20
  assert.equal(validRun(next, runs, 2025, 'export'), null)
})
test('缺期、错位、NoData 冲突、有效数不一致和无共同像元均应拒绝', async () => {
  await assert.rejects(handoff(plan, { 2020: runs[2020] }, '无棣'))
  const f = { year: 2020, grid: g, noData: 0, values: [1, NaN] }
  const meta = { cloud: { records: [{ year: 2020, grid: g, validPixels: 1 }] } }
  for (const bad of [{ grid: { ...g, x: 0 } }, { noData: 1 }, { values: [NaN, NaN] }])
    assert.throws(() => verifyCloud(meta, [{ ...f, ...bad }]))
  meta.cloud.records.push({ ...meta.cloud.records[0], year: 2025 })
  assert.throws(() => verifyCloud(meta, [f, { ...f, year: 2025, values: [NaN, 2] }]), /共同/)
})
test('自动交接与手动读取同一 GeoTIFF，断网重开后矩阵、像元、面积相同', async () => {
  const files = cells.map((a) => geoTiff(g, (i) => a[i], 0))
  const bundle = await handoff(plan, runs, '无棣', async (k) => files[Number(k.includes('2025'))])
  const reopened = await unpack(pack(bundle))
  assert.deepEqual(reopened.meta.cloud, bundle.meta.cloud)
  const classes = plan.classes.map((c) => ({ ...c, values: [c.code] }))
  async function stats(blobs) {
    const frames = []
    for (const blob of blobs) {
      const im = await (await fromArrayBuffer(await blob.arrayBuffer())).getImage()
      const raw = Float64Array.from((await im.readRasters())[0], (v) => (v === im.getGDALNoData() ? NaN : v))
      frames.push(classifyGrid(raw, classes))
    }
    return analyze(...frames, null, classes)
  }
  const manual = await stats(files)
  assert.equal(manual.total, 4)
  assert.equal(manual.changed, 2)
  assert.equal(manual.changed * 0.09, 0.18)
  assert.deepEqual([...manual.from], [3, 1])
  for (const b of [bundle, reopened]) assert.deepEqual(await stats(b.files.map((f) => f.file)), manual)
})
test('导入边界时不转发 GeoJSON 的其他属性', () => {
  const area = plan.area
  assert.deepEqual(
    cleanGeometry({ type: 'Feature', geometry: area, properties: { remark: '本机备注' } }),
    area
  )
})

test('钢城区本机成果保留离线来源和分类记录', async () => {
  const localRuns = structuredClone(runs)
  for (const chain of Object.values(localRuns)) chain.export.project = 'local:gangcheng'
  const files = cells.map(a => geoTiff(g, i => a[i], 0))
  const bundle = await handoff(plan, localRuns, '钢城区', async k => files[Number(k.includes('2025'))])
  const { meta } = await unpack(pack(bundle))
  assert.equal(meta.cloud.local, true)
  assert.match(meta.source, /Sentinel-2.*本机监督分类/)
  assert.deepEqual(meta.cloud.records.map(r => r.year), [2020, 2025])
})

test('莱芜区两期本机成果保留地区来源，混入钢城区时拒绝交接', async () => {
  const localRuns = structuredClone(runs)
  for (const chain of Object.values(localRuns)) chain.export.project = 'local:laiwu'
  const files = cells.map((a) => geoTiff(g, (i) => a[i], 0))
  const get = k => files[Number(k.includes('2025'))]
  const bundle = await handoff(plan, localRuns, '莱芜区', get)
  assert.match(bundle.meta.source, /莱芜区.*本机/)
  assert.equal(bundle.meta.cloud.local, true)
  localRuns[2025].export.project = 'local:gangcheng'
  await assert.rejects(() => handoff(plan, localRuns, '莱芜区', get), /不同项目/)
})
