<script setup>
import { ref, shallowRef, computed, watch } from 'vue'
import { readTif, demo, years, sampleName } from './raster'
import { openClcd } from './clcd.js'
import { palette, classifyGrid, percent } from './analysis'
import MapSheet from './MapSheet.vue'
import AtlasIcon from './AtlasIcon.vue'

defineProps({ closable: Boolean })
const over = ref(false)
const emit = defineEmits(['apply', 'close'])
const clcd = ref(false)
const raw = ref(false),
  name = ref('我的研究区'),
  files = ref([]),
  input = ref(),
  loaded = shallowRef([]),
  error = ref(''),
  busy = ref(false)
const classes = ref([]),
  samples = ref([]),
  current = ref(0),
  label = ref(0),
  test = ref(false),
  validation = ref(''),
  prepared = shallowRef(null)
const ready = computed(() => loaded.value.length > 0)
const sampleSet = computed(() =>
  samples.value
    .filter((s) => s.year === current.value)
    .map((s) => ({ ...s, color: classes.value[s.id]?.color })),
)
function clear() {
  prepared.value = null
  validation.value = ''
  loaded.value = []
  files.value = []
  samples.value = []
  current.value = 0
  test.value = false
  label.value = 0
  classes.value = []
  error.value = ''
  if (input.value) input.value.value = ''
}
watch(raw, () => {
  clcd.value = false
  clear()
})
watch(
  [classes, samples, name],
  () => {
    prepared.value = null
    validation.value = ''
  },
  { deep: true },
)
function choose(selection) {
  over.value = false
  if (busy.value || !selection.length) return
  const list = Array.from(selection)
  if (list.some((file) => !/\.tiff?$/i.test(file.name))) {
    error.value = '请选择 .tif 或 .tiff 格式的影像。'
    return
  }
  clear()
  files.value = list.map((file, i) => ({
    file,
    year: Number(file.name.match(/(?:19|20)\d{2}/)?.[0] || 2000 + i),
  }))
}
function add(code, title, color = palette[classes.value.length % palette.length]) {
  if (code === undefined) {
    code = classes.value.length + 1
    while (classes.value.some((c) => c.code === code)) code++
  }
  classes.value.push({ code, name: title ?? '类别 ' + code, color, mapping: String(code) })
}
function removeClass(index) {
  classes.value.splice(index, 1)
  samples.value = []
  label.value = 0
}
function openSample() {
  emit('apply', demo())
  clear()
}
function template() {
  const names = ['耕地', '林地', '草地', '水域', '建设用地', '未利用地']
  classes.value = []
  samples.value = []
  label.value = 0
  const colors = ['#e4b746', '#287657', '#95b850', '#2584bd', '#d96a4c', '#b09176']
  names.forEach((v, i) => add(i + 1, v, colors[i]))
}
async function read() {
  error.value = ''
  busy.value = true
  try {
    const dates = files.value.map((f) => f.year)
    if (
      dates.length < 2 ||
      new Set(dates).size !== dates.length ||
      dates.some((y) => !Number.isInteger(y) || y < 1 || y > 9999)
    )
      throw Error('请至少选择两期影像并填写不同的整数年份。')
    if (clcd.value && !raw.value) {
      const project = await openClcd(name.value, files.value)
      emit('apply', project)
      clear()
      return
    }
    const frames = [],
      values = new Set()
    for (const { file, year } of [...files.value].sort((a, b) => a.year - b.year)) {
      const frame = await readTif(await file.arrayBuffer(), frames[0]?.grid, raw.value)
      if (frame.grid.w * frame.grid.h * files.value.length * frame.grid.bands > 90000000)
        throw Error('总像元过多，请减少期数或裁剪区域。')
      if (!raw.value)
        for (const v of frame.values) {
          if (Number.isFinite(v)) values.add(v)
          if (values.size > 256) throw Error('类别超过 256 个，请先重分类。')
        }
      frames.push({ ...frame, year })
    }
    if (!raw.value && !values.size) throw Error('找不到有效像元。')
    classes.value = []
    if (raw.value) {
      add(1, '耕地', '#e4b746')
      add(2, '水域', '#2584bd')
    } else [...values].sort((a, b) => a - b).forEach((v) => add(v))
    loaded.value = frames
  } catch (e) {
    error.value = e.message
  } finally {
    busy.value = false
  }
}
function mark(k) {
  if (!classes.value[label.value] || !loaded.value[current.value].valid[k]) return
  const idx = samples.value.findIndex((s) => s.year === current.value && s.k === k)
  if (idx >= 0) samples.value.splice(idx, 1)
  else samples.value.push({ k, year: current.value, id: label.value, test: test.value })
}
const preview = computed(() => {
  if (!raw.value || !ready.value) return null
  const { valid, layers } = loaded.value[current.value]
  const rgb = new Uint32Array(valid.length)
  // 预览按前三个波段独立拉伸，训练使用原始数值。
  for (let j = 0; j < 3; j++) {
    const band = layers[Math.min(j, layers.length - 1)]
    let min = Infinity,
      max = -Infinity
    for (let k = 0; k < valid.length; k++)
      if (valid[k]) {
        min = Math.min(min, band[k])
        max = Math.max(max, band[k])
      }
    for (let k = 0; k < valid.length; k++)
      if (valid[k]) rgb[k] |= 0xff000000 | (Math.round((255 * (band[k] - min)) / (max - min || 1)) << (j * 8))
  }
  return rgb
})
// 各期独立计算类别均值。验证点不参与训练。
function predict({ layers, valid, year }, idx, reports) {
  const points = samples.value.filter((s) => s.year === idx)
  const centers = classes.value.map((c, i) => {
    const train = points.filter((s) => !s.test && s.id === i)
    if (!train.length) throw Error(year + ' 年还需选取「' + c.name + '」训练点。')
    return layers.map((band) => train.reduce((sum, s) => sum + band[s.k], 0) / train.length)
  })
  const data = new Int32Array(valid.length).fill(-1)
  for (let k = 0; k < data.length; k++)
    if (valid[k]) {
      let best = Infinity
      for (let i = 0; i < centers.length; i++) {
        let d = 0
        for (let j = 0; j < layers.length; j++) d += (layers[j][k] - centers[i][j]) ** 2
        if (d < best) {
          data[k] = i
          best = d
        }
      }
    }
  const check = points.filter((s) => s.test)
  reports.push(
    year +
      ' 年 ' +
      (check.length
        ? '验证点 ' +
          check.length +
          ' 个，总体精度 ' +
          percent(check.filter((s) => data[s.k] === s.id).length, check.length)
        : '未设验证点'),
  )
  return data
}
async function prepare() {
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
      !name.value.trim() ||
      dict.some((c) => !Number.isSafeInteger(c.code) || !c.name || (!raw.value && !c.values.length)) ||
      new Set(dict.map((c) => c.name)).size !== dict.length ||
      new Set(dict.map((c) => c.code)).size !== dict.length
    )
      throw Error('请填写研究区、唯一的类别名称和整数编码。')
    if (keys.some((k) => !Number.isSafeInteger(k)) || new Set(keys).size !== keys.length)
      throw Error('原值必须为不重复的整数。')
    if (raw.value && dict.length < 2) throw Error('请至少设置两个训练类别。')
    const reports = [],
      frames = new Map()
    await new Promise((resolve) => setTimeout(resolve, 20))
    loaded.value.forEach((f, i) =>
      frames.set(f.year, raw.value ? predict(f, i, reports) : classifyGrid(f.values, dict)),
    )
    prepared.value = {
      classes: dict,
      name: name.value.trim(),
      grid: loaded.value[0].grid,
      years: [...frames.keys()],
      source: raw.value ? '最小距离分类（实验）' : '本地分类图',
      load: (y) => frames.get(y),
    }
    validation.value = reports.join('　')
    if (!raw.value) apply()
  } catch (e) {
    error.value = e.message
  } finally {
    busy.value = false
  }
}
function apply() {
  emit('apply', prepared.value)
  clear()
}
</script>
<template>
  <section class="project-dialog">
    <div class="split dialog-title">
      <h2>{{ ready ? '设置分类字典' : '导入数据' }}</h2>
      <button v-if="closable" aria-label="关闭" @click="emit('close')"><AtlasIcon name="close" /></button>
    </div>
    <div class="segmented" role="group" aria-label="数据来源">
      <button :disabled="busy" :aria-pressed="!raw" @click="raw = false">导入分类成果</button>
      <button :disabled="busy" :aria-pressed="raw" @click="raw = true">
        影像监督分类
        <small class="beta">实验</small>
      </button>
    </div>
    <p v-if="raw" class="warning">实验功能使用最小距离分类。请先统一波段顺序和量纲，分类结果需独立验证。</p>
    <label v-if="!raw && !ready" class="clcd-option">
      <input type="checkbox" v-model="clcd" :disabled="busy" />
      CLCD 年度分类图（原生 Albers 投影）
    </label>
    <p v-if="clcd && !ready">
      选择至少两期裁剪到相同网格的 30 米 GeoTIFF。自动识别九类地表覆盖，0 为无数据，单期最多 6000
      万像元。请核对年份。
    </p>
    <p v-else-if="!ready">
      选择至少两期{{ raw ? '多波段影像' : '单波段整数分类图' }}。各期投影和网格须一致，坐标单位为米，单期最多
      1600 万像元。
    </p>
    <label class="region">
      研究区
      <input v-model="name" :disabled="busy" maxlength="40" />
    </label>
    <template v-if="!ready">
      <input
        ref="input"
        type="file"
        hidden
        multiple
        accept=".tif,.tiff"
        @change="choose($event.target.files)"
      />
      <button
        class="drop"
        :class="{ over }"
        :disabled="busy"
        @click="input.click()"
        @dragover.prevent="over = true"
        @dragleave="over = false"
        @drop.prevent="choose($event.dataTransfer.files)"
      >
        <AtlasIcon name="import" :size="26" />
        <strong>{{ files.length ? '重新选择文件' : '选择或拖入 GeoTIFF 文件' }}</strong>
        <small>
          {{ files.length ? '已选择 ' + files.length + ' 期' : '支持同时选择多个 .tif 或 .tiff 文件' }}
        </small>
      </button>
      <div v-if="files.length" class="file-set">
        <label v-for="f in files" :key="f.file.name">
          <input type="number" :disabled="busy" v-model.number="f.year" />
          {{ f.file.name }}
        </label>
      </div>
      <p>只在本机处理。刷新或切换项目后，导入结果将清除。</p>
      <div class="split submit">
        <button v-if="years.length > 1" :disabled="busy" @click="openSample">载入{{ sampleName }}示例</button>
        <button class="primary" :disabled="busy || !files.length" @click="read">
          {{ busy ? '读取中…' : clcd ? '生成图谱' : '读取影像' }}
          <AtlasIcon name="arrow" />
        </button>
      </div>
    </template>
    <template v-else>
      <div class="split controls">
        <button @click="clear">重新选文件</button>
        <div>
          <button @click="template()">六类用地模板</button>
          <button @click="add()">＋ 类别</button>
        </div>
      </div>
      <p>
        依次填写颜色、编码、名称{{
          raw ? '。更换模板或移除类别会清空标注。' : '和对应栅格原值，多个原值以逗号分隔。'
        }}
      </p>
      <div class="class-set">
        <div v-for="(c, i) in classes" :key="i">
          <input type="color" aria-label="颜色" v-model="c.color" />
          <input type="number" aria-label="编码" v-model.number="c.code" />
          <input aria-label="类别名称" maxlength="30" v-model="c.name" />
          <input v-if="!raw" aria-label="原始值" v-model="c.mapping" />
          <button @click="removeClass(i)">移除</button>
        </div>
      </div>
      <template v-if="raw">
        <div class="split controls">
          <select v-model="current" aria-label="标注年份">
            <option v-for="(f, i) in loaded" :key="i" :value="i">{{ f.year }} 年</option>
          </select>
          <select v-model="label" aria-label="标注地类">
            <option v-for="(c, i) in classes" :key="i" :value="i">{{ c.name }}</option>
          </select>
          <select v-model="test" aria-label="样本类型">
            <option :value="false">训练点</option>
            <option :value="true">验证点</option>
          </select>
          <button @click="samples.pop()" :disabled="!samples.length">撤销上一点</button>
        </div>
        <p>
          点击像元添加或移除样本。每期每类至少一个训练点，建议分散选多个。圆点为训练点，方点为验证点。预览使用前
          3 波段，分类使用全部波段。
        </p>
        <MapSheet :grid="loaded[current].grid" :pixels="preview" :samples="sampleSet" @pick="mark" />
        <p>{{ loaded[current].year }} 年　{{ sampleSet.length }} 个样本　{{ validation }}</p>
      </template>
      <div class="submit">
        <button class="primary" :disabled="busy" @click="prepared ? apply() : prepare()">
          {{ busy ? '计算中…' : raw && !prepared ? '运行最小距离分类' : '生成图谱' }}
          <AtlasIcon name="arrow" />
        </button>
      </div>
    </template>
    <p v-if="error" role="alert">{{ error }}</p>
  </section>
</template>
