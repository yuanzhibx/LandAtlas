// 只有单独选中的县区才能匹配已准备的影像。多选仍为完整的云端研究区。
export const classrooms = {
  gangcheng: { code: '370117', name: '钢城区', archive: 'gee-steel-archive' },
  laiwu: { code: '370116', name: '莱芜区', archive: 'gee-laiwu-archive' },
}
export function localDistrict(codes) {
  if (!Array.isArray(codes) || codes.length !== 1) return ''
  return Object.keys(classrooms).find(key => classrooms[key].code === codes[0]) || ''
}

// 预览只允许来自实测多波段影像。年份或覆盖范围不符时交给 GEE，绝不回退到地类图。
export function referenceFor(catalog, area, year, layer) {
  if (!catalog || !year) return null
  const points = area?.coordinates?.flat(area.type === 'Polygon' ? 1 : 2)
  const inside = ([w, s, e, n]) => points?.length && points.every(([x, y]) => x >= w && x <= e && y >= s && y <= n)
  const scene = catalog.scenes?.[year]
  const overview = catalog.overviews?.[year]
  const detail = scene && inside(scene.bounds)
  const image = detail ? scene : overview
  if (!image || (area && !inside(image.bounds))) return null
  const infrared = layer === 'false'
  const type = detail ? (infrared ? 'false' : 'true') : (infrared ? 'nir' : 'rgb')
  return {
    url: '/api/reference/' + type + '/' + year + '/{z}/{x}/{y}',
    maxZoom: detail ? 13 : 9,
    label: image.name + (detail ? ' · 单景' : ' · 概览') + (infrared ? ' · 假彩色' : ' · 真彩色'),
  }
}

// 三级选择和保存的草稿共用同一套判定，避免把跨市组合误显示为整市或全省。
export function selectedRegion(counties, codes = []) {
  const keys = new Set(codes)
  const areas = counties.filter((c) => keys.has(c.code))
  if (!areas.length || areas.length !== codes.length) return null
  const first = areas[0]
  const province = first.province || '山东省'
  const same = areas.every((c) => c.city === first.city)
  const city = same ? first.city : ''
  if (areas.length === counties.length) return { province, city: '', county: '', name: province }
  if (areas.length === 1) return { province, city, county: first.code, name: first.name }
  if (same && areas.length === counties.filter((c) => c.city === city).length)
    return { province, city, county: '', name: city }
  const names = areas.slice(0, 3).map((c) => c.name).join('、')
  const name = areas.length > 3 ? names + '等 ' + areas.length + ' 县区' : names
  return { province, city, county: 'combination', name }
}

export function districtName(catalog, codes) {
  const selection = selectedRegion(catalog.counties, codes)
  if (!selection) throw Error('请选择有效的山东省县区。')
  return selection.name
}
