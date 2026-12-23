// 首末期的有效像元和分区已记录在转移编码中，不再复制整组年度栅格。
export async function areaSeries(project, frame, years, progress = () => {}, cancelled = () => false) {
  if (years.length < 3) return null
  const { keys, from, to, total } = frame.result
  const counts = [from, ...years.slice(1, -1).map(() => null), to]
  let excluded,
    lastGap = 0,
    common = total
  async function count(i, pass) {
    if (cancelled()) throw Error('已取消')
    progress(years[i], pass)
    await new Promise((resolve) => setTimeout(resolve, 0))
    const data = i === 0 ? frame.a : i === years.length - 1 ? frame.b : await project.load(years[i])
    if (cancelled()) throw Error('已取消')
    if (data.length !== keys.length) throw Error('年度栅格尺寸不一致')
    const row = new Float64Array(from.length)
    for (let k = 0; k < keys.length; k++) {
      if (keys[k] < 0 || excluded?.[k]) continue
      if (data[k] < 0) {
        excluded ??= new Uint8Array(keys.length)
        excluded[k] = 1
        common--
        lastGap = i
      } else row[data[k]]++
    }
    counts[i] = row
  }
  for (let i = 1; i < years.length - 1; i++) {
    await count(i, 1)
    if (!common) throw Error('所选年份没有共同有效像元')
  }
  // 新缺测只影响已统计的年份。首末期直接复用当前帧，通常无需第二遍读取。
  if (lastGap) {
    for (let i = 0; i < lastGap; i++) await count(i, 2)
    await count(years.length - 1, 2)
  }
  return { years, counts, common }
}

export function defaultClass(classes, result) {
  const crop = classes.findIndex(
    (c, i) => /耕地|农田|cropland/i.test(c.name) && result.from[i] + result.to[i],
  )
  if (crop !== -1) return crop
  return classes.reduce(
    (best, _, i) => (result.from[i] + result.to[i] > result.from[best] + result.to[best] ? i : best),
    0,
  )
}

// 在同一研究范围内，缩短时段只可能扩大共同有效区。首末期有效总数仍与原交集相等时，像元集合必然相同。
export function subsetSeries(previous, years, total) {
  if (!previous || previous.common !== total) return null
  const start = previous.years.indexOf(years[0])
  if (start < 0 || years.some((year, i) => previous.years[start + i] !== year)) return null
  return { years, common: total, counts: previous.counts.slice(start, start + years.length) }
}
