<script setup>
import { ref, computed } from 'vue'
import { percent, number, csv } from './analysis'
const p = defineProps(['result', 'classes', 'area', 'years', 'unit', 'region'])
const emit = defineEmits(['select'])
const dlg = ref(),
  mode = ref(0),
  tabs = ['面积矩阵', '转移概率', '动态度与涨落势', '转出构成', '转入构成']
const n = computed(() => p.classes.length)
const ha = (v) => +(v * p.area).toFixed(5)
const value = (i, j) => p.result.cells.get(i * n.value + j) || 0
function metric(i, j) {
  const v = value(i, j)
  if (mode.value >= 3)
    return i === j ? '—' : percent(v, mode.value === 3 ? p.result.summary[i].loss : p.result.summary[j].gain)
  return mode.value === 0 ? ha(v) : percent(v, p.result.from[i])
}
const header = computed(() =>
  mode.value === 2
    ? ['地类', '初期', '末期', '保持', '新增', '减少', '净变化', '年动态度']
    : ['初期 ↓ / 末期 →', ...p.classes.map((c) => c.name), ...(mode.value === 4 ? [] : ['合计'])],
)
const records = computed(() =>
  p.result.summary.map((c, i) => {
    const f = p.result.from[i],
      t = p.result.to[i]
    return mode.value === 2
      ? [
          c.name,
          ...[f, t, c.keep, c.gain, c.loss, c.delta].map(ha),
          percent(c.delta, f * (p.years[1] - p.years[0])),
        ]
      : [
          c.name,
          ...p.classes.map((_, j) => metric(i, j)),
          ...(mode.value === 4
            ? []
            : [mode.value === 0 ? ha(f) : mode.value === 3 ? percent(c.loss, c.loss) : percent(f, f)]),
        ]
  }),
)
function shade(i, j) {
  if (mode.value >= 3 && i === j) return 0
  const denominator =
    mode.value === 3
      ? p.result.summary[i].loss
      : mode.value === 4
        ? p.result.summary[j].gain
        : p.result.from[i]
  return Math.sqrt(value(i, j) / (denominator || 1)) * 0.42
}
const combined = computed(() => percent(p.result.changed, 2 * p.result.total * (p.years[1] - p.years[0])))
const sheet = computed(() =>
  mode.value === 2
    ? [
        header.value,
        ...records.value,
        ['综合动态度', combined.value, '单向变化面积 / (2 × 共同有效面积 × 年数)'],
      ]
    : [header.value, ...records.value],
)
function select(i, j) {
  emit('select', i * n.value + j)
  dlg.value.close()
}
defineExpose({
  open: () => {
    mode.value = 0
    dlg.value.showModal()
  },
})
</script>
<template>
  <dialog ref="dlg" class="land-dialog matrix-dialog">
    <div class="split">
      <h2>{{ region }} · {{ years.join(' → ') }}　转移分析</h2>
      <button @click="dlg.close()">关闭</button>
    </div>
    <div class="split">
      <nav class="segmented">
        <button v-for="(name, i) in tabs" :key="i" :aria-pressed="mode === i" @click="mode = i">
          {{ name }}
        </button>
      </nav>
      <button
        @click="
          csv(
            sheet,
            region +
              years.join('-') +
              tabs[mode] +
              ([1, 3, 4].includes(mode) ? '（百分比）' : '（面积单位' + unit + '）'),
          )
        "
      >
        导出 CSV
      </button>
    </div>
    <p>
      {{
        [
          '单位为' + unit + '。点击非零单元格，在地图上高亮对应区域。',
          '按初期各类别面积计算，包含保持。空行概率未定义。',
          '面积单位为' + unit + '。年动态度为净变化除以初期面积和实际间隔年数。',
          '各转移方向占该类全部转出面积的比例，排除保持。',
          '各来源占该列地类全部转入面积的比例，按列计算，排除保持。',
        ][mode]
      }}
    </p>
    <div class="sheet-scroll">
      <table>
        <thead>
          <tr>
            <th v-for="s in header" :key="s">{{ s }}</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="(row, i) in records" :key="i">
            <td v-for="(s, k) in row" :key="k">
              <button
                v-if="mode !== 2 && k > 0 && k <= n"
                :disabled="!value(i, k - 1) || (mode >= 3 && i === k - 1)"
                :style="{ '--shade': shade(i, k - 1) * 100 + '%' }"
                @click="select(i, k - 1)"
              >
                {{ s }}
              </button>
              <template v-else>{{ s }}</template>
            </td>
          </tr>
        </tbody>
      </table>
    </div>
    <p>
      共同有效区 {{ number(ha(result.total)) }} {{ unit }}　·　单期缺测排除 {{ number(ha(result.missing)) }}
      {{ unit }}<span v-if="mode < 2">　·　底色深浅表示行内比例。</span>
    </p>
    <p v-if="mode === 2">综合动态度 {{ combined }}（本式按单向变化总面积 ÷ 两倍共同有效面积 ÷ 年数计算）</p>
  </dialog>
</template>
<style scoped>
.matrix-dialog td button {
  background: color-mix(in srgb, var(--blue) var(--shade), transparent);
}
</style>
