// 研究区配置和影像仅在本机加载。离线发布版会排除此模块。
const images = import.meta.glob('./sample.local/*.tif', { query: '?url', import: 'default', eager: true })
const region = import.meta.glob('./sample.local/region.json', { eager: true, import: 'default' })
export const sampleInfo = region['./sample.local/region.json'] ?? {}
const boundaries = import.meta.glob('./sample.local/*.geojson', {
  query: '?raw',
  eager: true,
  import: 'default',
})
if (Object.keys(boundaries).length) sampleInfo.zones = JSON.parse(Object.values(boundaries)[0])
export const sampleName = sampleInfo.name || '本地样区'
const prefix = sampleInfo.product === 'CLCD' ? 'CLCD' : 'GLC_FCS30D'
export const sample = Object.fromEntries(
  Object.entries(images)
    .filter(([path]) => path.startsWith('./sample.local/' + prefix + '_') && /_\d{4}\.tif$/.test(path))
    .map(([path, url]) => [Number(path.slice(-8, -4)), url]),
)
