import test from 'node:test'
import assert from 'node:assert/strict'
import { fitPeriod, moveHandle } from '../src/land/period.js'

const years = [1990, 1995, 2000, 2009, 2022]
test('切换涨落势保留起止年，回到三期模式保留中间年', () => {
  for (const mode of ['transfer', 'gain', 'loss'])
    assert.deepEqual(fitPeriod(years, 1995, 2000, 2009, mode), [1995, 2009])
  assert.deepEqual(fitPeriod(years, 1995, 2000, 2009, 'pattern'), [1995, 2000, 2009])
  assert.deepEqual(fitPeriod(years, 1995, 2000, 2009, 'annual'), [2009])
})

test('从单期或相邻两期转入三期时自动补足有效年份', () => {
  assert.deepEqual(fitPeriod(years, 1995, 2000, 1990, 'pattern'), [1990, 1995, 2000])
  assert.deepEqual(fitPeriod(years, 2009, 2000, 2022, 'pattern'), [2000, 2009, 2022])
  assert.deepEqual(fitPeriod(years, 1995, 1990, 1990, 'transfer'), [1990, 1995])
  assert.deepEqual(fitPeriod(years, 1990, 2022, 2000, 'pattern'), [1990, 1995, 2000])
})

test('拖动时间轴不越过其他节点，不能超出数据年份范围', () => {
  const original = [0, 1, 4]
  assert.deepEqual(moveHandle(original, 1, 3, 5), [0, 3, 4])
  assert.deepEqual(moveHandle(original, 1, 6, 5), [0, 3, 4])
  assert.deepEqual(moveHandle(original, 2, -1, 5), [0, 1, 2])
  assert.deepEqual(moveHandle(original, 0, 3, 5), [0, 1, 4])
  assert.deepEqual(moveHandle([1], 0, -1, 5), [0])
  assert.deepEqual(moveHandle([1], 0, 8, 5), [4])
  assert.deepEqual(original, [0, 1, 4])
})
