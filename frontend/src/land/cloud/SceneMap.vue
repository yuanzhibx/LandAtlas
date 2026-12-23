<script setup>
import { onMounted, onUnmounted, ref, watch } from 'vue'
import Map from 'ol/Map.js'
import View from 'ol/View.js'
import Feature from 'ol/Feature.js'
import Overlay from 'ol/Overlay.js'
import GeoJSON from 'ol/format/GeoJSON.js'
import Point from 'ol/geom/Point.js'
import Polygon, { fromExtent } from 'ol/geom/Polygon.js'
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
  localYear: Number,
  localRegion: String,
  localResult: String,
  layer: String,
  wms: String,
  reference: Object,
  retry: Number,
  samples: { type: Array, default: () => [] },
  classes: { type: Array, default: () => [] },
  tool: { type: String, default: 'pan' },
  year: Number,
  selected: Number,
})
const emit = defineEmits(['draw', 'select', 'error', 'display'])
const waiting = ref(false), host = ref(), tooltip = ref(), hover = ref(''),
  coords = ref(''), vertices = ref([])
const json = new GeoJSON({ featureProjection: 'EPSG:3857' })
const border = new VectorSource({ wrapX: false })
const samples = new VectorSource({ wrapX: false })
const sketch = new VectorSource({ wrapX: false })
const sampleLayer = new VectorLayer({ source: samples })
const base = new TileLayer()
// 研究区内的云端缺测像元保持空白，禁止下面的参考图透出来。
const backing = new VectorLayer({
  source: border,
  visible: false,
  style: new Style({ fill: new Fill({ color: '#e4eff1' }) }),
})
const shade = new VectorLayer({
  source: new VectorSource({ wrapX: false }),
  style: new Style({ fill: new Fill({ color: '#f4f8f8a8' }) }),
})
function dimOutside() {
  const source = shade.getSource()
  source.clear()
  const shape = border.getFeatures()[0]?.getGeometry()
  if (!shape) return
  const polygons = shape.getType() === 'MultiPolygon' ? shape.getCoordinates() : [shape.getCoordinates()]
  const world = fromExtent(map.getView().getProjection().getExtent()).getCoordinates()[0]
  // 整个研究区外的底图变浅，面内的空洞也维持同样提示。
  source.addFeature(new Feature(new Polygon([world, ...polygons.map(rings => rings[0])])))
  for (const rings of polygons)
    for (const hole of rings.slice(1)) source.addFeature(new Feature(new Polygon([hole])))
}
const raster = new TileLayer()
const display = ref('idle'), baseError = ref(false)
function show(status) {
  display.value = status
  backing.setVisible(status === 'ready' && !!props.reference)
  shade.setVisible(!!props.reference)
  raster.setOpacity(status === 'ready' ? 1 : 0)
  emit('display', status)
}
function backdrop() {
  backing.setVisible(display.value === 'ready' && !!props.reference)
  shade.setVisible(!!props.reference)
  baseError.value = false
  const url = props.reference?.url
  if (!url) return base.setSource(null)
  const source = new XYZ({ url, wrapX: false, minZoom: 5, maxZoom: props.reference.maxZoom, transition: 0,
    interpolate: true })
  source.on('tileloaderror', () => {
    if (source === base.getSource()) baseError.value = true
  })
  base.setSource(source)
}
const outline = new VectorLayer({
  source: border,
  style: [
    new Style({ stroke: new Stroke({ color: '#123345bf', width: 3.5 }) }),
    new Style({ stroke: new Stroke({ color: '#fff', width: 2, lineDash: [8, 5] }) }),
  ],
})
let map, tip, delay, stopListening

function fit() {
  const extent = border.getExtent()
  if (!isEmpty(extent)) map.getView().fit(extent, { padding: [38, 38, 38, 38], maxZoom: 17 })
}
function region() {
  border.clear()
  try {
    if (props.area) border.addFeatures(json.readFeatures(props.area))
    dimOutside()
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
  clearTimeout(delay)
  stopListening?.()
  raster.setSource(null)
  waiting.value = false
  show('idle')
  outline.changed()
  const extent = border.getExtent()
  if ((!props.run && !props.wms && !props.localYear) || isEmpty(extent)) return
  show('loading')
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
      url: props.localResult
        ? '/api/' + props.localRegion + '/tiles/' + props.localResult + '/{z}/{x}/{y}'
        : props.localYear
        ? '/api/reference/' + (props.layer === 'false' ? 's2nir' : 's2rgb') + '/' + props.localYear + '/{z}/{x}/{y}?region=' + props.localRegion
        : '/api/tiles/' + props.run + '/' + props.layer + '/{z}/{x}/{y}',
      transition: 0,
      maxZoom: props.localYear ? 15 : 20,
      interpolate: !props.localYear,
      wrapX: false,
    })
  let pending = 0, failed = false
  // 浏览器单次只发一批瓦片，第一批返回时其余瓦片可能仍在队列里。
  function completed() {
    if (raster.getSource() === source && !pending && !failed && received) {
      map.un('rendercomplete', completed)
      show('ready')
    }
  }
  let received = false
  source.on('tileloadstart', () => {
    if (raster.getSource() !== source || failed) return
    pending++
    waiting.value = true
  })
  const done = (event) => {
    if (raster.getSource() !== source) return
    pending = Math.max(0, pending - 1)
    waiting.value = pending > 0
    if (event.type === 'tileloaderror' && !failed) {
      failed = true
      show('failed')
      waiting.value = false
      raster.setSource(null)
      if (props.wms) emit('error', 'GeoServer 成果图层加载失败，请重试。')
      stopListening?.()
    } else received = true
  }
  source.on(['tileloadend', 'tileloaderror'], done)
  map.on('rendercomplete', completed)
  stopListening = () => map.un('rendercomplete', completed)
  // 让首屏本机瓦片先占用浏览器连接，弱网下也能立即定位。
  if (props.reference && props.run) delay = setTimeout(() => raster.setSource(source), 250)
  else raster.setSource(source)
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
watch(() => [props.run, props.layer, props.wms, props.retry, props.localRegion, props.localYear, props.localResult], layer)
watch(() => [props.reference?.url, props.retry], backdrop)
watch(() => [props.samples, props.classes, props.year, props.selected], redraw, { deep: true })
watch(() => [props.tool, props.year], () => { vertices.value = [] })
watch(vertices, stroke, { deep: true })
onMounted(() => {
  tip = new Overlay({ element: tooltip.value, offset: [10, 10], stopEvent: false })
  map = new Map({
    target: host.value,
    view: new View({ center: fromLonLat([118.75, 36.4]), zoom: 6, minZoom: 2, maxZoom: 20 }),
    controls: controls({ attribution: false, rotate: false }).extend([new ScaleLine()]),
    interactions: interactions({ doubleClickZoom: false, altShiftDragRotate: false, pinchRotate: false }),
    maxTilesLoading: 4,
    layers: [base, shade, backing, raster, outline, sampleLayer, new VectorLayer({ source: sketch })],
    overlays: [tip],
  })
  backdrop()
  region()
  redraw()
  layer()
  map.on('change:size', fit)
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
    if (props.localYear && !border.getFeatures()[0]?.getGeometry().intersectsCoordinate(event.coordinate)) {
      emit('error', '这个位置在所选区县界外，请在有影像的区域内标注。')
      return
    }
    const xy = toLonLat(event.coordinate).map((value) => +value.toFixed(7))
    if (props.tool === 'point') emit('draw', { type: 'Point', coordinates: xy })
    else vertices.value.push(xy)
  })
})
onUnmounted(() => { clearTimeout(delay); stopListening?.(); map?.dispose() })
</script>
<template>
  <div class="scene">
    <div ref="host" class="gee-map" tabindex="0" :class="{ drawing: tool !== 'pan' }" aria-label="研究区与样本地图"></div>
    <div ref="tooltip" class="scene-tooltip" v-show="hover">{{ hover }}</div>
    <div v-if="reference && display !== 'ready'" class="map-source">
      {{ baseError ? '卫星概览读取失败' : reference.label }}
    </div>
    <button class="fit" @click="fit">回到研究区</button>
    <div v-if="vertices.length" class="sketch">
      {{ vertices.length }} 个顶点 <button @click="vertices.pop()">撤销顶点</button>
      <button :disabled="vertices.length < 3" class="primary" @click="finish">完成绘制</button>
    </div>
    <div class="coordinates" v-if="waiting || display === 'loading'">正在加载影像…</div>
    <div class="coordinates" v-else>{{ coords || '经纬度 · WGS 84' }}</div>
  </div>
</template>
