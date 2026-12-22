<script setup>
import { ref, computed, watch, onMounted, onUnmounted } from 'vue'
import { storage, plain, jsonFile } from '../archive.js'
import { download } from '../analysis.js'
import {
  api,
  initial,
  period,
  roles,
  formula,
  stepNames,
  stages,
  sensors,
  fingerprint,
  validRun,
  handoff,
  cleanGeometry,
  version,
} from './flow.js'
import SceneMap from './SceneMap.vue'
import DistrictPicker from './DistrictPicker.vue'
import { clcdClasses } from '../clcd.js'
import { referenceFor } from './reference.js'
import Accuracy from './Accuracy.vue'
import './cloud.css'
const emit = defineEmits(['apply', 'close', 'practice'])
const props = defineProps(['importError', 'busy', 'existing'])
const state = ref({
  name: '无棣县局部',
  project: '',
  plan: initial(),
  runs: {},
  history: [],
  sync: null,
})
const plan = computed(() => state.value.plan),
  runs = computed(() => state.value.runs)
const index = ref(0),
  p = computed(() => plan.value.periods[index.value]),
  year = computed(() => p.value.year)
const tab = ref(0),
  tabs = ['范围与影像', '标注样本', '训练与检验', '生成图谱']
const login = ref({}),
  loading = ref(false),
  error = ref(''),
  note = ref(''),
  saved = ref(''),
  estimate = ref(null)
const layer = ref('true'),
  tool = ref('pan'),
  parcel = ref(''),
  source = ref('影像目视判读（功能演示）'),
  code = ref(1),
  role = ref('train'),
  picked = ref(-1),
  past = []
const asset = ref(''),
  boundary = ref(''),
  upload = ref(null),
  bucket = ref(''),
  target = ref(''),
  fromYear = ref(2020)
const localProgress = ref('')
const selected = computed(() => plan.value.samples[picked.value])
const labels = computed(() =>
  plan.value.samples.map((s, i) => ({ ...s, i })).filter((s) => s.year === year.value)
)
const online = computed(() => login.value.connected && login.value.project === state.value.project)
const current = (stage, y = year.value) => {
  const job = validRun(plan.value, runs.value, y, stage)
  return job?.project === state.value.project ? job : null
}
const restoring = ref(false), catalog = ref(null), display = ref('idle'), retryMap = ref(0)
const reference = computed(() => referenceFor(catalog.value, plan.value.area, year.value, layer.value))
const scene = computed(() => current('preview'))
const visibleScene = computed(() => !!scene.value && online.value && display.value === 'ready')
const localCover = computed(() => reference.value && !reference.value.photo && (!online.value || !scene.value || display.value === 'failed'))
const missingYears = computed(() => [2020, 2021, 2022, 2023, 2024, 2025].filter(y => !plan.value.periods.some(p => p.year === y)))
function fillYears() {
  const currentYear = year.value
  plan.value.periods = [...plan.value.periods, ...missingYears.value.map(period)].sort((a, b) => a.year - b.year)
  index.value = plan.value.periods.findIndex(p => p.year === currentYear)
}
const queried = computed(() => plan.value.periods.every((v) => current('preview', v.year)))
const reports = computed(() => current('test')?.result || current('validate')?.result)
const active = (j) => j && !['成功', '失败', '已取消'].includes(j.state)
const jobs = computed(() => Object.values(runs.value).flatMap((x) => Object.values(x)))
const running = computed(() => jobs.value.some(active))
const ready = computed(() => plan.value.periods.every((v) => current('test', v.year)))
const channel = computed(() =>
  plan.value.periods.map((v) => ({ year: v.year, job: Object.values(runs.value[v.year] || {}).at(-1) }))
)
let destroyed = false,
  timer,
  auto = false
// 在线预览会先查询场景，再请求多张瓦片。以影像真正可见为终点，不把查询成功误报为出图。
const canPractice = computed(() => [2020, 2025].every(y => catalog.value?.scenes?.[y]?.practice))
const connecting = ref(false)
const previewing = computed(() => jobs.value.some(j => active(j) && j.stage === 'preview'))
const waitingForMap = computed(() => connecting.value || restoring.value || previewing.value ||
  (online.value && !!scene.value && display.value === 'loading'))
const elapsed = ref(0)
let clock
watch(waitingForMap, (waiting) => {
  clearInterval(clock)
  elapsed.value = 0
  if (!waiting) return
  const start = Date.now()
  clock = setInterval(() => { elapsed.value = Math.floor((Date.now() - start) / 1000) }, 1000)
})
function warn(e) {
  const msg = e?.message || String(e)
  error.value = /[一-龥]/.test(msg) ? msg : '无法处理这份数据，请核对文件格式和内容后重试。'
  document.querySelector('.cloud-shell aside')?.scrollTo(0, 0)
}
async function perform(fn) {
  error.value = ''
  note.value = ''
  loading.value = true
  try {
    await fn()
  } catch (e) {
    warn(e)
  } finally {
    loading.value = false
  }
}
function save() {
  if (auto)
    storage('gee-work', plain(state.value))
      .then(() => (saved.value = '本机草稿已保存'))
      .catch(() => (saved.value = '缓存不可用，请导出备份'))
}
watch(state, save, { deep: true })
watch(
  () =>
    JSON.stringify([
      plan.value.area,
      plan.value.epsg,
      plan.value.scale,
      plan.value.periods,
      plan.value.classes,
    ]),
  () => {
    estimate.value = null
    clearTimeout(timer)
    timer = setTimeout(estimateGrid, 400)
  },
  { immediate: true }
)
async function estimateGrid() {
  const conf = JSON.stringify({ ...plan.value, samples: [] })
  try {
    const data = await api('estimate', JSON.parse(conf))
    if (conf === JSON.stringify({ ...plan.value, samples: [] })) estimate.value = data
  } catch (e) {
    if (conf === JSON.stringify({ ...plan.value, samples: [] })) estimate.value = { error: e.message }
  }
}
watch([year, tab], () => {
  tool.value = 'pan'
  picked.value = -1
  error.value = ''
})
function switchYear() {
  const v = p.value
  if (!Number.isInteger(v.year) || v.year < 1 || v.year > 9999) return
  for (const key of ['start', 'end']) v[key] = String(v.year).padStart(4, '0') + v[key].slice(4)
  if (!available(v.sensor)) v.sensor = Object.keys(sensors).find(available)
}
function available(key) {
  const [a, b] = sensors[key]
  return year.value >= a && year.value <= b && (key === 'asset' || year.value <= new Date().getFullYear())
}
function addYear() {
  const y = Math.max(...plan.value.periods.map((v) => v.year)) + 1
  plan.value.periods.push(period(y))
  index.value = plan.value.periods.length - 1
}
function dropYear() {
  const i = index.value
  if (labels.value.length) return warn('请先备份并删除当年标注。')
  index.value = 0
  plan.value.periods.splice(i, 1)
}
function connect(change = false, storage = false) {
  perform(async () => {
    if (!state.value.project) throw Error('请填写你有权限使用的 Google Cloud 项目 ID。')
    connecting.value = true
    try {
      login.value = await api('connect', { project: state.value.project, switch: change, storage })
      if (display.value === 'failed') retryMap.value++
    } catch (e) {
      login.value = await api('status').catch(() => ({}))
      throw e
    } finally {
      connecting.value = false
    }
    note.value = '已通过 Earth Engine 连接测试。'
  })
}
async function retryScene() {
  await perform(async () => {
    login.value = await api('status')
    if (!online.value && login.value.saved && !login.value.connected)
      login.value = await api('connect', { project: state.value.project, resume: true })
    if (!online.value) throw Error('请先连接当前 Google Cloud 项目。')
    retryMap.value++
  })
}
async function statusJob(j) {
  if (j.polling) return
  j.polling = true
  try {
    while (!destroyed && active(j)) {
      const result = await api('jobs/' + j.id)
      Object.assign(j, result)
      if (active(j)) await new Promise((resolve) => setTimeout(resolve, 1200))
    }
    if (j.state === '失败') warn(j.year + ' 年 · ' + j.detail)
  } finally {
    delete j.polling
  }
}
async function queue(stage, y, retry = false) {
  const prev = stages[stages.indexOf(stage) - 1]
  const parent = prev ? current(prev, y)?.id : ''
  if (prev && !parent) throw Error('请先完成 ' + y + ' 年的' + stepNames[prev] + '。')
  // 必须从响应式对象中取回新建的年度记录，任务轮询才能触发视图更新。
  runs.value[y] ??= {}
  const chain = runs.value[y]
  const signature = fingerprint(plan.value, y, stage)
  const old = chain[stage]
  if (retry && (!old || old.signature !== signature || old.parent !== parent))
    throw Error('配置已变化，请重新提交当前步骤。')
  const data = plain(plan.value)
  if (stage === 'preview') data.samples = []
  const { id } = retry
    ? await api('jobs/' + old.id + '/retry', {})
    : await api('jobs', { stage, year: y, parent, plan: data, confirmed: true })
  for (const k of stages.slice(stages.indexOf(stage))) {
    if (chain[k]) state.value.history.push({ id: chain[k].id, stage: k, year: y, state: chain[k].state })
    delete chain[k]
  }
  chain[stage] = { id, year: y, stage, signature, parent, state: '排队' }
  return statusJob(chain[stage])
}
function run(stage, all = false, retry = false) {
  perform(async () => {
    if (!online.value) throw Error('请先连接 Google Earth Engine。')
    if (!estimate.value) {
      clearTimeout(timer)
      await estimateGrid()
    }
    if (!estimate.value?.w) throw Error(estimate.value?.error || '请先检查目标网格。')
    const list = all ? plan.value.periods.map((v) => v.year).filter((y) => !current(stage, y)) : [year.value]
    if (!list.length) return
    const msg = {
      preview: '提交研究区边界、影像参数和网格到 GEE，按需读取瓦片。',
      validate: '提交研究区与当年训练、验证样本的几何和类别到 GEE。测试集不参与调参。',
      test: '确认验证通过并锁定模型？将提交独立测试样本。此后如调参，需要更换测试地块。',
      export: '提交已确认的计算参数，仅回传单波段分类成果。',
    }[stage]
    if (!confirm(list.join('、') + ' 年 · ' + msg)) return
    const outcomes = await Promise.allSettled(list.map((y) => queue(stage, y, retry)))
    const failure = outcomes.find((x) => x.status === 'rejected')
    if (failure) throw failure.reason
    if (stage === 'export' && plan.value.periods.every((v) => current(stage, v.year))) await apply()
  })
}
async function apply() {
  if (destroyed) return
  const bundle = await handoff(plain(plan.value), plain(runs.value), state.value.name)
  emit('apply', bundle)
}
function resume() {
  for (const j of jobs.value.filter(active)) {
    delete j.polling
    statusJob(j).catch(warn)
  }
}
function undoable() {
  past.push(plain(plan.value.samples))
  if (past.length > 40) past.shift()
}
function select(i) {
  picked.value = i
  const item = selected.value
  if (item) {
    parcel.value = item.parcel
    code.value = item.code
    source.value = item.source
    role.value = item.role
  }
  tool.value = 'pan'
}
function commit(geometry, replace = false) {
  if (!source.value.trim()) return warn('请填写标签来源。')
  if (
    !visibleScene.value &&
    !confirm('当前没有本年影像预览。样本将标为待复核，连接并核对后方可训练。')
  )
    return
  if (!plan.value.classes.some((c) => c.code === code.value)) return warn('请重新选择样本地类。')
  const value = {
    year: year.value,
    geometry,
    parcel: parcel.value.trim() || 'P-' + crypto.randomUUID().slice(0, 8),
    source: source.value.trim(),
    code: code.value,
    role: role.value,
    reviewed: visibleScene.value,
  }
  undoable()
  if (replace) plan.value.samples.splice(picked.value, 1, value)
  else plan.value.samples.push(value)
  picked.value = -1
  parcel.value = ''
  error.value = ''
}
function setArea(area, codes = []) {
  plan.value.area = area
  state.value.codes = codes
  tool.value = 'pan'
  picked.value = -1
}
function chooseArea({ codes, name }) {
  if (plan.value.samples.length &&
      !confirm('切换研究区会保留已有样本并标为待复核。请移除范围外的样本后再训练。继续吗？')) return
  perform(async () => {
    const region = await api('reference/area', { codes, periods: plan.value.periods.length })
    if (destroyed) return
    setArea(region.area, codes)
    state.value.name = name
    plan.value.epsg = region.epsg
    plan.value.scale = region.scale
    for (const sample of plan.value.samples) sample.reviewed = false
    past.length = 0
    note.value = '已按 CTAmap 2025 县界定位。当前网格 ' + region.scale + ' 米，可在下方调整。'
  })
}
const canUseLocal = computed(() => plan.value.epsg === 32650 && plan.value.scale >= 30 &&
  plan.value.periods.every(p => catalog.value?.clcd.includes(p.year)) && !!reference.value)
function useLocal() {
  perform(async () => {
    const sourcePlan = plain({ ...plan.value, samples: [] })
    if (!state.value.name.trim()) throw Error('请填写研究区名称。')
    const files = []
    try {
      for (const { year } of sourcePlan.periods) {
        localProgress.value = '正在按研究区裁剪 ' + year + ' 年 CLCD…'
        const body = await api('reference/clcd/' + year, sourcePlan, true)
        if (destroyed) return
        files.push({ year, file: new File([body], 'CLCD_' + year + '.tif', { type: 'image/tiff' }) })
      }
      emit('apply', { files, meta: {
        name: state.value.name.trim(), source: 'CLCD · 本机已有地类 · 最近邻 ' + sourcePlan.scale + ' m',
        complete: true, raw: false, clcd: false, samples: [],
        classes: clcdClasses().map(c => ({ ...c, mapping: String(c.code) })),
      } })
    } finally {
      localProgress.value = ''
    }
  })
}
function draw(geo) {
  if (loading.value || running.value || props.busy) return
  if (tool.value === 'area') {
    setArea(geo)
    state.value.name = '自绘研究区'
    return
  }
  commit(geo, picked.value >= 0)
}
function reuse() {
  const items = plan.value.samples.filter((s) => s.year === fromYear.value)
  if (!items.length || fromYear.value === year.value) return warn('请选择另一个有标注的年份。')
  undoable()
  plan.value.samples.push(...items.map((s) => ({ ...plain(s), year: year.value, reviewed: false })))
}
function removeSample(i) {
  undoable()
  plan.value.samples.splice(i, 1)
  picked.value = -1
}
function importDoc(e, kind) {
  const file = e.target.files[0]
  e.target.value = ''
  if (!file) return
  perform(async () => {
    // 先完整解析和校验候选数据，失败时保留当前研究区、标注和可用的云端结果。
    if (!file.size) throw Error(file.name + ' 为空，请重新选择完整文件。')
    let data
    try {
      data = JSON.parse(await file.text())
      if (!data || typeof data !== 'object' || Array.isArray(data)) throw Error()
    } catch {
      throw Error(file.name + ' 无法解析，请选择完整的 JSON 或 GeoJSON 文件。当前草稿已保留。')
    }
    if (kind === 'area') {
      const area = cleanGeometry(data)
      await api('estimate', { ...plain(plan.value), area, samples: [] })
      if (plan.value.samples.length && !confirm('边界将更新，原样本会保留并标为待复核。继续吗？')) return
      setArea(area)
      for (const sample of plan.value.samples) sample.reviewed = false
      past.length = 0
      state.value.name = file.name.replace(/\.(geo)?json$/i, '')
    }
    else if (kind === 'draft') {
      await draft(data)
    } else await install(data)
  })
}
async function draft(data) {
  if (typeof data.name !== 'string' || !data.name.trim()) throw Error('请检查草稿名称。')
  if (running.value) throw Error('请等待本次任务结束。')
  if (!data.plan) throw Error('缺少影像参数，请选择由“备份草稿”导出的 JSON。')
  const checked = await api('check-import', data.plan)
  if (!confirm('替换当前工作区的参数和样本？已生成图谱保持不变，重新计算需要重新查询影像。')) return
  index.value = 0
  past.length = 0
  picked.value = -1
  tool.value = 'pan'
  tab.value = 0
  state.value = { ...state.value, name: data.name, plan: checked, codes: [], runs: {}, history: [], sync: null }
  code.value = plan.value.classes[0].code
}
async function install(data) {
  if (data.type === 'FeatureCollection') {
    if (!Array.isArray(data.features) || !data.features.length) throw Error('GeoJSON 没有样本，请检查要素列表。')
    data = {
      classes: plan.value.classes,
      samples: data.features.map((f) => ({ ...f?.properties, geometry: f?.geometry, reviewed: false })),
    }
  }
  if (!Array.isArray(data.samples) || !data.samples.length || !Array.isArray(data.classes))
    throw Error('未找到样本和地类字典，请选择“导出样本”生成的文件。当前标注已保留。')
  const checked = await api('check-import', { ...plain(plan.value), classes: data.classes, samples: data.samples })
  if (plan.value.samples.length && !confirm('导入将替换当前标注与字典，请先备份。继续吗？')) return
  plan.value.classes = checked.classes
  plan.value.samples = checked.samples
  code.value = checked.classes[0].code
  picked.value = -1
  past.length = 0
}
async function checkSync() {
  const s = state.value.sync
  s.state = (await api('sync/' + s.id)).state
}
function saveAsset() {
  if (!confirm('将全部年份的样本几何、用途、地块标识、来源和字典保存到 ' + asset.value + '？')) return
  perform(async () => {
    const r = await api('samples/save', {
      path: asset.value,
      classes: plan.value.classes,
      samples: plan.value.samples,
      confirmed: true,
    })
    state.value.sync = { ...r, path: asset.value, state: '已提交' }
    await checkSync()
  })
}
function sendImage() {
  const f = upload.value
  if (
    !f ||
    !confirm(
      '上传完整文件 ' +
        f.name +
        '（' +
        f.size +
        ' 字节）到 gs://' +
        bucket.value +
        '/landatlas/ 并导入 ' +
        target.value +
        '？不会自动删除暂存文件，已有存储服务可能产生费用。'
    )
  )
    return
  perform(async () => {
    const data = new FormData()
    for (const [k, v] of Object.entries({
      file: f,
      bucket: bucket.value,
      path: target.value,
      confirmed: 'true',
    }))
      data.append(k, v)
    const r = await api('upload', data)
    state.value.sync = { ...r, path: target.value, state: '已提交' }
    await checkSync()
  })
}
onMounted(async () => {
  const referenceReady = api('reference').then((v) => (catalog.value = v)).catch(() => {
    catalog.value = { scenes: {}, clcd: [], counties: [], warnings: ['本机参考数据暂不可用，请检查本机服务和地区文件。'] }
  })
  await perform(async () => {
    const old = await storage('gee-work').catch(() => null)
    if (old) {
      state.value = old
      code.value = old.plan.classes[0]?.code
      resume()
    }
    auto = true
    const [status] = await Promise.all([api('status'), referenceReady])
    login.value = status
    if (!state.value.project && status.connected) state.value.project = status.project
  })
  // 仅恢复已有项目和已授权的账号。恢复失败不弹 OAuth 窗口，不创建新任务。
  if (!destroyed && login.value.saved && !login.value.connected && state.value.project) {
    restoring.value = true
    try {
      login.value = await api('connect', { project: state.value.project, resume: true })
    } catch (e) {
      note.value = 'GEE 自动恢复失败。' + e.message + ' 可点连接测试重试。'
    } finally {
      restoring.value = false
    }
  }
})
onUnmounted(() => {
  destroyed = true
  clearInterval(clock)
  clearTimeout(timer)
})
</script>

<template>
  <div class="cloud-shell">
    <header class="split">
      <div><strong>GEE 在线分类</strong>　<small>LandAtlas V{{ version }}</small></div>
      <div class="cloud-actions">
        <small>{{ saved }}</small
        ><button @click="jsonFile({ name: state.name, plan }, '云端分类草稿')">备份草稿</button>
        <button
          v-if="props.existing"
          :disabled="loading || running"
          @click="perform(() => draft({ name: props.existing.name, plan: props.existing.cloud.plan }))"
        >
          载入当前项目参数与样本
        </button>
        <button :disabled="loading || running" @click="$refs.backup.click()">导入草稿</button
        ><input ref="backup" type="file" hidden @change="importDoc($event, 'draft')" />
        <button :disabled="busy" @click="emit('close')">返回本地导入 ×</button>
      </div>
    </header>
    <nav aria-label="云端分类步骤">
      <button v-for="(s, i) in tabs" :aria-current="tab === i ? 'step' : undefined" @click="tab = i">
        <b>{{ i + 1 }}</b
        >{{ s }}
      </button>
    </nav>
    <div class="cloud-body">
      <section class="map-side">
        <div class="split map-head">
          <strong>{{ state.name }} · {{ year }}</strong>
          <strong v-if="localCover" class="linked">CLCD 地类图</strong>
          <select v-else v-model="layer" aria-label="预览图层">
            <option value="true">真彩色</option>
            <option value="false">近红外假彩色</option>
            <option value="obs" :disabled="!online || !scene">有效观测次数</option>
            <option value="missing" :disabled="!online || !scene">缺测分布</option>
          </select>
        </div>
        <SceneMap
          :area="plan.area"
          :run="online && scene?.id"
          :reference="reference"
          :retry="retryMap"
          @display="display = $event"
          :layer="layer"
          :samples="plan.samples"
          :classes="plan.classes"
          :tool="tool"
          :year="year"
          :selected="picked"
          @draw="draw"
          @select="select"
          @error="warn"
        />
        <div v-if="waitingForMap && elapsed >= 12" class="map-delay">
          <span>{{ connecting || restoring ? '正在连接 GEE' : previewing ? '正在查询影像' : '正在加载地图' }} · 已等 {{ elapsed }} 秒。{{ reference && !visibleScene ? '本机参考图仅供定位。' : '可继续等待。' }}</span>
          <button v-if="canPractice" :disabled="busy" @click="emit('practice')">无棣局部离线练习</button>
        </div>
        <div class="map-caption">
          <span v-if="display === 'failed'">
            云端影像加载失败，{{ reference ? '已显示本机参考图' : '仅显示边界' }}。
            <button :disabled="restoring || loading" @click="retryScene">重试地图</button>
          </span>
          <span v-else-if="!scene || !online">
            {{ reference ? '本机参考图仅供定位' : '仅显示边界与标注' }} ·
            {{ restoring ? '正在恢复 GEE 连接…' : !online ? '连接 GEE 后查看云端影像' : '查询本年影像后可标注' }}
          </span>
          <span v-else-if="!visibleScene">正在加载 GEE 影像，完成后自动切换…</span>
          <span v-else
            >区内 GEE · {{ scene.result.items.length }} 景 · 有效覆盖
            {{ (100 * scene.result.coverage.valid).toFixed(1) }}% · 平均观测
            {{ scene.result.coverage.obs.toFixed(1) }} 次
            {{
              layer === 'missing'
                ? ' · 红色为缺测，绿色为有效'
                : layer === 'obs'
                ? ' · 红至绿表示由少到多'
                : ''
            }}</span
          >
          <span v-if="visibleScene && reference">区外 · {{ reference.label }}</span>
          <span v-if="tool !== 'pan'"
            >{{ tool === 'point' ? '单击落点' : '单击添加顶点，完成后闭合'
            }}{{ picked >= 0 ? ' · 重绘所选样本' : '' }}</span
          >
        </div>
        <div v-if="localCover" class="cover-key">
          <span v-for="c in clcdClasses()" :key="c.code"><i :style="{ background: c.color }"></i>{{ c.name }}</span>
        </div>
        <div class="period-row">
          <button v-for="(v, i) in plan.periods" :aria-pressed="i === index" @click="index = i">
            {{ v.year }} <small>{{ v.sensor }}</small
            ><i v-if="current('test', v.year)">✓</i></button
          ><button v-if="tab === 0" :disabled="loading || running || busy" @click="addYear">＋ 年份</button>
          <button v-if="tab === 0 && missingYears.length && canUseLocal" class="fill-years"
            :disabled="loading || running || busy" @click="fillYears">补齐 2020—2025</button>
        </div>
        <div class="job-list">
          <div v-for="{ year: y, job: j } in channel" class="split">
            <button @click="index = plan.periods.findIndex((v) => v.year === y)">{{ y }} 年</button>
            <span v-if="j"
              >{{ stepNames[j.stage] }} ·
              {{ j.state === '成功' && !current(j.stage, y) ? '配置已变更' : j.stage === 'preview' && j.state === '成功' ? '查询完成' : j.state }} {{ j.detail }}</span
            ><small v-else>待查询</small>
            <button v-if="active(j)" @click="api('jobs/' + j.id + '/cancel', {}).catch(warn)">取消</button>
            <button
              v-else-if="j && ['失败', '已取消'].includes(j.state)"
              :disabled="loading || !online"
              @click="() => {
                index = plan.periods.findIndex((v) => v.year === y)
                run(j.stage, false, true)
              }"
            >
              重试该年
            </button>
          </div>
          <button v-if="running && !loading" @click="resume">恢复任务进度</button>
        </div>
      </section>
      <aside :key="tab">
        <div class="split">
          <strong>{{ tabs[tab] }}</strong
          ><span :class="online ? 'linked' : 'offline'">{{
            online ? '已连接 · ' + state.project : restoring ? '正在恢复连接…' : '未连接'
          }}</span>
        </div>
        <div v-if="error || importError" class="cloud-error" role="alert">{{ error || importError }}</div>
        <p v-if="catalog?.warnings?.length && tab === 0" role="status">{{ catalog.warnings.join(' ') }}</p>
        <p v-if="note" role="status">{{ note }}</p>
        <p v-if="loading || busy" role="status">
          {{
            localProgress || (running
              ? '正在处理，请查看各年进度。'
              : busy
              ? '正在校验回传成果…'
              : '请求处理中。授权时请查看浏览器。')
          }}
        </p>
        <fieldset :disabled="loading || running || busy">
          <template v-if="tab === 0">
            <DistrictPicker v-if="catalog?.counties?.length" :catalog="catalog" :selected="state.codes" @choose="chooseArea" />
            <div class="cloud-actions map-processing">
              <button class="primary" :disabled="!online || !estimate?.w || queried" @click="run('preview', true)">
                {{ queried ? '已查询全部年份' : '查询 GEE 影像' }}
              </button>
              <button v-if="scene" :disabled="!online" @click="run('preview')">刷新本年</button>
              <button v-if="canUseLocal" :disabled="!estimate?.w" @click="useLocal">本机 CLCD 生成图谱</button>
            </div>
            <small v-if="canUseLocal">本机计算按当前范围和年份裁剪已有地类图，不进行 GEE 训练。</small>
            <div v-if="canPractice" class="practice-link">
              <button @click="emit('practice')">本机影像选样分类</button>
              <small>无棣局部 · 2020 和 2025 年 · 可离线练习</small>
            </div>
            <label>Google Cloud 项目 ID<input v-model.trim="state.project" :disabled="restoring" placeholder="填写自己的项目 ID" /></label>
            <div class="cloud-actions">
              <button class="primary" :disabled="restoring" @click="connect()">
                {{ login.saved ? '连接测试' : 'Google 授权并连接' }}</button
              ><button :disabled="restoring" @click="connect(true)">切换账号</button
              ><button v-if="login.saved" :disabled="restoring" @click="perform(async () => (login = await api('logout', {})))">
                退出
              </button>
            </div>
            <small
              >授权会打开 Google 页面。本机保存独立凭据。查询仅提交边界和筛选参数，不会自动上传文件。</small
            >
            <h3>研究区与共同网格</h3>
            <input v-model.trim="state.name" aria-label="研究区名称" maxlength="40" />
            <div class="cloud-actions">
              <button :aria-pressed="tool === 'area'" @click="tool = tool === 'area' ? 'pan' : 'area'">
                {{ tool === 'area' ? '取消绘制' : '绘制研究区' }}
              </button>
              <button @click="$refs.geo.click()">导入 GeoJSON</button
              ><input ref="geo" type="file" hidden @change="importDoc($event, 'area')" />
              <button
                @click="() => {
                  setArea(initial().area)
                  plan.scale = 30
                  state.name = '无棣县局部'
                  plan.epsg = 32650
                }"
              >
                无棣示例范围
              </button>
            </div>
            <details>
              <summary>使用 GEE 边界资产</summary>
              <input placeholder="projects/…/assets/…" v-model.trim="boundary" /><button
                :disabled="!online"
                @click="perform(async () => (setArea(await api('boundary', { path: boundary }))))"
              >
                读取边界
              </button>
            </details>
            <div class="pair">
              <label>投影 EPSG<input type="number" v-model.number="plan.epsg" /></label
              ><label>像元边长（米）<input type="number" min="1" v-model.number="plan.scale" /></label>
            </div>
            <p v-if="estimate?.error" class="cloud-error">{{ estimate.error }}</p>
            <div v-if="estimate?.w" class="grid-info">
              <strong>{{ estimate.areaKm2.toFixed(3) }} km²</strong> · {{ estimate.w }} ×
              {{ estimate.h }} 像元<br />
              {{ estimate.bounds.map((n) => n.toFixed(4)).join(' / ') }}（西南东北）<br />
              {{ plan.periods.length }} 期约 {{ (estimate.bytes / 1048576).toFixed(2) }} MiB（未压缩），按
              1024 像元分块。重采样不增加影像细节。
            </div>
            <h3>年度影像 · {{ year }}</h3>
            <div class="pair">
              <label
                >年份<input
                  type="number"
                  :disabled="!!labels.length"
                  title="有标注时请先备份并移除当年标注"
                  v-model.number="p.year"
                  @change="switchYear"
                  min="1"
                  max="9999"
              /></label>
              <label
                >传感器<select v-model="p.sensor">
                  <template v-for="(_, k) in sensors"
                    ><option v-if="available(k)" :value="k">
                      {{ k === 'asset' ? '影像资产' : k === 'S2' ? 'Sentinel-2' : 'Landsat ' + k.slice(1) }}
                    </option></template
                  >
                </select></label
              >
            </div>
            <div class="pair">
              <label>起始日<input type="date" v-model="p.start" /></label
              ><label>结束日（含）<input type="date" v-model="p.end" /></label>
            </div>
            <div class="pair" v-if="p.sensor !== 'asset'">
              <label>最大云量 %<input type="number" min="0" max="100" v-model.number="p.cloud" /></label>
              <label
                >合成<select v-model="p.composite">
                  <option value="median">中位数</option>
                  <option value="mean">平均值</option>
                </select></label
              >
            </div>
            <template v-else
              ><label>已去云的反射率资产<input v-model="p.asset" placeholder="projects/…/assets/…" /></label>
              <small>需要 blue、green、red、nir、swir1、swir2 六个反射率波段，使用原有掩膜。</small>
              <details>
                <summary>可选 · 上传自己的影像</summary>
                <p>
                  仅限按上述顺序排列的六波段 GeoTIFF，最多 512 MiB。仅使用已有且强制禁止公开访问的私有 GCS
                  存储桶。整文件会暂存在桶内，存储可能产生费用。
                </p>
                <button @click="connect(true, true)">另外授权私有存储桶读写</button>
                <input type="file" accept=".tif,.tiff" @change="upload = $event.target.files[0]" />
                <input placeholder="已有存储桶名" v-model="bucket" /><input
                  placeholder="目标 projects/…/assets/…"
                  v-model="target"
                />
                <button :disabled="!online || !upload || !target || !bucket" @click="sendImage">
                  核对后上传整幅影像
                </button>
              </details>
            </template>
            <p>基础波段 · blue / green / red / nir / swir1 / swir2</p>
            <label v-for="(expr, k) in formula" class="check"
              ><input type="checkbox" v-model="p.features" :value="k" />{{ k }} = {{ expr }}</label
            >
            <div v-if="scene">
              <p>{{ scene.result.product.dataset }} · {{ scene.result.product.mask }}</p>
              <details>
                <summary>查看 {{ scene.result.items.length }} 景候选日期与标识</summary>
                <p v-for="v in scene.result.items">{{ v.date }} · {{ v.id }}</p>
              </details>
            </div>
            <button v-if="plan.periods.length > 2" @click="dropYear">移除此年</button>
            <small>刷新将使该年下游结果失效。云量为景级筛选，按研究区显示合成后有效覆盖。</small>
          </template>
          <template v-if="tab === 1">
            <h3>地类字典 · 0 保留为缺测</h3>
            <div v-for="(c, i) in plan.classes" class="class-line">
              <input type="color" v-model="c.color" aria-label="地类颜色" /><input
                type="number"
                min="1"
                max="65535"
                :disabled="plan.samples.some((s) => s.code === c.code)"
                v-model.number="c.code"
                aria-label="地类编码"
              />
              <input v-model="c.name" aria-label="名称" /><button
                :disabled="plan.classes.length <= 2 || plan.samples.some((s) => s.code === c.code)"
                @click="plan.classes.splice(i, 1)"
              >
                移除
              </button>
            </div>
            <button
              @click="() => {
                plan.classes.push({
                  code: Math.max(...plan.classes.map((c) => c.code)) + 1,
                  name: '新地类',
                  color: '#287657',
                })
              }"
            >
              ＋ 增加地类
            </button>
            <h3>{{ year }} 年 · {{ picked < 0 ? '绘制样本' : '编辑 ' + selected?.parcel }}</h3>
            <small v-if="!visibleScene">当前没有本年云端影像。离线标注须在影像可见后逐项复核。</small>
            <div class="pair">
              <select aria-label="样本地类" v-model="code">
                <option v-for="c in plan.classes" :value="c.code">{{ c.name }}</option></select
              ><select aria-label="样本用途" v-model="role">
                <option v-for="(v, k) in roles" :value="k">{{ v }}</option>
              </select>
            </div>
            <label
              >地块标识<input v-model.trim="parcel" placeholder="留空自动编号，同一地块请用同一编号"
            /></label>
            <label>标签来源<input v-model.trim="source" /></label>
            <div class="cloud-actions">
              <button
                v-for="(v, k) in { pan: '平移', point: '点样本', polygon: '面样本' }"
                :aria-pressed="k === tool"
                @click="tool = k"
              >
                {{ v }}
              </button>
              <button
                :disabled="!past.length"
                @click="() => {
                  plan.samples = past.pop()
                  picked = -1
                }"
              >
                撤销
              </button>
            </div>
            <div v-if="selected" class="cloud-actions">
              <button class="primary" @click="commit(selected.geometry, true)">保存并复核</button>
              <button
                @click="() => {
                  picked = -1
                  parcel = ''
                }"
              >
                取消编辑</button
              ><button @click="removeSample(picked)">删除</button>
            </div>
            <small>同一地块请保持用途一致。选择样本后可重绘位置。独立测试集只在模型确定后使用。</small>
            <table>
              <thead>
                <tr>
                  <th>本年地类</th>
                  <th v-for="r in roles">{{ r }}</th>
                </tr>
              </thead>
              <tbody>
                <tr v-for="c in plan.classes">
                  <td>{{ c.name }}</td>
                  <td v-for="(_, k) in roles">
                    {{ labels.filter((s) => s.code === c.code && s.role === k).length }}
                  </td>
                </tr>
              </tbody>
            </table>
            <div class="samples">
              <button v-for="s in labels" :aria-pressed="picked === s.i" @click="select(s.i)">
                {{ s.parcel }} · {{ s.code }} · {{ roles[s.role] }}{{ s.reviewed ? '' : ' · 待复核' }}
              </button>
            </div>
            <div class="cloud-actions">
              <select v-model="fromYear">
                <option v-for="v in plan.periods" :value="v.year">{{ v.year }}</option></select
              ><button @click="reuse">复制到本年并逐个复核</button>
            </div>
            <h3>标注备份与云端同步</h3>
            <div class="cloud-actions">
              <button @click="jsonFile({ samples: plan.samples, classes: plan.classes }, '地类样本')">
                导出样本</button
              ><button @click="$refs.samples.click()">导入样本</button>
              <input ref="samples" type="file" hidden @change="importDoc($event, 'samples')" />
            </div>
            <input v-model.trim="asset" :placeholder="'projects/' + state.project + '/assets/samples'" />
            <div class="cloud-actions">
              <button :disabled="!online || !asset" @click="saveAsset">保存为新资产</button
              ><button
                :disabled="!online || !asset"
                @click="perform(async () => install(await api('samples/load', { path: asset })))"
              >
                从资产加载
              </button>
            </div>
          </template>
          <template v-if="tab === 2">
            <h3>{{ year }} 年 · 云端模型</h3>
            <p>训练波段 · {{ scene?.result.bands.join(' / ') || '请先预览本年影像' }}</p>
            <label
              >分类器<select v-model="p.algorithm">
                <option value="RF">随机森林</option>
                <option value="CART">CART 决策树</option>
                <option value="SVM">支持向量机 · 线性核</option>
              </select></label
            >
            <div class="pair" v-if="p.algorithm === 'RF'">
              <label>树的数量<input type="number" v-model.number="p.trees" /></label
              ><label>随机种子<input type="number" v-model.number="p.seed" /></label>
            </div>
            <label v-if="p.algorithm === 'CART'"
              >最大叶节点数<input type="number" v-model.number="p.leaves"
            /></label>
            <label v-if="p.algorithm === 'SVM'"
              >惩罚系数 C<input type="number" v-model.number="p.cost"
            /></label>
            <button class="primary" :disabled="!visibleScene" @click="run('validate')">
              训练并验证本年
            </button>
            <p>请根据混淆矩阵人工判定。可返回标注或影像步骤调整后重训本年。无独立参考标签时仅作功能演示。</p>
            <Accuracy v-if="reports" :record="reports" :classes="plan.classes" />
            <div class="cloud-actions">
              <button @click="tab = 1">返回修正样本</button>
              <button
                class="primary"
                :disabled="!online || !reports || !!current('test')"
                @click="run('test')"
              >
                验证通过，运行独立测试
              </button>
            </div>
            <small>独立测试完成后如继续调参，请另行划分全新测试地块。</small>
          </template>
          <template v-if="tab === 3">
            <h3>确认回传 · {{ state.name }}</h3>
            <p>
              各年采用相同网格和同一字典。类别按下列原值回传，0 为
              NoData，最近邻采样，仅保留中心位于研究区内的有效像元。仅接收分类栅格和记录。
            </p>
            <div class="cloud-actions">
              <span v-for="(c, i) in plan.classes"
                ><b :style="{ color: c.color }">■</b> {{ c.name }} · 模型 {{ i }} → 原值 {{ c.code }}</span
              >
            </div>
            <div v-for="(v, i) in plan.periods" class="split">
              <button
                @click="() => {
                  index = i
                  tab = 2
                }"
              >
                {{ v.year }} · {{ v.algorithm }}</button
              ><span>{{ current('test', v.year) ? '已测试' : '待独立测试' }}</span>
              <button
                v-if="current('export', v.year)"
                @click="() => {
                  perform(async () =>
                    download(
                      await api('jobs/' + current('export', v.year).id + '/file', undefined, true),
                      v.year + '.tif'
                    )
                  )
                }"
              >
                保存 TIFF
              </button>
            </div>
            <p v-if="!ready">需完成每年的独立测试，再回传分类结果。</p>
            <button
              class="primary"
              :disabled="
                !ready || !estimate?.w || (!online && !plan.periods.every((v) => current('export', v.year)))
              "
              @click="() => {
                plan.periods.every((v) => current('export', v.year)) ? perform(apply) : run('export', true)
              }"
            >
              确认分类结果并生成图谱
            </button>
            <p>在「研究工具 → 项目」保存完整 .atlas。断开 GEE 后也可使用已保存的分类图与精度记录。</p>
          </template>
          <p v-if="state.sync">
            {{ state.sync.path }} · {{ state.sync.state }} {{ state.sync.uri
            }}<button @click="perform(checkSync)">刷新同步状态</button>
          </p>
          <details v-if="jobs.length">
            <summary>本机任务记录</summary>
            <p v-for="j in [...jobs, ...state.history]">
              {{ j.year }} · {{ stepNames[j.stage] }} · {{ j.state }} · {{ j.id }}
            </p>
          </details>
        </fieldset>
      </aside>
    </div>
  </div>
</template>
