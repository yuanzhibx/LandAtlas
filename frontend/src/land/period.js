// 尽量保留当前选择，只在缺少可用时点时向相邻年份扩展。
export function fitPeriod(dates, first, middle, last, mode) {
  const length = mode === 'annual' ? 1 : mode === 'pattern' ? 3 : 2
  if (length === 1) return [last]
  let end = dates.indexOf(last)
  let begin = dates.indexOf(first)
  if (end - begin < length - 1) {
    end = Math.max(length - 1, end)
    begin = end - length + 1
  }
  if (length === 2) return [dates[begin], dates[end]]
  const mid = dates.indexOf(middle)
  return [dates[begin], mid > begin && mid < end ? middle : dates[Math.floor((begin + end) / 2)], dates[end]]
}

export function moveHandle(indices, handle, target, size) {
  const lo = handle === 0 ? 0 : indices[handle - 1] + 1
  const hi = handle === indices.length - 1 ? size - 1 : indices[handle + 1] - 1
  return indices.map((index, i) => (i === handle ? Math.max(lo, Math.min(hi, target)) : index))
}
