<script setup>
import { ref, computed } from 'vue'
import { percent, number, csv } from './analysis'
const p = defineProps(['result', 'classes', 'area', 'years'])
const emit = defineEmits(['select'])
const dlg = ref(),
  mode = ref(0),
  tabs = ['面积矩阵', '转移概率', '动态度与涨落势']
const n = computed(() => p.classes.length)
const ha = (v) => +(v * p.area).toFixed(5)
const value = (i, j) => p.result.cells.get(i * n.value + j) || 0
function metric(i, j) {
  const v = value(i, j)
  return mode.value === 0 ? ha(v) : percent(v, p.result.from[i])
}
const header = computed(() =>
  mode.value === 2
    ? ['地类', '初期', '末期', '保持', '新增', '减少', '净变化', '年动态度']
    : ['初期 ↓ / 末期 →', ...p.classes.map((c) => c.name), '合计'],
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
      : [c.name, ...p.classes.map((_, j) => metric(i, j)), mode.value === 0 ? ha(f) : percent(f, f)]
  }),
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
      <h2>{{ years.join(' → ') }}　转移分析</h2>
      <button @click="dlg.close()">关闭</button>
    </div>
    <div class="split">
      <nav class="segmented">
        <button v-for="(name, i) in tabs" :key="i" :aria-pressed="mode === i" @click="mode = i">
          {{ name }}
        </button>
      </nav>
      <button @click="csv([header, ...records], years.join('-') + tabs[mode] + (mode===1 ? '（百分比）' : '（面积单位公顷）'))">
        导出 CSV
      </button>
    </div>
    <p>
      {{
        [
          '单位为公顷。点击非零单元格，在地图上高亮对应区域。',
          '按初期各类别面积计算，包含保持。空行概率未定义。',
          '面积单位为公顷。年动态度为净变化除以初期面积和实际间隔年数。',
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
                :disabled="!value(i, k - 1)"
                :style="{
                  background:
                    'rgba(26,150,135,' + Math.sqrt(value(i, k - 1) / (result.from[i] || 1)) * 0.42 + ')',
                }"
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
      共同有效区 {{ number(ha(result.total)) }} 公顷　·　单期缺测排除
      {{ number(ha(result.missing)) }} 公顷<span v-if="mode!==2">　·　底色深浅表示行内比例。</span>
    </p>
  </dialog>
</template>
