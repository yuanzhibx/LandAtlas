<script setup>
import { ref, computed, shallowRef, watch, onUnmounted, defineAsyncComponent, nextTick } from 'vue'
import { analyze, csv, number, percent, patterns } from './analysis'
import { paint } from './colors'
import MapSheet from './MapSheet.vue'
import ProjectInput from './ProjectInput.vue'
import { localSample, demo } from './raster'
import Calculation from './Calculation.vue'
import { researchPack } from './researchPack.js'
import { download as saveFile } from './analysis.js'
import ChartBoard from './ChartBoard.vue'
import { useChartTrend } from './useChartTrend.js'
import AnalysisTable from './AnalysisTable.vue'
import './land.css'
import './research.css'
import Research from './Research.vue'
import { zonesFrom } from './regions.js'
import { storage, plain } from './archive.js'
import { exportRaster } from './output.js'
import logo from './atlas.svg'
import AtlasIcon from './AtlasIcon.vue'
import YearStrip from './YearStrip.vue'
import { fitPeriod } from './period'
import { version } from './cloud/flow.js'

const ResultMap = defineAsyncComponent(() => import('./cloud/ResultMap.vue'))
const resultsOpen = ref(false)

const online = location.hostname === 'yuanzhibx.github.io'
const exportMenu = ref(),
  about = ref()
const direction = ref('gain')
const navigation = { annual: '地类现状', transfer: '转移图谱', balance: '涨落势图谱', pattern: '三期模式', charts: '图表总览' }
const active = computed(() => (['gain', 'loss'].includes(mode.value) ? 'balance' : mode.value))
const project = shallowRef(null),
  frame = shallowRef(null),
  mode = ref('transfer'),
  focus = ref(null),
  start = ref(-1)
const first = ref(),
  last = ref(),
  middle = ref(),
  busy = ref(false),
  error = ref(''),
  table = ref(),
  calculation = ref(),
  input = ref(),
  map = ref()
const modes = {
  annual: '地类现状',
  transfer: '转移图谱',
  gain: '涨势图谱',
  loss: '落势图谱',
  pattern: '三期模式',
}
const labels = {
  annual: '地类构成',
  transfer: '主要转移方向',
  gain: '新增地类',
  loss: '减少地类',
  pattern: '变化模式',
}
const lab = ref(),
  importPanel = ref(),
  zone = ref(0),
  zones = shallowRef(null),
  saveStatus = ref('')
const defaults = () => ({
  unit: '公顷',
  styles: {},
  order: {},
  print: { width: 3000, height: 2450, dpi: 300 },
})
const settings = shallowRef(defaults())
const region = computed(
  () => project.value?.name + (zone.value ? ' · ' + zones.value.zones[zone.value].name : ''),
)
const change = (patch) => {
  settings.value = { ...settings.value, ...patch }
}
function useZones({ z, doc, geographic, name }) {
  zones.value = z
  zone.value = 0
  change({ doc, geographic, zoneName: name })
}
function openLab(tab) {
  if (exportMenu.value) exportMenu.value.open = false
  lab.value?.open(tab)
}
function showImport() {
  importPanel.value?.updateSlots()
  input.value.showModal()
}
function saveRaster() {
  if (exportMenu.value) exportMenu.value.open = false
  if (!frame.value) return
  exportRaster(
    frame.value,
    mode.value,
    classes.value,
    start.value,
    region.value + ' ' + period.value + ' ' + modes[mode.value],
    zones.value?.mask,
    zone.value,
  )
}
function prepareSettings(v) {
  const d = defaults()
  if (!v) return d
  const print = v.print
  if (
    !print ||
    ![print.width, print.height, print.dpi].every(Number.isInteger) ||
    print.width < 600 ||
    print.height < 600 ||
    print.width > 8000 ||
    print.height > 8000 ||
    print.width * print.height > 36000000 ||
    print.dpi < 72 ||
    print.dpi > 1200
  )
    throw Error('项目图幅参数无效。')
  const styles = {}
  for (const [key, item] of Object.entries(v.styles)) {
    if (!/^(class|pair|type)-[0-9]+$/.test(key)) continue
    styles[key] = {}
    if (/^#[0-9a-f]{6}$/i.test(item.color)) styles[key].color = item.color
    if (typeof item.name === 'string') styles[key].name = item.name.slice(0, 60)
  }
  return { ...d, ...v, styles, unit: v.unit === '平方千米' ? v.unit : d.unit, print }
}
const dates = computed(() => project.value?.years || [])
const classes = computed(() => project.value?.classes || [])
const area = computed(() => frame.value?.grid.area / (settings.value.unit === '公顷' ? 1 : 100))
const result = computed(() => frame.value?.result)
const areaFormat = new Intl.NumberFormat('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
const unit = (v) => {
  const ha = v * area.value
  return ha > 0 && ha < 0.01 ? '<0.01' : areaFormat.format(ha)
}
const three = computed(() => mode.value === 'pattern')
const annual = computed(() => mode.value === 'annual')
const selectedYears = computed(() =>
  annual.value ? [last.value] : [first.value, ...(three.value ? [middle.value] : []), last.value],
)
const period = computed(() => selectedYears.value.join(' — '))
const mapTitle = computed(
  () =>
    region.value +
    '  ' +
    period.value +
    '  ' +
    modes[mode.value] +
    (three.value && start.value >= 0 ? ' · 初期' + classes.value[start.value].name : '') +
    (selected.value ? ' · ' + selected.value.name : ''),
)
let request = 0
function openProject(value) {
  let cfg, z
  try {
    cfg = prepareSettings(value.meta?.settings)
    const boundary = cfg.doc || value.region?.zones
    if (boundary) {
      z = zonesFrom(boundary, value.grid, cfg.geographic !== false)
      cfg.zoneName ||= value.region?.boundary
      if (!cfg.doc) cfg.doc = boundary
    }
  } catch (e) {
    window.alert(e.message)
    return
  }
  request++
  zones.value = z || null
  zone.value = z?.zones[cfg.zone] ? cfg.zone : 0
  settings.value = cfg
  saveStatus.value = value.sample || value.example ? '示例项目，可下载完整项目' : '正在保存项目'
  frame.value = null
  project.value = value
  chartPage.value = false
  mode.value = 'transfer'
  direction.value = 'gain'
  first.value = value.years[0]
  last.value = value.years.at(-1)
  middle.value = value.years[Math.floor((value.years.length - 1) / 2)]
  focus.value = null
  start.value = -1
  // 旧项目可能已删减年份。保存的视图通过校验后，才覆盖上面默认的首末两期。
  if (cfg.view && Object.hasOwn(modes, cfg.view.mode)) {
    const view = cfg.view
    if (
      (view.mode === 'annual' || view.first < view.last) &&
      (view.mode !== 'pattern' || (view.middle > view.first && view.middle < view.last)) &&
      value.years.includes(view.first) &&
      value.years.includes(view.last) &&
      value.years.includes(view.middle) &&
      (view.mode !== 'pattern' || value.years.length >= 3)
    ) {
      mode.value = view.mode
      first.value = view.first
      last.value = view.last
      middle.value = view.middle
      direction.value = view.mode === 'loss' ? 'loss' : 'gain'
      if (value.classes[view.start]) start.value = view.start
    }
  }
  input.value?.close()
}
function setPeriod(next) {
  if (next.length > 1) first.value = next[0]
  if (next.length === 3) middle.value = next[1]
  last.value = next.at(-1)
}
function setMode(key) {
  // 图表页复用两期分析，保留原有涨落方向和分区。
  chartPage.value = key === 'charts'
  if (chartPage.value) {
    if (!annual.value && !three.value) return
    key = 'transfer'
  }
  if (key === 'gain' || key === 'loss') direction.value = key
  const next = key === 'balance' ? direction.value : key
  if (mode.value === next) return
  setPeriod(fitPeriod(dates.value, first.value, middle.value, last.value, next))
  mode.value = next
  focus.value = null
}
watch([project, settings, zone, first, middle, last, mode, start], async () => {
  const q = project.value
  if (!q) return
  q.meta.settings = {
    ...settings.value,
    zone: zone.value,
    view: {
      mode: mode.value,
      first: first.value,
      last: last.value,
      middle: middle.value,
      start: start.value,
    },
  }
  if (q.sample || q.example) return
  try {
    await storage('active', { meta: plain(q.meta), files: q.files })
    if (q === project.value) saveStatus.value = '项目已自动保存在此浏览器'
  } catch {
    saveStatus.value = '自动保存失败，请下载完整项目'
  }
})
watch([project, first, last, three, middle, annual, zone, zones], async () => {
  // 快速切换年份或分区时，旧请求可能晚于新请求返回。每次加载后核对编号，避免旧结果覆盖当前视图。
  const id = ++request
  const p = project.value
  const [from, to, mid] = [
    annual.value ? last.value : first.value,
    last.value,
    three.value ? middle.value : null,
  ]
  if (!p) return
  busy.value = true
  error.value = ''
  focus.value = null
  try {
    const a = await p.load(from)
    if (id !== request) return
    // 单年视图让首末期共用同一份栅格，这样可直接用转移矩阵的列合计表示当年各地类数量。
    const b = from === to ? a : await p.load(to)
    if (id !== request) return
    const m = mid == null ? null : await p.load(mid)
    if (id !== request) return
    const result = analyze(a, b, m, p.classes, zones.value?.mask, zone.value)
    if (!result.total || (m && !result.modes.some(Boolean)))
      throw Error('所选时期没有共同有效的像元，请更换年份。')
    frame.value = { grid: p.grid, a, b, m, result }
  } catch (e) {
    if (id === request) {
      error.value = e.message
      frame.value = null
    }
  } finally {
    if (id === request) busy.value = false
  }
})

// 首屏直接使用本机样区，复用项目切换流程，避免覆盖用户的自动保存。
const starting = ref(true)
const sample = shallowRef(null)
async function startAtlas() {
  const query = new URLSearchParams(location.search)
  const region = ['laiwu', 'gangcheng'].find(key => query.get(key) === '1') || ''
  const direct = query.get('gee') === '1' || !!region
  try {
    // 直达链接共用导入页的分类入口，跳过无关的首页样区。
    if (!direct) sample.value = await localSample()
    if (sample.value) openProject(demo(sample.value))
  } catch (e) {
    sample.value = null
    console.warn('本机样区读取失败，已转到导入页。', e)
  } finally {
    starting.value = false
  }
  if (direct) {
    await nextTick()
    importPanel.value?.openCloud(region)
  }
}
startAtlas()

onUnmounted(() => {
  request++
})
const baseRows = computed(() => {
  const r = result.value
  if (!r) return []
  if (mode.value === 'transfer') return r.sorted
  if (three.value) {
    const counts = start.value < 0 ? r.modes : r.modesByClass[start.value]
    return patterns.map(([name, color], key) => ({ key, color, name, count: counts[key] }))
  }
  return r.summary
    .map((c) => ({ ...c, count: annual.value ? r.to[c.key] : c[mode.value] }))
    .filter((c) => c.count)
    .sort((a, b) => b.count - a.count)
})
const rows = computed(() =>
  baseRows.value.map((x) => {
    const id = (mode.value === 'transfer' ? 'pair-' : three.value ? 'type-' : 'class-') + x.key
    return { ...x, id, ...settings.value.styles[id] }
  }),
)
const ordered = computed(() => {
  const order = settings.value.order?.[mode.value]
  if (!Array.isArray(order)) return rows.value
  const ranks = new Map(order.map((id, i) => [id, i]))
  return [...rows.value].sort((a, b) => (ranks.get(a.id) ?? 1e9) - (ranks.get(b.id) ?? 1e9))
})
const selected = computed(() => {
  if (focus.value === null) return null
  const item = rows.value.find((x) => x.key === focus.value)
  if (three.value && focus.value === 0 && item.color === '#d7dfdb') return { ...item, color: '#386478' }
  if (!item && mode.value === 'transfer') {
    const i = Math.floor(focus.value / classes.value.length)
    return {
      key: focus.value,
      count: result.value.cells.get(focus.value),
      name: classes.value[i].name + ' → 保持',
      color: '#126fb8',
    }
  }
  return item
})
const count = computed(() => rows.value.reduce((sum, x) => sum + x.count, 0))
// 三期模式只统计三期均有效且符合初期地类筛选的像元。两期模式的分母还包括保持不变的像元。
const denominator = computed(() => (three.value ? count.value : result.value.total))
const changed = computed(() =>
  three.value ? count.value - rows.value[0].count : annual.value ? count.value : result.value.changed,
)
const pixels = computed(() =>
  frame.value && !busy.value
    ? paint(
        result.value,
        frame.value.b,
        mode.value,
        rows.value,
        focus.value,
        classes.value.length,
        start.value,
        Boolean(project.value.clcd),
      )
    : null,
)
const legend = computed(() => {
  if (selected.value) return [selected.value, { color: '#d7dfdb', name: '其他有效像元' }]
  const list = [...ordered.value]

  if (!annual.value && !three.value) list.push({ name: '未变区域', color: '#d7dfdb' })
  if (three.value && start.value >= 0) list.push({ color: '#d7dfdb', name: '未选中' })
  return list
})
function inspect(k) {
  const { a, b, m } = frame.value
  if (zone.value && zones.value.mask[k] !== zone.value) return null
  if (a[k] < 0 || b[k] < 0 || (m && m[k] < 0)) return null
  return (annual.value ? [b] : m ? [a, m, b] : [a, b]).map((arr) => classes.value[arr[k]].name).join(' → ')
}
function toggle(key) {
  focus.value = focus.value === key ? null : key
}
function pick(k) {
  if (!inspect(k)) return
  const { a, b, result } = frame.value
  if (three.value && start.value >= 0 && a[k] !== start.value) return
  if (!annual.value && !three.value && a[k] === b[k] && mode.value !== 'transfer') {
    focus.value = null
    return
  }
  toggle(
    { annual: b[k], transfer: result.keys[k], gain: b[k], loss: a[k], pattern: result.types?.[k] }[
      mode.value
    ],
  )
}
function exportList(onlySelected = false) {
  const items = onlySelected ? [selected.value] : rows.value
  const header = [
    '研究区',
    '时期',
    '图层',
    '类别或路径',
    '像元数',
    '面积(' + settings.value.unit + ')',
    '占比',
    '分母(' + settings.value.unit + ')',
  ]
  if (mode.value === 'transfer') header.push('累计贡献率', '初期编码', '末期编码')
  else if (!three.value) header.push('地类编码')
  const list = items.map((x) => [
    region.value,
    period.value,
    modes[mode.value] + (three.value && start.value >= 0 ? ' · 初期' + classes.value[start.value].name : ''),
    x.name,
    x.count,
    +(x.count * area.value).toFixed(6),
    percent(x.count, count.value),
    +(count.value * area.value).toFixed(6),
    ...(x.cumulative
      ? [percent(x.cumulative, count.value), classes.value[x.i].code, classes.value[x.j].code]
      : three.value
        ? []
        : [x.code]),
  ])
  csv(
    [header, ...list],
    region.value + ' ' + period.value + modes[mode.value] + (onlySelected ? ' ' + selected.value.name : ''),
  )
}
const totals = {
  annual: '有效面积',
  transfer: '转移面积',
  gain: '新增总面积',
  loss: '减少总面积',
  pattern: '三期变化面积',
}
const paths = ['AAA', 'ABB', 'AAB', 'ABA', 'ABC']
const chosenRow = computed(() => rows.value.some((row) => row.key === focus.value))
const packageDialog=ref(), packing=ref(false), status=ref(''), packError=ref('')
let cancelled=false
async function exportPackage(){
  if(!chartReady.value || packing.value) return
  exportMenu.value.open=false
  // 打包前固定年份、分析结果和制图设置，让异步生成的地图、图表和表格使用同一组数据。
  const snapshot={region:region.value,years:[first.value,last.value],frame:frame.value,classes:classes.value,
    styles:plain(settings.value.styles),unit:settings.value.unit,area:area.value,source:project.value.source,version}
  cancelled=false
  packing.value=true
  packError.value=''
  status.value='正在准备数据'
  packageDialog.value.showModal()
  try{
    const { trend, selected } = chartOptions.value
    snapshot.selected = [...selected]
    if (multiple.value && !trendIssue.value) {
      try {
        snapshot.series = await prepareTrend(() => cancelled, label => {status.value = label})
      } catch (e) {
        if (cancelled || e.message !== '所选年份没有共同有效像元') throw e
        snapshot.trendIssue = e.message
      }
    } else if (multiple.value) snapshot.trendIssue = trendIssue.value
    snapshot.trend = trend && !!snapshot.series
    const archive=await researchPack(snapshot,file=>{
      if(cancelled) throw Error('已取消')
      status.value=file
    })
    if(!cancelled)saveFile(archive,[snapshot.region,...snapshot.years,'科研成果包'].join('_')+'.zip')
    packageDialog.value.close()
  }catch(e){
    if(cancelled) packageDialog.value.close()
    else packError.value=e.message||'生成失败，请缩小研究区后重试。'
  }finally{packing.value=false}
}
const chartPage = ref(false)
const chartBoard = ref()
const chartReady=computed(()=>canExport.value && !annual.value && !three.value && result.value?.total>0)
const canExport = computed(() => Boolean(frame.value && !busy.value))
const {selected: trendClasses, ranking, multiple, trend, options: chartOptions, prepare: prepareTrend, issue: trendIssue} =
  useChartTrend(project, frame, first, last, chartPage, chartReady, zone, zones)
const trendMenu = ref()
const className = i => settings.value.styles['class-'+i]?.name || classes.value[i]?.name
function dismissTrendMenu(event) {
  if (!trendMenu.value?.contains(event.target)) trendMenu.value?.removeAttribute('open')
}
watch([chartPage, mode, project, busy, focus, start], () => {
  if (exportMenu.value) exportMenu.value.open = false
})
function closeExport(e) {
  dismissTrendMenu(e)
  if (!exportMenu.value?.contains(e.target)) exportMenu.value?.removeAttribute('open')
}
function download(type) {
  exportMenu.value.open = false
  if (!canExport.value) return
  if (type === 'svg' || type === 'png') chartBoard.value?.download(type)
  else if (type === 'map') map.value.save().catch((e) => window.alert(e.message))
  else exportList(type === 'filtered')
}
</script>
<template>
  <div
    class="land"
    @click.capture="closeExport"
    @focusin="closeExport"
    @keydown.esc="exportMenu?.removeAttribute('open')"
  >
    <header class="land-top">
      <a class="brand" href="#home" aria-label="LandAtlas，返回封面" title="返回封面">
        <img :src="logo" width="36" height="36" alt="" />
        <span>LandAtlas</span>
      </a>
      <nav v-if="project" class="modes" aria-label="图谱分析">
        <button
          v-for="(name, k) in navigation"
          :key="k"
          :aria-pressed="(chartPage ? 'charts' : active) === k"
          :disabled="k === 'pattern' && dates.length < 3"
          :title="k === 'pattern' && dates.length < 3 ? '至少需要三个年份' : name"
          @click="setMode(k)"
        >
          <AtlasIcon :name="k" />
          {{ name }}
        </button>
      </nav>
      <div v-if="project" class="actions">
        <button class="research-open" aria-label="研究工具" :disabled="!canExport" @click="openLab('过程')">
          研究<span>工具</span>
        </button>
        <button class="import" aria-label="导入数据" @click="showImport">
          <AtlasIcon name="download" />
          导入
          <span>数据</span>
        </button>
        <details ref="exportMenu" class="export">
          <summary aria-label="导出成果">
            <AtlasIcon name="upload" />
            导出
            <span>成果</span>
            <AtlasIcon name="down" :size="14" />
          </summary>
          <div class="menu">
            <template v-if="chartPage">
              <button :disabled="!chartReady" @click="download('svg')"><AtlasIcon name="image" />当前图表<small>SVG</small></button>
              <button :disabled="!chartReady" @click="download('png')"><AtlasIcon name="image" />当前图表<small>PNG</small></button>
            </template>
            <button class="export-package" :disabled="!chartReady || packing" @click="exportPackage">一键导出科研成果包<small>ZIP</small></button>
            <p v-if="!chartReady">六图和成果包请切换至两期转移或涨落势图谱。</p>
            <p v-else>按所选分区导出地图、图表、Excel、CSV 和栅格。</p>
            <button v-if="!chartPage" :disabled="!chartReady" @click="exportMenu.open=false;setMode('charts')">六图总览与单图<small>PNG / SVG</small></button>
            <button :disabled="!canExport || legend.length > 100" @click="download('map')">
              <AtlasIcon name="image" />
              研究区全图
              <small>PNG</small>
            </button>
            <p v-if="frame && legend.length > 100">图例超过 100 项，请先高亮一项再导出。</p>
            <button :disabled="!canExport" @click="download('list')">
              <AtlasIcon name="file" />
              当前图层统计表
              <small>CSV</small>
            </button>
            <button v-if="chosenRow" :disabled="!canExport" @click="download('filtered')">
              <AtlasIcon name="check" />
              仅高亮项
              <small>CSV</small>
            </button>
            <button :disabled="!canExport" @click="saveRaster">当前图层 <small>GeoTIFF</small></button>
            <button v-if="project?.meta?.cloud?.records?.length && !project.meta.cloud.local" @click="exportMenu.open = false; resultsOpen = true">
              分类成果地图 <small>GeoServer</small>
            </button>
            <button :disabled="!canExport" @click="openLab('制图')">图例、尺寸与组合图</button>
            <button :disabled="!canExport" @click="openLab('批量')">批量统计与参数记录</button>
            <button :disabled="!canExport" @click="openLab('项目')">保存项目与精度报告</button>
            <p>全图保留高亮效果，范围不随缩放改变。</p>
          </div>
        </details>
      </div>
      <button v-else class="help" @click="about.showModal()">
        <AtlasIcon name="info" />
        关于软件
      </button>
    </header>
    <main v-if="starting" class="shade" role="status">正在读取本机研究区…</main>
    <main v-else-if="!project" class="welcome">
      <div class="cover">
        <img src="./cover.svg" alt="" />
        <h1>从多期影像到土地变化图谱</h1>
        <p>导入已有分类图，或在 Google Earth Engine 上选影像、标样本并分类。</p>
      </div>
      <ProjectInput ref="importPanel" @apply="openProject" />
    </main>
    <main v-else :class="chartPage ? 'chart-page' : 'land-work'">
      <section v-show="!chartPage" class="land-view" aria-label="研究区地图">
        <div class="viewport">
          <MapSheet
            v-if="frame"
            ref="map"
            :grid="frame.grid"
            :pixels="pixels"
            :inspect="inspect"
            :title="mapTitle"
            :legend="legend"
            :options="settings.print"
            :source="project.region ? project.source + ' · ' + project.region.boundary : project.source"
            @pick="pick"
          />
          <div class="dataset">
            <h1 :title="project.name">
              <AtlasIcon name="scope" :size="20" />
              {{ project.name }}
            </h1>
            <small>{{ project.source }} · {{ dates.length }} 期</small>
          </div>
          <select v-if="zones" class="zone-menu" v-model.number="zone" aria-label="统计分区">
            <option v-for="z in zones.zones" :value="z.id">{{ z.name }}</option>
          </select>
          <small v-if="frame" class="projection">
            {{ frame.grid.dx }} m　/　{{ frame.grid.projection || 'EPSG:' + frame.grid.epsg }}
          </small>
          <div v-if="busy || error" class="shade" role="status">
            <span>{{ error || '正在配对各期像元…' }}</span>
            <button v-if="error" class="primary" @click="showImport">重新导入</button>
          </div>
        </div>
        <YearStrip :dates="dates" :period="selectedYears" @change="setPeriod" />
      </section>
      <aside v-show="!chartPage" v-if="frame && !busy" class="land-side">
        <div class="totals">
          <div v-if="active === 'balance'" class="segmented direction" role="group" aria-label="涨落方向">
            <button :aria-pressed="mode === 'gain'" @click="setMode('gain')">
              <AtlasIcon name="gain" />
              涨势 · 新增
            </button>
            <button :aria-pressed="mode === 'loss'" @click="setMode('loss')">
              <AtlasIcon name="loss" />
              落势 · 减少
            </button>
          </div>
          <div class="split totals-actions">
            <h2>{{ totals[mode] }}</h2>
            <button class="outline" @click="calculation.open()">计算说明</button>
            <button v-if="!three && !annual" class="outline" @click="table.open()">
              <AtlasIcon name="matrix" :size="16" />
              转移矩阵
            </button>
            <select v-if="three" v-model.number="start" aria-label="初期地类" @change="focus = null">
              <option :value="-1">全部初期地类</option>
              <option v-for="(c, i) in classes" :value="i" :key="i">{{ c.name }}</option>
            </select>
          </div>
          <div class="amount">
            {{ unit(changed) }}
            <span>{{ settings.unit }}</span>
          </div>
          <div class="meta">
            <template v-if="annual">有效像元 {{ number(count) }} 个</template>
            <template v-else>
              <strong>{{ percent(changed, denominator) }}</strong>
              <span
                >{{ three ? '所选有效区' : '两期共同有效区' }} {{ unit(denominator) }}
                {{ settings.unit }}</span
              >
            </template>
          </div>
        </div>
        <div class="rank-header">
          <div class="split">
            <h2>{{ labels[mode] }}</h2>
            <button v-if="focus !== null" class="clear" @click="focus = null">
              清除高亮
              <AtlasIcon name="close" :size="15" />
            </button>
            <small v-else>点击条目高亮</small>
          </div>
          <div class="split selected" v-if="selected">
            <strong>{{ selected.name }}</strong>
            <strong>{{ unit(selected.count) }} {{ settings.unit }}</strong>
          </div>
          <div class="stack" v-if="count">
            <i
              v-for="row in rows"
              :key="row.key"
              :title="row.name + ' ' + percent(row.count, count)"
              :style="{
                width: (row.count / count) * 100 + '%',
                background: row.key === focus ? selected.color : row.color,
                opacity: focus !== null && focus !== row.key ? 0.3 : 1,
              }"
            ></i>
          </div>
          <div class="rank-row heads">
            <span>{{ mode === 'transfer' ? '初期 → 末期' : three ? '模式' : '地类' }}</span>
            <span>面积 / {{ settings.unit }}</span>
            <span>{{ mode === 'transfer' ? '贡献率' : '占比' }}</span>
          </div>
        </div>
        <div class="rank-list" :key="mode + '-' + start">
          <p v-if="!count">所选范围内没有符合条件的像元。</p>
          <button
            v-for="row in rows"
            class="rank-row"
            :key="row.key"
            :disabled="!row.count"
            :aria-pressed="row.key === focus"
            @click="toggle(row.key)"
            :title="
              mode === 'transfer'
                ? classes[row.i].code + ' → ' + classes[row.j].code
                : three
                  ? paths[row.key]
                  : '类别编码 ' + row.code
            "
          >
            <span>
              <i :style="{ background: row.key === focus ? selected.color : row.color }"></i>
              {{ row.name }}
              <small v-if="three">{{ paths[row.key] }}</small>
            </span>
            <span>{{ unit(row.count) }}</span>
            <span>{{ percent(row.count, count) }}</span>
          </button>
        </div>
        <footer v-if="!annual && !three" class="split unchanged-area">
          <span>
            <i></i>
            未变区域
          </span>
          <span>{{ unit(result.total - result.changed) }} {{ settings.unit }}</span>
        </footer>
      </aside>
      <Research
        v-if="frame"
        ref="lab"
        @about="about.showModal()"
        :project="project"
        :frame="frame"
        :zones="zones"
        :zone="zone"
        :settings="settings"
        :years="selectedYears"
        :mode="mode"
        :items="ordered"
        :unit="settings.unit"
        :area="area"
        :region="region"
        :save-status="saveStatus"
        :focus="focus"
        :start="start"
        @change="change"
        @scope="zone = $event"
        @zones="useZones"
        @raster="saveRaster"
      />
      <Calculation v-if="frame && !busy" ref="calculation" :grid="frame.grid" :years="selectedYears"
        :region="region" :mode="mode" :unit="settings.unit" :area="area" :total="denominator"
        :changed="changed" :selected="selected" :first-row="rows.find(row => row.count)"
        :start-class="three && start >= 0 ? classes[start].name : ''" :clcd="project.clcd" :format-area="unit" />
      <section v-if="chartPage" class="chart-content" aria-label="图表总览">
        <div class="chart-context">
          <strong>{{ project.name }}</strong>
          <select v-if="zones" v-model.number="zone" aria-label="图表统计分区">
            <option v-for="z in zones.zones" :key="z.id" :value="z.id">{{ z.name }}</option>
          </select>
          <span>{{ first }} — {{ last }} 年 · {{ settings.unit }}</span>
          <div v-if="multiple && chartReady" class="trend-controls">
            <span v-if="trendIssue" role="status">{{ trendIssue }}</span>
            <details v-if="trend" ref="trendMenu" class="trend-menu" @keydown.esc="trendMenu.removeAttribute('open')">
              <summary aria-label="选择时序地类">
                <span>{{ trendClasses.map(className).join('、') }}</span><AtlasIcon name="down" :size="15" />
              </summary>
              <div class="trend-list">
                <small>对比地类（最多 4 类）</small>
                <label v-for="(item,i) in classes" :key="i">
                  <input type="checkbox" v-model="trendClasses" :value="i"
                    :disabled="trendClasses.includes(i) ? trendClasses.length === 1 : trendClasses.length >= 4" />
                  {{ className(i) }}
                </label>
              </div>
            </details>
            <div class="segmented" role="group" aria-label="第六张图">
              <button :aria-pressed="trend" @click="ranking=false">面积时序</button>
              <button :aria-pressed="ranking" @click="ranking=true">转移排名</button>
            </div>
          </div>
        </div>
        <ChartBoard v-if="chartReady" ref="chartBoard" :options="chartOptions" :result="result" :classes="classes" :area="area" :unit="settings.unit" :styles="settings.styles" :years="[first,last]" :region="region"/>
        <p v-else role="status">{{ error || '正在计算两期图表…' }}</p>
        <YearStrip :dates="dates" :period="selectedYears" @change="setPeriod" />
      </section>
      <AnalysisTable
        v-if="frame"
        ref="table"
        :result="result"
        :area="area"
        :unit="settings.unit"
        :region="region"
        :years="[first, last]"
        :classes="classes"
        @select="
          (key) => {
            mode = 'transfer'
            focus = key
          }
        "
      />
    </main>
    <dialog v-if="project" ref="input" class="land-dialog">
      <ProjectInput
        closable
        ref="importPanel"
        :active="project"
        :sample="sample"
        @apply="openProject"
        @close="input.close()"
      />
    </dialog>
    <ResultMap v-if="resultsOpen && project?.meta?.cloud" :cloud="project.meta.cloud"
      :initial-year="last" @close="resultsOpen = false" />

    <dialog ref="packageDialog" class="land-dialog" @cancel.prevent="packing ? cancelled=true : packageDialog.close()">
      <h2>{{packError?'生成失败':'正在生成科研成果包'}}</h2>
      <p>{{region}} · {{first}} — {{last}}</p>
      <progress v-if="packing" style="width:100%"></progress>
      <p aria-live="polite">{{packError || (cancelled?'正在取消…':status)}}</p>
      <button v-if="packing" @click="cancelled=true">取消导出</button>
      <button v-else @click="packageDialog.close()">关闭</button>
    </dialog>
    <dialog ref="about" class="land-dialog about">
      <div class="split">
        <h2>土地利用变化图谱</h2>
        <button aria-label="关闭" @click="about.close()"><AtlasIcon name="close" /></button>
      </div>
      <p>版本 {{ version }}</p>
      <p>
        <a href="https://github.com/yuanzhibx/LandAtlas" target="_blank" rel="noopener">使用说明与离线版</a
        >　<a v-if="online" href="/">返回个人主页</a>
      </p>
      <template v-if="project?.region">
        <h3>{{ project.name }} · 林业分区示例</h3>
        <p>
          {{ project.region.standard }}，以 {{ project.region.boundary }} 的 16
          个县区作为全部年份的固定统计范围。
        </p>
        <p>{{ project.region.counties.join('、') }}。</p>
        <p>
          数据来源：Yang 和 Huang（10.5281/zenodo.18180184），Cheng 等（10.5281/zenodo.22179207）。均为 CC BY
          4.0，本例按固定县界裁剪。
        </p>
        <p>
          CLCD 年度土地覆盖，{{ dates[0] }}—{{ dates.at(-1) }} 年。原生 30 米 Albers 等积网格，N
          表示网格北。耕地不细分灌溉类型，缺测像元不参与统计。
        </p>
      </template>
      <p>导入网格已对齐的多期影像，按像元统计地类转移。面积按投影平面计算，建议使用等面积投影。</p>
      <p>
        在时间轴拖动圆点或选择年份，点击列表或地图高亮对应区域。在研究工具中分析连续变化、对比分区或下载完整项目。本地导入无需联网。GEE 路线经确认后向云端提交边界及样本。
      </p>
    </dialog>
  </div>
</template>
