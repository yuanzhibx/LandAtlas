import test from 'node:test'
import assert from 'node:assert/strict'
import { analyze, classifyGrid, percent } from '../src/land/analysis.js'
import { paint, rgba, renderWindow } from '../src/land/colors.js'

const classes = [
  { code: 0, name: '林地', values: [0] },
  { code: 101, name: '耕地', values: [11, 12] },
  { code: 200, name: '建设用地', values: [20] },
]
test('原始零值、多位编码、合并和缺测可区分', () => {
  assert.deepEqual([...classifyGrid([0, 11, 12, 20, NaN], classes)], [0, 1, 1, 2, -1])
  assert.throws(() => classifyGrid([8], classes), /未映射/)
})

test('变化面积、保持和缺测守恒，转移方向不混淆', () => {
  const result = analyze([0, 1, 1, 0, -1, -1], [1, 1, 0, -1, 0, -1], null, classes)
  assert.equal(result.total, 3)
  assert.equal(result.missing, 2)
  assert.equal(result.changed, 2)
  assert.equal(result.cells.get(1), 1)
  assert.equal(result.cells.get(3), 1)
  assert.equal(result.summary[1].keep, 1)
  for (const field of ['loss', 'gain'])
    assert.equal(
      result.summary.reduce((s, c) => s + c[field], 0),
      2,
    )
  assert.equal(percent(1, result.from[1]), '50.00%')
  assert.equal(percent(0, result.from[2]), '—')
})
test('三期保持、前期、后期、反复、持续变化及中间缺测', () => {
  const b = [0, 1, 1, 0, 2, 0]
  const r = analyze([0, 0, 0, 0, 0, 0], b, [0, 1, 0, 1, 1, -1], classes)
  assert.deepEqual([...r.types], [0, 1, 2, 3, 4, -1])
  assert.deepEqual(r.modes, [1, 1, 1, 1, 1])
  const map = paint(r, b, 'pattern', [{ key: 0, color: '#d7dfdb' }], 0, 3, -1)
  assert.notEqual(map[0], map[1])
  assert.equal(map[1], rgba('#d7dfdb'))
  assert.equal(map[5], 0)
})

test('同一变化像元按末期地类显示涨势，按初期地类显示落势', () => {
  const first = [0, 0, 1, 2, -1]
  const last = [1, 2, 1, 0, 2]
  const entries = classes.map((c, key) => ({ ...c, color: ['#287657', '#eac65b', '#d96a4c'][key] }))
  const r = analyze(first, last, null, entries)
  const colors = entries.map((c) => rgba(c.color))
  const keep = rgba('#d7dfdb')
  const draw = (mode, focus = null) => [...paint(r, last, mode, r.summary, focus, 3, -1)]
  assert.deepEqual(
    r.summary.map((c) => c.gain),
    [1, 1, 1],
  )
  assert.deepEqual(
    r.summary.map((c) => c.loss),
    [2, 0, 1],
  )
  assert.deepEqual(draw('gain'), [colors[1], colors[2], keep, colors[0], 0])
  assert.deepEqual(draw('loss'), [colors[0], colors[0], keep, colors[2], 0])
  assert.deepEqual(draw('gain', 0), [keep, keep, keep, colors[0], 0])
  assert.deepEqual(draw('loss', 0), [colors[0], colors[0], keep, keep, 0])
})

test('窗口渲染与完整网格逐像元一致，缩放和平移不会改变统计', () => {
  const a = [0, 0, 1, 1, 2, -1],
    b = [1, 0, 2, 1, 0, 2],
    m = [1, 2, 1, 1, 0, 1]
  const grid = { w: 3, h: 2 }
  const r = analyze(a, b, m, classes)
  const entries = Array.from({ length: 9 }, (_, key) => ({ key, color: '#123456' }))
  for (const mode of ['annual', 'transfer', 'gain', 'loss', 'pattern']) {
    for (const focus of [null, 0, 1]) {
      const args = [r, b, mode, entries, focus, 3, mode === 'pattern' ? 1 : -1]
      const all = paint(...args),
        windowed = paint(...args, true)
      assert.deepEqual(renderWindow(windowed, grid, 3, 2, 0, 0, 3, 2), all)
      assert.deepEqual([...renderWindow(windowed, grid, 4, 1, 1, 0, 2, 1)], [all[1], all[1], all[2], all[2]])
      assert.deepEqual([...renderWindow(windowed, grid, 2, 1, -1, 1, 2, 1)], [0, all[3]])
    }
  }
  assert.equal(r.total, 5)
  assert.equal(r.changed, 3)
})
test('配对编码不会因小整数节省内存而溢出', () => {
  for (const n of [9, 11, 12, 181, 182, 256, 257]) {
    const dict = Array.from({ length: n }, (_, code) => ({ code, name: String(code) }))
    const r = analyze([n - 1, 0, -1], [n - 1, n - 1, 0], null, dict)
    assert.deepEqual([...r.keys], [n * n - 1, n - 1, -1])
    assert.equal(r.cells.get(n * n - 1), 1)
  }
})
