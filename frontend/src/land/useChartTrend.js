import { computed, ref, shallowRef, watch } from 'vue'
import { areaSeries, defaultClass, subsetSeries } from './chartTrend.js'

export function useChartTrend(project, frame, first, last, chartPage, chartReady, zone, zones) {
  const selected = ref([]),
    ranking = ref(false),
    progress = ref(''),
    issue = ref('')
  const series = shallowRef(null)
  const years = computed(() => project.value?.years.filter((y) => y >= first.value && y <= last.value) || [])
  const multiple = computed(() => years.value.length >= 3)
  const trend = computed(() => multiple.value && !ranking.value)
  const options = computed(() => ({
    series: series.value,
    selected: selected.value,
    trend: trend.value,
    progress: progress.value,
  }))
  let previous
  watch([project, zone, zones], () => {
    previous = null
  })
  watch(project, () => {
    ranking.value = false
    selected.value = []
  })
  watch(multiple, () => {
    ranking.value = false
  })
  watch(frame, (f) => {
    series.value = null
    issue.value = ''
    if (f && !selected.value.length) selected.value = [defaultClass(project.value.classes, f.result)]
  })
  // 同一个分区与时段内，切换地类、单位、图表或导出时共用统计结果。
  let pending
  async function prepare(cancelled = () => false, report = () => {}) {
    if (!multiple.value || series.value) return series.value
    if (pending?.frame === frame.value) return pending.task
    const target = frame.value
    const cached = subsetSeries(previous, years.value, target.result.total)
    if (cached) {
      series.value = cached
      return cached
    }
    const task = areaSeries(
      project.value,
      target,
      years.value,
      (year, pass) => {
        const label = (pass === 1 ? '统计' : '复核') + ' ' + year + ' 年面积…'
        if (frame.value === target) progress.value = label
        report(label)
      },
      () => cancelled() || target !== frame.value || !chartReady.value,
    )
    pending = { frame: target, task }
    try {
      const value = await task
      if (frame.value === target && chartReady.value) {
        series.value = value
        previous = value
      }
      return value
    } finally {
      if (pending?.task === task) {
        pending = null
        progress.value = ''
      }
    }
  }
  watch([chartReady, chartPage, frame, trend], async ([ready, open, target, show]) => {
    if (!ready || !open || !show || series.value) return
    issue.value = ''
    try {
      await prepare()
    } catch (e) {
      if (target === frame.value && chartReady.value && e.message !== '已取消') {
        issue.value = e.message
        ranking.value = true
      }
    }
  })
  return { selected, ranking, multiple, trend, options, prepare, issue }
}
