<script setup>
import { ref, shallowRef, computed, watch, onUnmounted } from 'vue'
import { partition, zonalRows, zonesFrom } from './regions.js'
import { batch, sequence, statuses, statusOf, pathRows, threeType } from './sequence.js'
import { csv, download, percent, number } from './analysis.js'
import { geoTiff, drawSheet, png } from './output.js'
import { rgba } from './colors.js'
import { downloadProject, jsonFile, projectFiles, plain } from './archive.js'
import { version } from './cloud/flow.js'
import ClcdComparison from './ClcdComparison.vue'
import Accuracy from './cloud/Accuracy.vue'
import Report from './Report.vue'
import MapSheet from './MapSheet.vue'
const p = defineProps([
  'project',
  'frame',
  'zones',
  'zone',
  'settings',
  'years',
  'mode',
  'items',
  'unit',
  'area',
  'region',
  'saveStatus',
  'focus',
  'start',
])
const emit = defineEmits(['scope', 'change', 'zones', 'raster', 'about'])
const comparison = ref()
const dialog = ref(),
  tab = ref('过程'),
  busy = ref(''),
  error = ref(''),
  message = ref(''),
  file = ref(),
  geographic = ref(true),
  chosen = ref(0),
  picked = ref([]),
  metric = ref('status'),
  layer = ref(),
  which = ref('all'),
  sel = ref(0),
  filter = ref(''),
  offset = ref(0)
const timeline = shallowRef(),
  zonal = shallowRef(),
  tables = shallowRef(),
  combo = ref(null)
const classes = computed(() => p.project.classes),
  dates = computed(() => p.project.years),
  bounds = computed(() => (p.years.length === 1 ? [p.years[0], p.years[0]] : [p.years[0], p.years.at(-1)]))
const opts = computed(() => p.settings.print)
const zoneData = computed(
  () => zonal.value && zonalRows(zonal.value, classes.value, p.area, p.unit, bounds.value),
)
const titles = ['过程', '分区', '制图', '批量', 'CLCD 对照', '项目']
const names = { status: '稳定与反复', changes: '变化次数', first: '首次变化年份', step: '最后变化年份' }
const sequenceDates = computed(() => (which.value === 'all' ? dates.value : p.years))
const suffix = computed(
  () =>
    p.region +
    ' ' +
    sequenceDates.value[0] +
    '-' +
    sequenceDates.value.at(-1) +
    ' ' +
    sequenceDates.value.length +
    '期',
)
let epoch = 0
function reset() {
  comparison.value?.cancel()
  if (combo.value) URL.revokeObjectURL(combo.value)
  epoch++
  timeline.value = null
  zonal.value = null
  tables.value = null
  sel.value = 0
  offset.value = 0
  filter.value = ''
  busy.value = ''
  error.value = ''
  message.value = ''
  combo.value = null
}
onUnmounted(reset)
watch(() => [p.frame, p.zones, p.project], reset)
watch(
  () => p.project,
  () => {
    picked.value = []
    chosen.value = 0
    which.value = 'all'
  },
)
watch(which, () => {
  timeline.value = null
  filter.value = ''
  sel.value = 0
  offset.value = 0
})
watch(filter, () => {
  offset.value = 0
})
watch(
  () => p.unit,
  () => {
    tables.value = null
  },
)
function open(name) {
  tab.value = name
  error.value = ''
  message.value = ''
  if (!picked.value.length) picked.value = [dates.value[0], dates.value.at(-1)]
  if (p.years.length !== 3) which.value = 'all'
  dialog.value.showModal()
}
defineExpose({ open })
async function run(label, fn) {
  if (busy.value) return
  error.value = ''
  message.value = ''
  busy.value = label
  const e = ++epoch
  const cancel = () => epoch !== e
  try {
    await new Promise((r) => setTimeout(r, 20))
    const progress = (j, y) => {
      if (!cancel()) busy.value = label + ' · ' + y + ' 年'
    }
    if (!cancel()) await fn(progress, cancel)
  } catch (e) {
    if (!cancel()) error.value = e.message
  } finally {
    if (!cancel()) busy.value = ''
  }
}
function compute() {
  run('逐年比较', async (progress, cancel) => {
    const s = await sequence(p.project, sequenceDates.value, p.zones, p.zone, progress, cancel)
    if (!cancel()) {
      timeline.value = s
      filter.value = ''
      sel.value = 0
    }
  })
}
const statusColors = ['#bbcecb', '#3387bf', '#d57722', '#9b5296']
const chart = computed(() => {
  const s = timeline.value
  if (!s) return null
  const key = metric.value
  const totals = new Map(),
    values = new Int32Array(s.nodes.length)
  const selected = sel.value
  for (const r of s.rows) {
    const v = key === 'status' ? statusOf(r) : r[key]
    values[r.key] = v
    totals.set(v, (totals.get(v) || 0) + r.count)
  }
  const colors = [],
    items = [...totals.keys()]
      .sort((a, b) => a - b)
      .map((v) => {
        const t = v / (s.years.length - 1),
          c =
            key === 'status'
              ? statusColors[v]
              : !v
                ? '#bbcecb'
                : '#' +
                  [Math.round(50 + 163 * t), Math.round(158 - 86 * t), Math.round(186 - 136 * t)]
                    .map((x) => x.toString(16).padStart(2, '0'))
                    .join('')
        colors[v] = rgba(c)
        return {
          color: c,
          name:
            key === 'status' ? statuses[v] : key === 'changes' ? v + ' 次' : v ? s.years[v] + ' 年' : '未变',
          count: totals.get(v),
        }
      })
  const pixels = {
    colorAt(k) {
      const i = s.keys[k]
      return !i ? 0 : selected ? (i === selected ? 0xff716a02 : 0xffe6e8e7) : colors[values[i]]
    },
  }
  return {
    pixels,
    items: !selected
      ? items
      : [
          { name: '所选路径', color: '#026a71', count: s.rows.find((r) => r.key === selected).count },
          {
            name: '其余路径',
            color: '#e7e8e6',
            count: s.total - s.rows.find((r) => r.key === selected).count,
          },
        ],
    values,
  }
})
const filtered = computed(
  () =>
    timeline.value?.rows.filter(
      (r) => !filter.value || threeType(timeline.value.path(r.key)) === filter.value,
    ) || [],
)
const pathName = (k) =>
  timeline.value
    .path(k)
    .map((i) => classes.value[i].name)
    .join(' → ')
const route = (k) => (timeline.value?.keys[k] ? pathName(timeline.value.keys[k]) : null)
const inspect = (k) => {
  sel.value = timeline.value.keys[k] || 0
}
function saveSequence() {
  const s = timeline.value,
    values = chart.value.values
  download(
    geoTiff(p.frame.grid, (k) => {
      const i = s.keys[k]
      if (!i) return null
      const v = values[i]
      return v && ['first', 'step'].includes(metric.value) ? s.years[v] : v
    }),
    p.region + names[metric.value] + '.tif',
  )
}
function importZones(e) {
  const f = e.target.files[0]
  e.target.value = ''
  if (f)
    run('读取边界', async (_, cancel) => {
      const doc = JSON.parse(await f.text()),
        z = zonesFrom(doc, p.frame.grid, geographic.value)
      if (cancel()) return
      emit('zones', { z, doc, geographic: geographic.value, name: f.name })
    })
}
function compare() {
  run('汇总区县', async () => {
    zonal.value = partition(p.frame.a, p.frame.b, classes.value.length, p.zones)
  })
}
const compareRows = computed(() =>
  zoneData.value?.data.slice(1).filter((_, i) => i % classes.value.length === chosen.value),
)
function batchRun() {
  run('计算相邻时期', async (progress, cancel) => {
    const t = await batch(p.project, p.zones?.mask, p.zone, p.area, p.unit, progress, cancel)
    if (!cancel()) tables.value = t
  })
}
function printConfig(key, val) {
  const print = {
    ...opts.value,
    [key]: Math.max(key === 'dpi' ? 72 : 600, Math.min(key === 'dpi' ? 1200 : 8000, Math.round(val))),
  }
  if (print.width * print.height > 36000000) {
    error.value = '画布请控制在 3600 万像素以内。'
    return
  }
  error.value = ''
  emit('change', { print })
}
function changeStyle(x, attr, value) {
  const styles = { ...p.settings.styles, [x.id]: { ...p.settings.styles[x.id], [attr]: value } }
  emit('change', { styles })
}
function reorder(i, j) {
  const order = p.items.map((v) => v.id)
  order.splice(j, 0, ...order.splice(i, 1))
  emit('change', { order: { ...p.settings.order, [p.mode]: order } })
}
function combine() {
  run('合成各年现状图', async (progress, cancel) => {
    const yrs = dates.value.filter((y) => picked.value.includes(y))
    const c = document.createElement('canvas'),
      ctx = c.getContext('2d')
    const cols = yrs.length <= 4 ? 2 : 3,
      rows = Math.ceil(yrs.length / cols),
      w = Math.floor(opts.value.width / cols),
      h = Math.floor(opts.value.height / rows)
    c.width = opts.value.width
    c.height = opts.value.height
    ctx.fillStyle = '#fff'
    ctx.fillRect(0, 0, c.width, c.height)
    const legend = classes.value.map((c, i) => ({
      ...c,
      id: 'class-' + i,
      ...p.settings.styles['class-' + i],
    }))
    const colors = legend.map((c) => rgba(c.color))
    const order = Array.isArray(p.settings.order?.annual) ? p.settings.order.annual : []
    legend.sort(
      (a, b) =>
        (order.includes(a.id) ? order.indexOf(a.id) : 1e6) -
        (order.includes(b.id) ? order.indexOf(b.id) : 1e6),
    )
    for (const [i, y] of yrs.entries()) {
      progress(i, y)
      const a = await p.project.load(y)
      if (cancel()) return
      const sheet = drawSheet(
        {
          grid: p.frame.grid,
          pixels: { colorAt: (k) => (p.zone && p.zones.mask[k] !== p.zone ? 0 : colors[a[k]] || 0) },
          source: p.project.source,
          legend,
          title: '(' + String.fromCharCode(97 + i) + ') ' + p.region + ' · ' + y + ' 年',
        },
        { width: w, height: h },
      )
      ctx.drawImage(sheet, (i % cols) * w, Math.floor(i / cols) * h)
    }
    const blob = await png(c, opts.value.dpi)
    if (cancel()) return
    if (combo.value) URL.revokeObjectURL(combo.value)
    combo.value = URL.createObjectURL(blob)
    download(blob, p.region + ' 多期对照 ' + yrs.join('-') + '.png')
  })
}
function provenance() {
  const q = p.project
  const meta = {
    软件版本: version,
    研究区: q.name,
    数据来源: q.source,
    数据说明: q.meta?.source,
    边界: q.region?.boundary || p.settings.zoneName,
    分区: p.region,
    年份: q.years,
    当前时期: p.years,
    网格: p.frame.grid,
    分类字典: q.classes,
    图层: p.mode,
    高亮索引: p.focus,
    初期筛选: p.start,
    导出规则:
      '分类原编码，转移值为初期索引 × 类数 + 末期索引 + 1，索引从 0 开始。涨落势为新增或减少的地类原编码。三期 1 至 5 为 AAA、ABB、AAB、ABA、ABC。连续模式 0 至 3 按图例顺序，年份 0 表示从未变化。',
    模式: statuses,
    参数: { ...p.settings, doc: undefined },
    分类算法: q.meta?.raw ? q.meta.algorithm : undefined,
    训练参数: q.meta?.raw
      ? {
          预览波段: q.meta.rgb.map((i) => i + 1),
          训练: '全部波段',
          随机森林: '51 棵，深度上限 14，种子 1234567',
          最大似然: '正则化协方差，等先验',
        }
      : undefined,
    精度: q.reports,
    [q.meta?.cloud?.local ? '本机影像分类' : '云端分类']: q.meta?.cloud,
    文件:
      q.files?.map(({ year, file }) => ({ year, name: file.name, size: file.size })) ||
      q.years.map((year) => ({ year, name: (q.clcd ? 'CLCD' : '分类') + '_' + year + '.tif' })),
    统计: '共同有效像元，投影平面面积。时间按输入的观测年份。',
    导出时间: new Date().toISOString(),
    逐年口径:
      '相邻观测值不同记一次，年份取后一观测年份。综合动态度按单向变化总面积 ÷ (2 × 共同有效面积 × 年数) 计算。',
  }
  jsonFile(meta, p.region + '-数据与参数记录')
}
function save() {
  run('封装原始影像', async (_, cancel) => {
    const files = await projectFiles(p.project)
    if (cancel()) return
    downloadProject({ files, meta: plain({ ...p.project.meta }) })
  })
}
</script>
<template>
  <dialog ref="dialog" class="land-dialog lab" @close="reset">
    <div class="split">
      <h2>{{ region }} · 研究工具</h2>
      <button @click="dialog.close()">关闭</button>
    </div>
    <nav class="segmented tabs">
      <button
        v-for="n in titles"
        :disabled="!!busy"
        :aria-pressed="tab === n"
        @click="($event) => {
          tab = n
          error = ''
          message = ''
        }"
      >
        {{ n }}
      </button>
    </nav>
    <div v-if="busy" class="bar">
      <strong role="status">{{ busy }}</strong
      ><button
        @click="($event) => {
          epoch++
          busy = ''
        }"
      >
        取消
      </button>
    </div>
    <p role="alert" v-if="error">{{ error }}</p>
    <p v-if="message">{{ message }}</p>
    <fieldset :disabled="!!busy">
      <section v-if="tab === '过程'">
        <h3>连续变化与具体路径</h3>
        <div class="bar">
          <select aria-label="分析时段" v-model="which">
            <option value="all">所有 {{ dates.length }} 期 · {{ dates[0] }} — {{ dates.at(-1) }}</option>
            <option v-if="years.length === 3" value="triple">当前三期 · {{ years.join(' / ') }}</option>
          </select>
          <button class="primary" @click="compute">分析变化过程</button>
        </div>
        <p>
          仅比较各期均有效的像元。首次和最后变化年份取观察到不同类别的后一年度。缺年不插值。选择主图的三期模式可在这里逐条查看对应路径。
        </p>
        <template v-if="timeline">
          <div class="stats">
            <div
              v-for="pair in [
                ['持续稳定', timeline.stable],
                ['至少变化一次', timeline.total - timeline.stable],
                ['至少变化两次', timeline.repeat],
                ['变后回到初类', timeline.returned],
              ]"
            >
              <small>{{ pair[0] }}</small
              ><strong>{{ number(pair[1] * area) }}</strong
              >{{ unit }}
            </div>
          </div>
          <div class="bar">
            <select aria-label="过程指标" v-model="metric" @change="sel = 0">
              <option v-for="(label, k) in names" :value="k">{{ label }}</option>
            </select>
            <button @click="sel = 0" v-if="sel">清除路径高亮</button>
            <button @click="layer.save()">过程图 PNG</button
            ><button @click="saveSequence">指标 GeoTIFF</button>
          </div>
          <div class="process-grid">
            <MapSheet
              ref="layer"
              :title="
                region +
                ' ' +
                sequenceDates[0] +
                '—' +
                sequenceDates.at(-1) +
                ' ' +
                names[metric] +
                (sel ? ' · ' + pathName(sel) : '')
              "
              :grid="frame.grid"
              :pixels="chart.pixels"
              :inspect="route"
              :legend="chart.items"
              :source="project.source"
              :options="opts"
              @pick="inspect"
            />
            <div class="legend-scroll">
              <div v-for="item in chart.items" class="swatch">
                <i :style="{ background: item.color }"></i>{{ item.name
                }}<strong>{{ percent(item.count, timeline.total) }}</strong>
              </div>
            </div>
          </div>
          <p v-if="sel">{{ pathName(sel) }}</p>
          <div class="bar">
            <strong>{{ filtered.length }} 条路径</strong>
            <select v-if="timeline.years.length === 3" aria-label="三期路径" v-model="filter">
              <option value="">全部模式</option>
              <option v-for="x in ['AAA', 'ABB', 'AAB', 'ABA', 'ABC']">{{ x }}</option>
            </select>
            <button @click="csv(pathRows(timeline, classes, area, unit), suffix + '完整路径')">
              导出全部路径
            </button>
            <button :disabled="!offset" @click="offset -= 10">上一页</button
            ><button :disabled="offset + 10 >= filtered.length" @click="offset += 10">下一页</button>
          </div>
          <div class="sheet-scroll">
            <table>
              <thead>
                <tr>
                  <th>面积 / {{ unit }}</th>
                  <th>次数</th>
                  <th v-for="y in timeline.years">{{ y }}</th>
                </tr>
              </thead>
              <tbody>
                <tr
                  v-for="r in filtered.slice(offset, offset + 10)"
                  class="path-row"
                  :class="{ picked: r.key === sel }"
                  @click="sel = r.key"
                >
                  <td>
                    <button>{{ number(r.count * area) }}</button>
                  </td>
                  <td>{{ r.changes }}</td>
                  <td v-for="i in timeline.path(r.key)" :title="classes[i].name">
                    <i :style="{ background: classes[i].color }"></i>{{ classes[i].name }}
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
        </template>
      </section>
      <section v-if="tab === '分区'">
        <h3>行政区与自定义分区</h3>
        <div class="bar">
          <select aria-label="边界坐标" v-model="geographic">
            <option :value="true">WGS 84 经纬度</option>
            <option :value="false">与栅格相同投影</option></select
          ><button class="outline" @click="file.click()">导入分区 GeoJSON</button
          ><input type="file" accept=".json,.geojson" hidden ref="file" @change="importZones" />
        </div>
        <p>
          使用面或多面要素，按像元中心归属，重叠处取首个分区。请提供 name 和 code
          属性。强度以图幅内分区覆盖面积为分母，并列出有效覆盖率。
        </p>
        <template v-if="zones"
          ><p>{{ settings.zoneName }} · {{ zones.zones.length - 1 }} 个分区 · {{ zones.overlap }} 次重叠</p>
          <div class="bar">
            <select
              aria-label="分析范围"
              :value="zone"
              @change="($event) => {
                emit('scope', +$event.target.value)
                dialog.close()
              }"
            >
              <option v-for="z in zones.zones" :value="z.id">{{ z.name }}</option>
            </select>
            <button class="primary" @click="compare">对比全部分区</button
            ><small>{{ bounds.join(' — ') }}</small>
          </div>
          <template v-if="zonal"
            ><div class="bar">
              <select aria-label="对比地类" v-model="chosen">
                <option v-for="(c, i) in classes" :value="i">{{ c.name }}</option>
              </select>
              <button @click="csv(zoneData.data, project.name + bounds.join('-') + '分区涨落势')">
                分区统计 CSV
              </button>
              <button @click="csv(zoneData.matrix, project.name + bounds.join('-') + '分区转移矩阵')">
                各区矩阵 CSV
              </button>
            </div>
            <div class="sheet-scroll">
              <table>
                <thead>
                  <tr>
                    <th v-for="h in zoneData.data[0]">{{ h }}</th>
                  </tr>
                </thead>
                <tbody>
                  <tr v-for="row in compareRows">
                    <td v-for="v in row">{{ v }}</td>
                  </tr>
                </tbody>
              </table>
            </div>
            <p>单年现状仅比较各区当年面积。多期比较使用所选首末年共同有效区。</p></template
          >
        </template>
      </section>
      <section v-if="tab === '制图'">
        <h3>面积与图幅</h3>
        <div class="bar">
          <select aria-label="面积单位" :value="unit" @change="emit('change', { unit: $event.target.value })">
            <option>公顷</option>
            <option>平方千米</option>
          </select>
          <label v-for="(v, k) in { width: '宽 px', height: '高 px', dpi: 'DPI' }"
            >{{ v }}
            <input
              type="number"
              :aria-label="v"
              :value="opts[k]"
              @change="printConfig(k, +$event.target.value)"
          /></label>
        </div>
        <small>输出上限 3600 万像素。导出保持比例，空白处留白。DPI 范围为 72 至 1200。</small>
        <h3>当前图例</h3>
        <p>名称和颜色按类别或转移方向保存，跨期沿用。箭头仅改变图例顺序，统计仍按原始地类和面积排序。</p>
        <div class="style-list">
          <div v-for="(x, i) in items" :key="x.id" class="bar">
            <input
              type="color"
              aria-label="图例颜色"
              :value="x.color"
              @change="changeStyle(x, 'color', $event.target.value)"
            />
            <input
              aria-label="图例名称"
              maxlength="60"
              :value="x.name"
              @change="changeStyle(x, 'name', $event.target.value.trim() || x.name)"
            />
            <button :disabled="!i" @click="reorder(i, i - 1)">上移</button
            ><button :disabled="i === items.length - 1" @click="reorder(i, i + 1)">下移</button>
          </div>
        </div>
        <button @click="emit('change', { styles: {}, order: {} })">恢复默认图例</button>
        <h3>多期现状图并排对照</h3>
        <div class="bar">
          <label v-for="y in dates"><input type="checkbox" v-model="picked" :value="y" /> {{ y }}</label>
        </div>
        <button class="primary" :disabled="picked.length < 2 || picked.length > 9" @click="combine">
          生成并下载组合图（2 至 9 期）
        </button>
        <img v-if="combo" class="wide" :src="combo" alt="多期现状组合图预览" />
      </section>
      <section v-if="tab === '批量'">
        <h3>全时段统计</h3>
        <p>
          输出 {{ dates.length }} 期地类面积、{{
            dates.length - 1
          }}
          个相邻时段的全部转移方向与概率，包含未变化和零面积组合。当前范围为{{ region }}。
        </p>
        <button class="primary" @click="batchRun">计算全部年份</button>
        <div class="bar" v-if="tables">
          <button @click="csv(tables.yearly, region + '各年现状')">年度面积 CSV</button
          ><button @click="csv(tables.pairs, region + '相邻时期矩阵')">相邻转移 CSV</button>
        </div>
        <h3>地理数据与复算</h3>
        <p>
          GeoTIFF 按原始网格导出完整图层，不随高亮和缩放裁切。转移编码从 1
          开始，按初期行、末期列排列。详细规则见参数记录。
        </p>
        <div class="bar">
          <button @click="emit('raster')">当前图层 GeoTIFF</button
          ><button @click="provenance">导出数据与参数记录</button>
        </div>
      </section>
      <ClcdComparison ref="comparison" v-if="tab === 'CLCD 对照'" :project="project" :region="region" :zone="zone" :mask="zones?.mask" />
      <section v-if="tab === '项目'">
        <h3>{{ project.name }}</h3>
        <p>{{ project.source }} · {{ dates.length }} 期 · {{ frame.grid.w }} × {{ frame.grid.h }} 像元</p>
        <p>{{ saveStatus }}。项目包含原始影像、标注、字典与分析设置，仅供本机使用，请谨慎分享。</p>
        <div class="bar">
          <button class="primary" @click="save">下载完整项目</button
          ><button @click="provenance">数据来源与参数</button>
          <button @click="emit('about')">关于软件</button>
        </div>
        <Accuracy v-for="record in project.meta?.cloud?.records" :key="record.year" :record="record" :classes="classes"/>
        <Report v-if="project.reports?.length" :reports="project.reports" :classes="classes" />
      </section>
    </fieldset>
  </dialog>
</template>
