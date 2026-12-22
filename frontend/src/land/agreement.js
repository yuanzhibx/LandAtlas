import { assessment } from './training.js'

// 软件中的分类像元存的是从 0 开始的字典下标。CLCD 存的是 1 至 9 的原始编码，0 代表缺测。
// 不按数字直接对齐两套图例。用户明确指定一个目标类以及项目内与它对应的一组类别。
export function agreement(data, reference, classCount, selected, target, mask = null, zone = 0) {
  if (!data?.length || data.length !== reference?.length || (zone && mask?.length !== data.length))
    throw Error('参考图、分区与项目网格大小不符，请重新选择研究区。')
  const ids = new Set(selected)
  if (!ids.size || ids.size === classCount || [...ids].some(i => !Number.isInteger(i) || i < 0 || i >= classCount))
    throw Error('请选择与目标地类对应的项目类别，并保留至少一个其他类别。')
  if (!Number.isInteger(target) || target < 1 || target > 9) throw Error('请选择有效的 CLCD 地类。')
  const matrix = [[0, 0], [0, 0]]
  let valid = 0
  for (let k = 0; k < data.length; k++) {
    if (zone && mask[k] !== zone) continue
    const a = data[k], b = reference[k]
    if (a === -1) continue
    if (!Number.isInteger(a) || a < 0 || a >= classCount) throw Error('项目含未定义的地类，先检查分类字典。')
    valid++
    if (b === 0) continue
    if (!Number.isInteger(b) || b < 1 || b > 9) throw Error('CLCD 参考图含异常编码，请检查原始文件。')
    matrix[b === target ? 0 : 1][ids.has(a) ? 0 : 1]++
  }
  const result = assessment(matrix)
  if (!result.n) throw Error('所选范围没有共同有效像元，请核对年份、投影、分区和缺测值。')
  // 目标类很少时，非目标像元会抬高总一致率。并列展示交并比，双方都无目标时不赋满分。
  const union = result.n - matrix[1][1]
  return { ...result, valid, iou: union ? matrix[0][0] / union : null }
}

export function comparisonGrid({ epsg, w, h, x, y, dx, dy }) {
  if (!Number.isInteger(epsg)) throw Error('缺少可识别的 EPSG 投影，请导入带投影的分类图。')
  return { epsg, w, h, x, y, dx, dy }
}

// 仅为首末两期保留状态，0 表示任一图缺测，其余值记录项目和 CLCD 是否属于目标类。
// 两年都被判为发生变化仍可能方向相反，单独计数，避免将新增与流失误报为一致。
export function coverState(data, reference, selected, target, mask, zone) {
  const ids = new Set(selected)
  const state = new Uint8Array(data.length)
  for (let k = 0; k < data.length; k++) {
    if ((zone && mask[k] !== zone) || data[k] < 0 || !reference[k]) continue
    state[k] = 1 + Number(ids.has(data[k])) * 2 + Number(reference[k] === target)
  }
  return state
}

export function changeAgreement(start, end) {
  if (start.length !== end.length) throw Error('首末期网格不一致，请先对齐。')
  let valid = 0, own = 0, reference = 0, both = 0, same = 0
  for (let k = 0; k < start.length; k++) {
    if (!start[k] || !end[k]) continue
    valid++
    const a = start[k] - 1, b = end[k] - 1
    const diff = a ^ b
    if (diff & 2) own++
    if (diff & 1) reference++
    if (diff === 3) {
      both++
      if (a === 0 || a === 3) same++
    }
  }
  const union = own + reference - both
  return { valid, own, reference, both, same, iou: union ? both / union : null }
}
