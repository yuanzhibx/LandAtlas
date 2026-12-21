// 只采用独立且唯一的年份，避免把编号、长日期或时间段误认作单期年份。
export function fileYear(name) {
  const years = name.match(/(?<!\d)(?:19|20)\d{2}(?!\d)/g) || []
  return years.length === 1 ? Number(years[0]) : ''
}

export function yearIssues(rows) {
  const counts = new Map()
  for (const { year } of rows) counts.set(year, (counts.get(year) || 0) + 1)
  return rows.map(({ year }) => {
    if (!Number.isInteger(year) || year < 1 || year > 9999) return '请手动填写 1 至 9999 的整数年份。'
    return counts.get(year) > 1 ? year + ' 年重复，请核对文件和年份。' : ''
  })
}

// 先读文件头，避免空文件和改名文本进入解码器。兼容两种字节序及 BigTIFF。
export async function fileIssue(file) {
  if (!/\.tiff?$/i.test(file.name)) return '文件格式不支持，请选择 .tif 或 .tiff 格式的 GeoTIFF。'
  if (!file.size) return '文件为空（0 字节），请重新下载或导出影像。'
  try {
    const [a,b,c,d] = new Uint8Array(await file.slice(0,4).arrayBuffer())
    const tag = a === b && a === 73 && d === 0 ? c : a === b && a === 77 && c === 0 ? d : 0
    if (tag !== 42 && tag !== 43) return '无法识别 TIFF 文件头，请检查文件内容并重新导出 GeoTIFF。'
    if (file.size < (tag === 42 ? 8 : 16)) return '文件头不完整，请重新下载影像。'
    return ''
  } catch {
    return '无法读取文件，请确认已下载到本机并重新选择。'
  }
}

export function rasterError(file, year, e) {
  const reason = /[\u4e00-\u9fff]/.test(e?.message)
    ? e.message
    : '无法解析影像，请检查文件是否完整、是否包含地理参考，或重新导出 GeoTIFF。'
  return Error(year + ' 年 · ' + file.name + '　' + reason)
}
