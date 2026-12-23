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
  checkYears,
  blockFraction,
  atlasPercent,
  handoff,
  cleanGeometry,
  version,
} from './flow.js'
import SceneMap from './SceneMap.vue'
import AtlasIcon from '../AtlasIcon.vue'
import DistrictPicker from './DistrictPicker.vue'
import { classrooms, localDistrict, referenceFor } from './reference.js'
import Accuracy from './Accuracy.vue'
import './cloud.css'
const emit = defineEmits(['apply', 'close', 'region-change'])
const props = defineProps(['importError', 'importUnits', 'busy', 'existing', 'startRegion', 'referenceCatalog'])
const regions = props.referenceCatalog ?? {
  scenes: {}, clcd: [], counties: [], warnings: ['地区清单读取失败，请检查本机服务和县界文件。'],
}
// 省市县和地图共用一个视图，每个本机研究区各自持有草稿、标注和任务。
const localData = ref(null)
const localRegion = computed(() => localData.value?.region || '')
const local = computed(() => !!localRegion.value)
const catalog = computed(() => localData.value ?? regions)
// 莱芜区辅助标注和个人原稿分别保存修改与运行记录。
const sampleMode = new URLSearchParams(window.location.search).get('samples')
const assistedLink = ref(sampleMode === 'assisted')
const laiwuDemo = computed(() => localRegion.value === 'laiwu')
const assisted = computed(() => assistedLink.value && laiwuDemo.value)
const stageName = stage => laiwuDemo.value && stage === 'test' ? '课堂测试' : stepNames[stage]
function workSlot(region) {
  if (assistedLink.value && region === 'laiwu') return 'laiwu-assisted-work'
  return (region || 'gee') + '-work'
}
const slot = computed(() => workSlot(localRegion.value))
const localPath = path => local.value ? localRegion.value + '/' + path : path
let cloudDraft
const drafts = new Map()
const showCloudTiles = ref(false)
const archives = ref({})
const legacy = computed(() => archives.value[localRegion.value])
const localInfo = computed(() => local.value && catalog.value?.scenes?.[year.value])
const localPeriods = computed(() => catalog.value?.plan?.periods || [])
function endpoints() {
  if (plan.value.samples.some(s => ![2020, 2025].includes(s.year))) return warn('中间年份已有样本，请先备份并移除对应标注。')
  index.value = 0
  plan.value.periods = plan.value.periods.filter(p => [2020, 2025].includes(p.year))
}
function validLocalPeriods(work, catalog) {
  if (work.periods.some(p => !catalog.scenes[p.year])) throw Error('草稿对应的年份不完整，请恢复缺失的本机影像。')
}
const state = ref({
  name: '',
  codes: [],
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
  saveFailed = ref(false),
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
const custom = ref(false), account = ref(false)
const selected = computed(() => plan.value.samples[picked.value])
const labels = computed(() =>
  plan.value.samples.map((s, i) => ({ ...s, i })).filter((s) => s.year === year.value)
)
const online = computed(() => local.value ? !!localInfo.value :
  login.value.connected && login.value.project === state.value.project)
const current = (stage, y = year.value) => {
  const job = validRun(plan.value, runs.value, y, stage)
  if (local.value && job?.result?.revision !== catalog.value?.scenes?.[y]?.revision) return null
  return job?.project === state.value.project ? job : null
}
const restoring = ref(false), display = ref('idle'), retryMap = ref(0)
const reference = computed(() => local.value ? null : referenceFor(catalog.value, plan.value.area, year.value, layer.value))
const scene = computed(() => current('preview'))
const localResult = computed(() => local.value && tab.value === 2 ? current('export')?.id : undefined)
watch(localResult, id => {
  if (!id && layer.value === 'result') layer.value = 'true'
})
const visibleScene = computed(() => (!!scene.value || !!localInfo.value) && online.value && display.value === 'ready')
const optical = computed(() => ['true', 'false'].includes(layer.value))
const canMark = computed(() => !!scene.value && visibleScene.value && optical.value)
watch([scene, online], () => {
  if ((!scene.value || !online.value) && !optical.value) layer.value = 'true'
})
const missingYears = computed(() => (local.value ? localPeriods.value.map(p => p.year) : [2020, 2021, 2022, 2023, 2024, 2025]).filter(y => !plan.value.periods.some(p => p.year === y)))
function fillYears() {
  const currentYear = year.value
  plan.value.periods = [...plan.value.periods, ...missingYears.value.map(y => local.value ? plain(localPeriods.value.find(p => p.year === y)) : period(y))].sort((a, b) => a.year - b.year)
  index.value = plan.value.periods.findIndex(p => p.year === currentYear)
}
const queried = computed(() => plan.value.periods.every((v) => current('preview', v.year)))
const active = (j) => j && !['成功', '失败', '已取消'].includes(j.state)
const jobs = computed(() => Object.values(runs.value).flatMap((x) => Object.values(x)))
const running = computed(() => jobs.value.some(active))
const ready = computed(() => plan.value.periods.every((v) => current('test', v.year)))
const exported = computed(() => plan.value.periods.filter(v => current('export', v.year)).length)
const atlasReady = computed(() => exported.value === plan.value.periods.length && exported.value >= 2)
const stepLocked = computed(() => loading.value || running.value || props.busy || restoring.value)
const nextDisabled = computed(() => {
  if (stepLocked.value) return true
  if (tab.value === 0) return !plan.value.area || !!estimate.value?.error || tool.value === 'area'
  if (tab.value === 2) return !ready.value
  return false
})
const stepPanel = ref(null), mapSide = ref(null)
// 窄屏下地图和参数上下排列，切换步骤时定位到当前需要操作的区域。
function showStepContent() {
  stepPanel.value?.scrollTo(0, 0)
  if (window.matchMedia('(max-width: 850px)').matches)
    (tab.value === 1 ? mapSide : stepPanel).value?.scrollIntoView({ block: 'start' })
}
watch(tab, showStepContent, { flush: 'post' })
function openAtlas() {
  showStepContent()
  if (atlasReady.value) perform(apply)
  else run('export', true)
}
const opening = ref(false)
const generatingYears = ref([]), filesRead = ref(0), checksDone = ref(0)
const checkPercent = computed(() => Math.floor(100 * checksDone.value / (plan.value.periods.length * 3)))
const progressPercent = computed(() => atlasPercent(
  generatingYears.value.map(y => blockFraction(runs.value[y]?.export)),
  plan.value.periods.length, filesRead.value, props.busy ? props.importUnits : 0
))
const progressLabel = computed(() => {
  if (props.busy) {
    if (props.importUnits < plan.value.periods.length) return '正在解析分类图'
    if (props.importUnits === plan.value.periods.length) return '正在校验分类结果'
    return progressPercent.value === 100 ? '图谱数据已就绪' : '正在生成图谱'
  }
  if (opening.value) return '正在读取本机分类图'
  return loading.value ? '正在生成分类图' : '等待恢复任务进度'
})
function nextPaint() {
  if (!document.hidden) return new Promise(resolve => requestAnimationFrame(() => resolve()))
}
function exportStatus(y) {
  if (current('export', y)) return '分类图已生成'
  if (!current('test', y)) return '待测试'
  const job = runs.value[y]?.export
  if (!job || job.parent !== current('test', y).id || job.signature !== fingerprint(plan.value, y, 'export'))
    return state.value.openAtlas ? '正在提交' : '已测试'
  if (job.state === '成功') return '需重新生成'
  if (laiwuDemo.value && active(job) && job.detail) return job.state + ' · ' + Math.floor(100 * blockFraction(job)) + '%'
  return active(job) && job.detail ? job.state + ' · ' + job.detail : job.state
}
const channel = computed(() =>
  plan.value.periods.map((v) => {
    const job = Object.values(runs.value[v.year] || {}).at(-1)
    // 旧版草稿的重复用点限制已解除，保留任务历史，按待测试显示。
    if (laiwuDemo.value && job?.stage === 'test' && job.state === '失败' && job.detail?.includes('该测试地块已用于'))
      return { year: v.year, job: null }
    return { year: v.year, job: job && job.signature === fingerprint(plan.value, v.year, job.stage) ? job : null }
  })
)
const checking = ref(false)
const checkErrors = ref({})
const accuracy = value => value == null ? '—' : (value * 100).toFixed(1) + '%'
const yearReports = computed(() => channel.value.map(({ year, job }, i) => {
  const record = current('test', year)?.result || current('validate', year)?.result
  const failed = job && job.stage !== 'export' && ['失败', '已取消'].includes(job.state)
  const issue = checkErrors.value[year] || (failed ? stageName(job.stage) + ' · ' + (job.detail || job.state) : '')
  const status = record?.test ? '已完成' : issue ? '未完成' : active(job) ? stageName(job.stage)
    : record ? '待测试' : checking.value ? '等待中' : '待验证'
  return { year, algorithm: plan.value.periods[i].algorithm, record, issue, status }
}))
const completed = computed(() => yearReports.value.filter(row => row.record?.test).length)
let destroyed = false,
  timer,
  auto = false
// 在线预览会先查询场景，再请求多张瓦片。以影像真正可见为终点，不把查询成功误报为出图。
const connecting = ref(false)
const previewing = computed(() => jobs.value.some(j => active(j) && j.stage === 'preview'))
const waitingForMap = computed(() => connecting.value || restoring.value || previewing.value ||
  (online.value && display.value === 'loading'))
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
// 检查仅针对点下按钮时的参数与样本。继续编辑后不再展示旧结论。
watch(plan, () => {
  note.value = ''
  checkErrors.value = {}
}, { deep: true })
function checkSamples() {
  perform(async () => {
    const work = plain(plan.value)
    const counts = await api(localPath('preflight'), work)
    if (destroyed || JSON.stringify(work) !== JSON.stringify(plan.value)) return
    note.value = Object.entries(counts).map(([year, n]) => year + ' 年 ' + n + ' 个').join('，') +
      '。各年样本的地类、用途、位置和有效像元检查通过。未运行独立测试。'
    document.querySelector('.cloud-shell aside')?.scrollTo(0, 0)
  })
}
function save() {
  if (!auto) return
  const key = slot.value
  storage(key, plain(state.value))
    .then(() => { if (key === slot.value) saveFailed.value = false })
    .catch(() => { if (key === slot.value) saveFailed.value = true })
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
  if (!plan.value.area) return
  const conf = JSON.stringify({ ...plan.value, samples: [] })
  try {
    const data = await api(localPath('estimate'), JSON.parse(conf))
    if (conf === JSON.stringify({ ...plan.value, samples: [] })) estimate.value = data
  } catch (e) {
    if (conf === JSON.stringify({ ...plan.value, samples: [] })) estimate.value = { error: e.message }
  }
}
watch([year, tab], () => {
  tool.value = 'pan'
  picked.value = -1
  error.value = ''
  note.value = ''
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
  if (local.value) return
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
    account.value = false
  })
}
async function retryScene() {
  if (local.value) { retryMap.value++; return }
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
      delete checkErrors.value[j.year]
      if (active(j)) await new Promise((resolve) => setTimeout(resolve, local.value ? 220 : 1200))
    }
    if (j.state === '失败' && !checking.value) warn(j.year + ' 年 · ' + j.detail)
  } finally {
    delete j.polling
  }
}
async function queue(stage, y, retry = false) {
  const prev = stages[stages.indexOf(stage) - 1]
  const parent = prev ? current(prev, y)?.id : ''
  if (prev && !parent) throw Error('请先完成 ' + y + ' 年的' + stageName(prev) + '。')
  // 必须从响应式对象中取回新建的年度记录，任务轮询才能触发视图更新。
  runs.value[y] ??= {}
  const chain = runs.value[y]
  const signature = fingerprint(plan.value, y, stage)
  const old = chain[stage]
  // 不允许从其他区域的任务记录重试本机任务，反向也一样。
  if (retry && (!old || old.signature !== signature || old.parent !== parent || old.project !== state.value.project))
    throw Error('配置已变化，请重新提交当前步骤。')
  const data = plain(plan.value)
  if (stage === 'preview') data.samples = []
  const { id } = retry
    ? await api('jobs/' + old.id + '/retry', {})
    : await api(localPath('jobs'), { stage, year: y, parent, plan: data, confirmed: true })
  for (const k of stages.slice(stages.indexOf(stage))) {
    if (chain[k]) state.value.history.push({ id: chain[k].id, stage: k, year: y, state: chain[k].state })
    delete chain[k]
  }
  chain[stage] = { id, year: y, stage, signature, parent, state: '排队' }
  delete checkErrors.value[y]
  const job = chain[stage]
  await statusJob(job)
  return job
}
// 从选区进入标注时，明确确认一次后才请求对应的影像。切换下拉框不会发送边界或样本。
async function goStep(step) {
  if (loading.value || props.busy || restoring.value) return
  if (step !== 1 || tab.value === 1 || running.value) {
    tab.value = step
    return
  }
  if (tab.value !== 0 && (!online.value || !queried.value)) tab.value = 0
  if (!plan.value.area) return warn('请先选择行政区或设置自定义边界。')
  // 浏览省、市和县区只使用定位图。用户明确进入其他地区的影像步骤后才尝试恢复授权。
  if (!local.value && !online.value && login.value.saved && state.value.project) {
    restoring.value = true
    try {
      login.value = await api('connect', { project: state.value.project, resume: true })
    } catch (e) {
      account.value = true
      return warn('未能恢复 GEE 连接。' + e.message)
    } finally {
      restoring.value = false
    }
    if (destroyed) return
  }
  if (!online.value) {
    if (local.value) return warn('请检查' + state.value.name + '本机影像。')
    account.value = true
    return warn('请先连接 GEE，连接后就能加载所选日期的影像。')
  }
  if (queried.value) {
    showCloudTiles.value = !local.value
    if (!optical.value) layer.value = 'true'
    tab.value = 1
    return
  }
  run('preview', true, false, true)
}
function run(stage, all = false, retry = false, enter = false) {
  perform(async () => {
    if (!online.value) throw Error(local.value ? '请检查本机影像。' : '请先连接 Google Earth Engine。')
    if (!estimate.value) {
      clearTimeout(timer)
      await estimateGrid()
    }
    if (!estimate.value?.w) throw Error(estimate.value?.error || '请先检查目标网格。')
    const years = plan.value.periods.map(v => v.year)
    if (stage === 'checks') {
      checking.value = true
      checksDone.value = 0
      const reuse = laiwuDemo.value && ready.value
      checkErrors.value = {}
      try {
        // 轮询中断时先恢复当前任务，避免重复提交尚在执行的测试。
        await checkYears(years, current, queue, () => destroyed || running.value, (y, step, e) => {
          checkErrors.value[y] = stageName(step) + ' · ' + e.message
        }, laiwuDemo.value ? () => {
          checksDone.value++
          return nextPaint()
        } : undefined)
        if (reuse && ready.value) note.value = '已核对全部年份，使用本机保存的检验结果。'
      } finally {
        checking.value = false
      }
      return
    }
    if (stage === 'preview') years.unshift(...years.splice(index.value, 1))
    const list = all ? years.filter(y => !current(stage, y)) : [year.value]
    if (!list.length) return
    const msg = local.value ? {
      test: laiwuDemo.value ? '' : '已核对验证结果，确定用独立样本测试？调参后需要新的测试地块。',
      export: all ? '在本机生成各年分类图和土地变化图谱？' : '',
    }[stage] : {
      preview: state.value.name + ' · 将边界和影像参数发送给 GEE，加载所选日期的卫星影像。不会上传样本。',
      validate: '提交研究区与当年训练、验证样本的几何和类别到 GEE。测试集不参与调参。',
      test: '确认验证通过并锁定模型？将提交独立测试样本。此后如调参，需要更换测试地块。',
      export: '提交已确认的计算参数，仅回传单波段分类成果。',
    }[stage]
    if (msg && !confirm(list.join('、') + ' 年 · ' + msg)) return
    if (stage === 'preview') showCloudTiles.value = !local.value
    if (enter) {
      layer.value = 'true'
      tab.value = 1
    }
    // 第四步的生成请求随草稿保存。第三步单年预览只切换图层。
    if (stage === 'export') {
      state.value.openAtlas = all || (retry && tab.value === 3)
      generatingYears.value = list
      filesRead.value = 0
    }
    await waitForJobs(list.map((y) => queue(stage, y, retry)))
    if (stage === 'export' && !all && list[0] === year.value && localResult.value) layer.value = 'result'
  })
}
async function waitForJobs(tasks) {
  const outcomes = await Promise.allSettled(tasks)
  if (destroyed) return
  // 连接中断时保留打开意图，恢复进度后仍走同一套完整性校验。
  if (state.value.openAtlas && !running.value) {
    state.value.openAtlas = false
    if (atlasReady.value) await apply(true)
  }
  const failure = outcomes.find(x => x.status === 'rejected')
  if (failure) throw failure.reason
}
async function apply(generated = false) {
  if (destroyed) return
  if (!generated) generatingYears.value = []
  filesRead.value = 0
  opening.value = true
  try {
    const cacheKey = laiwuDemo.value ? slot.value + '-atlas' : null
    const cache = cacheKey ? await storage(cacheKey).catch(() => null) : null
    let fetched = false
    const bundle = await handoff(plain(plan.value), plain(runs.value), state.value.name, (...args) => {
      fetched = true
      return api(...args)
    }, {
      cache, onFile: n => { filesRead.value = n },
    })
    if (!destroyed) emit('apply', bundle, cacheKey, fetched)
  } finally {
    opening.value = false
  }
}
function resume() {
  if (state.value.openAtlas) {
    tab.value = 3
    generatingYears.value = plan.value.periods.map(v => v.year).filter(y => !current('export', y))
    filesRead.value = 0
  }
  return waitForJobs(jobs.value.filter(active).map(j => {
    delete j.polling
    return statusJob(j)
  }))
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
  if (!canMark.value) return warn('请等待本年影像显示，并切换到真彩色或近红外假彩色再标注。')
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
// 切换边界的所有入口复用同一段失效处理，防止把旧区样本直接用于新区。
function setArea(region, name, codes = []) {
  showCloudTiles.value = false
  emit('region-change')
  plan.value.area = region.area
  if (region.epsg) plan.value.epsg = region.epsg
  if (region.scale) plan.value.scale = region.scale
  state.value.name = name
  state.value.codes = codes
  custom.value = !codes.length
  tool.value = 'pan'
  picked.value = -1
  for (const sample of plan.value.samples) sample.reviewed = false
  past.length = 0
}
function confirmChange(work = state.value) {
  return !work.plan.samples.length || confirm('切换研究区后，原云端草稿的样本将保留并标为待复核。请移除范围外的样本后再训练。继续吗？')
}
function activate(work, data = null) {
  // 两条流程各自保存计划和任务。撤销栈、编辑中的地块和上传文件也不能跨研究区复用。
  if (local.value) drafts.set(slot.value, state.value)
  else cloudDraft = state.value
  auto = false
  index.value = 0
  tab.value = 0
  tool.value = 'pan'
  picked.value = -1
  past.length = 0
  parcel.value = asset.value = boundary.value = bucket.value = target.value = ''
  upload.value = null
  source.value = '影像目视判读（功能演示）'
  role.value = 'train'
  code.value = work.plan.classes[0].code
  fromYear.value = work.plan.periods[0].year
  custom.value = !data && !work.codes?.length
  account.value = false
  showCloudTiles.value = false
  display.value = 'idle'
  if (!optical.value) layer.value = 'true'
  saveFailed.value = false
  localData.value = data
  state.value = work
  auto = true
  emit('region-change')
  return resume()
}
async function loadLocal(region) {
  // 缺失或损坏时保留当前选区。读取失败不能当成空草稿写回，以免覆盖课前标注。
  const { code, name } = classrooms[region]
  const data = await api(region)
  // 莱芜区默认显示课前标注，原稿无论是否有任务记录都单独保留。
  if (region === 'laiwu') assistedLink.value = sampleMode !== 'original' && !!data.hasAssisted
  const old = drafts.get(workSlot(region)) ?? await storage(workSlot(region)).catch(() => {
    throw Error('无法读取' + name + '的标注，请检查浏览器存储后重试。')
  })
  if (destroyed) return
  if (data.region !== region || data.project !== 'local:' + region || (old && old.project !== data.project))
    throw Error('影像或草稿的地区与选区不一致，原标注已保留。')
  // 仅首次打开辅助版时读取课前样本，刷新页面保留之后的手工编辑。
  const seed = !old && assistedLink.value && region === 'laiwu' ? await api('laiwu/assisted') : null
  if (destroyed) return
  const work = old || { project: data.project, plan: seed || plain(data.plan), runs: {}, history: [], sync: null }
  validLocalPeriods(work.plan, data)
  return activate({ ...work, codes: [code], name }, data)
}
async function loadRegion(codes, name) {
  const regionKey = localDistrict(codes)
  if (regionKey) {
    if (localRegion.value !== regionKey) await loadLocal(regionKey)
    return
  }
  const target = local.value ? cloudDraft : state.value
  const same = target.codes?.length === codes.length && codes.every(c => target.codes.includes(c))
  if (same && target.plan.area) {
    if (local.value) return activate(target)
    return
  }
  if (!confirmChange(target)) return
  const region = await api('reference/area', { codes, periods: target.plan.periods.length })
  if (destroyed) return
  if (local.value) activate(target)
  setArea(region, name, codes)
}
function chooseArea({ codes, name }) {
  if (loading.value || running.value || props.busy || restoring.value) return
  perform(() => loadRegion(codes, name))
}
async function customArea(area, name) {
  // 校验通过再替换已选区。已绘制的自交多边形与损坏的文件均不应污染草稿。
  await api('estimate', { ...plain(plan.value), area, samples: [] })
  if (!destroyed && confirmChange()) setArea({ area }, name)
}
function draw(geo) {
  if (loading.value || running.value || props.busy) return
  if (tool.value === 'area') {
    tool.value = 'pan'
    perform(() => customArea(geo, '自绘研究区'))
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
      await customArea(cleanGeometry(data), file.name.replace(/\.(geo)?json$/i, ''))
    }
    // 旧版草稿仍可通过「导入样本」读取，替换前保留原有校验和确认。
    else if (kind === 'samples' && data.plan && data.name && !data.samples) {
      await draft(data)
    } else await install(data)
  })
}
async function draft(data) {
  if (typeof data.name !== 'string' || !data.name.trim()) throw Error('请检查草稿名称。')
  if (running.value) throw Error('请等待本次任务结束。')
  if (!data.plan) throw Error('缺少影像参数，请检查项目内容。')
  // 旧备份可能只有名称，没有区县编码。服务器再次核对县界、年份、网格和样本。
  const region = localDistrict(data.codes) || (!data.codes?.length &&
    Object.keys(classrooms).find(key => classrooms[key].name === data.name.trim()))
  if (region) {
    const { code, name } = classrooms[region]
    const checked = await api(region + '/check-import', data.plan)
    const dataSet = localRegion.value === region ? localData.value : await api(region)
    validLocalPeriods(checked, dataSet)
    if (destroyed || !confirm('用这份草稿替换' + name + '的参数和样本？已生成的图谱会保留。')) return
    activate({ name, codes: [code], project: dataSet.project, plan: checked, runs: {}, history: [], sync: null }, dataSet)
    return
  }
  const checked = await api('check-import', data.plan)
  if (!confirm('替换云端工作区的参数和样本？已生成图谱保持不变，重新计算需要重新查询影像。')) return
  activate({ name: data.name, plan: checked, codes: [], runs: {}, history: [], sync: null,
    project: (local.value ? cloudDraft : state.value).project })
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
  const checked = await api(localPath('check-import'), { ...plain(plan.value), classes: data.classes, samples: data.samples })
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
onMounted(() => perform(async () => {
  // status 仅读取本机的连接标记。打开工作区和选择行政区都不登录 Google。
  const [old, status, backups] = await Promise.all([
    storage('gee-work').catch(() => null), api('status').catch(() => ({})),
    Promise.all(Object.entries(classrooms).map(async ([key, region]) =>
      [key, await storage(region.archive).catch(() => null)])),
  ])
  if (destroyed) return
  login.value = status
  const counties = regions.counties
  const previousRegion = localDistrict(old?.codes)
  const hasWork = old && (old.plan.samples.length || old.history?.length || Object.keys(old.runs || {}).length)
  archives.value = Object.fromEntries(backups)
  // 旧版云端任务与本机任务的模型和网格可能不同，原记录单独备份，不混入本机草稿。
  if (previousRegion && hasWork) {
    archives.value[previousRegion] = old
    await storage(classrooms[previousRegion].archive, plain(old))
    if (destroyed) return
  }
  if (old && !previousRegion) {
    state.value = old
    code.value = old.plan.classes[0].code
    custom.value = !old.codes?.length
  } else if (old?.project) state.value.project = old.project
  if (!state.value.project && status.connected) state.value.project = status.project
  auto = true
  if (props.startRegion) {
    await loadLocal(props.startRegion)
    return
  }
  // 仅浏览过行政区时，从省域开始便于逐级定位。已标注或自绘的云端项目仍按原边界打开。
  const placeholder = old?.name === '无棣县局部' && !old.codes?.length &&
    JSON.stringify(old.plan.area?.coordinates) === '[[[117.762,37.976],[117.798,37.976],[117.798,38.002],[117.762,38.002],[117.762,37.976]]]'
  if (counties.length && (!plan.value.area || (!hasWork && (old?.codes?.length || placeholder)))) {
    await loadRegion(counties.map(c => c.code), counties[0].province)
  }
  return resume()
}))
onUnmounted(() => {
  destroyed = true
  clearInterval(clock)
  clearTimeout(timer)
})
</script>

<template>
  <div class="cloud-shell" :class="{ classroom: local }">
    <header class="split">
      <div><strong>{{ laiwuDemo ? 'GEE 影像 · 本机分类' : 'GEE 在线分类' }}{{ assisted ? ' · 辅助标注' : '' }}</strong>　<small>LandAtlas V{{ version }}</small></div>
      <div class="cloud-actions">
        <a v-if="assisted || (localRegion === 'laiwu' && catalog.hasAssisted)"
          class="sample-switch" :href="assisted ? '?laiwu=1&samples=original' : '?laiwu=1&samples=assisted'"
          target="_blank" rel="noopener">{{ assisted ? '打开我的原稿' : '打开辅助标注' }} ↗</a>
        <button
          v-if="props.existing && !!props.existing.cloud.local === local"
          :disabled="loading || running"
          @click="perform(() => draft({ name: props.existing.name, plan: props.existing.cloud.plan }))"
        >
          载入当前项目参数与样本
        </button>
        <button :disabled="busy" @click="emit('close')">返回本地导入 ×</button>
      </div>
    </header>
    <nav aria-label="监督分类步骤">
      <button v-for="(s, i) in tabs" :disabled="stepLocked" :aria-current="tab === i ? 'step' : undefined" @click="goStep(i)">
        <b>{{ i + 1 }}</b
        >{{ s }}
      </button>
    </nav>
    <div class="cloud-body">
      <section ref="mapSide" class="map-side">
        <div class="split map-head">
          <strong>{{ state.name || '选择研究区' }} · {{ year }}</strong>
          <select v-model="layer" aria-label="预览图层">
            <option value="true">真彩色</option>
            <option value="false">近红外假彩色</option>
            <option v-if="localResult" value="result">本年分类图</option>
            <option v-if="!local" value="obs" :disabled="!online || !scene">有效观测次数</option>
            <option v-if="!local" value="missing" :disabled="!online || !scene">缺测分布</option>
          </select>
        </div>
        <SceneMap
          :area="plan.area"
          :run="showCloudTiles && !local && online && scene?.id"
          :local-region="localRegion"
          :local-year="localInfo ? year : undefined"
          :local-result="layer === 'result' ? localResult : undefined"
          :reference="reference"
          :retry="retryMap"
          @display="display = $event"
          :layer="layer"
          :samples="tab === 0 ? [] : plan.samples"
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
        </div>
        <div class="map-caption">
          <span v-if="display === 'failed'">
            {{ local ? '本机影像读取失败，请检查文件。' : '云端影像加载失败，' + (reference ? '已显示本机参考图。' : '仅显示边界。') }}
            <button :disabled="restoring || loading" @click="retryScene">重试地图</button>
          </span>
          <span v-else-if="local && layer === 'result' && visibleScene">
            {{ year }} 年本机分类 · <span v-for="c in plan.classes" :key="c.code"><b :style="{ color: c.color }">■</b> {{ c.name }}　</span>
          </span>
          <span v-else-if="local && localInfo && visibleScene">
            Sentinel-2 · 10 米 · {{ year }} 年 4–6 月 · 区内有效覆盖 {{ localInfo.coverage.missing ? (100 * localInfo.coverage.valid).toFixed(4) : '100' }}%
            <template v-if="localInfo.coverage.missing"> · 缺测 {{ localInfo.coverage.missing }} 像元</template>
          </span>
          <span v-else-if="local">{{ localInfo || loading ? '正在读取本机影像…' : '请检查本机影像。' }}</span>
          <span v-else-if="previewing && !scene">正在加载所选日期的卫星影像…</span>
          <span v-else-if="!showCloudTiles || !scene || !online">
            {{ reference ? '卫星参考影像' : !plan.area ? '请先设置研究区' : '本年无本机卫星概览' }} ·
            {{ restoring ? '正在恢复 GEE 连接…' : !online ? '连接 GEE 后查看云端影像' : '进入标注时加载所选日期的影像' }}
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
          <button v-if="!local && !reference && plan.area && !scene && online && !previewing" :disabled="loading || running"
            @click="run('preview')">加载本年影像</button>
          <span v-if="tool !== 'pan'"
            >{{ tool === 'point' ? '单击落点' : '单击添加顶点，完成后闭合'
            }}{{ picked >= 0 ? ' · 重绘所选样本' : '' }}</span
          >
        </div>
        <div class="period-row">
          <button v-for="(v, i) in plan.periods" :aria-pressed="i === index" @click="index = i">
            {{ v.year }} <small v-if="!local">{{ v.sensor }}</small
            ><i v-if="current('test', v.year)">✓</i></button
          ><button v-if="!local && tab === 0" :disabled="loading || running || busy" @click="addYear">＋ 年份</button>
          <button v-if="tab === 0 && missingYears.length" class="fill-years"
            :disabled="loading || running || busy" @click="fillYears">{{ local ? '恢复全部年份' : '补齐 2020—2025' }}</button>
        </div>
        <div class="job-list" v-if="channel.some(row => row.job && (!local || active(row.job) || row.job.state !== '成功'))">
          <div v-for="{ year: y, job: j } in channel" class="split">
            <button @click="index = plan.periods.findIndex((v) => v.year === y)">{{ y }} 年</button>
            <span v-if="j"
              >{{ stageName(j.stage) }} ·
              {{ j.state === '成功' && !current(j.stage, y) ? '配置已变更' : j.stage === 'preview' && j.state === '成功' ? '查询完成' : j.state }} {{ j.detail }}</span
            ><small v-else>待查询</small>
            <button v-if="active(j)" @click="api('jobs/' + j.id + '/cancel', {}).catch(warn)">取消</button>
            <button
              v-else-if="j && ['失败', '已取消'].includes(j.state)"
              :disabled="loading || running || busy || !online"
              @click="() => {
                index = plan.periods.findIndex((v) => v.year === y)
                run(j.stage, false, true)
              }"
            >
              重试该年
            </button>
          </div>
          <button v-if="running && !loading" @click="perform(resume)">恢复任务进度</button>
        </div>
      </section>
      <aside :key="tab" ref="stepPanel">
        <div class="split">
          <strong>{{ tab === 0 ? '研究区' : tabs[tab] }}</strong>
          <span v-if="tab === 3" class="linked" role="status">分类图 {{ exported }} / {{ plan.periods.length }} 期</span>
          <span v-else-if="local" class="scene-status" :class="visibleScene ? 'linked' : 'offline'" role="status">
            <i></i>{{ display === 'failed' ? '影像加载失败' : visibleScene ? '影像就绪' : '加载影像中' }}
          </span>
          <button v-else-if="tab === 0" class="connection" :class="online ? 'linked' : 'offline'"
            :aria-expanded="account" :disabled="loading || running || restoring" @click="account = !account">
            <i></i>{{ online ? 'GEE 已连接' : restoring ? '正在连接…' : '连接 GEE' }}
            <span aria-hidden="true">{{ account ? '▴' : '▾' }}</span>
          </button>
          <span v-else :class="online ? 'linked' : 'offline'">{{ online ? '已连接' : '未连接' }}</span>
        </div>
        <div v-if="error || importError" class="cloud-error" role="alert">{{ error || importError }}</div>
        <div v-else-if="saveFailed" class="cloud-error" role="alert">自动保存失败，请在「标注样本」中导出样本。</div>
        <p v-if="catalog?.warnings?.length && tab === 0" role="status">{{ catalog.warnings.join(' ') }}</p>
        <p v-if="note" role="status">{{ note }}</p>
        <div v-if="laiwuDemo && tab === 3 && (state.openAtlas || opening || busy)" class="atlas-progress" role="status">
          <div class="split"><strong>{{ progressLabel }}</strong><b>{{ progressPercent }}%</b></div>
          <progress aria-label="图谱生成进度" :value="progressPercent" max="100"></progress>
          <small>{{ state.openAtlas && !loading ? '请点击「恢复任务进度」。' : '完成后自动返回首页，展示莱芜区图谱。' }}</small>
        </div>
        <p v-else-if="tab === 3 && (opening || busy)" role="status">正在校验分类图，随后将打开{{ state.name }}图谱…</p>
        <p v-else-if="state.openAtlas && running" role="status">
          {{ loading ? '正在逐年生成分类图，完成后自动返回首页。请保持此窗口打开。' : '任务进度更新中断，请点击「恢复任务进度」。' }}
        </p>
        <p v-else-if="(loading || busy) && !checking" role="status">
          {{
            running
              ? '正在处理，请查看各年进度。'
              : busy
              ? '正在校验回传成果…'
              : '正在处理…'
          }}
        </p>
        <fieldset :disabled="loading || running || busy || restoring">
          <template v-if="tab === 0">
            <DistrictPicker v-if="regions.counties?.length" :catalog="regions" :selected="state.codes" @choose="chooseArea" />
            <div class="connection-panel" v-if="!local && account">
              <label>Google Cloud 项目 ID<input v-model.trim="state.project" :disabled="restoring" placeholder="填写自己的项目 ID" /></label>
              <div class="cloud-actions">
                <button class="primary" :disabled="restoring" @click="connect()">
                  {{ login.saved ? '连接测试' : 'Google 授权并连接' }}
                </button>
                <button :disabled="restoring" @click="connect(true)">切换账号</button>
                <button v-if="login.saved" :disabled="restoring" @click="perform(async () => (login = await api('logout', {})))">退出</button>
              </div>
            </div>
            <div class="region-options">
              <button type="button" class="boundary-toggle" v-if="!local && regions.counties?.length"
                :aria-expanded="custom" @click="custom = !custom; tool = 'pan'">
                {{ custom ? '收起自定义边界' : '自定义边界' }}
              </button>
              <span class="source-info" v-if="local">GEE 预合成 · 本机计算</span>
              <details class="grid-options">
                <summary>{{ estimate?.w ? estimate.areaKm2.toLocaleString('zh-CN', {maximumFractionDigits: 2}) + ' km² · ' + plan.scale + ' m' : '网格设置' }}</summary>
                <div class="pair">
                  <label>投影 EPSG<input type="number" :readonly="local" v-model.number="plan.epsg" /></label>
                  <label>像元边长（米）<input type="number" min="1" :readonly="local" v-model.number="plan.scale" /></label>
                </div>
                <p v-if="estimate?.w">{{ estimate.w }} × {{ estimate.h }} 像元 · {{ plan.periods.length }} 期约
                  {{ (estimate.bytes / 1048576).toFixed(2) }} MiB（未压缩）</p>
              </details>
            </div>
            <div class="boundary-tools" v-if="!local && (custom || !regions.counties.length)">
              <p>仅在研究范围与行政区不一致时使用。新边界将替换当前范围。</p>
              <div class="cloud-actions">
                <button :aria-pressed="tool === 'area'" @click="tool = tool === 'area' ? 'pan' : 'area'">
                  {{ tool === 'area' ? '取消绘制' : '绘制研究区' }}
                </button>
                <button @click="$refs.geo.click()">导入 GeoJSON</button>
                <input ref="geo" type="file" hidden accept=".geojson,.json" @change="importDoc($event, 'area')" />
              </div>
              <details>
                <summary>使用 GEE 边界资产</summary>
                <div class="pair">
                  <input aria-label="边界资产地址" placeholder="projects/…/assets/…" v-model.trim="boundary" />
                  <button :disabled="!online || !boundary"
                    @click="perform(async () => customArea(await api('boundary', { path: boundary }), boundary.split('/').pop()))">读取边界</button>
                </div>
              </details>
              <label v-if="plan.area && !state.codes?.length">研究区名称<input v-model.trim="state.name" maxlength="40" /></label>
            </div>
            <h3>年度影像 · {{ year }}</h3>
            <div class="pair">
              <label v-if="local">年份<select v-model="index" aria-label="影像年份">
                <option v-for="(v, i) in plan.periods" :key="v.year" :value="i">{{ v.year }}</option>
              </select></label>
              <label v-else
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
                >传感器<select v-model="p.sensor" :disabled="local">
                  <template v-for="(_, k) in sensors"
                    ><option v-if="available(k)" :value="k">
                      {{ k === 'asset' ? '影像资产' : k === 'S2' ? 'Sentinel-2' : 'Landsat ' + k.slice(1) }}
                    </option></template
                  >
                </select></label
              >
            </div>
            <div class="pair">
              <label>起始日<input type="date" :readonly="local" v-model="p.start" /></label
              ><label>结束日（含）<input type="date" :readonly="local" v-model="p.end" /></label>
            </div>
            <div class="pair" v-if="p.sensor !== 'asset'">
              <label>最大云量 %<input type="number" min="0" max="100" :readonly="local" v-model.number="p.cloud" /></label>
              <label
                >合成<select v-model="p.composite" :disabled="local">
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
            <div class="split" v-if="local && localInfo">
              <small>候选影像 {{ localInfo.items.length }} 景 · 10 米网格</small>
              <button v-if="plan.periods.length > 2 && plan.periods.some(p => p.year === 2020) && plan.periods.some(p => p.year === 2025)"
                @click="endpoints">仅用 2020 和 2025</button>
            </div>
            <p v-if="estimate?.error" class="cloud-error">{{ estimate.error }}</p>
            <h3>光谱指数 · {{ year }}</h3>
            <div class="indices">
              <label v-for="([title, a, b], k) in formula" :key="k" class="check index-row">
                <input type="checkbox" v-model="p.features" :value="k" :aria-label="k + ' ' + title" />
                <span class="index-title">{{ title }}</span>
                <math display="block" :aria-label="k + ' 等于 ' + a + ' 与 ' + b + ' 的反射率之差除以二者之和'">
                  <mi mathvariant="normal">{{ k }}</mi><mo>=</mo>
                  <mfrac>
                    <mrow>
                      <msub><mi>ρ</mi><mtext>{{ a }}</mtext></msub><mo>−</mo>
                      <msub><mi>ρ</mi><mtext>{{ b }}</mtext></msub>
                    </mrow>
                    <mrow>
                      <msub><mi>ρ</mi><mtext>{{ a }}</mtext></msub><mo>+</mo>
                      <msub><mi>ρ</mi><mtext>{{ b }}</mtext></msub>
                    </mrow>
                  </mfrac>
                </math>
              </label>
            </div>
            <small class="index-note">ρ 表示地表反射率。NIR 为近红外，Red 为红光，Green 为绿光，SWIR1 为短波红外第一波段。</small>
            <button v-if="local && legacy" @click="jsonFile(legacy, state.name + '原云端草稿')">备份原有{{ state.name }}云端草稿</button>
            <details v-if="local && localInfo">
              <summary>影像来源 · {{ localInfo.product.dataset }}</summary>
              <p>已在 GEE 合成并保存，当前区域的显示和分类由本机完成。可见光与近红外为原生 10 米，短波红外从 20 米对齐到 10 米。</p>
              <p>场景云量不超过 80% · {{ localInfo.product.mask }}</p>
              <p v-for="v in localInfo.items" :key="v.id">{{ v.date }} · {{ v.id }}</p>
            </details>
            <div v-else-if="scene">
              <details>
                <summary>影像详情 · {{ scene.result.items.length }} 景</summary>
                <p>{{ scene.result.product.dataset }} · {{ scene.result.product.mask }}</p>
                <button :disabled="!online" @click="run('preview')">刷新本年影像</button>
                <p v-for="v in scene.result.items">{{ v.date }} · {{ v.id }}</p>
              </details>
            </div>
            <button v-if="plan.periods.length > 2" @click="dropYear">移除此年</button>
          </template>
          <template v-if="tab === 1">
            <small v-if="assisted">辅助标注单独保存。初始点位依据 Sentinel-2 影像和 CLCD 选取，供课堂演示，未经实地核验。</small>
            <p v-if="local && plan.samples.length" class="sample-summary">
              已标注　{{ plan.periods.map(v => v.year + ' 年 ' + plan.samples.filter(s => s.year === v.year).length + ' 个').join('　·　') }}
            </p>
            <p v-if="local">每年每类至少各标 1 个训练、验证和独立测试样本，三者选不同地块。可先做一年，在「训练与检验」查看本年分类图。</p>
            <div v-if="local" class="cloud-actions">
              <button @click="checkSamples" :disabled="loading || running || busy">课前检查样本</button>
              <small>检查全部年份，不训练模型</small>
            </div>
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
            <small v-if="!canMark">{{ !optical ? '请切换至真彩色或近红外假彩色。' : waitingForMap ? '影像加载完成后可选样。' : '请在「范围与影像」确认本年影像。' }}</small>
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
                :disabled="k !== 'pan' && !canMark"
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
              <button class="primary" :disabled="!canMark" @click="commit(selected.geometry, true)">保存并复核</button>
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
            <h3>{{ local ? '标注备份' : '标注备份与云端同步' }}</h3>
            <div class="cloud-actions">
              <button @click="jsonFile({ samples: plan.samples, classes: plan.classes }, '地类样本')">
                导出样本</button
              ><button @click="$refs.samples.click()">导入样本</button>
              <input ref="samples" type="file" hidden @change="importDoc($event, 'samples')" />
            </div>
            <template v-if="!local">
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
          </template>
          <template v-if="tab === 2">
            <div class="split">
              <strong>各年检验结果</strong>
              <span class="linked" role="status">{{ laiwuDemo && checking ? checkPercent + '%' : '已完成 ' + completed + ' / ' + plan.periods.length + ' 期' }}</span>
            </div>
            <progress v-if="laiwuDemo && checking" aria-label="各年检验进度" :value="checkPercent" max="100"></progress>
            <div class="year-checks">
              <table aria-label="各年检验结果">
                <thead>
                  <tr><th>年份</th><th>模型</th><th>验证精度</th><th>测试精度</th><th>测试 Kappa</th><th>进度</th></tr>
                </thead>
                <tbody>
                  <tr v-for="row in yearReports" :key="row.year">
                    <th>{{ row.year }}</th>
                    <td>{{ row.algorithm }}</td>
                    <td>{{ accuracy(row.record?.validate?.oa) }}</td>
                    <td>{{ accuracy(row.record?.test?.oa) }}</td>
                    <td>{{ row.record?.test?.kappa?.toFixed(4) ?? '—' }}</td>
                    <td :class="{ linked: row.record?.test, miss: row.issue }">{{ row.status }}</td>
                  </tr>
                </tbody>
              </table>
            </div>
            <template v-for="row in yearReports" :key="row.year">
              <p v-if="row.issue" class="check-issue">{{ row.year }} 年 · {{ row.issue }}</p>
            </template>
            <template v-if="!ready || laiwuDemo">
              <p v-if="!online">{{ local ? '请检查本机影像。' : '请先在第一步连接 GEE。' }}</p>
              <p v-else-if="!plan.samples.length">请先在第二步标注训练、验证和测试样本。</p>
              <p v-else-if="!laiwuDemo">
                {{ local ? '各年均在本机计算。' : '点击下方按钮将向 GEE 提交研究区、影像参数和各年样本。' }}
                按各年现有参数依次训练、验证并运行独立测试。测试后如需调参，请更换测试地块。
              </p>
              <button :class="ready ? 'outline' : 'primary'" :disabled="!online || !plan.samples.length" @click="run('checks')">
                {{ checking ? '正在逐年检验…' : !laiwuDemo && completed ? '继续测试未完成年份' : '一键训练并测试全部年份' }}
              </button>
            </template>
            <small v-if="laiwuDemo">表中精度为各年验证集、测试集的总体精度。</small>
            <small v-else>表中精度为总体精度。请核对各年结果，无独立参考标签时仅作功能演示。</small>
            <template v-for="row in yearReports" :key="row.year">
              <details v-if="row.record" class="year-report">
                <summary>{{ row.year }} 年 · 混淆矩阵与精度明细</summary>
                <Accuracy :record="row.record" :classes="plan.classes" />
              </details>
            </template>
            <details class="year-report">
              <summary>{{ year }} 年 · 模型参数与单年检验</summary>
              <div class="model-settings">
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
                <div class="cloud-actions">
                  <button :disabled="!canMark" @click="run('validate')">训练并验证本年</button>
                  <button :disabled="!online || !current('validate') || (!laiwuDemo && !!current('test'))" @click="run('test')">
                    {{ laiwuDemo ? '运行本年测试' : '验证通过，运行独立测试' }}
                  </button>
                </div>
                <small v-if="!laiwuDemo">调参时先查看验证报告。确定模型后再使用独立测试集。</small>
              </div>
            </details>
            <div v-if="local && current('test')" class="cloud-actions">
              <button @click="localResult ? layer = (layer === 'result' ? 'true' : 'result') : run('export')">
                {{ layer === 'result' ? '返回真彩色影像' : '查看本年分类图' }}
              </button>
            </div>
          </template>
          <template v-if="tab === 3">
            <h3>{{ local ? '本机分类' : '确认回传' }} · {{ state.name }}</h3>
            <p v-if="laiwuDemo">{{ atlasReady ? '本机已保存两期分类图，可直接打开图谱。' : '按年保存分类图。影像、样本与参数不变时，直接使用本机结果。' }}</p>
            <p v-else-if="local">在本机按同一字典逐年生成分类图，保留区内有效像元。0 表示缺测。全部年份完成后自动进入图谱。</p>
            <p v-else>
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
              ><span>{{ exportStatus(v.year) }}</span>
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
            <p v-if="!ready">请先在第三步完成所有年份的检验。</p>
            <p>在「研究工具 → 项目」保存完整 .atlas。可离线使用已保存的分类图与精度记录。</p>
          </template>
          <p v-if="state.sync">
            {{ state.sync.path }} · {{ state.sync.state }} {{ state.sync.uri
            }}<button @click="perform(checkSync)">刷新同步状态</button>
          </p>
          <details v-if="jobs.length">
            <summary>本机任务记录</summary>
            <p v-for="j in [...jobs, ...state.history]">
              {{ j.year }} · {{ stageName(j.stage) }} · {{ j.state }} · {{ j.id }}
            </p>
          </details>
        </fieldset>
      </aside>
      <div class="step-actions" role="group" aria-label="分类步骤操作">
        <button v-if="tab > 0" class="step-back" :disabled="stepLocked"
          :title="'返回' + tabs[tab - 1]" @click="goStep(tab - 1)">
          <AtlasIcon name="arrow" :size="17" />上一步
        </button>
        <button v-if="tab < tabs.length - 1" class="primary" :disabled="nextDisabled"
          :title="tab === 2 && !ready ? '请先完成全部年份的检验' : undefined" @click="goStep(tab + 1)">
          下一步 · {{ tabs[tab + 1] }}<AtlasIcon name="arrow" :size="17" />
        </button>
        <button v-else class="primary" :disabled="stepLocked || !ready || (!atlasReady && (!estimate?.w || !online))"
          @click="openAtlas">
          <AtlasIcon name="transfer" :size="17" />
          {{ opening || busy ? '正在打开图谱…' : state.openAtlas ? (loading ? '正在生成分类图…' : '等待恢复任务进度')
            : atlasReady ? '打开' + state.name + '图谱' : '确认分类结果并生成图谱' }}
        </button>
      </div>
    </div>
  </div>
</template>
