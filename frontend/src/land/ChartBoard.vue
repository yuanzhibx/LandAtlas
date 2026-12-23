<script setup>
import { ref, computed, watch, onMounted, onUnmounted, nextTick } from 'vue'
import { download as saveFile } from './analysis.js'
import { chartPNG } from './researchPack.js'
import { draw, chartData, chartTitle } from './charts'
const p = defineProps(['result', 'classes', 'area', 'unit', 'years', 'region', 'styles', 'options'])
const view = ref(-1),
  hint = ref(''),
  error = ref(''),
  plot = ref(),
  columns = ref(3)
const data = computed(() => chartData(p.result, p.classes, p.styles))
const render = (cols) => draw(data.value, { ...p, ...p.options }, view.value, cols)
const svg = computed(() => render(columns.value))
const observer = new ResizeObserver(([entry]) => {
  const w = entry.contentRect.width
  columns.value = w >= 1200 ? 3 : w >= 760 ? 2 : 1
})
onMounted(() => observer.observe(plot.value))
onUnmounted(() => observer.disconnect())
watch(svg, () => {
  hint.value = ''
  error.value = ''
})
async function download(format) {
  error.value = ''
  if ((view.value === 5 || view.value < 0) && p.options.trend && !p.options.series) {
    error.value = '正在统计时序数据，请稍后导出。'
    return
  }
  const name = [p.region, ...p.years, chartTitle(view.value, p.options.trend)].join('_') + '.' + format
  const file = render(3)
  if (format === 'svg') return saveFile(new Blob([file], { type: 'image/svg+xml;charset=utf-8' }), name)
  try {
    saveFile(await chartPNG(file), name)
  } catch {
    error.value = 'PNG 生成失败，请尝试 SVG。'
  }
}
defineExpose({ download })
async function zoom(e) {
  const panel = e.target.closest('[data-panel]')
  if (!panel) return
  view.value = view.value < 0 ? Number(panel.dataset.panel) : -1
  await nextTick()
  plot.value.scrollTop = 0
  if (e.type === 'keydown') plot.value.querySelector('[data-panel="' + panel.dataset.panel + '"]')?.focus()
}
</script>
<template>
  <div class="charts-board">
    <div
      ref="plot"
      class="plot"
      :class="{ single: view >= 0, stacked: columns < 3 && view < 0 }"
      @click="zoom"
      @keydown.enter.prevent="zoom"
      @keydown.space.prevent="zoom"
      @keydown.esc="view = -1"
      @mousemove="hint = $event.target.closest('[data-tip]')?.dataset.tip || ''"
      @mouseleave="hint = ''"
      @scroll="hint = ''"
      v-html="svg"
    ></div>
    <div v-if="error || hint" class="chart-tip" role="status">{{ error || hint }}</div>
  </div>
</template>
<style scoped>
.charts-board {
  position: relative;
  min-height: 0;
  min-width: 0;
  background: var(--paper);
  color: var(--ink);
}
.plot {
  overflow: auto;
  height: 100%;
}
.plot :deep(svg) {
  display: block;
  width: 100%;
  height: 100%;
  min-height: min(36vw, 520px);
  margin: auto;
}
/* 仅调整界面的图板和标题，独立导出的 SVG 和 PNG 保留制图配色。 */
.plot :deep(svg > rect:first-child) {
  fill: var(--paper);
}
.plot :deep([data-panel] > text:first-of-type) {
  fill: var(--ink);
}
.plot :deep([data-panel] > text:nth-of-type(2)) {
  fill: var(--muted);
}
.stacked :deep(svg) {
  height: auto;
  min-height: 0;
}
.plot :deep([data-panel]) {
  cursor: zoom-in;
}
.single :deep([data-panel]) {
  cursor: zoom-out;
}
.plot :deep([data-panel]:hover > rect:first-child),
.plot :deep([data-panel]:focus-visible > rect:first-child) {
  stroke: var(--blue);
  stroke-width: 2;
}
.plot :deep([data-tip]:hover path) {
  opacity: 1;
  stroke: var(--ink);
  stroke-width: 1px;
}
.plot :deep([data-tip]:hover circle) {
  stroke: var(--ink);
  stroke-width: 2;
}
.chart-tip {
  position: absolute;
  bottom: 6px;
  left: 50%;
  transform: translateX(-50%);
  font-size: 14px;
  background: var(--ink);
  color: white;
  pointer-events: none;
  padding: 7px 14px;
  border-radius: 7px;
  max-width: 94%;
  width: max-content;
  overflow-wrap: anywhere;
}
@media (max-width: 600px) {
  .single :deep(svg) {
    min-width: 600px;
  }
}
</style>
