<script setup>
import { ref, shallowRef, computed, watch, onMounted, nextTick, defineAsyncComponent } from 'vue'
import { readTif, demo } from './raster'
import { fileYear, yearIssues, fileIssue, rasterError, checkOverlap } from './importChecks.js'
import { clcdClasses, openClcd } from './clcd.js'
import { palette, classifyGrid } from './analysis'
import { rgba } from './colors'
import { checkSamples, polygonCells, algorithms, classify } from './training'
import { storage, plain, downloadProject, unpack, sameGrid, jsonFile } from './archive'
import { api, verifyCloud } from './cloud/flow.js'
import MapSheet from './MapSheet.vue'
import { example } from './example.js'
import Report from './Report.vue'
import AtlasIcon from './AtlasIcon.vue'
const Workspace=defineAsyncComponent(()=>import('./cloud/Workspace.vue'))
const startRegion = ref(''), referenceCatalog = shallowRef(null)
const opened=ref(false),cloudWindow=ref(),cloudMeta=shallowRef(null),importError=ref('')
const importUnits = ref(0)
async function receive(bundle, cacheKey, fetched) {
  importError.value=''
  await restore(bundle)
  if(error.value) {
    // 内容损坏但文件头正常时，下一次打开从本机任务文件恢复。
    if (cacheKey) storage(cacheKey, null).catch(() => {})
    importError.value=error.value
    const reason=error.value
    clear()
    error.value=reason
  } else {
    // 完整校验通过后才覆盖该草稿的课堂缓存。浏览器空间不足时仍有本机任务文件。
    if (cacheKey && fetched) {
      const cache = Object.fromEntries(bundle.meta.cloud.records.map((r, i) => [r.task, bundle.files[i].file]))
      storage(cacheKey, cache).catch(() => {})
    }
    cloudWindow.value?.close()
  }
}
// 本机已有的分类成果和离线练习放在导入页，避免把分类图误当成卫星影像。
const localOptions = shallowRef(null)
async function localFiles(e) {
  if (!e.target.open) return
  localOptions.value = null
  try {
    const [catalog, work] = await Promise.all([api('reference'), storage('gee-work')])
    const plan = work?.plan
    const supported = plan?.area && plan.epsg === 32650 && plan.scale >= 30 &&
      plan.periods.every(p => catalog.clcd.includes(p.year))
    localOptions.value = {
      practice: [2020, 2025].every(y => catalog.scenes[y]?.practice),
      region: supported ? { name: work.name, plan: { ...plan, samples: [] } } : null,
    }
  } catch {
    localOptions.value = {}
  }
}
async function localAtlas() {
  const { name, plan } = localOptions.value.region
  busy.value = true
  error.value = ''
  try {
    const files = []
    for (const { year } of plan.periods) {
      progress.value = '正在裁剪 ' + year + ' 年数据…'
      const body = await api('reference/clcd/' + year, plan, true)
      files.push({ year, file: new File([body], 'CLCD_' + year + '.tif', { type: 'image/tiff' }) })
    }
    await receive({ files, meta: {
      name, source: 'CLCD · 本机已有地类 · 最近邻 ' + plan.scale + ' m',
      complete: true, raw: false, clcd: false, samples: [],
      classes: clcdClasses().map(c => ({ ...c, mapping: String(c.code) })),
    } })
  } catch (e) {
    error.value = e.message
  } finally {
    busy.value = false
    progress.value = ''
  }
}
// 这条路径只读取本机六波段影像，使用浏览器内的分类器。独立保存练习标注，绝不覆盖常规导入草稿。
const practice = ref(false)
async function enterPractice() {
  if (busy.value) return
  busy.value = true
  importError.value = ''
  try {
    const previous = await storage('practice').catch(() => null)
    const action = previous ? '继续上次的本机分类练习？' : '用空样本开始本机分类练习？'
    if (!confirm(action + '只使用无棣局部的两景影像，保留 GEE 草稿。已提交的云端任务不会取消。')) return
    if (previous) return await receive(previous)
    const files = []
    for (const year of [2020, 2025]) {
      const data = await api('reference/practice/' + year, undefined, true)
      files.push({ year, file: new File([data], '无棣_' + year + '.tif', { type: 'image/tiff' }) })
    }
    await receive({ files, meta: {
      name: '无棣局部 · 本机练习', raw: true, practice: true, complete: false, samples: [],
      source: '本机 Landsat 8（2020-04-22）与 Landsat 9（2025-04-28）',
      classes: [{code: 1, name: '强植被信号', color: '#148454'}, {code: 2, name: '弱植被信号', color: '#dfb65d'}],
      rgb: [1, 2, 3], algorithm: 'forest',
    } })
  } catch (e) {
    error.value = e.message
  } finally {
    busy.value = false
  }
}
const props = defineProps({ closable: Boolean, active: Object, sample: Object })
const emit = defineEmits(['apply', 'close'])
const raw = ref(false),
  clcd = ref(false),
  name = ref('我的研究区'),
  source = ref(''),
  files = ref([]),
  loaded = shallowRef([]),
  input = ref(),
  error = ref(''),
  busy = ref(false),
  progress = ref(''),
  over = ref(false)
const classes = ref([]),
  samples = shallowRef([]),
  current = ref(0),
  label = ref(0),
  test = ref(false),
  algorithm = ref('nearest'),
  rgb = ref([0, 1, 2]),
  prepared = shallowRef(),
  showResult = ref(false)
const vertices = ref([]),
  tool = ref('point'),
  undo = new Map(),
  redo = new Map()
const saved = ref(''),
  draft = ref(false),
  cloudDraft = ref(false),
  previous = ref(false),
  page = ref(0),
  archive = ref(),
  templateFile = ref(),
  sampleFile = ref(),
  settings = ref(null)
const ready = computed(() => loaded.value.length > 0)
const frame = computed(() => loaded.value[current.value])
const points = computed(() => samples.value.filter((s) => s.year === frame.value?.year))
const sampleSet = computed(() => {
  const colors = new Map(classes.value.map((c) => [c.code, c.color]))
  return points.value.map((s) => ({ ...s, color: colors.get(s.code) }))
})
const counts = computed(() =>
  classes.value.map((c) => {
    const train = points.value.filter((s) => s.code === c.code && !s.test)
    return {
      name: c.name,
      train: train.length,
      test: points.value.filter((s) => s.code === c.code && s.test).length,
      spread: new Set(
        train.map(
          ({ k }) =>
            Math.floor(((k % frame.value.grid.w) * 3) / frame.value.grid.w) +
            3 * Math.floor((Math.floor(k / frame.value.grid.w) * 3) / frame.value.grid.h),
        ),
      ).size,
    }
  }),
)
function clear() {
  practice.value = false
  cloudMeta.value=null
  prepared.value = null
  loaded.value = []
  files.value = []
  samples.value = []
  current.value = 0
  label.value = 0
  test.value = false
  classes.value = []
  vertices.value = []
  undo.clear()
  redo.clear()
  error.value = ''
  page.value = 0
  settings.value = null
  showResult.value = false
  if (input.value) input.value.value = ''
}
function reset(type) {
  if (type === raw.value && !ready.value) return
  if (samples.value.length && !confirm('当前标注将离开编辑区，建议先下载项目。继续吗？')) return
  clear()
  raw.value = type
  clcd.value = false
}
const replacement = ref(), replacing = ref(0), notice = ref(), fileSet = ref()
const issues = computed(() => yearIssues(files.value).map((msg, i) => files.value[i].issue || msg))
const check = computed(() => {
  const i = issues.value.findIndex(Boolean)
  if (i >= 0) return files.value[i].file.name + '　' + issues.value[i]
  return files.value.length === 1 ? '请至少选择两个不同年份的影像。' : ''
})
const message = computed(() => error.value || (!ready.value && !busy.value && check.value))
function reveal() {
  const row = fileSet.value?.querySelector('.invalid')
  if (row) fileSet.value.scrollTop = row.offsetTop - fileSet.value.offsetTop
  notice.value?.scrollIntoView({ block: 'center', inline: 'nearest' })
}
watch(message, (value) => {
  if (value) reveal()
}, { flush: 'post' })
async function choose(selected, index = null) {
  const list = Array.from(selected)
  over.value = false
  if (busy.value || !list.length) return
  if (index === null) clear()
  else replacement.value.value = ''
  error.value = ''
  busy.value = true
  try {
    const rows = await Promise.all(list.map(async file => ({
      file, year: fileYear(file.name), issue: await fileIssue(file),
    })))
    if (index === null) files.value = rows
    else files.value.splice(index, 1, rows[0])
  } finally {
    busy.value = false
    await nextTick()
    if (message.value) reveal()
  }
}
function add(code, title, color = palette[classes.value.length % palette.length]) {
  if (code === undefined) {
    code = classes.value.length + 1
    while (classes.value.some((c) => c.code === code)) code++
  }
  classes.value.push({ code, name: title ?? '类别 ' + code, color, mapping: String(code) })
}
function remove(i) {
  const code = classes.value[i].code,
    remain = samples.value.filter((s) => s.code !== code)
  if (
    remain.length !== samples.value.length &&
    !confirm('移除该类别及其 ' + (samples.value.length - remain.length) + ' 个样本？其他类别标注将保留。')
  )
    return
  if (remain.length !== samples.value.length) samples.value = remain
  // 保留其他类的撤销历史，避免重做时还原已经移除的编码。
  for (const stack of [undo, redo])
    for (const [y, records] of stack)
      stack.set(
        y,
        records.map((record) => record.filter((s) => s.code !== code)),
      )
  classes.value.splice(i, 1)
  label.value = 0
  page.value = 0
}
function setClasses(dict) {
  if (
    !Array.isArray(dict) ||
    !dict.length ||
    dict.length > 256 ||
    dict.some(
      (c) => !c || !Number.isSafeInteger(c.code) || typeof c.name !== 'string' || !/^#[0-9a-f]{6}$/i.test(c.color),
    ) ||
    new Set(dict.map((c) => c.code)).size !== dict.length ||
    dict.some((c) => !c.name.trim()) || new Set(dict.map((c) => c.name.trim())).size !== dict.length
  )
    throw Error('分类模板需要唯一的整数编码、非空且不重复的名称和有效颜色。')
  if (samples.value.length && !confirm('应用模板会清空当前样本。确认已经保存标注并继续？')) return
  classes.value = dict.map((c) => ({
    name: c.name,
    color: c.color,
    code: c.code,
    mapping: String(c.mapping ?? c.code),
  }))
  label.value = 0
  samples.value = []
  undo.clear()
  redo.clear()
}
function six() {
  const colors = ['#e4b746', '#287657', '#95b850', '#2584bd', '#d96a4c', '#b09176']
  setClasses(
    ['耕地', '林地', '草地', '水域', '建设用地', '未利用地'].map((name, i) => ({
      name,
      code: i + 1,
      color: colors[i],
    })),
  )
}
const entries = () => files.value.map(({ file, year }) => ({ file, year }))
function bundle() {
  return {
    files: entries(),
    meta: plain({
      name: name.value.trim(),
      raw: raw.value,
      practice: practice.value,
      clcd: clcd.value,
      source: source.value,
      classes: classes.value,
      samples: samples.value,
      algorithm: algorithm.value,
      rgb: rgb.value,
      settings: settings.value,
      cloud:cloudMeta.value,
    }),
  }
}
// 栅格解码与地类映射占用主线程，完成每一步后允许浏览器先绘制进度。
async function imported() {
  importUnits.value++
  await new Promise(resolve => setTimeout(resolve, 0))
}
async function read(meta = null) {
  error.value = ''
  importUnits.value = 0
  busy.value = true
  try {
    const dates = files.value.map((f) => f.year)
    if (dates.length < 2 || check.value) throw Error(check.value || '请至少选择两期影像。')
    if (clcd.value && !raw.value) {
      const p = await openClcd(name.value, entries())
      apply(p)
      return
    }
    const frames = [],
      values = new Set()
    for (const { file, year } of [...files.value].sort((a, b) => a.year - b.year)) {
      progress.value = '读取 ' + year + ' 年'
      let f
      try {
        const laiwu = meta?.cloud?.local && meta.cloud.records?.every(r => r.project === 'local:laiwu')
        // 首期确定参考网格。后续各期必须与它对齐，才能用相同的数组下标比较同一位置。
        f = await readTif(await file.arrayBuffer(), frames[0]?.grid, raw.value, laiwu)
        if (raw.value ? !f.valid.some(Boolean) : !f.values.some(Number.isFinite))
          throw Error('没有有效像元，请核对缺测值和裁剪范围。')
      } catch (e) {
        throw rasterError(file, year, e)
      }
      if (f.grid.w * f.grid.h * dates.length * f.grid.bands > 90000000)
        throw Error('总像元过多，请减少期数或裁剪区域。')
      if (!raw.value)
        for (const v of f.values) {
          if (Number.isFinite(v)) values.add(v)
          if (values.size > 256) throw rasterError(file, year, Error('地类超过 256 种，请先合并类别，连续影像请选择监督分类。'))
        }
      frames.push({ ...f, year })
      if (meta?.cloud?.local && opened.value) await imported()
    }
    checkOverlap(frames, raw.value)
    verifyCloud(meta,frames)
    if (meta?.cloud?.local && opened.value) await imported()
    if (!raw.value && !values.size) throw Error('找不到有效像元。')
    classes.value = []
    if (meta) setClasses(meta.classes)
    else if (raw.value) {
      add(1, '耕地', '#e4b746')
      add(2, '水域', '#2584bd')
    } else [...values].sort((a, b) => a - b).forEach((v) => add(v))
    rgb.value = [0, 1, 2].map((j) => {
      const v = meta?.rgb?.[j]
      return Number.isInteger(v) && frames[0].layers?.[v] ? v : Math.min(j, frames[0].grid.bands - 1)
    })
    if (raw.value && meta) samples.value = checkSamples(meta.samples, frames, classes.value)
    loaded.value = frames
    await nextTick()
    if (meta?.complete) await prepare(true)
  } catch (e) {
    error.value = /[一-龥]/.test(e.message) ? e.message : '数据不完整，请检查文件、地类字典和标注后重试。'
  } finally {
    busy.value = false
    progress.value = ''
  }
}
function apply(p) {
  const snap = bundle()
  Object.assign(p, { meta: { ...snap.meta, complete: true }, files: snap.files })
  if (source.value.trim()) p.source = source.value.trim() + (practice.value ? ' · 本机' + algorithms[algorithm.value] : '')
  if (settings.value?.doc) p.meta.settings = plain(settings.value)
  emit('apply', p)
  clear()
}
async function restore(record, edit = false) {
  if (!record) {
    error.value = '本机没有可恢复的记录。'
    return
  }
  clear()
  const { meta, files: list } = record
  cloudMeta.value=meta.cloud||null
  raw.value = !!meta.raw
  practice.value = raw.value && meta.practice === true
  clcd.value = !!meta.clcd
  name.value = meta.name
  source.value = String(meta.source || '')
  settings.value = meta.settings
  files.value = list
  algorithm.value = Object.hasOwn(algorithms, meta.algorithm) ? meta.algorithm : 'nearest'
  await read({ ...meta, complete: !edit && meta.complete })
}
async function loadSlot(slot) {
  try {
    await restore(await storage(slot))
  } catch (e) {
    error.value = e.message
  }
}
async function updateSlots() {
  try {
    draft.value = !!(await storage('draft'))
    cloudDraft.value = !!(await storage('gee-work') || await storage('gangcheng-work') || await storage('laiwu-work') || await storage('laiwu-assisted-work'))
    previous.value = !!(await storage('active'))
  } catch {
    saved.value = '浏览器无法保存，请下载项目文件。'
  }
}
onMounted(updateSlots)
let opening = 0
async function openCloud(region = '') {
  if (!cloudWindow.value || cloudWindow.value.open) return
  const request = ++opening
  importError.value = ''
  opened.value = false
  cloudWindow.value.showModal()
  // 入口只加载本机县界清单。影像及任务的来源由工作区按选区确定。
  const catalog = await api('reference').catch(() => null)
  if (request !== opening || !cloudWindow.value?.open) return
  referenceCatalog.value = catalog
  startRegion.value = region
  opened.value = true
}
defineExpose({ updateSlots, openCloud })
async function forget() {
  if (!confirm('清除此浏览器保存的项目、本地草稿、钢城区、莱芜区草稿（含辅助版修改）和 GEE 草稿？已下载文件和本机服务任务不受影响。')) return
  try {
    await storage('draft', null)
    await storage('practice', null)
    await storage('active', null)
    await storage('gee-work', null)
    await storage('gangcheng-work', null)
    await storage('gee-steel-archive', null)
    await storage('laiwu-work', null)
    await storage('laiwu-assisted-work', null)
    await storage('laiwu-work-atlas', null)
    await storage('laiwu-assisted-work-atlas', null)
    await storage('gee-laiwu-archive', null)
    await updateSlots()
    saved.value = '已清除本机缓存。'
  } catch (e) {
    error.value = e.message
  }
}
async function pickFile(e, kind) {
  const file = e.target.files[0]
  e.target.value = ''
  if (!file) return
  try {
    error.value = ''
    if (!file.size) throw Error('文件为空，请重新选择。')
    if (kind === 'project') return await restore(await unpack(file))
    const doc = JSON.parse(await file.text())
    if (kind === 'template') return setClasses(doc.classes)
    if (!sameGrid(doc.grid, frame.value.grid)) throw Error('样本网格与影像不符。')
    const next = checkSamples(doc.samples, loaded.value, classes.value)
    if (samples.value.length && !confirm('使用导入的样本替换已有标注？')) return
    samples.value = next
    undo.clear()
    redo.clear()
    page.value = 0
  } catch (e) {
    error.value = file.name + '　' + (/[一-龥]/.test(e.message) ? e.message : '内容不完整或格式错误，请重新导出文件。')
  }
}
function saveDraft() {
  if (!ready.value || cloudMeta.value) return
  if (
    !classes.value.length ||
    classes.value.some((c) => !Number.isSafeInteger(c.code)) ||
    new Set(classes.value.map((c) => c.code)).size !== classes.value.length
  ) {
    saved.value = '请补全地类编码，已保留上一次有效草稿。'
    return
  }
  const snap = bundle()
  storage(practice.value ? 'practice' : 'draft', snap)
    .then(() => {
      saved.value = '草稿已保存在本机'
      if (!practice.value) draft.value = true
    })
    .catch(() => {
      saved.value = '自动保存失败，请下载项目文件。'
    })
}
watch(
  [classes, name, algorithm, source],
  () => {
    prepared.value = null
    showResult.value = false
  },
  { deep: true },
)
watch(samples, () => {
  prepared.value = null
  showResult.value = false
})
watch([loaded, samples, algorithm, name, source], saveDraft)
watch([classes, rgb], saveDraft, { deep: true })
watch(current, () => {
  vertices.value = []
  page.value = 0
  error.value = ''
})
function remember(next) {
  const y = frame.value.year
  const stack = undo.get(y) || []
  stack.push(points.value)
  if (stack.length > 50) stack.shift()
  undo.set(y, stack)
  redo.delete(y)
  replace(next)
}
function replace(next) {
  samples.value = [...samples.value.filter((s) => s.year !== frame.value.year), ...next]
  error.value = ''
  page.value = 0
}
function step(from, to) {
  const y = frame.value.year,
    stack = from.get(y)
  if (!stack?.length) {
    error.value = '当前年份没有可执行的历史操作。'
    return
  }
  if (!to.has(y)) to.set(y, [])
  to.get(y).push(points.value)
  replace(stack.pop())
}
function point(k) {
  return { year: frame.value.year, k, code: classes.value[label.value].code, test: test.value }
}
function mark(k) {
  if (busy.value || !classes.value[label.value]) return
  if (tool.value === 'polygon') {
    vertices.value.push(k)
    return
  }
  if (!frame.value.valid[k]) return
  const next = points.value.filter((s) => s.k !== k)
  if (next.length === points.value.length) next.push(point(k))
  remember(next)
}
function finish() {
  try {
    const cells = polygonCells(vertices.value, frame.value.grid, frame.value.valid)
    const seen = new Set(points.value.map((s) => s.k))
    const fresh = cells.filter((k) => !seen.has(k))
    if (!fresh.length) throw Error('选区中没有未标注的有效像元。')
    if (fresh.length > 5000 && !confirm('将添加 ' + fresh.length + ' 个样本，建议缩小范围。仍然继续？'))
      return
    remember(points.value.concat(fresh.map(point)))
    vertices.value = []
  } catch (e) {
    error.value = e.message
  }
}
function edit(s, update) {
  remember(points.value.flatMap((pt) => (pt.k === s.k ? (update ? [{ ...s, ...update }] : []) : [pt])))
}
const preview = computed(() => {
  if (!raw.value || !frame.value) return null
  const { valid, layers, year } = frame.value
  if (showResult.value && prepared.value) {
    const colors = classes.value.map((c) => rgba(c.color))
    return Uint32Array.from(prepared.value.load(year), (i) => (i < 0 ? 0 : colors[i]))
  }
  const out = new Uint32Array(valid.length)
  rgb.value.forEach((idx, j) => {
    const band = layers[idx]
    let min = Infinity,
      max = -Infinity
    for (let k = 0; k < valid.length; k++)
      if (valid[k]) {
        min = Math.min(min, band[k])
        max = Math.max(max, band[k])
      }
    for (let k = 0; k < valid.length; k++)
      if (valid[k]) out[k] |= 0xff000000 | (Math.round((255 * (band[k] - min)) / (max - min || 1)) << (j * 8))
  })
  return out
})
async function prepare(auto = false) {
  error.value = ''
  busy.value = true
  try {
    const dict = classes.value.map((c) => ({
      code: c.code,
      name: c.name.trim(),
      color: c.color,
      values: raw.value
        ? []
        : c.mapping
            .split(/[,，\s]+/)
            .filter(Boolean)
            .map(Number),
    }))
    const keys = dict.flatMap((c) => c.values)
    if (
      !dict.length ||
      dict.length > 256 ||
      !name.value.trim() ||
      dict.some((c) => !Number.isSafeInteger(c.code) || !c.name || (!raw.value && !c.values.length)) ||
      new Set(dict.map((c) => c.name)).size !== dict.length ||
      new Set(dict.map((c) => c.code)).size !== dict.length
    )
      throw Error('请填写研究区、唯一的类别名称和整数编码，最多 256 类。')
    if (keys.some((k) => !Number.isSafeInteger(k)) || new Set(keys).size !== keys.length)
      throw Error('原值必须为不重复的整数。')
    if (raw.value && dict.length < 2) throw Error('请至少设置两个训练类别。')
    const reports = [],
      frames = new Map()
    // 原始影像按年用样本分类，已有分类图只需映射原值。两条路径都把地类索引按年份存入 frames。
    if (raw.value) checkSamples(samples.value, loaded.value, dict)
    for (const f of loaded.value) {
      if (raw.value) {
        const res = await classify(f, samples.value, dict, algorithm.value, (y, p) => {
          progress.value = y + ' 年 · ' + p + '%'
        })
        reports.push(res.report)
        frames.set(f.year, res.data)
      } else frames.set(f.year, classifyGrid(f.values, dict))
      if (cloudMeta.value?.local && opened.value) await imported()
    }
    prepared.value = {
      classes: dict,
      name: name.value.trim(),
      grid: loaded.value[0].grid,
      years: [...frames.keys()],
      source: raw.value ? algorithms[algorithm.value] + '分类' : '本地分类图',
      reports,
      load: (y) => frames.get(y),
    }
    showResult.value = raw.value
    if (!raw.value || auto) apply(prepared.value)
  } catch (e) {
    error.value = /[一-龥]/.test(e.message) ? e.message : '数据不完整，请检查文件、地类字典和标注后重试。'
  } finally {
    busy.value = false
    progress.value = ''
  }
}
</script>
<template>
  <section class="project-dialog" :class="{ editing: ready && raw }">
    <div class="split dialog-title">
      <h2>{{ ready ? (raw ? '样本与分类' : '设置分类字典') : '导入数据' }}</h2>
      <button v-if="closable" :disabled="busy" aria-label="关闭" @click="emit('close')">
        <AtlasIcon name="close" />
      </button>
    </div>
    <fieldset :disabled="busy">
      <template v-if="!ready">
        <div class="segmented" role="group" aria-label="数据来源">
          <button :aria-pressed="!raw" @click="reset(false)">导入分类成果</button>
          <button :aria-pressed="false" @click="openCloud()">GEE 在线分类</button>
        </div>
        <button class="legacy" :aria-pressed="raw" @click="reset(true)">影像监督分类（本地兼容）</button>
        <label v-if="!raw" class="clcd-option"
          ><input type="checkbox" v-model="clcd" /> CLCD 年度分类图（原生 Albers 投影）</label
        >
        <p v-if="raw">请统一各期影像的波段顺序和量纲。训练和验证分开标注，每期最多 1600 万像元。</p>
        <p v-else-if="clcd">选择原生 30 米、单波段、NoData 为 0 的同网格切片。每期最多 6000 万像元。</p>
        <p v-else>至少两期同网格的单波段整数分类图，投影单位为米，每期最多 1600 万像元。</p>
      </template>
      <label class="region">研究区<input v-model="name" maxlength="40" /></label>
      <details>
        <summary>数据来源与处理说明</summary>
        <input
          v-model="source"
          class="wide"
          aria-label="数据来源"
          placeholder="产品版本、影像时间、处理步骤"
          maxlength="200"
        />
      </details>
      <template v-if="!ready">
        <input
          type="file"
          ref="input"
          hidden
          multiple
          accept=".tif,.tiff"
          @change="choose($event.target.files)"
        />
        <button
          class="drop"
          :class="{ over }"
          @click="input.click()"
          @dragover.prevent="over = true"
          @dragleave="over = false"
          @drop.prevent="choose($event.dataTransfer.files)"
        >
          <AtlasIcon name="upload" :size="26" /><strong>{{
            files.length ? '重新选择文件' : '选择或拖入 GeoTIFF 文件'
          }}</strong>
          <small>{{
            files.length ? '已选择 ' + files.length + ' 期' : '支持同时选择多个 .tif 或 .tiff 文件'
          }}</small>
        </button>
        <input ref="replacement" hidden type="file" accept=".tif,.tiff" @change="choose($event.target.files, replacing)" />
        <div v-if="files.length" ref="fileSet" class="file-set">
          <div v-for="(f, i) in files" :key="i" class="file-row" :class="{ invalid: issues[i] }">
            <label>
              <input type="number" min="1" max="9999" step="1" placeholder="填年份"
                :aria-label="f.file.name + ' 年份'" :aria-invalid="!!issues[i]"
                v-model.number="f.year" @input="error = ''" />
              <span>{{ f.file.name }}</span>
            </label>
            <button :aria-label="'替换 ' + f.file.name" @click="replacing = i; replacement.click()">替换</button>
          </div>
        </div>
        <p v-if="message" ref="notice" role="alert">{{ message }}</p>
        <div class="bar submit">
          <button
            v-if="sample"
            @click="($event) => {
              clear()
              emit('apply', demo(sample))
            }"
          >
            载入{{ sample.sampleName }}示例
          </button>
          <button class="primary" :disabled="!files.length || !!check" @click="read()">
            {{ clcd ? '生成图谱' : '读取影像' }}<AtlasIcon name="arrow" />
          </button>
        </div>
        <input type="file" ref="archive" hidden accept=".atlas" @change="pickFile($event, 'project')" />
        <div class="bar">
          <button
            @click="($event) => {
              clear()
              emit('apply', example())
            }"
          >
            体验模拟示例</button
          ><button @click="archive.click()">打开项目</button>
          <button v-if="active?.meta?.raw" @click="restore({ meta: active.meta, files: active.files }, true)">
            编辑当前样本
          </button>
          <button v-if="draft" @click="loadSlot('draft')">恢复草稿</button
          ><button v-if="previous" @click="loadSlot('active')">恢复项目</button>
          <button v-if="draft || previous || cloudDraft" @click="forget">清除缓存</button>
        </div>
        <details v-if="!files.length" @toggle="localFiles">
          <summary>本机课堂数据</summary>
          <p v-if="!localOptions">正在检查本机数据…</p>
          <template v-else>
            <button v-if="localOptions.practice" @click="enterPractice">离线选样练习</button>
            <button v-if="localOptions.region" @click="localAtlas">
              用已有 CLCD 分析{{ localOptions.region.name }} · {{ localOptions.region.plan.periods.map(p => p.year).join('、') }}
            </button>
            <p v-if="!localOptions.region && !localOptions.practice">本机没有可用的课堂数据。</p>
          </template>
        </details>
        <small>本机分析与自动保存。共享设备使用后请清除缓存。</small>
      </template>
      <template v-else>
        <div class="bar">
          <button @click="reset(raw)">重新选文件</button><button @click="six">六类用地模板</button
          ><button @click="add()">＋ 类别</button>
          <button @click="jsonFile({ classes }, '分类模板')">保存模板</button
          ><button @click="templateFile.click()">导入模板</button>
          <input
            ref="templateFile"
            type="file"
            hidden
            accept=".json"
            @change="pickFile($event, 'template')"
          />
        </div>
        <small
          >{{ raw ? '有样本的地类编码已锁定。' : '原值可用逗号分隔。' }} 颜色、编码、名称{{
            raw ? '' : '、原始值'
          }}</small
        >
        <div class="class-set">
          <div v-for="(c, i) in classes" :key="i">
            <input type="color" aria-label="颜色" v-model="c.color" /><input
              type="number"
              aria-label="编码"
              :disabled="samples.some((s) => s.code === c.code)"
              v-model.number="c.code"
            />
            <input aria-label="类别名称" maxlength="30" v-model="c.name" /><input
              v-if="!raw"
              aria-label="原始值"
              v-model="c.mapping"
            />
            <button @click="remove(i)">移除</button>
          </div>
        </div>
        <template v-if="raw">
          <p v-if="practice">无棣局部 · 本机六波段练习，独立保存。先逐年选择训练点和验证点，再运行分类。练习标签只用于课堂演示。</p>
          <div class="bar">
            <label v-for="(v, i) in ['R', 'G', 'B']"
              >{{ v }}
              <select v-model="rgb[i]" :aria-label="v + ' 波段'">
                <option v-for="b in frame.grid.bands" :value="b - 1">波段 {{ b }}</option>
              </select></label
            >
            <label v-if="prepared"><input type="checkbox" v-model="showResult" />预览分类结果</label>
          </div>
          <div class="bar">
            <select v-model="current" aria-label="标注年份">
              <option v-for="(f, i) in loaded" :value="i">{{ f.year }} 年</option>
            </select>
            <select v-model="label" aria-label="标注地类">
              <option v-for="(c, i) in classes" :value="i">{{ c.name }}</option>
            </select>
            <select v-model="test" aria-label="样本类型">
              <option :value="false">训练点</option>
              <option :value="true">验证点</option>
            </select>
            <select v-model="tool" aria-label="标注工具" @change="vertices = []">
              <option value="point">点样本</option>
              <option value="polygon">多边形</option>
            </select>
            <button @click="step(undo, redo)">撤销本年操作</button
            ><button @click="step(redo, undo)">重做</button>
          </div>
          <div v-if="tool === 'polygon'" class="bar">
            <button @click="vertices.pop()">撤销顶点</button><button @click="finish">完成多边形</button
            ><small>仅添加未标注的有效像元</small>
          </div>
          <small>点击添加或移除。圆点训练，方点验证。RGB 只影响预览，训练使用全部波段。</small>
          <MapSheet
            :grid="frame.grid"
            :pixels="preview"
            :samples="sampleSet"
            :vertices="vertices"
            @pick="mark"
          />
          <div class="bar">
            <strong>{{ frame.year }} 年 · {{ points.length }} 个样本</strong>
            <button @click="jsonFile({ grid: frame.grid, samples, classes }, name + '-样本')">导出样本</button
            ><button @click="sampleFile.click()">导入样本</button>
            <input type="file" hidden ref="sampleFile" accept=".json" @change="pickFile($event, 'samples')" />
          </div>
          <table>
            <thead>
              <tr>
                <th>地类</th>
                <th>训练</th>
                <th>验证</th>
                <th>训练覆盖九宫格</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="c in counts">
                <td>{{ c.name }}</td>
                <td>{{ c.train }}</td>
                <td>{{ c.test }}</td>
                <td>{{ c.spread }} / 9</td>
              </tr>
            </tbody>
          </table>
          <p v-if="counts.some((c) => c.train < 5 || c.test < 5 || c.spread < 2)" class="warning">
            样本较少或集中，建议分散补点。每期每类至少一个训练点，最大似然至少两个。
          </p>
          <details>
            <summary>管理当年样本</summary>
            <div class="bar" v-for="s in points.slice(page * 10, page * 10 + 10)" :key="s.k">
              <small>行 {{ 1 + Math.floor(s.k / frame.grid.w) }} · 列 {{ 1 + (s.k % frame.grid.w) }}</small>
              <select aria-label="修改地类" :value="s.code" @change="edit(s, { code: +$event.target.value })">
                <option v-for="c in classes" :value="c.code">{{ c.name }}</option>
              </select>
              <button @click="edit(s, { test: !s.test })">
                {{ s.test ? '验证改训练' : '训练改验证' }}</button><button @click="edit(s)">删除</button>
            </div>
            <button :disabled="!page" @click="page--">上一页</button
            ><button :disabled="(page + 1) * 10 >= points.length" @click="page++">下一页</button>
          </details>
          <div class="bar">
            分类算法<select aria-label="分类算法" v-model="algorithm">
              <option v-for="(n, id) in algorithms" :value="id">{{ n }}</option>
            </select>
            <button v-if="prepared" @click="prepare()">重新分类</button>
          </div>
          <Report v-if="prepared" :reports="prepared.reports" :classes="classes" />
        </template>
        <div class="bar submit">
          <button @click="downloadProject(bundle())">保存项目</button>
          <button class="primary" @click="prepared ? apply(prepared) : prepare()">
            {{ raw && !prepared ? '运行' + algorithms[algorithm] + '分类' : '生成图谱'
            }}<AtlasIcon name="arrow" />
          </button>
        </div>
      </template>
    </fieldset>
    <small v-if="ready">{{ saved }}</small>
    <p role="status" v-if="busy">{{ progress || '处理中…' }}</p>
    <p v-if="ready && error" ref="notice" role="alert">{{ error }}</p>
  </section>
  <dialog ref="cloudWindow" class="cloud-dialog" @close="opened=false;updateSlots()" @cancel.prevent="!busy && cloudWindow.close()">
    <div v-if="!opened" class="cloud-opening" role="status">正在读取影像清单…</div>
    <Workspace v-else :start-region="startRegion" :reference-catalog="referenceCatalog" :import-units="importUnits"
      @region-change="importError = ''" :existing="active?.meta?.cloud ? active.meta : null" :busy="busy" :import-error="importError" @apply="receive" @close="cloudWindow.close()"/>
  </dialog>
</template>
