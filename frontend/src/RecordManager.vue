<script setup>
import LoadingState from './components/beautiful-ui/LoadingState.vue'
import { computed, nextTick, ref, watch } from 'vue'
import { YEARS, MISSING, createRecord, deleteRecord, fetchRecords, formatArea, restoreRecord, updateRecord } from './api'
import { useAnnualSnapshot } from './useAnnualSnapshot'

const year = defineModel('year', { type: Number, required: true })
const props = defineProps({ unit: String })
const emit = defineEmits(['locate'])
const query = ref(props.unit || '')
watch(() => props.unit, value => { query.value = value || '' })
const page = ref(1)
const prefix = computed(() => query.value.trim().toUpperCase())
const validPrefix = computed(() => /^(S[0-9]{0,10})?$/.test(prefix.value))
watch([prefix, year], () => { page.value = 1 }, { flush: 'sync' })
const selection = computed(() => validPrefix.value ? { year: year.value, page: page.value, prefix: prefix.value } : null)
const { snapshot, error, loading, reload } = useAnnualSnapshot(selection, fetchRecords)
const levels = computed(() => new Map(snapshot.value?.levels.map(stat => [stat.grade, stat])))
const sourceLabels = { REMOTE: '遥感反演', MANUAL: '人工维护', HIDDEN: '已隐藏' }

const dialog = ref(null)
const editing = ref(null)
const selectedGrade = ref('')
const submitting = ref(false)
const mutationError = ref('')
const notice = ref('')

async function openEditor(unit, action) {
  editing.value = { unit, action, year: year.value }
  selectedGrade.value = unit.grade === MISSING ? '' : unit.grade
  mutationError.value = ''
  notice.value = ''
  await nextTick()
  dialog.value?.showModal()
}

async function saveRecord() {
  if (submitting.value) return
  const { unit, year: editYear, action } = editing.value
  submitting.value = true
  mutationError.value = ''
  try {
    if (action === '新增') await createRecord(editYear, unit.unitId, selectedGrade.value)
    if (action === '修改') await updateRecord(editYear, unit.unitId, selectedGrade.value)
    if (action === '隐藏该年等级') await deleteRecord(editYear, unit.unitId)
    if (action === '恢复原值') await restoreRecord(editYear, unit.unitId)
    notice.value = {
      新增: '年度状态已保存。',
      修改: '年度状态已保存。',
      隐藏该年等级: '已移除当前等级，对应网格显示为「暂无数据」。',
      恢复原值: '已恢复遥感原值或原始空缺状态。'
    }[action]
    dialog.value.close()
    reload()
  } catch (cause) {
    mutationError.value = cause.message
  } finally {
    submitting.value = false
  }
}
</script>

<template>
  <section class="panel records">
    <div class="records-toolbar">
      <div class="year-field">
        <label for="records-year">查询年份</label>
        <select id="records-year" v-model.number="year" @change="notice = ''">
          <option v-for="option in YEARS" :key="option" :value="option">{{ option }} 年</option>
        </select>
      </div>
      <input v-model="query" type="search" class="record-search" aria-label="搜索网格编号"
        placeholder="网格编号或前缀，如 S06" maxlength="11">
      <span v-if="snapshot" class="records-count">匹配 {{ snapshot.total.toLocaleString() }} 个网格</span>
    </div>

    <p v-if="notice" class="notice" role="status">{{ notice }}</p>
    <div v-if="loading || error || !validPrefix" class="records-status" role="status">
      <span v-if="!validPrefix || error">{{ !validPrefix ? '网格编号以 S 开头，后接数字。' : error }}</span>
      <LoadingState v-else variant="Orbit" label="正在加载年度记录" />
      <button v-if="error" class="button secondary" type="button" @click="reload">重新加载</button>
    </div>
    <div v-if="snapshot" class="table-wrap">
      <table>
        <caption class="visually-hidden">{{ year }} 年盐渍化记录</caption>
        <thead>
          <tr><th scope="col">网格编号</th><th scope="col">耕地面积（公顷）</th>
            <th scope="col">原始 ECe（dS/m）</th><th scope="col">当前等级</th>
            <th scope="col">等级来源</th><th scope="col">操作</th></tr>
        </thead>
        <tbody>
          <tr v-for="unit in snapshot.units" :key="unit.unitId">
            <th scope="row">{{ unit.unitId }}</th>
            <td>{{ formatArea(unit.areaHa) }}</td>
            <td>{{ unit.eceDsm?.toFixed(3) ?? '—' }}</td>
            <td>
              <span v-if="unit.grade === MISSING" class="table-grade">暂无数据</span>
              <span v-else class="table-grade">
                <i class="swatch" :style="{ backgroundColor: levels.get(unit.grade).color }"></i>
                {{ levels.get(unit.grade).label }}
              </span>
            </td>
            <td>{{ sourceLabels[unit.sourceType] ?? '—' }}</td>
            <td class="row-actions">
              <button type="button" class="text-button" @click="emit('locate', unit.unitId)">地图定位</button>
              <button v-if="unit.grade === MISSING" class="text-button" type="button"
                @click="openEditor(unit, '新增')">新增</button>
              <template v-else>
                <button class="text-button" type="button" @click="openEditor(unit, '修改')">修改</button>
                <button class="text-button danger-text" type="button" @click="openEditor(unit, '隐藏该年等级')">隐藏该年等级</button>
              </template>
              <button v-if="unit.overridden" class="text-button" type="button"
                @click="openEditor(unit, '恢复原值')">恢复原值</button>
            </td>
          </tr>
          <tr v-if="!snapshot.units.length"><td colspan="6">未找到匹配的网格。</td></tr>
        </tbody>
      </table>
    </div>
    <div v-if="snapshot && snapshot.pageCount > 1" class="records-pagination">
      <button class="button secondary" type="button" :disabled="snapshot.page <= 1"
        @click="page = snapshot.page - 1">上一页</button>
      <span>第 {{ snapshot.page }} / {{ snapshot.pageCount }} 页</span>
      <button class="button secondary" type="button" :disabled="snapshot.page >= snapshot.pageCount"
        @click="page = snapshot.page + 1">下一页</button>
    </div>
  </section>

  <dialog ref="dialog" aria-labelledby="editor-title"
    @close="editing = null" @cancel="event => { if (submitting) event.preventDefault() }">
    <form v-if="editing" class="editor" @submit.prevent="saveRecord">
      <h2 id="editor-title">{{ editing.action }}</h2>
      <p class="editor-context">{{ editing.year }} 年 · {{ editing.unit.unitId }} · {{ formatArea(editing.unit.areaHa) }} 公顷</p>
      <p v-if="editing.action === '隐藏该年等级'" class="delete-description">移除当前等级后，地图将显示为「暂无数据」。遥感原值可通过「恢复原值」找回。</p>
      <p v-else-if="editing.action === '恢复原值'" class="delete-description">移除人工维护，将此网格恢复到首次导入时的等级或空缺状态。</p>
      <div v-else class="editor-field">
        <label for="record-grade">盐渍化等级</label>
        <select id="record-grade" v-model="selectedGrade" required :disabled="submitting">
          <option value="" disabled>请选择等级</option>
          <option v-for="level in snapshot?.levels" :key="level.grade" :value="level.grade">{{ level.label }}</option>
        </select>
      </div>
      <p v-if="mutationError" class="danger-text" role="alert">{{ mutationError }}</p>
      <div class="editor-actions">
        <button class="button secondary" type="button" :disabled="submitting" @click="dialog.close()">取消</button>
        <button class="button" :class="{ danger: editing.action === '隐藏该年等级' }" :disabled="submitting">
          {{ submitting ? '正在提交…' : { 隐藏该年等级: '确认隐藏', 恢复原值: '确认恢复' }[editing.action] || '保存记录' }}
        </button>
      </div>
    </form>
  </dialog>
</template>
