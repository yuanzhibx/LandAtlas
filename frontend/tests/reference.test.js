import test from 'node:test'
import assert from 'node:assert/strict'
import { districtName, referenceFor } from '../src/land/cloud/reference.js'
import { initial } from '../src/land/cloud/flow.js'

const catalog = {
  clcd: [2020, 2021],
  scenes: { 2020: { name: 'Landsat 8', bounds: [117.74, 37.95, 117.84, 38.04] } },
  counties: [
    { code: 'a', name: '无棣县', city: '滨州市' },
    { code: 'b', name: '沾化区', city: '滨州市' },
    { code: 'c', name: '河口区', city: '东营市' },
  ],
  lubei: [],
}

test('参考图核对年份、波段和完整范围，缺数据不借用其他年份', () => {
  const { area } = initial()
  assert.equal(referenceFor(null, area, 2020, 'true'), null)
  assert.equal(referenceFor(catalog, area, 2025, 'true'), null)
  assert.match(referenceFor(catalog, area, 2020, 'false').url, /false\/2020/)
  assert.match(referenceFor(catalog, area, 2021, 'true').url, /clcd\/2021/)
  const multi = { type: 'MultiPolygon', coordinates: [area.coordinates, [[[118,38],[119,38],[119,37],[118,38]]]] }
  assert.equal(referenceFor(catalog, multi, 2020, 'true').photo, false)
})

test('地区名称区分单县、全市、跨市组合和全省', () => {
  assert.equal(districtName(catalog, ['a']), '无棣县')
  assert.equal(districtName(catalog, ['b','a']), '滨州市')
  assert.equal(districtName(catalog, ['c','a']), '无棣县、河口区')
  assert.equal(districtName(catalog, ['c','b','a']), '山东省')
  assert.throws(() => districtName(catalog, ['x']))
})
