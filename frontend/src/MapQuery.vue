<script setup>
import LoadingState from './components/beautiful-ui/LoadingState.vue'
import { computed, onMounted, onUnmounted, ref, shallowRef, nextTick, watch } from 'vue'
import { loadCropland, visibleStats, cellById, croplandCell, cityStats, filterTransition } from './viewportStats'
import { YEARS, formatArea, fetchChange, publicAtlas, GRADE_LABELS, spatialJson } from './api'
import { useAnnualSnapshot } from './useAnnualSnapshot'
import ParcelMap from './ParcelMap.vue'
import CityTrend from './CityTrend.vue'
import { exportStats } from './exportStats'
import CellHistory from './CellHistory.vue'
import region from './assets/shandong-grid.json'

const year = defineModel('year', { type: Number, required: true })
const props = defineProps({ unit: String })
const emit = defineEmits(['manage'])
const opacity = ref(72)
const mode = ref('annual')
const layerNames = { annual: '盐渍化等级', change: '盐渍化等级变化', observation: '春季 NDVI', base: '地表底图' }
const baseLegend = [
  { label: '水域', color: '#a3cbdf' }, { label: '耕地', color: '#efebcf' }, { label: '建成区', color: '#cbb9a9' }
]
const showSalinity = computed(() => mode.value !== 'base')
const isObservation = computed(() => mode.value === 'observation')
const isComparison = computed(() => mode.value === 'change')
const baselineYear = ref(YEARS.find(option => option !== year.value))
const sameYear = computed(() => year.value === baselineYear.value)
const pair = ref(0)
const grades = GRADE_LABELS.slice(0, 5)
const pairLabel = computed(() => pair.value ? grades[Math.floor((pair.value - 1) / 5)] + ' → ' + grades[(pair.value - 1) % 5] : '')
const annualYear = computed(() => isComparison.value || isObservation.value ? null : year.value)
const comparisonYears = computed(() => isComparison.value ? { baseline: baselineYear.value, year: year.value } : null)
const annual = useAnnualSnapshot(annualYear)
const comparison = useAnnualSnapshot(comparisonYears, fetchChange)
const observation = useAnnualSnapshot(computed(() => isObservation.value ? year.value : null), async (requested, signal) => {
  const res = await fetch(import.meta.env.BASE_URL + 'observations/' + requested + '.json', { signal })
  if (!res.ok) throw new Error('无法加载该年的卫星观测。')
  const result = await res.json()
  if (result.year !== requested) throw new Error('观测年份不匹配。')
  return result
})
const active = computed(() => isComparison.value ? comparison : isObservation.value ? observation : annual)
const raw = computed(() => active.value.snapshot.value)
const badGrid = computed(() => raw.value && (raw.value.gridKey !== region.gridKey
  || raw.value.gradeCodes?.length !== region.rows * region.columns))
const filtering = computed(() => isComparison.value && pair.value > 0)
const viewport = shallowRef(null)
const grid = shallowRef(null)
const gridError = ref('')
async function readGrid() {
  gridError.value = ''
  try {
    const crop = await loadCropland()
    if (crop.gridKey !== region.gridKey || crop.columns !== region.columns || crop.rows !== region.rows) {
      throw new Error('耕地网格版本不一致。')
    }
    grid.value = crop
  } catch { gridError.value = '耕地面积数据加载失败，请重试。' }
}
watch([viewport, filtering], ([bounds, filter]) => { if ((bounds || filter) && !grid.value) readGrid() })
const badPair = computed(() => filtering.value && raw.value && grid.value
  && (raw.value.gridKey !== grid.value.gridKey || raw.value.transitionCodes?.length !== grid.value.areas.length
    || raw.value.gradeCodes.length !== grid.value.areas.length))
const displayed = computed(() => {
  if (badGrid.value) return null
  if (!filtering.value) return raw.value
  if (!raw.value || !grid.value || badPair.value) return null
  return filterTransition(raw.value, pair.value, grid.value, pairLabel.value)
})
const mapError = computed(() => active.value.error.value || (badGrid.value && '专题数据与山东网格不匹配。') || (filtering.value && gridError.value)
  || (badPair.value && '两年等级组合与耕地网格不匹配，请重新加载。'))
const mapLoading = computed(() => active.value.loading.value || (filtering.value && !grid.value && !gridError.value))
function retry() { active.value.reload(); if (!grid.value) readGrid() }

const cityCode = ref('')
const boundaries = useAnnualSnapshot(computed(() => 'cities.geojson'), spatialJson)
const cities = computed(() => boundaries.snapshot.value?.features ?? [])
const city = computed(() => cities.value.find(f => f.properties.code === cityCode.value))
const cityWeights = useAnnualSnapshot(computed(() => cityCode.value || null), async (code, signal) => {
  const data = await spatialJson('cities/' + code + '.json', signal)
  if (data.gridKey !== region.gridKey || data.cityCode !== code || data.indices.length !== data.areaUnits.length) {
    throw new Error('地市面积与地图网格不匹配。')
  }
  return data
})
const visible = computed(() => {
  if (!displayed.value) return null
  if (city.value) return cityWeights.snapshot.value ? cityStats(displayed.value, cityWeights.snapshot.value) : null
  if (!viewport.value) return displayed.value
  return grid.value ? visibleStats(displayed.value, viewport.value, grid.value) : null
})
const panel = ref('stats')
watch([mode, pair], () => { if (panel.value !== 'history' || !selectedCell.value) panel.value = 'stats' })
const mapRef = ref(null)
const analysisOpen = ref(!compactLayout())
const toolsOpen = ref(false)
function compactLayout() {
  return window.matchMedia('(max-width: 899px), (max-height: 579px)').matches
}
function toggleTools() {
  toolsOpen.value = !toolsOpen.value
  if (toolsOpen.value && compactLayout()) analysisOpen.value = false
}
function toggleAnalysis() {
  analysisOpen.value = !analysisOpen.value
  if (analysisOpen.value && compactLayout()) toolsOpen.value = false
}
const selectedCell = shallowRef(null)
const pointMessage = ref('')
let pickRevision = 0
onUnmounted(() => { pickRevision++ })
function clearCell() {
  pickRevision++
  selectedCell.value = null
  pointMessage.value = ''
}
function selectCity(code, nextPanel = 'stats') {
  cityCode.value = code
  clearCell()
  panel.value = nextPanel
}
async function pick(coordinate) {
  const revision = ++pickRevision
  selectedCell.value = null
  analysisOpen.value = true
  toolsOpen.value = false
  panel.value = 'history'
  pointMessage.value = '正在定位耕地网格…'
  if (!grid.value) await readGrid()
  if (revision !== pickRevision) return
  selectedCell.value = grid.value && croplandCell(grid.value, region, coordinate)
  pointMessage.value = gridError.value || '此处没有基准耕地。可放大后重新点选，或查看东营示例。'
}
async function example() {
  if (cityCode.value && cityCode.value !== '370500') selectCity('')
  await nextTick()
  // 选取示例网格内部连续耕地的像元中心，便于放大后在图上重复点选。
  const coordinate = [118.601, 37.4056667]
  mapRef.value?.focusCoordinate(coordinate)
  await pick(coordinate)
}
async function locateUnit(id) {
  if (!id) return
  const revision = ++pickRevision
  if (!grid.value) await readGrid()
  if (revision !== pickRevision) return
  const cell = grid.value && cellById(grid.value, region, id)
  selectedCell.value = cell
  analysisOpen.value = true
  toolsOpen.value = false
  panel.value = 'history'
  pointMessage.value = gridError.value || '此编号没有对应的耕地网格。'
  if (cell) mapRef.value?.focusCoordinate(cell.center)
}
onMounted(() => locateUnit(props.unit))
watch(() => props.unit, locateUnit)

const scope = computed(() => city.value?.properties.name || (viewport.value ? '当前视野' : '山东全省'))
const wideArea = computed(() => (visible.value?.totalAreaHa ?? 0) >= 100000)
function downloadStats() {
  exportStats(visible.value, { year: year.value, baseline: isComparison.value ? baselineYear.value : '',
    layer: mode.value === 'base' ? '盐渍化等级' : layerNames[mode.value], scope: scope.value,
    bounds: city.value ? null : viewport.value, filter: filtering.value ? pairLabel.value : '' })
}
</script>

<template>
  <div class="dashboard" :aria-busy="mapLoading">
    <section class="panel map-panel" aria-labelledby="map-title">
      <div class="map-stage">
        <ParcelMap ref="mapRef" :opacity="opacity" :analysis-open="analysisOpen" :snapshot="displayed" :cropland="grid" :mode="mode" :show-salinity="showSalinity"
          :city="city" :selected-cell="selectedCell" @pick="pick" @reset="selectCity('')" @viewport="viewport = $event" />
        <div v-if="(mapLoading && showSalinity) || mapError" class="map-fetch-status" role="status">
          <span v-if="mapError">{{ mapError }}</span>
          <LoadingState v-else variant="Orbit" :label="isComparison ? '正在加载两年数据' : '正在加载年度数据'" />
          <button v-if="mapError" class="button secondary" type="button" @click="retry">重新加载</button>
        </div>
      </div>
      <div class="map-toolbox">
        <button id="map-title" class="map-toggle" type="button" :aria-expanded="toolsOpen" aria-controls="layer-options" @click="toggleTools">图层与范围</button>
        <div v-show="toolsOpen" id="layer-options">
          <div class="panel-heading map-heading">
            <h2>{{ isObservation ? '春季植被指数（NDVI）' : isComparison ? '盐渍化等级变化' : '盐渍化空间分布' }}</h2>
            <div class="map-heading-tools">
              <div class="map-modes" role="group" aria-label="地图图层">
                <button type="button" :aria-pressed="mode === 'annual'" @click="mode = 'annual'">盐渍化叠加</button>
                <button type="button" :aria-pressed="isComparison" @click="mode = 'change'">年际变化</button>
                <button type="button" :aria-pressed="isObservation" @click="mode = 'observation'">卫星观测</button>
                <button type="button" :aria-pressed="mode === 'base'" @click="mode = 'base'">地表底图</button>
              </div>
            </div>
          </div>
          <label v-if="showSalinity" class="layer-opacity">叠加强度
            <input v-model.number="opacity" type="range" min="25" max="100" aria-label="专题层不透明度"><output>{{ opacity }}%</output>
          </label>
          <div class="atlas-controls">
            <label for="city-scope">统计范围</label>
            <select id="city-scope" :value="cityCode" @change="selectCity($event.target.value)">
              <option value="">随地图视野</option>
              <option v-for="f in cities" :key="f.properties.code" :value="f.properties.code">{{ f.properties.name }}</option>
            </select>
            <button v-if="boundaries.error.value" type="button" class="text-button" @click="boundaries.reload()">重新加载地市边界</button>
            <span v-else-if="city">{{ city.properties.name }}全市统计 · 2021 年市界</span>
            <button type="button" class="text-button example-link" @click="example">定位东营示例</button>
          </div>
          <div v-if="isComparison" class="comparison-controls">
            <label for="baseline-year">基准年份</label>
            <select id="baseline-year" v-model.number="baselineYear">
              <option v-for="option in YEARS" :key="option" :value="option">{{ option }} 年</option>
            </select>
            <label for="grade-pair">等级变化</label>
            <select id="grade-pair" v-model.number="pair">
              <option :value="0">全部变化</option>
              <optgroup v-for="(from, i) in grades" :key="from" :label="'基准年 · ' + from">
                <option v-for="(to, j) in grades" :key="to" :value="i * 5 + j + 1">{{ from }} → {{ to }}</option>
              </optgroup>
            </select>
            <span v-if="sameYear">已选择同一年，可切换基准年或当前年。</span>
            <span v-else>查看 <strong>{{ baselineYear }} → {{ year }}</strong> 的等级变化</span>
          </div>
          <p class="map-layer-note" v-if="isObservation && displayed">Terra / MODIS · {{ displayed.start }} 至 {{ displayed.end }} · 8 天合成</p>
          <p class="map-layer-note" v-else-if="isObservation">Terra / MODIS 春季观测</p>
          <p class="map-layer-note" v-else-if="filtering">当前高亮「{{ pairLabel }}」的耕地。点击耕地可查看十年盐分曲线。</p>
          <p class="map-layer-note" v-else-if="isComparison">蓝绿色表示等级下降，红色表示等级上升，浅色表示等级不变，灰色表示无法比较。</p>
          <p class="map-layer-note" v-else-if="showSalinity">点击耕地可查看约 1 千米网格的十年盐分曲线。放大可见约 60–74 米的耕地边界。</p>
          <p class="map-layer-note" v-else>
            <span><i class="swatch water-swatch"></i>水域</span>
            <span><i class="swatch crop-swatch"></i>耕地</span>
            <span><i class="swatch built-swatch"></i>建成区</span>
          </p>
        </div>
      </div>
    </section>

    <section class="panel stats-panel" aria-label="地图分析">
      <button class="map-toggle" type="button" :aria-expanded="analysisOpen" aria-controls="analysis-content" @click="toggleAnalysis">地图分析</button>
      <div id="analysis-content" v-show="analysisOpen">
        <div class="analysis-tabs" role="group" aria-label="分析内容">
          <button type="button" :aria-pressed="panel === 'stats'" @click="panel = 'stats'">面积统计</button>
          <button type="button" :aria-pressed="panel === 'history'" @click="panel = 'history'">网格详情</button>
          <button type="button" :aria-pressed="panel === 'trend'" @click="panel = 'trend'">地市趋势</button>
        </div>
        <div v-if="panel === 'trend'">
          <label class="atlas-controls">趋势地市
            <select :value="cityCode" @change="selectCity($event.target.value, 'trend')">
              <option value="">请选择地市</option>
              <option v-for="f in cities" :key="f.properties.code" :value="f.properties.code">{{ f.properties.name }}</option>
            </select>
          </label>
          <p v-if="cityWeights.error.value || boundaries.error.value" class="stats-body" role="status">
            {{ cityWeights.error.value || boundaries.error.value }} <button @click="cityWeights.error.value ? cityWeights.reload() : boundaries.reload()">重试</button>
          </p>
          <CityTrend v-if="city" :weights="cityWeights.snapshot.value" :city-name="city.properties.name" />
        </div>
        <CellHistory v-else-if="panel === 'history'" :cell="selectedCell" :mode="mode" :observation="isObservation && !badGrid ? raw : null" :baseline="baselineYear" :message="pointMessage" :year="year"
          @manage="emit('manage', $event)" :can-manage="!publicAtlas" @example="example" @clear="clearCell" @year="year = $event" />
        <template v-else>
        <div class="panel-heading">
          <h2 id="stats-title">{{ isObservation ? 'NDVI 面积占比' : isComparison ? '变化面积占比' : '等级面积占比' }}</h2>
        </div>
        <div v-if="visible" class="stats-body">
          <div class="stats-total">
            <span>{{ city ? city.properties.name + '基准耕地面积' : viewport ? '当前视野内耕地面积' : '山东全省基准耕地总面积' }}</span>
            <div><strong>{{ formatArea(wideArea ? visible.totalAreaHa / 10000 : visible.totalAreaHa) }}</strong> <span>{{ wideArea ? '万公顷' : '公顷' }}</span></div>
          </div>
          <p v-if="!visible.totalAreaHa" class="stats-note" role="status">当前视野内没有基准耕地。</p>
          <div v-else class="grade-strip" aria-hidden="true">
            <span v-for="stat in visible.stats" :key="stat.grade"
              :style="{ backgroundColor: stat.color, flexGrow: stat.areaHa }"></span>
          </div>
          <dl class="stat-list">
            <div v-for="stat in visible.stats" :key="stat.grade" class="stat-row">
              <dt><i class="swatch" :style="{ backgroundColor: stat.color }"></i>{{ stat.label }}</dt>
              <dd>
                <small>{{ formatArea(stat.areaHa) }} 公顷</small>
                <strong v-if="visible.totalAreaHa">{{ stat.percent > 0 || stat.areaHa === 0 ? stat.percent.toFixed(1) : '<0.1' }}<span>%</span></strong>
                <strong v-else aria-label="无耕地，无法计算占比">—</strong>
              </dd>
            </div>
          </dl>
          <button class="text-button export-stats" @click="downloadStats">导出当前统计 CSV</button>
          <p v-if="city" class="stats-note">缩放和平移时保留全市统计。分母为省界与该市 2021 年市界共同覆盖的基准耕地面积。</p>
          <p v-else class="stats-note">占比随视野缩放和平移更新，分母为视野内的 2021 年基准耕地面积。</p>
          <p v-if="isObservation" class="stats-note">NDVI 越高通常表示植被越绿。每格至少一半面积有合格观测才参与分档，作物生长和灌溉也会影响读数。</p>
          <p v-else-if="isComparison" class="stats-note">任一年缺失的网格归为「无法比较」。</p>
          <p v-if="displayed.overrideCount" class="stats-note">所选年份全省共有 {{ displayed.overrideCount.toLocaleString() }} 个经过人工维护或隐藏的网格。</p>
        </div>
        <div v-else-if="displayed && city" class="stats-body" role="status">
          {{ cityWeights.error.value || '正在读取全市耕地面积…' }}
          <button v-if="cityWeights.error.value" class="button secondary" type="button" @click="cityWeights.reload()">重新加载</button>
        </div>
        <div v-else-if="displayed && viewport" class="stats-body" role="status">
          {{ gridError || '正在读取视野内的耕地面积…' }}
          <button v-if="gridError" type="button" class="button secondary" @click="readGrid">重新加载</button>
        </div>
        </template>
      </div>
    </section>

    <section class="panel timeline" aria-labelledby="timeline-title">
      <div class="timeline-heading">
        <h2 id="timeline-title">{{ layerNames[mode] }}</h2>
        <output for="year-slider">{{ isComparison ? baselineYear + ' → ' : '' }}{{ mode === 'base' ? year + ' 年统计 · 2021 底图' : year + ' 年' }}</output>
      </div>
      <div class="compact-legend" aria-label="当前图层图例">
        <span v-for="level in (mode === 'base' ? baseLegend : displayed?.stats)" :key="level.label"><i class="swatch" :style="{ backgroundColor: level.color }"></i>{{ level.label }}</span>
        <span v-if="showSalinity && !displayed">{{ mapError ? '图例暂不可用' : '正在读取图例…' }}</span>
      </div>
      <div class="slider">
        <input id="year-slider" v-model.number="year" type="range" :min="YEARS[0]" :max="YEARS.at(-1)"
          step="1" aria-label="查询年份" :aria-valuetext="year + ' 年'"
          :style="{ '--progress': (year - YEARS[0]) / (YEARS.length - 1) * 100 + '%' }">
        <div class="year-ticks">
          <button v-for="tick in YEARS" :key="tick" type="button" :aria-label="tick + ' 年'"
            :aria-pressed="year === tick" @click="year = tick">{{ tick }}</button>
        </div>
      </div>
    </section>
  </div>
</template>
