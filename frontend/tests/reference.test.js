import test from 'node:test'
import assert from 'node:assert/strict'
import { localDistrict, districtName, selectedRegion, referenceFor } from '../src/land/cloud/reference.js'
import { initial, formula } from '../src/land/cloud/flow.js'

const catalog = {
  clcd: [2020, 2021, 2022],
  scenes: { 2020: { name: 'Landsat 8', bounds: [117.74, 37.95, 117.84, 38.04] } },
  overviews: {
    2020: { name: 'Landsat 8 · 2020', bounds: [114, 34, 124, 39] },
    2021: { name: 'Landsat 8 · 2021', bounds: [114, 34, 124, 39] },
  },
  counties: [
    { code: 'a', name: '无棣县', city: '滨州市', province: '山东省' },
    { code: 'b', name: '沾化区', city: '滨州市', province: '山东省' },
    { code: 'c', name: '河口区', city: '东营市', province: '山东省' },
  ],
}
const area = { type: 'Polygon', coordinates: [[[117.76,38],[117.78,38],[117.78,37.98],[117.76,38]]] }

test('不预置示例地块，单景仅在整区覆盖时使用，其他地区自动切换到同年卫星概览', () => {
  assert.equal(initial().area, null)
  assert.match(referenceFor(catalog, area, 2020, 'false').url, /false\/2020/)
  assert.match(referenceFor(catalog, area, 2020, 'true').url, /true\/2020/)
  const multi = { type: 'MultiPolygon', coordinates: [area.coordinates, [[[118,38],[119,38],[119,37],[118,38]]]] }
  assert.match(referenceFor(catalog, multi, 2020, 'true').url, /rgb\/2020/)
  assert.match(referenceFor(catalog, multi, 2020, 'false').url, /nir\/2020/)
  assert.match(referenceFor(catalog, area, 2021, 'true').label, /Landsat 8 · 2021/)
})

test('不借用 CLCD、其他年份或区外数据填充影像', () => {
  assert.equal(referenceFor(null, area, 2020, 'true'), null)
  assert.equal(referenceFor(catalog, area, 2022, 'true'), null)
  assert.equal(referenceFor({ ...catalog, overviews: {} }, area, 2021, 'true'), null)
  const outside = { type: 'Polygon', coordinates: [[[113,38],[118,38],[119,37],[113,38]]] }
  assert.equal(referenceFor(catalog, outside, 2020, 'true'), null)
})

test('地区名称和回显区分单县、全市、跨市组合和全省', () => {
  assert.equal(districtName(catalog, ['a']), '无棣县')
  assert.equal(districtName(catalog, ['b','a']), '滨州市')
  assert.equal(districtName(catalog, ['c','a']), '无棣县、河口区')
  assert.equal(districtName(catalog, ['c','b','a']), '山东省')
  assert.equal(selectedRegion(catalog.counties, ['a','c']).county, 'combination')
  assert.equal(selectedRegion(catalog.counties, ['a']).city, '滨州市')
  assert.equal(selectedRegion(catalog.counties, []), null)
  assert.throws(() => districtName(catalog, ['x']))
  assert.throws(() => districtName(catalog, ['a','a']))
})

test('数学公式分子按实际指数定义排序', () => {
  assert.deepEqual(formula.NDVI.slice(1), ['NIR', 'Red'])
  assert.deepEqual(formula.NDWI.slice(1), ['Green', 'NIR'])
  assert.deepEqual(formula.NDBI.slice(1), ['SWIR1', 'NIR'])
})

test('莱芜区和钢城区分别使用本机影像，其他区县、多选和自绘维持 GEE 流程', () => {
  assert.equal(localDistrict(['370117']), 'gangcheng')
  assert.equal(localDistrict(['370116']), 'laiwu')
  for (const other of [undefined, null, [], ['371623'], ['370117','370116'], ['370116','370117'], ['370117','370117']])
    assert.equal(localDistrict(other), '')
})
