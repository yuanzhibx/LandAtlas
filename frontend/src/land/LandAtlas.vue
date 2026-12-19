<script setup>
import { ref, computed, shallowRef, watch, onUnmounted } from 'vue'
import { demo, years } from './raster'
import { analyze, csv, number, percent, patterns } from './analysis'
import { paint } from './colors'
import MapSheet from './MapSheet.vue'
import ProjectInput from './ProjectInput.vue'
import AnalysisTable from './AnalysisTable.vue'
import './land.css'
import logo from './atlas.svg'
import AtlasIcon from './AtlasIcon.vue'
import YearStrip from './YearStrip.vue'
import { fitPeriod } from './period'
import { version } from '../../package.json'

const exportMenu = ref(),
  about = ref()
const direction = ref('gain')
const navigation = { annual: '地类现状', transfer: '转移图谱', balance: '涨落势图谱', pattern: '三期模式' }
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
const dates = computed(() => project.value?.years || [])
const classes = computed(() => project.value?.classes || [])
const area = computed(() => frame.value?.grid.area)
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
    project.value.name +
    '  ' +
    period.value +
    '  ' +
    modes[mode.value] +
    (three.value && start.value >= 0 ? ' · 初期' + classes.value[start.value].name : '') +
    (selected.value ? ' · ' + selected.value.name : ''),
)
let request = 0
function openProject(value) {
  request++
  frame.value = null
  project.value = value
  mode.value = 'transfer'
  direction.value = 'gain'
  first.value = value.years[0]
  last.value = value.years.at(-1)
  middle.value = value.years[Math.floor((value.years.length - 1) / 2)]
  focus.value = null
  start.value = -1
  input.value?.close()
}
function setPeriod(next) {
  if (next.length > 1) first.value = next[0]
  if (next.length === 3) middle.value = next[1]
  last.value = next.at(-1)
}
function setMode(key) {
  if (key === 'gain' || key === 'loss') direction.value = key
  const next = key === 'balance' ? direction.value : key
  if (mode.value === next) return
  setPeriod(fitPeriod(dates.value, first.value, middle.value, last.value, next))
  mode.value = next
  focus.value = null
}
watch([project, first, last, three, middle, annual], async () => {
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
    const b = from === to ? a : await p.load(to)
    if (id !== request) return
    const m = mid == null ? null : await p.load(mid)
    if (id !== request) return
    const result = analyze(a, b, m, p.classes)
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
if (years.length > 1) openProject(demo())
onUnmounted(() => {
  request++
})
const rows = computed(() => {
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
const selected = computed(() => {
  if (focus.value === null) return null
  const item = rows.value.find((x) => x.key === focus.value)
  if (three.value && focus.value === 0) return { ...item, color: '#386478' }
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
  const list = mode.value === 'transfer' ? rows.value.slice(0, 10) : [...rows.value]
  if (mode.value === 'transfer' && rows.value.length > 10) list.push({ name: '其他转移', color: '#87989e' })
  if (!annual.value && !three.value) list.push({ name: '未变区域', color: '#d7dfdb' })
  if (three.value && start.value >= 0) list[0] = { ...list[0], name: '保持或未选中' }
  return list
})
function inspect(k) {
  const { a, b, m } = frame.value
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
    { annual: b[k], transfer: result.keys[k], gain: b[k], loss: a[k], pattern: result.types?.[k] }[mode.value],
  )
}
function exportList(onlySelected = false) {
  const items = onlySelected ? [selected.value] : rows.value
  const header = ['研究区', '时期', '图层', '类别或路径', '像元数', '面积(公顷)', '占比', '分母(公顷)']
  if (mode.value === 'transfer') header.push('累计贡献率', '初期编码', '末期编码')
  else if (!three.value) header.push('地类编码')
  const list = items.map((x) => [
    project.value.name,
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
    project.value.name +
      ' ' +
      period.value +
      modes[mode.value] +
      (onlySelected ? ' ' + selected.value.name : ''),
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
const canExport = computed(() => Boolean(frame.value && !busy.value))
watch([mode, project, busy, focus, start], () => {
  if (exportMenu.value) exportMenu.value.open = false
})
function closeExport(e) {
  if (!exportMenu.value?.contains(e.target)) exportMenu.value?.removeAttribute('open')
}
function download(type) {
  exportMenu.value.open = false
  if (!canExport.value) return
  if (type === 'map') map.value.save()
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
      <button class="brand" aria-label="关于土地利用变化图谱" title="关于软件" @click="about.showModal()">
        <img :src="logo" width="34" height="34" alt="" />
        土地利用变化图谱
      </button>
      <nav v-if="project" class="modes" aria-label="图谱分析">
        <button
          v-for="(name, k) in navigation"
          :key="k"
          :aria-pressed="active === k"
          :disabled="k === 'pattern' && dates.length < 3"
          :title="k === 'pattern' && dates.length < 3 ? '至少需要三个年份' : name"
          @click="setMode(k)"
        >
          <AtlasIcon :name="k" />
          {{ name }}
        </button>
      </nav>
      <div v-if="project" class="actions">
        <button class="import" aria-label="导入数据" @click="input.showModal()">
          <AtlasIcon name="import" />
          导入
          <span>数据</span>
        </button>
        <details ref="exportMenu" class="export">
          <summary aria-label="导出成果">
            <AtlasIcon name="export" />
            导出
            <span>成果</span>
            <AtlasIcon name="down" :size="14" />
          </summary>
          <div class="menu">
            <button :disabled="!canExport || legend.length > 100" @click="download('map')">
              <AtlasIcon name="image" />
              研究区全图
              <small>PNG</small>
            </button>
            <p v-if="frame && legend.length > 100">图例超过 100 项，请先高亮一项再导出。</p>
            <button :disabled="!canExport" @click="download('list')">
              <AtlasIcon name="file" />
              完整统计表
              <small>CSV</small>
            </button>
            <button v-if="chosenRow" :disabled="!canExport" @click="download('filtered')">
              <AtlasIcon name="check" />
              仅高亮项
              <small>CSV</small>
            </button>
            <p>全图保留高亮效果，范围不随缩放改变。</p>
          </div>
        </details>
      </div>
      <button v-else class="help" @click="about.showModal()">
        <AtlasIcon name="info" />
        关于软件
      </button>
    </header>
    <main v-if="!project" class="welcome">
      <div class="cover">
        <img src="./cover.svg" alt="" />
        <h1>从多期影像到土地变化图谱</h1>
        <p>查看地类分布、追踪转移方向，比较不同时期的新增与减少。</p>
      </div>
      <ProjectInput @apply="openProject" />
    </main>
    <main v-else class="land-work">
      <section class="land-view" aria-label="研究区地图">
        <div class="viewport">
          <MapSheet
            v-if="frame"
            ref="map"
            :grid="frame.grid"
            :pixels="pixels"
            :inspect="inspect"
            :title="mapTitle"
            :legend="legend"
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
          <small v-if="frame" class="projection">
            {{ frame.grid.dx }} m　/　{{ frame.grid.projection || 'EPSG:' + frame.grid.epsg }}
          </small>
          <div v-if="busy || error" class="shade" role="status">
            <span>{{ error || '正在配对各期像元…' }}</span>
            <button v-if="error" class="primary" @click="input.showModal()">重新导入</button>
          </div>
        </div>
        <YearStrip :dates="dates" :period="selectedYears" @change="setPeriod" />
      </section>
      <aside v-if="frame && !busy" class="land-side">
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
          <div class="split">
            <h2>{{ totals[mode] }}</h2>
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
            <span>公顷</span>
          </div>
          <div class="meta">
            <template v-if="annual">有效像元 {{ number(count) }} 个</template>
            <template v-else>
              <strong>{{ percent(changed, denominator) }}</strong>
              <span>{{ three ? '所选有效区' : '两期共同有效区' }} {{ unit(denominator) }} 公顷</span>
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
            <strong>{{ unit(selected.count) }} 公顷</strong>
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
            <span>面积 / 公顷</span>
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
        <footer class="info-note">
          <div v-if="!annual && !three" class="split">
            <span>
              <i></i>
              未变区域
            </span>
            <span>{{ unit(result.total - result.changed) }} 公顷</span>
          </div>
          <p v-if="annual">占比以该年全部有效面积为分母。</p>
          <p v-else-if="three">相同字母表示同一地类。占比按所选初期地类在三期均有效的面积计算。</p>
          <p v-else-if="mode === 'transfer'">
            贡献率按全部变化面积计算。{{ rows.length > 10 ? '前十项单独着色，其余为灰蓝色。' : '' }}
          </p>
          <p v-else>
            按{{ mode === 'gain' ? '末期地类汇总新增' : '初期地类汇总减少' }}面积，占比以全部变化面积为分母。
          </p>
          <p v-if="project.region">{{ project.region.boundary }} 固定县界 · 未经本地独立验证</p>
          <p v-else-if="project.clcd">CLCD 九类 · 0 为无数据 · 按有效像元统计</p>
          <p v-else-if="project.sample">公开分类产品，未经本地独立验证。</p>
        </footer>
      </aside>
      <AnalysisTable
        v-if="frame"
        ref="table"
        :result="result"
        :area="area"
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
      <ProjectInput closable @apply="openProject" @close="input.close()" />
    </dialog>
    <dialog ref="about" class="land-dialog about">
      <div class="split">
        <h2>土地利用变化图谱</h2>
        <button aria-label="关闭" @click="about.close()"><AtlasIcon name="close" /></button>
      </div>
      <p>版本 {{ version }}</p>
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
        在时间轴拖动圆点或选择年份，点击列表或地图高亮对应区域。刷新或切换项目会清除当前数据，请提前导出所需成果。
      </p>
    </dialog>
  </div>
</template>
