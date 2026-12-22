import test from 'node:test'
import assert from 'node:assert/strict'
import { agreement, comparisonGrid } from '../src/land/agreement.js'
import { checkGrid, checkOverlap } from '../src/land/importChecks.js'
import { cleanGeometry } from '../src/land/cloud/flow.js'
import { pack, unpack } from '../src/land/archive.js'
import { checkSamples } from '../src/land/training.js'

test('按地类含义合并项目类别，双向缺测不参与比较，矩阵行是参考、列是项目', () => {
  const r = agreement([0, 1, 2, 2, 2, 1, -1, 0], [1, 1, 1, 1, 5, 5, 1, 0], 3, [0, 1], 1)
  assert.deepEqual(r.matrix, [[2, 2], [1, 1]])
  assert.equal(r.n, 6)
  assert.equal(r.valid, 7)
  assert.equal(r.oa, 0.5)
  assert.equal(r.iou, 2 / 5)
})
test('按分区统计，无目标类时交并比留空', () => {
  const r = agreement([0, 1, 1], [1, 2, 2], 2, [0], 1, [1, 2, 2], 2)
  assert.equal(r.n, 2)
  assert.equal(r.oa, 1)
  assert.equal(r.iou, null)
  assert.equal(r.kappa, null)
})
test('拒绝错误图例、缺失投影、无重叠、越界编码和错位参考', () => {
  for (const ids of [[], [1, 0], [-1], [3]]) assert.throws(() => agreement([0], [1], 2, ids, 1), /选择/)
  assert.throws(() => comparisonGrid({}), /投影/)
  assert.throws(() => agreement([0], [0], 2, [0], 1), /共同有效/)
  assert.throws(() => agreement([0], [255], 2, [0], 1), /异常编码/)
  assert.throws(() => agreement([9], [1], 2, [0], 1), /未定义/)
  assert.throws(() => agreement([1], [1, 2], 2, [0], 1), /网格/)
})
test('网格平移和非法坐标必须给出具体差异，两张不相交的栅格不生成空图', () => {
  const grid = { epsg: 32650, x: 500000, y: 4000000, dx: 30, dy: -30, w: 2, h: 1, bands: 1 }
  assert.throws(() => checkGrid({ ...grid, x: 500030 }, grid), /西侧原点为 500030，首期为 500000/)
  assert.throws(() => checkGrid({ ...grid, y: NaN }), /北侧原点/)
  const frames = [{ year: 2020, values: [1, NaN], valid: [1, 0] }, { year: 2025, values: [NaN, 2], valid: [0, 1] }]
  for (const raw of [true, false]) assert.throws(() => checkOverlap(frames, raw), /共同有效/)
  frames[1].values[0] = 0
  assert.doesNotThrow(() => checkOverlap(frames, false))
})
test('空几何、空要素和非法样本均有中文定位提示', () => {
  assert.throws(() => cleanGeometry(null), /边界/)
  assert.throws(() => cleanGeometry({ type: 'FeatureCollection', features: [] }), /边界/)
  assert.throws(() => checkSamples([null], [], []), /第 1 个样本/)
})
test('空包及重复年份项目不会覆盖原有工作区', async () => {
  await assert.rejects(unpack(new Blob([])), /不完整/)
  const file = new File(['abc'], 'a.tif')
  const project = pack({ meta: { name: '试验' }, files: [{ file, year: 2020 }, { file, year: 2020 }] })
  await assert.rejects(unpack(project), /2020 年重复/)
})

test('首末年同时缺测掩膜、变化位置与变化方向分别统计', async () => {
  const { coverState, changeAgreement } = await import('../src/land/agreement.js')
  const start = coverState([0,0,0,1,-1,1], [1,2,1,2,2,1], [0], 1)
  const end = coverState([1,1,1,1,0,1], [2,1,1,1,1,0], [0], 1)
  assert.deepEqual(changeAgreement(start, end), {valid:4, own:3, reference:3, both:2, same:1, iou:0.5})
  assert.equal(changeAgreement(start, start).iou, null)
})
