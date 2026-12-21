<script setup>
import { onMounted, onUnmounted, ref, watch } from 'vue'
import L from 'leaflet'
import 'leaflet/dist/leaflet.css'
const props = defineProps(['area', 'run', 'layer', 'samples', 'classes', 'tool', 'year', 'selected'])
const emit = defineEmits(['draw', 'select', 'error'])
const waiting = ref(false),
  host = ref(),
  coords = ref(''),
  vertices = ref([])
let map, overlay, sketch, tiles, border, observer
const ll = ([x, y]) => [y, x]
function fit() {
  if (border?.getBounds().isValid()) map.fitBounds(border.getBounds(), { padding: [38, 38], maxZoom: 17 })
}
function region() {
  border?.remove()
  try {
    border = L.geoJSON(props.area, {
      interactive: false,
      style: {
        color: props.run ? '#fff' : '#08776e',
        weight: 2,
        dashArray: '8 5',
        fillOpacity: props.run ? 0 : 0.09,
      },
    }).addTo(map)
    fit()
  } catch {
    emit('error', '边界无效，请核对经纬度坐标。')
  }
}
function redraw() {
  overlay.clearLayers()
  props.samples.forEach((s, i) => {
    if (s.year !== props.year) return
    const color = props.classes.find((c) => c.code === s.code)?.color || '#777'
    const style = {
      fillColor: color,
      fillOpacity: 0.85,
      color: props.selected === i ? '#112f42' : 'white',
      weight: props.selected === i ? 4 : 2,
      radius: 6,
      dashArray: s.role === 'valid' ? '3 2' : undefined,
    }
    const group = L.geoJSON(s.geometry, {
      style,
      pointToLayer: (_, point) => L.circleMarker(point, style),
    }).addTo(overlay)
    group.on('click', (e) => {
      L.DomEvent.stopPropagation(e)
      emit('select', i)
    })
    const label = document.createElement('span')
    label.textContent = s.parcel + ' · ' + { train: '训练', valid: '验证', test: '测试' }[s.role]
    group.bindTooltip(label)
  })
}
function layer() {
  tiles?.off('loading').off('load').off('tileerror').remove()
  waiting.value = !!props.run
  if (!props.run) return
  tiles = L.tileLayer('/api/tiles/' + props.run + '/' + props.layer + '/{z}/{x}/{y}', {
    noWrap: true,
    bounds: border.getBounds(),
    maxZoom: 20,
    keepBuffer: 1,
    updateWhenIdle: true,
  }).addTo(map)
  tiles.on('loading', () => (waiting.value = true))
  tiles.on('load', () => (waiting.value = false))
  tiles.once('tileerror', () => {
    waiting.value = false
    emit('error', '预览瓦片不可用，请检查授权、配额或切换图层重试。')
  })
}
function stroke() {
  sketch.clearLayers()
  const points = vertices.value.map(ll)
  L.polyline(points, { color: '#df7e39', weight: 3 }).addTo(sketch)
  points.forEach((p) =>
    L.circleMarker(p, { radius: 4, color: 'white', fillColor: '#df7e39', fillOpacity: 1 }).addTo(sketch)
  )
}
function finish() {
  const pts = vertices.value
  if (pts.length < 3) return
  emit('draw', { type: 'Polygon', coordinates: [[...pts, pts[0]]] })
  vertices.value = []
}
watch(
  () => props.area,
  () => {
    region()
    layer()
  }
)
watch(
  () => [props.run, props.layer],
  () => {
    border?.setStyle({ color: props.run ? '#fff' : '#08776e', fillOpacity: props.run ? 0 : 0.09 })
    layer()
  }
)
watch(() => [props.samples, props.classes, props.year, props.selected], redraw, { deep: true })
watch(
  () => [props.tool, props.year],
  () => {
    vertices.value = []
  }
)
watch(vertices, stroke, { deep: true })
onMounted(() => {
  map = L.map(host.value, {
    attributionControl: false,
    doubleClickZoom: false,
    maxZoom: 20,
    minZoom: 2,
  }).setView([38, 117.78], 13)
  L.control.scale({ imperial: false }).addTo(map)
  overlay = L.layerGroup().addTo(map)
  sketch = L.layerGroup().addTo(map)
  region()
  redraw()
  layer()
  observer = new ResizeObserver(() => map.invalidateSize())
  observer.observe(host.value)
  map.on('mousemove', ({ latlng: p }) => (coords.value = p.lng.toFixed(5) + '°  ' + p.lat.toFixed(5) + '°'))
  map.on('click', ({ latlng: p }) => {
    if (props.tool === 'pan') return
    const xy = [+p.lng.toFixed(7), +p.lat.toFixed(7)]
    if (props.tool === 'point') emit('draw', { type: 'Point', coordinates: xy })
    else vertices.value.push(xy)
  })
})
onUnmounted(() => {
  observer?.disconnect()
  map?.remove()
})
</script>
<template>
  <div class="scene">
    <div ref="host" class="gee-map" :class="{ drawing: tool !== 'pan' }" aria-label="研究区与样本地图"></div>
    <button class="fit" @click="fit">回到研究区</button>
    <div v-if="vertices.length" class="sketch">
      {{ vertices.length }} 个顶点 <button @click="vertices.pop()">撤销顶点</button>
      <button :disabled="vertices.length < 3" class="primary" @click="finish">完成绘制</button>
    </div>
    <div class="coordinates" v-if="waiting">正在加载影像…</div>
    <div class="coordinates" v-else>{{ coords || '经纬度 · WGS 84' }}</div>
  </div>
</template>
