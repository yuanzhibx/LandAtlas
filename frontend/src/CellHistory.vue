<script setup>
import { computed } from 'vue'
import { GRADE_LABELS, YEARS, fetchHistory, formatArea } from './api'
import { useAnnualSnapshot } from './useAnnualSnapshot'

const props = defineProps({ cell: Object, year: Number, message: String, mode: String, baseline: Number, observation: Object, canManage: Boolean })
const emit = defineEmits(['example', 'clear', 'year', 'manage'])
const { snapshot: series, error, loading, reload } = useAnnualSnapshot(computed(() => props.cell), fetchHistory)
const current = computed(() => series.value?.find(item => item.year === props.year))
const previous = computed(() => series.value?.find(item => item.year === props.baseline))
const observationClass = computed(() => {
  if (!props.observation || !props.cell) return null
  const code = Number(props.observation.gradeCodes[props.cell.index])
  return props.observation.stats.find(stat => stat.code === code)?.label
})
const titles = { annual: '网格盐渍化', change: '网格等级变化', observation: '网格春季 NDVI', base: '耕地网格' }
const values = computed(() => series.value?.filter(item => item.ece != null) ?? [])
const ceiling = computed(() => {
  const peak = Math.max(1, ...values.value.map(item => item.ece))
  const step = 10 ** Math.floor(Math.log10(peak))
  return Math.ceil(peak * 1.05 / step) * step
})
const thresholds = computed(() => [2, 4, 8, 16].filter(value => value < ceiling.value))
const x = year => 28 + (year - YEARS[0]) * 245 / (YEARS.length - 1)
const y = value => 102 - value / ceiling.value * 90
const path = computed(() => {
  let penDown = false
  let result = ''
  for (const point of series.value ?? []) {
    if (point.ece == null) { penDown = false; continue }
    result += (penDown ? 'L' : 'M') + x(point.year) + ',' + y(point.ece) + ' '
    penDown = true
  }
  return result
})
function gradeLabel(point) {
  if (point.manual && point.grade === 6) return '已隐藏'
  return GRADE_LABELS[point.grade - 1] + (point.manual ? '（人工）' : '')
}
</script>

<template>
  <div class="history-body">
    <h2>{{ titles[mode] }}</h2>
    <div v-if="!cell" class="history-empty" role="status">
      <p>{{ message || '点选地图上的耕地，查看该网格在当前图层的读数。' }}</p>
      <button class="button secondary" type="button" @click="emit('example')">查看东营示例</button>
    </div>
    <template v-else>
      <p class="cell-identity">{{ cell.id }} · 网格内耕地 {{ formatArea(cell.areaHa) }} 公顷</p>
      <div v-if="mode === 'observation'" class="history-reading">
        <strong>{{ observationClass || '暂未取得观测分档' }}</strong>
        <span v-if="observation">Terra / MODIS · {{ observation.start }} 至 {{ observation.end }}</span>
      </div>
      <p v-if="mode === 'base'" class="stats-note">2021 年基准耕地网格</p>
      <p v-if="loading" class="stats-note" role="status">正在读取十年记录…</p>
      <p v-else-if="error" class="stats-note" role="status">{{ error }}
        <button class="text-button" type="button" @click="reload">重新加载</button>
      </p>
      <template v-else-if="current">
        <div v-if="mode === 'change' && previous" class="history-reading">
          <span>{{ baseline }} → {{ year }}</span>
          <b>{{ gradeLabel(previous) }} → {{ gradeLabel(current) }}</b>
          <span>{{ previous.grade === 6 || current.grade === 6 ? '无法比较' : current.grade === previous.grade ? '等级持平' : current.grade > previous.grade ? '等级上升' : '等级下降' }}</span>
        </div>
        <div v-if="mode === 'annual'" class="history-reading">
          <span>{{ year }} 年 · 产品 ECe</span>
          <div><strong>{{ current.ece?.toFixed(3) ?? '—' }}</strong> dS/m</div>
          <span>{{ gradeLabel(current) }}</span>
        </div>
        <details class="history-details" :key="cell.id + mode">
          <summary>十年盐分曲线与逐年读数</summary>
          <svg v-if="values.length" class="history-chart" viewBox="0 0 292 125" role="img"
            :aria-label="cell.id + ' 的十年 ECe 曲线，单位 dS/m，数值见逐年读数'">
            <line x1="28" x2="273" y1="102" y2="102" class="chart-grid" />
            <line x1="28" x2="273" y1="12" y2="12" class="chart-grid" />
            <text x="22" y="105" text-anchor="end">0</text>
            <text x="22" y="15" text-anchor="end">{{ ceiling }}</text>
            <g v-for="value in thresholds" :key="value">
              <line x1="28" x2="273" :y1="y(value)" :y2="y(value)" class="chart-threshold" />
              <text x="22" :y="y(value) + 3" text-anchor="end">{{ value }}</text>
            </g>
            <path :d="path" class="chart-line" />
            <circle v-for="point in values" :key="point.year" :cx="x(point.year)" :cy="y(point.ece)"
              :r="point.year === year ? 4.7 : 2.8" :class="['chart-point', { active: point.year === year }]">
              <title>{{ point.year }} 年 · {{ point.ece.toFixed(3) }} dS/m · {{ gradeLabel(point) }}</title>
            </circle>
            <text x="28" y="121">{{ YEARS[0] }}</text>
            <text x="273" y="121" text-anchor="end">{{ YEARS.at(-1) }}</text>
          </svg>
          <p class="stats-note">{{ values.length ? '曲线为约 1 千米网格的 ECe 产品估计值。' : '这个网格十年间均无可显示的 ECe 读数。' }}
            <template v-if="values.length && thresholds.length">虚线为分级阈值。</template>
            <template v-if="values.length && values.length < YEARS.length">缺测年份处断开。</template>
          </p>
          <h3>逐年读数</h3>
          <table>
            <caption class="visually-hidden">所选网格逐年原始 ECe 及有效等级</caption>
            <thead><tr><th scope="col">年份</th><th scope="col">ECe（dS/m）</th><th scope="col">等级</th></tr></thead>
            <tbody><tr v-for="point in series" :key="point.year" :class="{ 'current-year': point.year === year }">
              <th scope="row"><button class="text-button" type="button" :aria-label="'查看 ' + point.year + ' 年地图'"
                @click="emit('year', point.year)">{{ point.year }}</button></th>
              <td>{{ point.ece?.toFixed(3) ?? '—' }}</td><td>{{ gradeLabel(point) }}</td>
            </tr></tbody>
          </table>
        </details>
      </template>
      <button v-if="canManage" type="button" class="text-button" @click="emit('manage', cell.id)">维护该年记录</button>
      <button type="button" class="text-button clear-cell" @click="emit('clear')">清除选点</button>
    </template>
  </div>
</template>
