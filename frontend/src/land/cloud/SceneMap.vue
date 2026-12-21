<script setup>
import { onMounted, onUnmounted, ref, watch } from 'vue'
import Map from 'ol/Map.js'
import View from 'ol/View.js'
import Feature from 'ol/Feature.js'
import Overlay from 'ol/Overlay.js'
import GeoJSON from 'ol/format/GeoJSON.js'
import Point from 'ol/geom/Point.js'
import LineString from 'ol/geom/LineString.js'
import TileLayer from 'ol/layer/Tile.js'
import VectorLayer from 'ol/layer/Vector.js'
import TileWMS from 'ol/source/TileWMS.js'
import VectorSource from 'ol/source/Vector.js'
import XYZ from 'ol/source/XYZ.js'
import { defaults as controls, ScaleLine } from 'ol/control.js'
import { defaults as interactions } from 'ol/interaction.js'
import { fromLonLat, toLonLat } from 'ol/proj.js'
import { isEmpty } from 'ol/extent.js'
import { Circle, Fill, Stroke, Style } from 'ol/style.js'
import 'ol/ol.css'

const props = defineProps({
  area: Object,
  run: [String, Boolean],
  layer: String,
  wms: String,
  samples: { type: Array, default: () => [] },
  classes: { type: Array, default: () => [] },
  tool: { type: String, default: 'pan' },
  year: Number,
  selected: Number,
})
const emit = defineEmits(['draw', 'select', 'error'])
const waiting = ref(false), host = ref(), tooltip = ref(), hover = ref(''),
  coords = ref(''), vertices = ref([])
const json = new GeoJSON({ featureProjection: 'EPSG:3857' })
const border = new VectorSource({ wrapX: false })
const samples = new VectorSource({ wrapX: false })
const sketch = new VectorSource({ wrapX: false })
const sampleLayer = new VectorLayer({ source: samples })
const raster = new TileLayer()
const outline = new VectorLayer({
  source: border,
  style: () => new Style({
    stroke: new Stroke({ color: props.run || props.wms ? '#fff' : '#08776e', width: 2, lineDash: [8, 5] }),
    fill: new Fill({ color: props.run || props.wms ? 'transparent' : '#08776e17' }),
  }),
})
let map, tip

function fit() {
  const extent = border.getExtent()
  if (!isEmpty(extent)) map.getView().fit(extent, { padding: [38, 38, 38, 38], maxZoom: 17 })
}
function region() {
  border.clear()
  try {
    if (props.area) border.addFeatures(json.readFeatures(props.area))
    fit()
  } catch {
    emit('error', '边界无效，请核对经纬度坐标。')
  }
}
function redraw() {
  samples.clear()
  hover.value = ''
  props.samples.forEach((sample, index) => {
    if (sample.year !== props.year) return
    const color = props.classes.find((c) => c.code === sample.code)?.color || '#777'
    const fill = new Fill({ color: color + 'd9' })
    const stroke = new Stroke({
      color: props.selected === index ? '#112f42' : '#fff',
      width: props.selected === index ? 4 : 2,
      lineDash: sample.role === 'valid' ? [3, 2] : undefined,
    })
    const feature = json.readFeature(sample.geometry)
    feature.setStyle(new Style({ fill, stroke, image: new Circle({ radius: 6, fill, stroke }) }))
    feature.setProperties({
      sampleIndex: index,
      label: sample.parcel + ' · ' + { train: '训练', valid: '验证', test: '测试' }[sample.role],
    })
    samples.addFeature(feature)
  })
}
function layer() {
  waiting.value = false
  outline.changed()
  const extent = border.getExtent()
  if ((!props.run && !props.wms) || isEmpty(extent)) {
    raster.setSource(null)
    return
  }
  raster.setExtent(extent)
  const source = props.wms
    ? new TileWMS({
      url: props.wms,
      params: { LAYERS: 'result', VERSION: '1.1.1' },
      hidpi: false,
      interpolate: false,
      wrapX: false,
    })
    : new XYZ({
      url: '/api/tiles/' + props.run + '/' + props.layer + '/{z}/{x}/{y}',
      maxZoom: 20,
      wrapX: false,
    })
  let pending = 0, failed = false
  source.on('tileloadstart', () => {
    if (raster.getSource() === source) waiting.value = ++pending > 0
  })
  const done = (event) => {
    if (raster.getSource() !== source) return
    pending = Math.max(0, pending - 1)
    waiting.value = pending > 0
    if (event.type === 'tileloaderror' && !failed) {
      failed = true
      emit('error', props.wms ? 'GeoServer 成果图层加载失败，请重试。' :
        '预览瓦片不可用，请检查授权、配额或切换图层重试。')
    }
  }
  source.on(['tileloadend', 'tileloaderror'], done)
  raster.setSource(source)
}
const line = new Style({ stroke: new Stroke({ color: '#df7e39', width: 3 }) })
const dot = new Style({ image: new Circle({
  radius: 4, fill: new Fill({ color: '#df7e39' }), stroke: new Stroke({ color: '#fff', width: 1 }),
}) })
function stroke() {
  sketch.clear()
  const points = vertices.value.map((xy) => fromLonLat(xy))
  if (points.length > 1) {
    const feature = new Feature(new LineString(points))
    feature.setStyle(line)
    sketch.addFeature(feature)
  }
  sketch.addFeatures(points.map((point) => {
    const feature = new Feature(new Point(point))
    feature.setStyle(dot)
    return feature
  }))
}
function finish() {
  const pts = vertices.value
  if (pts.length < 3) return
  emit('draw', { type: 'Polygon', coordinates: [[...pts, pts[0]]] })
  vertices.value = []
}
function sampleAt(pixel) {
  return map.forEachFeatureAtPixel(pixel, (feature) => feature, {
    layerFilter: (candidate) => candidate === sampleLayer,
  })
}
watch(() => props.area, () => { region(); layer() })
watch(() => [props.run, props.layer, props.wms], layer)
watch(() => [props.samples, props.classes, props.year, props.selected], redraw, { deep: true })
watch(() => [props.tool, props.year], () => { vertices.value = [] })
watch(vertices, stroke, { deep: true })
onMounted(() => {
  tip = new Overlay({ element: tooltip.value, offset: [10, 10], stopEvent: false })
  map = new Map({
    target: host.value,
    view: new View({ center: fromLonLat([117.78, 38]), zoom: 13, minZoom: 2, maxZoom: 20 }),
    controls: controls({ attribution: false, rotate: false }).extend([new ScaleLine()]),
    interactions: interactions({ doubleClickZoom: false, altShiftDragRotate: false, pinchRotate: false }),
    layers: [raster, outline, sampleLayer, new VectorLayer({ source: sketch })],
    overlays: [tip],
  })
  region()
  redraw()
  layer()
  map.on('pointermove', (event) => {
    const [lon, lat] = toLonLat(event.coordinate)
    coords.value = lon.toFixed(5) + '°  ' + lat.toFixed(5) + '°'
    hover.value = event.dragging ? '' : sampleAt(event.pixel)?.get('label') || ''
    tip.setPosition(hover.value ? event.coordinate : undefined)
  })
  map.on('click', (event) => {
    const feature = sampleAt(event.pixel)
    if (feature) {
      emit('select', feature.get('sampleIndex'))
      return
    }
    if (props.tool === 'pan') return
    const xy = toLonLat(event.coordinate).map((value) => +value.toFixed(7))
    if (props.tool === 'point') emit('draw', { type: 'Point', coordinates: xy })
    else vertices.value.push(xy)
  })
})
onUnmounted(() => map?.dispose())
</script>
<template>
  <div class="scene">
    <div ref="host" class="gee-map" tabindex="0" :class="{ drawing: tool !== 'pan' }" aria-label="研究区与样本地图"></div>
    <div ref="tooltip" class="scene-tooltip" v-show="hover">{{ hover }}</div>
    <button class="fit" @click="fit">回到研究区</button>
    <div v-if="vertices.length" class="sketch">
      {{ vertices.length }} 个顶点 <button @click="vertices.pop()">撤销顶点</button>
      <button :disabled="vertices.length < 3" class="primary" @click="finish">完成绘制</button>
    </div>
    <div class="coordinates" v-if="waiting">正在加载影像…</div>
    <div class="coordinates" v-else>{{ coords || '经纬度 · WGS 84' }}</div>
  </div>
</template>
