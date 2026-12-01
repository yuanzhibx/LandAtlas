<script setup>
import { computed, ref } from 'vue'
import { YEARS, fetchYear, formatArea, GRADE_LABELS } from './api'
import { cityStats } from './viewportStats'
import { useAnnualSnapshot } from './useAnnualSnapshot'

const props = defineProps({ weights: Object, cityName: String })
const grade = ref(1)
const { snapshot, loading, error, reload } = useAnnualSnapshot(computed(() => props.weights), async (weights, signal) => {
  const series = []
  for (const year of YEARS) {
    const data = await fetchYear(year, signal)
    if (data.year !== year || data.gridKey !== weights.gridKey) throw new Error('年度数据与地市网格不匹配。')
    const summary = cityStats(data, weights)
    series.push({ year, ...summary })
  }
  return series
})
const points = computed(() => (snapshot.value ?? []).map(row => {
  const stat = row.stats[grade.value - 1]
  return { year: row.year, area: stat.areaHa, percent: stat.areaHa / row.totalAreaHa * 100 }
}))
const ceiling = computed(() => Math.min(100, Math.max(1, Math.ceil(Math.max(0, ...points.value.map(p => p.percent)) / 5) * 5)))
const x = i => 35 + i * 230 / 9
const y = percent => 100 - 87 * percent / ceiling.value
</script>
<template>
  <div class="history-body">
    <h2>{{ cityName }}盐渍化十年趋势</h2>
    <label>盐渍化等级 <select v-model.number="grade">
      <option v-for="(name, i) in GRADE_LABELS" :key="name" :value="i + 1">{{ name }}</option>
    </select></label>
    <p v-if="loading" role="status">正在汇总十年记录…</p>
    <p v-if="error" role="status">{{ error }} <button class="text-button" @click="reload">重试</button></p>
    <template v-if="snapshot">
      <svg class="history-chart" viewBox="0 0 280 123" role="img" :aria-label="cityName + GRADE_LABELS[grade - 1] + '面积占比趋势，详见逐年统计'">
        <path d="M35 13V100H265" class="chart-grid" fill="none"/>
        <text x="30" y="17" text-anchor="end">{{ ceiling }}%</text><text x="30" y="103" text-anchor="end">0%</text>
        <polyline :points="points.map((p, i) => x(i) + ',' + y(p.percent)).join(' ')" class="chart-line" />
        <circle v-for="(p, i) in points" :key="p.year" :cx="x(i)" :cy="y(p.percent)" r="3" class="chart-point"><title>{{ p.year }} · {{ p.percent.toFixed(2) }}%</title></circle>
        <text x="35" y="119">2015</text><text x="265" y="119" text-anchor="end">2024</text>
      </svg>
      <p class="stats-note">各年占比均以该市 2021 年基准耕地总面积为分母，包含缺测耕地。</p>
      <details class="history-details"><summary>逐年统计</summary>
        <table><thead><tr><th>年份</th><th>面积（公顷）</th><th>占比</th></tr></thead>
          <tbody><tr v-for="p in points" :key="p.year"><th>{{ p.year }}</th><td>{{ formatArea(p.area) }}</td><td>{{ p.percent.toFixed(2) }}%</td></tr></tbody>
        </table>
      </details>
    </template>
  </div>
</template>
