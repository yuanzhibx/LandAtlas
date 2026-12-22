import { download } from './analysis.js'
export const plain = (v) => JSON.parse(JSON.stringify(v))
export function jsonFile(value, name) {
  download(new Blob([JSON.stringify(value, null, 2)], { type: 'application/json' }), name + '.json')
}
export function sameGrid(a, b) {
  return (
    a && ['x', 'y', 'dx', 'dy', 'w', 'h', 'bands', 'epsg', 'projection'].every((key) => a[key] === b[key])
  )
}
// 项目由长度前缀、清单、各期原始文件组成。影像不转 base64，也不访问项目中的网址。
export function pack({ meta, files }) {
  const body = new TextEncoder().encode(
    JSON.stringify({
      kind: 'LandAtlas/2',
      meta,
      files: files.map(({ file, year }) => ({ year, name: file.name, size: file.size })),
    }),
  )
  const size = new Uint8Array(4)
  new DataView(size.buffer).setUint32(0, body.length, true)
  return new Blob([size, body, ...files.map((f) => f.file)], { type: 'application/octet-stream' })
}
export async function unpack(blob) {
  if (blob.size < 4) throw Error('项目文件不完整，请重新导出 .atlas。')
  const size = new DataView(await blob.slice(0, 4).arrayBuffer()).getUint32(0, true)
  if (size > 128 * 1024 * 1024 || size + 4 >= blob.size) throw Error('项目文件头无效。')
  const { kind, meta, files } = JSON.parse(await blob.slice(4, size + 4).text())
  if (kind !== 'LandAtlas/2' || typeof meta?.name !== 'string' || !meta.name.trim() || !Array.isArray(files) || files.length < 2)
    throw Error('请选择完整的 LandAtlas 项目。')
  const seen = new Set()
  for (const f of files) {
    if (!Number.isInteger(f?.year) || f.year < 1 || f.year > 9999) throw Error('项目年份无效，请核对原始文件的年份。')
    if (seen.has(f.year)) throw Error(f.year + ' 年重复，请核对项目后重新导出。')
    seen.add(f.year)
  }
  let start = size + 4
  const entries = files.map(({ name, size, year }) => {
    if (!Number.isSafeInteger(size) || size <= 0 || start + size > blob.size) throw Error('项目影像不完整。')
    const file = new File([blob.slice(start, start + size)], name, { type: 'image/tiff' })
    start += size
    return { year, file }
  })
  if (start !== blob.size) throw Error('项目文件大小不符。')
  return { meta, files: entries }
}
let db
function open() {
  return (db ??= new Promise((resolve, reject) => {
    const req = indexedDB.open('LandAtlas-2', 1)
    req.onupgradeneeded = () => req.result.createObjectStore('drafts')
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error)
  }))
}
export async function storage(slot, value) {
  const handle = await open()
  return new Promise((resolve, reject) => {
    const tx = handle.transaction('drafts', value === undefined ? 'readonly' : 'readwrite')
    const block = tx.objectStore('drafts')
    const req =
      value === undefined ? block.get(slot) : value === null ? block.delete(slot) : block.put(value, slot)
    tx.oncomplete = () => resolve(req.result)
    tx.onabort = () => reject(tx.error)
  })
}
export async function projectFiles(p) {
  if (p.files) return p.files
  if (!p.sample) throw Error('未找到原始影像。')
  const files = []
  for (const year of p.years) files.push({ year, file: await p.original(year) })
  p.files = files
  return files
}
export function downloadProject(bundle) {
  download(pack(bundle), bundle.meta.name + '.atlas')
}
