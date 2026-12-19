import { geoTiff } from './output.js'
// 公开页面使用程序生成的教学网格，避免在发布产物中放入真实研究区和个人标注。
export function example() {
  const grid = { x: 500000, y: 4100000, dx: 30, dy: -30, w: 420, h: 288, bands: 1, epsg: 32650, area: 0.09 }
  const classes = ['耕地', '林地', '草地', '水体', '不透水面', '湿地'].map((name, i) => ({
    name,
    code: i + 1,
    values: [i + 1],
    color: ['#e6b853', '#337958', '#98bd66', '#308aba', '#c46949', '#45b8a9'][i],
  }))
  const years = [2000, 2005, 2010, 2015, 2020, 2025],
    frames = new Map()
  for (const [t, year] of years.entries()) {
    const data = new Int32Array(grid.w * grid.h).fill(-1)
    for (let k = 0; k < data.length; k++) {
      const x = k % grid.w,
        y = Math.floor(k / grid.w)
      if (
        ((x - 210) / 198) ** 2 + ((y - 144) / 128) ** 2 >
        1 + 0.05 * Math.sin(x / 18) + 0.06 * Math.cos((x + y) / 17)
      )
        continue
      const r = y - 123 - 39 * Math.sin((x + 27) / 56) - 12 * Math.cos(x / 24) - 2 * t
      const block = (Math.floor(x / 15) * 91 + Math.floor(y / 10) * 37) % 23
      const u = Math.hypot(x - 240, y - 75)
      data[k] =
        Math.abs(r) < 6 || Math.hypot(x - 90, y - 164) < 22 + t
          ? 3
          : Math.abs(r) < 10 + 4 * Math.sin(x / 15 + t)
            ? 5
            : u < 20 + t * 6 || ((x + 2 * y) % 117 < 2 && t > 2) || Math.hypot(x - 106, y - 86) < 7 + 3 * t
              ? 4
              : y > 215 + 22 * Math.sin(x / 39) - t * 2 || x > 342 + 8 * Math.sin(y / 8) || block === 4
                ? 1
                : block === 0 || block === 3 || (block === 6 && t === 3)
                  ? 2
                  : 0
    }
    frames.set(year, data)
  }
  const doc = {
    type: 'FeatureCollection',
    features: ['西部', '中部', '东部'].map((name, i) => {
      const a = grid.x + 4200 * i,
        b = a + 4200,
        y = grid.y,
        l = y + grid.h * grid.dy
      return {
        type: 'Feature',
        properties: { name },
        geometry: {
          type: 'Polygon',
          coordinates: [
            [
              [a, y],
              [b, y],
              [b, l],
              [a, l],
              [a, y],
            ],
          ],
        },
      }
    }),
  }
  const name = '河湾平原 · 模拟示例',
    source = '合成教学数据，非真实地理观测'
  const files = years.map((year) => ({
    year,
    file: new File(
      [geoTiff(grid, (k) => (frames.get(year)[k] < 0 ? null : frames.get(year)[k] + 1))],
      '示例_' + year + '.tif',
      { type: 'image/tiff' },
    ),
  }))
  return {
    name,
    classes,
    grid,
    years,
    files,
    source,
    load: (y) => frames.get(y),
    example: true,
    meta: {
      name,
      source,
      classes: classes.map((c) => ({ ...c, mapping: String(c.code) })),
      complete: true,
      samples: [],
      settings: {
        doc,
        geographic: false,
        zoneName: '教学分区',
        unit: '公顷',
        styles: {},
        order: {},
        print: { width: 3000, height: 2450, dpi: 300 },
      },
    },
  }
}
