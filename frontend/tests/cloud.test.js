import test from 'node:test'
import assert from 'node:assert/strict'
import {
  initial,
  validRun,
  checkYears,
  blockFraction,
  atlasPercent,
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


test('一键检验逐年串行执行，复用有效阶段，绝不提前生成图谱', async () => {
  const work = structuredClone(runs)
  const next = structuredClone(plan)
  next.periods[0].seed++
  next.samples.push({ year: 2025, role: 'test', parcel: '新测试地块' })
  const calls = []
  const current = (stage, year) => validRun(next, work, year, stage)
  const submit = async (stage, year) => {
    calls.push([year, stage])
    const parent = current(stages[stages.indexOf(stage) - 1], year)?.id
    return work[year][stage] = {
      id: '新' + year + stage, state: '成功', parent, signature: fingerprint(next, year, stage),
    }
  }
  await checkYears([2020, 2025], current, submit, () => false, assert.fail)
  assert.deepEqual(calls, [[2020, 'validate'], [2020, 'test'], [2025, 'test']])
  assert.ok(current('test', 2020) && current('test', 2025))
  assert.equal(current('export', 2020), null)
  await checkYears([2020, 2025], current, assert.fail, () => false, assert.fail)
})

test('某年验证失败后继续其他年份，重试只补失败年份的缺失阶段', async () => {
  const done = new Set(), calls = [], errors = []
  const current = (stage, year) => done.has(year + stage)
  const submit = async (stage, year) => {
    calls.push(year + stage)
    if (year === 2020 && stage === 'validate' && !errors.length)
      return { state: '失败', detail: '缺少验证样本' }
    done.add(year + stage)
    return { state: '成功' }
  }
  const run = () => checkYears([2020, 2025], current, submit, () => false,
    (year, stage, e) => errors.push([year, stage, e.message]))
  await run()
  assert.deepEqual(errors, [[2020, 'validate', '缺少验证样本']])
  assert.deepEqual(calls, ['2020preview', '2020validate', '2025preview', '2025validate', '2025test'])
  calls.length = 0
  await run()
  assert.deepEqual(calls, ['2020validate', '2020test'])
})

test('取消、离开工作区或轮询中断后不再提交独立测试', async () => {
  for (const reason of ['取消', '离开', '中断']) {
    let stopped = false
    const calls = []
    await checkYears([2020, 2025], stage => stage === 'preview', async (stage, year) => {
      calls.push([year, stage])
      stopped = reason !== '取消'
      if (reason === '中断') throw Error('服务中断')
      return { state: reason === '取消' ? '已取消' : '成功' }
    }, () => stopped, (year, stage, e) => assert.equal(e.message, '服务中断'))
    assert.deepEqual(calls, [[2020, 'validate']])
  }
})

test('莱芜课堂重复检验保留分类图，复用时也逐年报告进度', async () => {
  const current = (stage, year) => validRun(plan, runs, year, stage)
  for (let i = 0; i < 2; i++) {
    const done = []
    await checkYears([2020, 2025], current, assert.fail, () => false, assert.fail,
      (year, stage) => done.push(year + stage))
    assert.deepEqual(done, ['2020preview', '2020validate', '2020test', '2025preview', '2025validate', '2025test'])
    assert.ok(current('export', 2020) && current('export', 2025))
  }
})

test('莱芜区只读取匹配的本机文件，缺少或损坏的年份从任务目录补取', async () => {
  const work = structuredClone(runs)
  for (const chain of Object.values(work)) chain.export.project = 'local:laiwu'
  const files = cells.map((a, i) => new File([geoTiff(g, k => a[k], 0)], (2020 + i * 5) + '.tif'))
  const cache = { '2020export': files[0], '2025export': files[1] }
  const steps = []
  const bundle = await handoff(plan, work, '莱芜区', assert.fail, { cache, onFile: n => steps.push(n) })
  assert.deepEqual(steps, [1, 2])
  assert.deepEqual(bundle.files.map(f => f.file.size), files.map(f => f.size))
  work[2020].export.id = 'new'
  const calls = []
  const get = path => { calls.push(path); return files[0] }
  await handoff(plan, work, '莱芜区', get, { cache })
  assert.deepEqual(calls, ['jobs/new/file'])
  cache.new = new File(['broken'], 'broken.tif')
  await handoff(plan, work, '莱芜区', get, { cache })
  assert.equal(calls.length, 2)
  const changed = structuredClone(plan)
  changed.periods[0].trees++
  await assert.rejects(handoff(changed, work, '莱芜区', get, { cache }), /先完成/)
})

test('首次计算和复用均按实际阶段递增，最后一张图完成地类映射才达到百分之百', () => {
  assert.equal(blockFraction({ state: '排队' }), 0)
  assert.equal(blockFraction({ state: '本机分类', detail: '18/36' }), 0.5)
  assert.ok(blockFraction({ state: '校验', detail: '36/36' }) < 1)
  assert.equal(atlasPercent([1, 0.5], 2, 0, 0), 60)
  for (const years of [[], [1], [1, 1]]) {
    const steps = Array.from({length: 8}, (_, n) => atlasPercent(years, 2, Math.min(2, n), Math.max(0, n - 2)))
    assert.ok(steps.every((p, i) => i === 0 || p > steps[i - 1]))
    assert.equal(steps.at(-1), 100)
  }
})
