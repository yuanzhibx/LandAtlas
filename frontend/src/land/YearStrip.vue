<script setup>
import { computed, ref, watch } from 'vue'
import { moveHandle } from './period'
import AtlasIcon from './AtlasIcon.vue'

const props = defineProps({ dates: Array, period: Array })
const emit = defineEmits(['change'])
const track = ref()
const preview = ref(null)
const dragging = ref(null)
const labels = computed(
  () => [['年份'], ['起始年', '终止年'], ['起始年', '中间年', '终止年']][props.period.length - 1],
)
const indices = computed(() => preview.value ?? props.period.map((y) => props.dates.indexOf(y)))
const max = computed(() => props.dates.length - 1)
const pos = (i) => (100 * i) / max.value + '%'
const lower = (i) => (i === 0 ? 0 : indices.value[i - 1] + 1)
const upper = (i) => (i === indices.value.length - 1 ? max.value : indices.value[i + 1] - 1)
const steps = computed(() => (max.value === 25 ? 5 : Math.max(1, Math.ceil(max.value / 7))))

function cancel() {
  preview.value = null
  dragging.value = null
}
watch(() => props.period, cancel)
function change(i, target) {
  const next = moveHandle(indices.value, i, target, props.dates.length)
  emit(
    'change',
    next.map((index) => props.dates[index]),
  )
}
function indexAt(e) {
  const box = track.value.getBoundingClientRect()
  return Math.round(((e.clientX - box.left) / box.width) * max.value)
}
function start(e) {
  if (!e.isPrimary || e.button !== 0) return
  const k = indexAt(e)
  // 点击空白时选取最近的年份节点，拖动期间只预览，松手再计算栅格。
  const nearest = indices.value.reduce((a, b) => (Math.abs(b - k) < Math.abs(a - k) ? b : a))
  dragging.value = indices.value.indexOf(nearest)
  track.value.setPointerCapture(e.pointerId)
  move(e)
}
function move(e) {
  if (dragging.value !== null && e.isPrimary)
    preview.value = moveHandle(indices.value, dragging.value, indexAt(e), props.dates.length)
}
function finish(e) {
  if (dragging.value === null || !e.isPrimary) return
  move(e)
  emit(
    'change',
    indices.value.map((index) => props.dates[index]),
  )
  cancel()
}
function key(e, i) {
  const k = indices.value[i]
  const targets = {
    ArrowLeft: k - 1,
    ArrowDown: k - 1,
    ArrowRight: k + 1,
    ArrowUp: k + 1,
    Home: lower(i),
    End: upper(i),
  }
  if (e.key in targets) {
    e.preventDefault()
    change(i, targets[e.key])
  }
}
</script>

<template>
  <div class="strip">
    <div class="dates">
      <AtlasIcon name="time" />
      <template v-for="(index, i) in indices" :key="i">
        <AtlasIcon v-if="i" name="arrow" :size="14" />
        <label>
          <select :aria-label="labels[i]" :value="index" @change="change(i, Number($event.target.value))">
            <option v-for="(y, j) in dates" :key="y" :value="j" :disabled="j < lower(i) || j > upper(i)">
              {{ y }}
            </option>
          </select>
          <AtlasIcon name="down" :size="13" />
        </label>
      </template>
    </div>
    <div
      ref="track"
      class="track"
      @pointerdown="start"
      @pointermove="move"
      @pointerup="finish"
      @pointercancel="cancel"
    >
      <i class="segment" :style="{ left: pos(indices[0]), right: pos(max - indices.at(-1)) }"></i>
      <span
        v-for="(y, i) in dates"
        :key="y"
        class="tick"
        :class="{ active: i >= indices[0] && i <= indices.at(-1) }"
        :style="{ left: pos(i) }"
        :title="y + ' 年'"
      >
        <span v-if="i === max || (i % steps === 0 && max - i >= steps)">{{ y }}</span>
      </span>
      <span
        v-for="(k, i) in indices"
        :key="i"
        class="handle"
        role="slider"
        tabindex="0"
        :style="{ left: pos(k) }"
        :aria-valuenow="dates[k]"
        :aria-valuemin="dates[lower(i)]"
        :aria-valuemax="dates[upper(i)]"
        :aria-label="'拖动选择' + labels[i]"
        @keydown="key($event, i)"
      >
        <span v-if="dragging === i">{{ dates[k] }}</span>
      </span>
    </div>
  </div>
</template>
