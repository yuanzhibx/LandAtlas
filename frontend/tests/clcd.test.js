import test from 'node:test'
import assert from 'node:assert/strict'
import { checkClcdGrid } from '../src/land/clcd.js'

const grid = { x: 150, y: 300, w: 7350, h: 6813, dx: 30, dy: -30, area: 0.09 }
const image = {
  getGeoKeys: () => ({
    GeographicTypeGeoKey: 4326,
    ProjCoordTransGeoKey: 11,
    ProjLinearUnitsGeoKey: 9001,
    ProjStdParallel1GeoKey: 25,
    ProjStdParallel2GeoKey: 47,
    ProjNatOriginLongGeoKey: 105,
    ProjNatOriginLatGeoKey: 0,
    ProjFalseEastingGeoKey: 0,
    ProjFalseNorthingGeoKey: 0,
  }),
  getOrigin: () => [150, 300],
  getResolution: () => [30, -30],
  getFileDirectory: () => ({ getValue: () => undefined }),
  getWidth: () => grid.w,
  getHeight: () => grid.h,
  getSamplesPerPixel: () => 1,
  getBitsPerSample: () => 8,
  getSampleFormat: () => 1,
  getGDALNoData: () => 0,
}

test('CLCD 接受超过五千万像元的原生网格，拒绝超限尺寸', () => {
  assert.doesNotThrow(() => checkClcdGrid(image, grid))
  assert.throws(() => checkClcdGrid({ ...image, getWidth: () => 10000 }, { ...grid, w: 10000 }))
})

test('CLCD 拦截原点、投影、分辨率、波段及无数据编码不匹配的文件', () => {
  for (const diff of [
    { getOrigin: () => [180, 300] },
    { getGeoKeys: () => ({ ...image.getGeoKeys(), ProjNatOriginLongGeoKey: 100 }) },
    { getResolution: () => [60, -60] },
    { getSamplesPerPixel: () => 2 },
    { getSampleFormat: () => 2 },
    { getGDALNoData: () => 255 },
  ])
    assert.throws(() => checkClcdGrid({ ...image, ...diff }, grid))
})
