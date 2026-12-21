<script setup>
import { computed, onMounted, ref, watch } from 'vue'
import SceneMap from './SceneMap.vue'
import { api } from './flow.js'
import './cloud.css'

const props = defineProps({ cloud: Object, initialYear: Number })
const emit = defineEmits(['close'])
const dialog = ref(), visible = ref(false), year = ref(props.initialYear), url = ref(''),
  waiting = ref(false), error = ref(''), retry = ref(0)
const years = computed(() => props.cloud.records.filter(
  (record) => /^[a-f0-9]{32}$/.test(record.task),
).toSorted((a, b) => a.year - b.year))
if (!years.value.some((record) => record.year === year.value)) year.value = years.value[0]?.year
watch([year, retry], async (_, __, onCleanup) => {
  let current = true
  onCleanup(() => { current = false })
  url.value = ''
  error.value = ''
  const task = years.value.find((record) => record.year === year.value)?.task
  if (!task) {
    error.value = '该项目没有可发布的本机分类任务。'
    return
  }
  waiting.value = true
  try {
    const result = await api('jobs/' + task + '/publish', {})
    if (current) url.value = result.wms
  } catch (issue) {
    if (current) error.value = issue.message
  } finally {
    if (current) waiting.value = false
  }
}, { immediate: true })
onMounted(() => {
  dialog.value.showModal()
  visible.value = true
})
</script>

<template>
  <dialog ref="dialog" class="cloud-dialog result-dialog" @close="emit('close')">
    <div class="cloud-shell">
      <header class="split">
        <strong>GeoServer 分类成果</strong>
        <button @click="dialog.close()">关闭</button>
      </header>
      <div class="map-side">
        <div class="split map-head">
          <label>年份
            <select v-model.number="year" aria-label="分类成果年份">
              <option v-for="record in years" :key="record.task" :value="record.year">{{ record.year }}</option>
            </select>
          </label>
          <button v-if="error" @click="retry++">重试</button>
          <span v-else-if="waiting" role="status">正在发布年度成果…</span>
        </div>
        <p v-if="error" class="cloud-error" role="alert">{{ error }}</p>
        <SceneMap v-if="visible" :area="cloud.plan.area" :wms="url" @error="error = $event" />
        <div class="map-caption">
          <span v-for="category in cloud.plan.classes" :key="category.code">
            <b :style="{ color: category.color }">■</b> {{ category.name }}
          </span>
        </div>
      </div>
    </div>
  </dialog>
</template>
