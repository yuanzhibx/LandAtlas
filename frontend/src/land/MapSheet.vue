<script setup>
import { ref, watch, onMounted, onUnmounted, computed } from 'vue'
import { download } from './analysis'
import { drawSheet, png } from './output'
import { renderWindow } from './colors'
const props = defineProps([
  'grid',
  'pixels',
  'title',
  'source',
  'legend',
  'inspect',
  'samples',
  'vertices',
  'options',
])
const emit = defineEmits(['pick'])
const board = ref(),
  canvas = ref(),
  zoom = ref(1),
  offset = ref([0, 0]),
  size = ref([0, 0]),
  tip = ref(null)
let observer, drag
// 为窄屏上方的研究区和下方的比例尺留出位置。
const compact = computed(
  () =>
    !props.samples &&
    (size.value[0] < 610 || size.value[0] - ((size.value[1] - 70) * props.grid.w) / props.grid.h < 460),
)
const padding = computed(() => (props.samples ? 28 : compact.value ? (size.value[0] < 610 ? 112 : 140) : 70))
const shift = computed(() => (!compact.value ? 0 : size.value[0] < 610 ? 16 : 24))
const fit = computed(
  () =>
    Math.max(
      0.001,
      Math.min((size.value[0] - 30) / props.grid.w, (size.value[1] - padding.value) / props.grid.h),
    ) * zoom.value,
)
const scale = computed(() => {
  const m = (props.grid.dx * 90) / fit.value
  const base = 10 ** Math.floor(Math.log10(m))
  const value = base * (m / base >= 5 ? 5 : m / base >= 2 ? 2 : 1)
  return {
    width: (value / props.grid.dx) * fit.value,
    label: value >= 1000 ? value / 1000 + ' km' : value + ' m',
  }
})
const style = computed(() => ({
  width: props.grid.w * fit.value + 'px',
  height: props.grid.h * fit.value + 'px',
  left: (size.value[0] - props.grid.w * fit.value) / 2 + offset.value[0] + 'px',
  top: (size.value[1] - props.grid.h * fit.value) / 2 + offset.value[1] + shift.value + 'px',
}))
const windowed = computed(() => Boolean(props.pixels?.colorAt))
function fillCanvas(c, width, height, rgba) {
  if (c.width !== width) c.width = width
  if (c.height !== height) c.height = height
  const data = new Uint8ClampedArray(rgba.buffer, rgba.byteOffset, rgba.byteLength)
  c.getContext('2d').putImageData(new ImageData(data, width, height), 0, 0)
}
function draw() {
  const c = canvas.value,
    { w, h } = props.grid
  if (!c || !props.pixels) return
  if (!windowed.value) {
    c.removeAttribute('style')
    fillCanvas(c, w, h, props.pixels)
    return
  }
  // 将当前视口映射回原始网格，避免创建五千万像素的 RGBA 副本。
  const [vw, vh] = size.value
  if (!vw || !vh) return
  const scale = fit.value
  const left = (vw - w * scale) / 2 + offset.value[0]
  const top = (vh - h * scale) / 2 + offset.value[1] + shift.value
  const ratio = Math.min(2, Math.sqrt(6000000 / (vw * vh)))
  const width = Math.max(1, Math.round(vw * ratio)),
    height = Math.max(1, Math.round(vh * ratio))
  Object.assign(c.style, {
    position: 'absolute',
    left: -left + 'px',
    top: -top + 'px',
    width: vw + 'px',
    height: vh + 'px',
  })
  fillCanvas(
    c,
    width,
    height,
    renderWindow(
      props.pixels,
      props.grid,
      width,
      height,
      -left / scale,
      -top / scale,
      vw / scale,
      vh / scale,
    ),
  )
}
let pendingDraw
watch([zoom, offset, size], () => {
  if (!windowed.value || pendingDraw) return
  pendingDraw = requestAnimationFrame(() => {
    pendingDraw = null
    draw()
  })
})
function reset() {
  zoom.value = 1
  offset.value = [0, 0]
  tip.value = null
}
function resize(factor, e) {
  const z = Math.min(18, Math.max(1, zoom.value * factor)),
    ratio = z / zoom.value
  const rect = board.value.getBoundingClientRect()
  offset.value = offset.value.map(
    (d, i) =>
      d * ratio +
      (1 - ratio) *
        (e
          ? [e.clientX - rect.left - rect.width / 2, e.clientY - rect.top - rect.height / 2 - shift.value][i]
          : 0),
  )
  zoom.value = z
  tip.value = null
  if (z === 1) reset()
}
function point(e) {
  const rect = canvas.value.parentElement.getBoundingClientRect()
  const x = Math.floor(((e.clientX - rect.left) / rect.width) * props.grid.w),
    y = Math.floor(((e.clientY - rect.top) / rect.height) * props.grid.h)
  return x >= 0 && x < props.grid.w && y >= 0 && y < props.grid.h ? y * props.grid.w + x : -1
}
function start(e) {
  if (e.button !== 0) return
  board.value.setPointerCapture(e.pointerId)
  drag = { x: e.clientX, y: e.clientY, offset: offset.value }
}
function move(e) {
  if (drag) {
    offset.value = [drag.offset[0] + e.clientX - drag.x, drag.offset[1] + e.clientY - drag.y]
    tip.value = null
  } else if (props.inspect) {
    const k = point(e)
    tip.value = k < 0 ? null : props.inspect(k)
  }
}
function end(e) {
  if (drag && Math.hypot(e.clientX - drag.x, e.clientY - drag.y) < 5) {
    const k = point(e)
    if (k >= 0) {
      emit('pick', k)
      tip.value = props.inspect?.(k)
    }
  }
  drag = null
}
onMounted(() => {
  observer = new ResizeObserver(([entry]) => {
    size.value = [entry.contentRect.width, entry.contentRect.height]
  })
  observer.observe(board.value)
  draw()
})
watch(
  () => props.pixels,
  () => {
    tip.value = null
    draw()
  },
  { flush: 'post' },
)
watch(() => props.grid, reset)
onUnmounted(() => {
  observer?.disconnect()
  cancelAnimationFrame(pendingDraw)
})
async function save() {
  const sheet = drawSheet(props, props.options)
  download(await png(sheet, props.options?.dpi || 300), props.title + '.png')
}
// 大面样本绘制在独立画布，避免为每个训练像元创建一个 DOM 节点。
const overlay = ref()
function paintSamples() {
  const c = overlay.value
  if (!c || !props.samples) return
  const [w, h] = size.value
  c.width = Math.round(w)
  c.height = Math.round(h)
  const ctx = c.getContext('2d')
  const f = fit.value,
    left = (w - props.grid.w * f) / 2 + offset.value[0],
    top = (h - props.grid.h * f) / 2 + offset.value[1]
  const radius = Math.min(6, Math.max(1.35, f * 0.43))
  ctx.strokeStyle = 'white'
  for (const s of props.samples) {
    const x = left + ((s.k % props.grid.w) + 0.5) * f,
      y = top + (Math.floor(s.k / props.grid.w) + 0.5) * f
    if (x < 0 || y < 0 || x > w || y > h) continue
    ctx.fillStyle = s.color
    ctx.beginPath()
    if (s.test) ctx.rect(x - radius, y - radius, 2 * radius, 2 * radius)
    else ctx.arc(x, y, radius, 0, Math.PI * 2)
    ctx.fill()
    if (radius >= 3) ctx.stroke()
  }
}
watch([() => props.samples, size, offset, zoom, overlay], paintSamples, { flush: 'post' })
const verticesText = computed(() =>
  props.vertices?.map((k) => (k % props.grid.w) + 0.5 + ',' + (Math.floor(k / props.grid.w) + 0.5)).join(' '),
)
defineExpose({ save, reset })
</script>
<template>
  <div
    ref="board"
    class="geo-board"
    :class="{ sampling: samples }"
    @pointerdown="start"
    @pointermove="move"
    @pointerup="end"
    @pointercancel="drag = null"
    @pointerleave="tip = null"
    @wheel.prevent="resize($event.deltaY < 0 ? 1.24 : 1 / 1.24, $event)"
  >
    <div :style="style" class="geo-image" :class="{ magnified: fit > 1 }">
      <canvas ref="canvas"></canvas>
      <svg
        v-if="vertices?.length"
        class="polygon"
        :viewBox="'0 0 ' + grid.w + ' ' + grid.h"
        preserveAspectRatio="none"
      >
        <polygon
          :points="verticesText"
          fill="#ffba442e"
          stroke="#e86319"
          stroke-width="2"
          vector-effect="non-scaling-stroke"
        />
        <circle
          v-for="k in vertices"
          :cx="(k % grid.w) + 0.5"
          :cy="Math.floor(k / grid.w) + 0.5"
          :r="4 / fit"
          fill="#ffbc35"
        />
      </svg>
    </div>
    <canvas v-if="samples" class="sample-overlay" ref="overlay"></canvas>
    <div class="north">
      N
      <svg width="20" height="31" viewBox="0 0 20 31">
        <path d="M10 1L1 29L10 23Z" fill="currentColor" />
        <path d="M10 1L19 29L10 23Z" fill="white" stroke="currentColor" />
      </svg>
    </div>
    <div class="scale" title="投影平面距离">
      <b :style="{ width: scale.width + 'px' }"></b>
      {{ scale.label }}
    </div>
    <div class="tools" :class="{ regional: grid.projection }" @pointerdown.stop>
      <button title="放大" @click="resize(1.5)">+</button>
      <button title="缩小" @click="resize(1 / 1.5)">−</button>
      <button title="恢复全图" @click="reset">
        <svg width="17" height="17" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.8">
          <path d="M2 8V2H8M12 2H18V8M18 12V18H12M8 18H2V12" />
        </svg>
      </button>
    </div>
    <output v-if="tip">{{ tip }}</output>
  </div>
</template>
<style scoped>
.polygon {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
}
.geo-board {
  min-height: 0;
  position: relative;
  overflow: hidden;
  user-select: none;
  touch-action: none;
  cursor: grab;
}
.geo-board.sampling {
  cursor: crosshair;
}
.geo-board.sampling .scale,
.geo-board.sampling .north {
  display: none;
}
.geo-board.sampling .tools {
  right: 3px;
  bottom: 3px;
}
.geo-board:active {
  cursor: grabbing;
}
.geo-image {
  position: absolute;
  pointer-events: none;
}
.geo-image canvas {
  display: block;
  width: 100%;
  height: 100%;
  filter: drop-shadow(0 2px 3px #1d46872b);
}
.geo-image.magnified canvas {
  image-rendering: pixelated;
}
.sample-overlay {
  position: absolute;
  inset: 0;
  pointer-events: none;
  width: 100%;
  height: 100%;
}
.north,
.scale,
.tools,
output {
  position: absolute;
  color: #253f68;
}
.north {
  display: grid;
  justify-items: center;
  gap: 3px;
  top: 22px;
  right: 22px;
  font: bold 14px Georgia;
}
.scale {
  bottom: 14px;
  left: 18px;
  font: 12px var(--numbers);
  background: #ffffffbd;
  padding: 3px 6px;
  text-align: center;
}
.scale b {
  display: block;
  border: solid;
  border-width: 0 2px 2px;
  height: 7px;
}
.tools {
  right: 17px;
  bottom: 17px;
  display: grid;
  border-radius: 7px;
  box-shadow: var(--lift);
  overflow: hidden;
  border: 1px solid var(--border);
}
.tools button {
  display: grid;
  place-items: center;
  width: 36px;
  height: 36px;
  background: white;
  font-size: 21px;
  border: 0;
  color: inherit;
  border-radius: 0;
  font-weight: 450;
}
.tools button + button {
  border-top: 1px solid var(--line);
}
.tools button:hover {
  color: var(--blue);
  background: var(--tint);
}
.tools button:focus-visible {
  outline-offset: -3px;
}
output {
  bottom: 15px;
  left: 50%;
  transform: translateX(-50%);
  white-space: nowrap;
  text-overflow: ellipsis;
  overflow: hidden;
  z-index: 1;
  pointer-events: none;
  padding: 7px 10px;
  background: #ffffffef;
  box-shadow: var(--lift);
  border-radius: 5px;
  font-size: 13px;
  max-width: 76%;
}
@media (max-width: 560px) {
  .tools {
    bottom: 10px;
    right: 10px;
  }
  .tools.regional {
    bottom: 50px;
    left: 12px;
    right: auto;
  }
  .tools button {
    width: 32px;
    height: 32px;
  }
  .scale {
    bottom: 8px;
    left: 10px;
    font-size: 11px;
  }
  .north {
    top: 14px;
    right: 15px;
    font-size: 12px;
  }
  .north svg {
    height: 25px;
  }
  output {
    bottom: 40px;
    font-size: 12px;
    max-width: 68%;
  }
}
</style>
