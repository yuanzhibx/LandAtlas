// 示例配置和影像仅供本地使用，公开离线版不会加载此模块。
const images = import.meta.glob('./sample.local/GLC_FCS30D_*.tif', {
  query: '?url',
  import: 'default',
  eager: true,
})
const region = import.meta.glob('./sample.local/region.json', { eager: true, import: 'default' })
export const sampleName = region['./sample.local/region.json']?.name || '本地样区'
export const sample = Object.fromEntries(
  Object.entries(images)
    .filter(([path]) => /_\d{4}\.tif$/.test(path))
    .map(([path, url]) => [Number(path.slice(-8, -4)), url]),
)
