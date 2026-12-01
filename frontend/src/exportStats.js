// 每一行都带统计口径，便于将多次导出的结果合并使用。
export function exportStats(summary, { year, baseline, layer, scope, bounds, filter }) {
  const rows = [['年份', '基准年', '图层', '统计范围', '视野边界（西 南 东 北，WGS84）', '变化筛选', '分母口径', '总面积（公顷）', '类别', '面积（公顷）', '占比（%）']]
  for (const stat of summary.stats) {
    rows.push([year, baseline, layer, scope, bounds?.join(' '), filter, '2021 年基准耕地，含缺测耕地',
      summary.totalAreaHa, stat.label, stat.areaHa, summary.totalAreaHa ? stat.areaHa / summary.totalAreaHa * 100 : ''])
  }
  const csv = rows.map(row => row.map(cell => '"' + String(cell ?? '').replaceAll('"', '""') + '"').join(',')).join('\r\n')
  const url = URL.createObjectURL(new Blob(['\uFEFF', csv], { type: 'text/csv;charset=utf-8' }))
  const link = document.createElement('a')
  link.href = url
  link.download = [scope, layer, baseline, year].filter(Boolean).join('-') + '.csv'
  link.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}
