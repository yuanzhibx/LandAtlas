// 仅在本机影像覆盖整个研究区时使用真彩色参考图。其余范围使用同年地类底图。
export function referenceFor(catalog, area, year, layer) {
  if (!catalog || !area?.coordinates) return null
  const scene = catalog.scenes[year]
  const points = area.coordinates.flat(area.type === 'Polygon' ? 1 : 2)
  const inside = ([w, s, e, n]) => points.every(([x, y]) => x >= w && x <= e && y >= s && y <= n)
  const url = (type) => '/api/reference/' + type + '/' + year + '/{z}/{x}/{y}'
  if (scene && inside(scene.bounds)) {
    const infrared = layer === 'false'
    return {
      url: url(infrared ? 'false' : 'true'),
      photo: true,
      label: '本机参考 · ' + scene.name + (infrared ? ' · 假彩色' : ' · 真彩色'),
    }
  }
  if (catalog.clcd.includes(year) && inside([114.6, 34.2, 123, 38.6]))
    return { url: url('clcd'), photo: false, label: '本机参考 · CLCD ' + year + ' 地类图' }
  return null
}

export function districtName(catalog, codes) {
  const areas = catalog.counties.filter((c) => codes.includes(c.code))
  if (!areas.length || areas.length !== new Set(codes).size) throw Error('请选择有效的山东省县区。')
  if (areas.length === 1) return areas[0].name
  if (areas.length === catalog.counties.length) return '山东省'
  if (areas.length === 16 && catalog.lubei.every((c) => codes.includes(c)) && catalog.lubei.length === 16)
    return '鲁北滨海平原（16 县区）'
  const city = areas[0].city
  const same = areas.every((c) => c.city === city)
  if (same && areas.length === catalog.counties.filter((c) => c.city === city).length) return city
  const names = areas
    .slice(0, 3)
    .map((c) => c.name)
    .join('、')
  return areas.length > 3 ? names + '等 ' + areas.length + ' 县区' : names
}
