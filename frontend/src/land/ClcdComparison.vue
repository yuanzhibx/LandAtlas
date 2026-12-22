<script setup>
import { computed, ref, watch, onUnmounted } from 'vue'
import { clcdClasses } from './clcd.js'
import { csv } from './analysis.js'
import { api } from './cloud/flow.js'
import { agreement, comparisonGrid, coverState, changeAgreement } from './agreement.js'

const props = defineProps(['project', 'region', 'mask', 'zone'])
const reference = clcdClasses()
const target = ref(1), selected = ref([]), year = ref(props.project.years[0])
const changes = ref(null)
const reports = ref([]), progress = ref(''), error = ref('')
const targetName = computed(() => reference[target.value - 1].name)
const labels = computed(() => selected.value.map(i => props.project.classes[i].name).join('、'))
const unavailable = computed(() => {
  const p = props.project
  if (p.clcd || /CLCD/i.test(p.source) || p.files?.some(f => /^CLCD[_-]/i.test(f.file.name)))
    return '当前项目来自 CLCD。请导入另一套同年分类成果，再与武汉大学 CLCD 对照。'
  if (p.example || !p.grid?.epsg) return '请先导入有真实坐标的分类图。模拟示例无法进行位置对照。'
  if (p.meta?.practice || p.classes.some(c => /强植被信号|弱植被信号/.test(c.name)))
    return '强弱植被信号与土地覆盖类型含义不同，请改用有明确地类的分类成果。'
  return ''
})
// 切换标签、关闭面板或改变分区后，停止继续读取其他年份，避免写回过期结果。
let epoch = 0
function cancel() {
  epoch++
  progress.value = ''
}
onUnmounted(cancel)
defineExpose({ cancel })
const pct = n => n == null ? '—' : (100 * n).toFixed(2) + '%'
watch([target, selected, year, () => props.zone, () => props.project], () => {
  cancel()
  changes.value = null
  reports.value = []
  error.value = ''
})
async function run(all) {
  changes.value = null
  reports.value = []
  error.value = ''
  if (!selected.value.length || selected.value.length === props.project.classes.length) {
    error.value = '请勾选对应地类，并至少保留一个未勾选的类别作为其他地类。'
    return
  }
  const token = ++epoch
  let current, first
  try {
    const grid = comparisonGrid(props.project.grid)
    for (current of (all ? props.project.years : [year.value])) {
      progress.value = '正在对齐 ' + current + ' 年参考图…'
      const bytes = await api('reference/compare/' + current, grid, true)
      if (token !== epoch) return
      const refData = new Uint8Array(await bytes.arrayBuffer())
      const data = await props.project.load(current)
      if (token !== epoch) return
      const result = agreement(data, refData, props.project.classes.length, selected.value, target.value, props.mask, props.zone)
      reports.value.push({ year: current, ...result })
      const years = props.project.years
      if (all && (current === years[0] || current === years.at(-1))) {
        const state = coverState(data, refData, selected.value, target.value, props.mask, props.zone)
        if (first) changes.value = changeAgreement(first, state)
        else first = state
      }
    }
  } catch (e) {
    if (token === epoch) error.value = (current && !e.message.startsWith(current + ' 年') ? current + ' 年 · ' : '') + e.message
  } finally {
    if (token === epoch) progress.value = ''
  }
}
function saveChanges() {
  const c = changes.value, years = props.project.years
  csv([
    ['研究区','初年','末年','项目目标类','CLCD 目标类','四图有效','项目变化','CLCD 变化','共同变化','同向变化','反向变化','变化交并比'],
    [props.region,years[0],years.at(-1),labels.value,targetName.value,c.valid,c.own,c.reference,c.both,c.same,c.both-c.same,c.iou ?? ''],
  ], props.region + '_CLCD变化对照_' + targetName.value)
}
function save() {
  const rows = [['研究区', '年份', '项目来源', '项目目标类', 'CLCD 目标类', '项目有效像元', '共同有效像元', '双方目标', '仅项目', '仅 CLCD', '双方其他', '总体一致率', '目标交并比', 'Kappa', '项目目标面积(公顷)', 'CLCD 目标面积(公顷)']]
  for (const r of reports.value) {
    const [[both, refOnly], [ownOnly, other]] = r.matrix
    const ha = count => Number((count * props.project.grid.area).toFixed(6))
    rows.push([props.region, r.year, props.project.source, labels.value, targetName.value, r.valid, r.n, both,
      ownOnly, refOnly, other, r.oa, r.iou ?? '', r.kappa ?? '', ha(r.cols[0]), ha(r.rows[0])])
  }
  csv(rows, props.region + '_CLCD对照_' + targetName.value)
}
</script>
<template>
  <section class="agreement">
    <h3>与武汉大学 CLCD 逐年对照</h3>
    <p v-if="unavailable">{{ unavailable }}</p>
    <template v-else>
      <p>选择相同含义的地类。未勾选的类别合并为“其他”。只比较双方都有数据的像元。</p>
      <fieldset :disabled="!!progress">
        <div class="bar">
          <label>年份<select v-model="year" aria-label="对照年份">
            <option v-for="y in project.years" :key="y" :value="y">{{ y }}</option>
          </select></label>
          <label>CLCD 地类<select v-model="target" aria-label="CLCD 地类" @change="selected = []">
            <option v-for="c in reference" :key="c.code" :value="c.code">{{ c.name }}</option>
          </select></label>
        </div>
        <strong>项目中哪些类别对应「{{ targetName }}」？</strong>
        <div class="bar choices">
          <label v-for="(c,i) in project.classes" :key="c.code">
            <input type="checkbox" :value="i" v-model="selected" />{{ c.name }}
          </label>
        </div>
        <div class="bar">
          <button class="primary" @click="run(false)">对照本年</button>
          <button @click="run(true)">对照全部年份</button>
          <button v-if="reports.length" @click="save">导出对照 CSV</button>
        </div>
      </fieldset>
      <div v-if="progress" class="bar"><span role="status">{{ progress }}</span><button @click="cancel">停止对照</button></div>
      <p v-if="error" role="alert">{{ error }}</p>
      <div v-if="reports.length" class="compare-table">
        <table>
          <thead><tr><th>年份</th><th>共同有效</th><th>双方目标</th><th>仅项目</th><th>仅 CLCD</th><th>双方其他</th><th>总体一致率</th><th>目标交并比</th></tr></thead>
          <tbody>
            <tr v-for="r in reports" :key="r.year">
              <th>{{ r.year }}</th><td>{{ r.n }}</td><td>{{ r.matrix[0][0] }}</td>
              <td>{{ r.matrix[1][0] }}</td><td>{{ r.matrix[0][1] }}</td><td>{{ r.matrix[1][1] }}</td>
              <td>{{ pct(r.oa) }}</td><td>{{ pct(r.iou) }}</td>
            </tr>
          </tbody>
        </table>
        <div v-if="changes" class="change-summary">
          <div class="bar">
            <strong>{{ project.years[0] }} 至 {{ project.years.at(-1) }} 年 · 变化位置交并比 {{ pct(changes.iou) }}</strong>
            <button @click="saveChanges">导出变化对照</button>
          </div>
          <p v-if="!changes.valid">四张图没有共同有效的像元，无法比较变化。</p>
          <p v-else>四张图共同有效 {{ changes.valid }} 个像元。项目中 {{ changes.own }} 个像元发生变化，CLCD 中有 {{ changes.reference }} 个。
            双方都变化的 {{ changes.both }} 个像元里，{{ changes.same }} 个方向相同，{{ changes.both - changes.same }} 个方向相反。只比较首末期是否转入或转出「{{ targetName }}」。</p>
        </div>
        <p v-if="reports.some(r => r.n < r.valid)">部分项目像元没有对应的 CLCD 有效值，已排除。可导出查看各期有效像元数。</p>
        <p>像元数按项目网格统计。总体一致率包含双方都判为其他的像元。目标交并比只看至少一方判为目标的范围，双方都未检出时显示“—”。</p>
      </div>
      <small>参考数据取自本机山东 CLCD，按像元中心最近邻匹配。仅反映两套产品的一致性，地面精度仍需独立样本检验。</small>
    </template>
  </section>
</template>
<style scoped>
.choices { max-height: 145px; overflow-y: auto; padding: 10px; background: var(--tint); border-radius: 8px; }
.choices input { accent-color: var(--sea); }
.change-summary { border-left: 3px solid var(--sea); margin-top: 16px; padding: 1px 12px; background: var(--tint); }
.compare-table { overflow-x: auto; }
.compare-table table { width: 100%; white-space: nowrap; font-variant-numeric: tabular-nums; }
.compare-table td, .compare-table th { padding: 9px 6px; text-align: right; }
</style>
