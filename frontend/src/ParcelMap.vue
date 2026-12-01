<script setup>
import { onMounted, onUnmounted, ref, watch } from 'vue'
import { getRenderPixel } from 'ol/render.js'
import { apply } from 'ol/transform.js'
import OlMap from 'ol/Map.js'
import Feature from 'ol/Feature.js'
import View from 'ol/View.js'
import Overlay from 'ol/Overlay.js'
import { ScaleLine } from 'ol/control.js'
import { containsExtent } from 'ol/extent.js'
import GeoJSON from 'ol/format/GeoJSON.js'
import Point from 'ol/geom/Point.js'
import { fromExtent as polygonFromExtent } from 'ol/geom/Polygon.js'
import { defaults as defaultInteractions } from 'ol/interaction/defaults.js'
import ImageLayer from 'ol/layer/Image.js'
import VectorLayer from 'ol/layer/Vector.js'
import { fromLonLat, toLonLat, transformExtent } from 'ol/proj.js'
import ImageCanvasSource from 'ol/source/ImageCanvas.js'
import ImageStatic from 'ol/source/ImageStatic.js'
import ImageWMS from 'ol/source/ImageWMS.js'
import VectorSource from 'ol/source/Vector.js'
import { Circle as CircleStyle, Fill, Stroke, Style } from 'ol/style.js'
import 'ol/ol.css'
import { drawCroplandDetail } from './croplandDetail.js'
import region from './assets/shandong-grid.json'
import coverUrl from './assets/shandong-cover.png'
import maskUrl from './assets/shandong-cropland-mask.png'

const props = defineProps({ snapshot: Object, cropland: Object, mode: String, showSalinity: Boolean,
  opacity: Number, analysisOpen: Boolean, city: Object, selectedCell: Object })
const emit = defineEmits(['viewport', 'pick', 'reset'])
const container = ref(null)
const canZoomIn = ref(false)
const canZoomOut = ref(false)
const mapReady = ref(false)
const mapError = ref('')
const gridError = ref(false)
const serviceErrors = ref(new Set())
const workspace = import.meta.env.VITE_WMS_WORKSPACE || 'salinity'
const wmsUrl = import.meta.env.VITE_WMS_URL ?? (import.meta.env.MODE === 'pages' ? '' : '/geoserver/' + workspace + '/wms')
const extent = transformExtent(region.bounds, 'EPSG:4326', 'EPSG:3857')
const [west, south, east, north] = region.bounds
const paddingX = (east - west) * 0.65
const paddingY = (north - south) * 0.65
const panExtent = transformExtent([west - paddingX, south - paddingY, east + paddingX, north + paddingY],
  'EPSG:4326', 'EPSG:3857')
function fitPadding() {
  const [width, height] = map.getSize()
  // 全省和地市定位时，为悬浮的分析面板、导航和时间轴留出空间。
  return [Math.min(70, height * 0.15), width >= 900 && props.analysisOpen ? 326 : 18,
    Math.min(115, height * 0.22), 18]
}
// 按 Web Mercator 每个屏幕像素的投影米数切换到细节。
const detailResolution = 120
const cropMask = new Image()
const labels = [
  { name: '北京', point: [39.90, 116.41], type: 'city' },
  { name: '天津', point: [39.12, 117.20], type: 'place' },
  { name: '石家庄', point: [38.04, 114.51], type: 'place' },
  { name: '郑州', point: [34.75, 113.63], type: 'city' },
  { name: '南京', point: [32.06, 118.80], type: 'city' },
  { name: '太原', point: [37.87, 112.55], type: 'place' },
  { name: '合肥', point: [31.82, 117.23], type: 'place' },
  { name: '济南', point: [36.65, 117.12], type: 'city' },
  { name: '青岛', point: [36.07, 120.38], type: 'city' },
  { name: '烟台', point: [37.46, 121.45], type: 'place' },
  { name: '威海', point: [37.51, 122.12], type: 'place' },
  { name: '潍坊', point: [36.71, 119.16], type: 'place' },
  { name: '东营', point: [37.43, 118.67], type: 'place' },
  { name: '滨州', point: [37.38, 117.97], type: 'place' },
  { name: '淄博', point: [36.81, 118.05], type: 'place' },
  { name: '泰安', point: [36.20, 117.09], type: 'place' },
  { name: '济宁', point: [35.41, 116.59], type: 'place' },
  { name: '枣庄', point: [34.81, 117.32], type: 'place' },
  { name: '德州', point: [37.44, 116.36], type: 'place' },
  { name: '聊城', point: [36.45, 115.99], type: 'place' },
  { name: '菏泽', point: [35.23, 115.48], type: 'place' },
  { name: '临沂', point: [35.10, 118.36], type: 'place' },
  { name: '日照', point: [35.42, 119.52], type: 'place' },
  { name: '渤海', point: [38.25, 120.10], type: 'water' },
  { name: '黄海', point: [35.30, 121.28], type: 'water' }
]

let map
let view
let observer
let provinceExtent
let snapshotCanvas
let snapshotLayer
let themeLayer
let localBorder
let activeTheme = ''
let drawnSnapshot
let renderedSnapshot
let detailGrid
let disposed = false
let initialFocus
const cityOutline = new VectorSource()
const selection = new VectorSource()
const outlineStyles = [
  new Style({ stroke: new Stroke({ color: '#fffefa', width: 4.5 }) }),
  new Style({ stroke: new Stroke({ color: '#483583', width: 2 }) })
]
const selectedStyle = new Style({
  stroke: new Stroke({ color: '#342067', width: 2 }),
  fill: new Fill({ color: '#eee8fb33' }),
  image: new CircleStyle({ radius: 4, fill: new Fill({ color: '#392a72' }),
    stroke: new Stroke({ color: '#ffffff', width: 2 }) })
})

function updateCity() {
  cityOutline.clear()
  if (!map || !props.city) return
  const feature = new GeoJSON().readFeature(props.city, { featureProjection: 'EPSG:3857' })
  cityOutline.addFeature(feature)
  view.fit(feature.getGeometry(), { padding: fitPadding(), maxZoom: 11 })
  publishViewport()
}

function updateSelection() {
  selection.clear()
  if (!props.selectedCell) return
  const { bounds, coordinate } = props.selectedCell
  selection.addFeatures([
    new Feature(polygonFromExtent(transformExtent(bounds, 'EPSG:4326', 'EPSG:3857'))),
    new Feature(new Point(fromLonLat(coordinate)))
  ])
}

function focusCoordinate(coordinate) {
  if (!view) { initialFocus = coordinate; return }
  view.setCenter(fromLonLat(coordinate))
  view.setZoom(11.5)
  publishViewport()
}
defineExpose({ focusCoordinate })

function pickCenter() {
  if (view) emit('pick', toLonLat(view.getCenter()))
}

function resetView() {
  emit('reset')
  fitRegion()
}

function markService(name, failed) {
  const errors = new Set(serviceErrors.value)
  if (errors.has(name) === failed) return
  if (failed) errors.add(name)
  else errors.delete(name)
  serviceErrors.value = errors
}

function createWmsSource(layer, onStatus) {
  const source = new ImageWMS({
    url: wmsUrl,
    serverType: 'geoserver',
    ratio: 1,
    params: { LAYERS: workspace + ':' + layer, FORMAT: 'image/png', TRANSPARENT: true }
  })
  source.on('imageloadend', () => onStatus(false))
  source.on('imageloaderror', () => onStatus(true))
  return source
}

function drawSnapshot(snapshot) {
  const context = snapshotCanvas.getContext('2d')
  const { width, height } = snapshotCanvas
  context.clearRect(0, 0, width, height)
  const codes = snapshot.gradeCodes
  const { rows, columns, bounds } = region

  const [west, south, , north] = bounds
  const styles = new Map(snapshot.stats.map(stat => [String(stat.code), stat]))
  const columnsPx = Array.from({ length: columns + 1 }, (_, col) => Math.round(col / columns * width))
  const rowsPx = Array.from({ length: rows + 1 }, (_, row) => {
    const [, y] = fromLonLat([west, north - row * (north - south) / rows])
    return Math.round((extent[3] - y) / (extent[3] - extent[1]) * height)
  })

  // 动态对比和人工维护沿用同一份快照和耕地掩膜。
  for (let row = 0; row < rows; row++) {
    const offset = row * columns
    let start = 0
    for (let col = 1; col <= columns; col++) {
      const code = codes[offset + start]
      if (col < columns && codes[offset + col] === code) continue
      const style = styles.get(code)
      if (style?.mapOpacity) {
        context.fillStyle = style.color
        context.globalAlpha = style.mapOpacity
        context.fillRect(columnsPx[start], rowsPx[row], columnsPx[col] - columnsPx[start], rowsPx[row + 1] - rowsPx[row])
      }
      start = col
    }
  }
  context.globalAlpha = 1
  context.globalCompositeOperation = 'destination-in'
  context.drawImage(cropMask, 0, 0)
  context.globalCompositeOperation = 'source-over'
}

function renderSnapshot(bounds, resolution, pixelRatio, size) {
  const frame = document.createElement('canvas')
  frame.width = size[0]
  frame.height = size[1]
  const context = frame.getContext('2d')
  const scale = pixelRatio / resolution
  if (detailGrid) {
    drawCroplandDetail(context, bounds, scale, detailGrid, renderedSnapshot)
  } else {
    context.drawImage(snapshotCanvas,
      (extent[0] - bounds[0]) * scale, (bounds[3] - extent[3]) * scale,
      (extent[2] - extent[0]) * scale, (extent[3] - extent[1]) * scale)
  }
  return frame
}

function updateLayers() {
  if (!mapReady.value) return
  const snapshot = props.snapshot
  const hasGrid = snapshot?.gridKey === region.gridKey && snapshot.gradeCodes?.length === region.rows * region.columns
  gridError.value = props.showSalinity && Boolean(snapshot) && !hasGrid
  const crop = props.cropland
  const detail = hasGrid && crop?.gridKey === snapshot.gridKey && view.getResolution() <= detailResolution ? crop : null
  const useWms = wmsUrl && props.showSalinity && hasGrid && !snapshot.overrideCount
    && (props.mode === 'annual' || props.mode === 'observation')
  const theme = useWms ? (props.mode === 'annual' ? 'ece_' : 'ndvi_') + snapshot.year : ''
  if (theme !== activeTheme) {
    activeTheme = theme
    markService('theme', false)
    themeLayer.setSource(theme ? createWmsSource(theme, failed => {
      if (theme === activeTheme) {
        markService('theme', failed)
        updateLayers()
      }
    }) : null)
  }

  const showSnapshot = props.showSalinity && hasGrid && (detail !== null || !theme || serviceErrors.value.has('theme'))
  themeLayer.setVisible(Boolean(theme) && !detail)
  themeLayer.setOpacity(props.opacity / 100)
  snapshotLayer.setVisible(showSnapshot)
  snapshotLayer.setOpacity(props.opacity / 100)
  localBorder.setVisible(!wmsUrl || serviceErrors.value.has('border'))
  if (showSnapshot && (renderedSnapshot !== snapshot || detailGrid !== detail)) {
    if (!detail && drawnSnapshot !== snapshot) {
      drawSnapshot(snapshot)
      drawnSnapshot = snapshot
    }
    renderedSnapshot = snapshot
    detailGrid = detail
    snapshotLayer.getSource().changed()
  }
}

function updateFitZoom() {
  const [width, height] = map.getSize()
  const [top, right, bottom, left] = fitPadding()
  const resolution = view.getResolutionForExtent(provinceExtent, [Math.max(1, width - left - right), Math.max(1, height - top - bottom)])
  view.setMinZoom(Math.max(0, view.getZoomForResolution(resolution) - 0.75))
}

function fitRegion() {
  updateFitZoom()
  view.fit(provinceExtent, { padding: fitPadding() })
  publishViewport()
}

function publishViewport() {
  const current = view.calculateExtent(map.getSize())
  emit('viewport', containsExtent(current, provinceExtent) ? null : transformExtent(current, 'EPSG:3857', 'EPSG:4326'))
  canZoomIn.value = view.getZoom() < view.getMaxZoom() - 1e-6
  canZoomOut.value = view.getZoom() > view.getMinZoom() + 1e-6
  updateLayers()
}

onMounted(async () => {
  try {
    cropMask.src = maskUrl
    await cropMask.decode()
  } catch {
    if (!disposed) mapError.value = '无法载入耕地覆盖图，请刷新页面重试。'
    return
  }
  if (disposed) return

  snapshotCanvas = document.createElement('canvas')
  snapshotCanvas.width = cropMask.naturalWidth
  snapshotCanvas.height = cropMask.naturalHeight
  const border = new VectorSource({
    features: new GeoJSON().readFeatures(region.border, { featureProjection: 'EPSG:3857' })
  })
  provinceExtent = border.getExtent()
  localBorder = new VectorLayer({
    source: border,
    style: new Style({ stroke: new Stroke({ color: '#24483ed9', width: 1.35 }) })
  })
  snapshotLayer = new ImageLayer({
    extent,
    source: new ImageCanvasSource({ canvasFunction: renderSnapshot, projection: 'EPSG:3857', ratio: 1, interpolate: false })
  })
  themeLayer = new ImageLayer({ extent, visible: false })
  const layers = [new ImageLayer({ extent, source: new ImageStatic({ url: coverUrl, imageExtent: extent }) })]
  if (wmsUrl) {
    layers.push(new ImageLayer({ extent, source: createWmsSource('land_cover', failed => markService('base', failed)) }))
  }
  // 省内地表影像沿真实省界裁切，省外露出连续的区域底图。
  const rings = border.getFeatures()[0].getGeometry().getCoordinates()
  for (const layer of layers) {
    layer.on('prerender', event => {
      const ctx = event.context
      ctx.save()
      ctx.beginPath()
      for (const ring of rings) {
        ring.forEach((coordinate, index) => {
          const pixel = apply(event.frameState.coordinateToPixelTransform, coordinate.slice())
          const [x, y] = getRenderPixel(event, pixel)
          if (index === 0) ctx.moveTo(x, y)
          else ctx.lineTo(x, y)
        })
        ctx.closePath()
      }
      ctx.clip('evenodd')
    })
    layer.on('postrender', event => event.context.restore())
  }
  layers.unshift(new VectorLayer({
    source: new VectorSource({ url: import.meta.env.BASE_URL + 'spatial/regional-basemap.geojson', format: new GeoJSON() }),
    style: new Style({ fill: new Fill({ color: '#ebeade' }), stroke: new Stroke({ color: '#abae9e', width: 0.8 }) })
  }))
  layers.push(themeLayer, snapshotLayer, localBorder)
  if (wmsUrl) {
    layers.push(new ImageLayer({ source: createWmsSource('province', failed => {
      markService('border', failed)
      updateLayers()
    }) }))
  }
  layers.push(new VectorLayer({ source: cityOutline, style: outlineStyles }),
    new VectorLayer({ source: selection, style: selectedStyle }))

  view = new View({
    center: fromLonLat([118.8, 36.5]), zoom: 7, maxZoom: 14, enableRotation: false,
    extent: panExtent, constrainOnlyCenter: true
  })
  map = new OlMap({
    target: container.value, layers, view,
    controls: [new ScaleLine()],
    interactions: defaultInteractions({ altShiftDragRotate: false, pinchRotate: false })
  })
  for (const label of labels) {
    const [latitude, longitude] = label.point
    const element = document.createElement('span')
    element.className = 'map-label map-label-' + label.type
    element.textContent = label.name
    map.addOverlay(new Overlay({ element, position: fromLonLat([longitude, latitude]), positioning: 'center-center', stopEvent: false }))
  }

  map.on('moveend', publishViewport)
  map.on('singleclick', event => emit('pick', toLonLat(event.coordinate)))
  observer = new ResizeObserver(() => {
    const previousSize = map.getSize()
    const fullProvince = previousSize && containsExtent(view.calculateExtent(previousSize), provinceExtent)
    map.updateSize()
    const size = map.getSize()
    if (!size) return
    if (fullProvince || !previousSize) fitRegion()
    else updateFitZoom()
    publishViewport()
  })
  observer.observe(container.value)
  fitRegion()
  mapReady.value = true
  updateCity()
  updateSelection()
  if (initialFocus) focusCoordinate(initialFocus)
  updateLayers()
})

watch([() => props.snapshot, () => props.cropland, () => props.showSalinity, () => props.mode, () => props.opacity], updateLayers)
watch(() => props.city, updateCity)
watch(() => props.selectedCell, updateSelection)

onUnmounted(() => {
  disposed = true
  observer?.disconnect()
  map?.dispose()
})

function zoom(delta) {
  view.setZoom(Math.min(view.getMaxZoom(), Math.max(view.getMinZoom(), view.getZoom() + delta)))
}
</script>

<template>
  <div class="map-frame">
    <div ref="container" class="parcel-map" role="region" tabindex="0" aria-label="山东耕地专题地图，按回车查询中心位置"
      @keydown.enter.prevent="pickCenter"></div>
    <div v-if="mapReady" class="compass" aria-hidden="true"><span>N</span><i></i></div>
    <div v-if="mapReady" class="map-controls" aria-label="地图操作">
      <button type="button" aria-label="放大地图" title="放大地图" :disabled="!canZoomIn" @click="zoom(0.75)">+</button>
      <button type="button" aria-label="缩小地图" title="缩小地图" :disabled="!canZoomOut" @click="zoom(-0.75)">−</button>
      <button type="button" aria-label="重置地图视野" title="重置地图视野" @click="resetView">⌖</button>
    </div>
    <div v-if="gridError || serviceErrors.size" class="map-fetch-status" role="status">
      {{ gridError ? '地图资源与数据库网格不匹配，请检查数据版本。' : 'GeoServer 图层暂时无法加载，正在显示本地地图。' }}
    </div>
    <div v-if="!mapReady" class="map-status" role="status">{{ mapError || '正在读取样区地图…' }}</div>
  </div>
</template>
