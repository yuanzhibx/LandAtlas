<script setup>
import { onMounted, onUnmounted, ref, watch } from 'vue'
import { apply, multiply } from 'ol/transform.js'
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
import ImageStatic from 'ol/source/ImageStatic.js'
import ImageWMS from 'ol/source/ImageWMS.js'
import VectorSource from 'ol/source/Vector.js'
import { Circle as CircleStyle, Fill, Stroke, Style } from 'ol/style.js'
import 'ol/ol.css'
import { createThematicLayers } from './thematicLayers.js'
import region from './assets/shandong-grid.json'
import provinceUrl from '../../data/shandong/shandong.geojson?url'
import coverUrl from './assets/shandong-cover.png'
import maskUrl from './assets/shandong-cropland-mask.png'

const props = defineProps({ presentation: Object, cropland: Object, landsatBase: Object,
  opacity: Number, analysisOpen: Boolean, city: Object, selectedCell: Object })
const emit = defineEmits(['viewport', 'pick', 'reset', 'present'])
const container = ref(null)
const canZoomIn = ref(false)
const canZoomOut = ref(false)
const mapReady = ref(false)
const mapError = ref('')
const serviceErrors = ref(new Set())
const workspace = import.meta.env.VITE_WMS_WORKSPACE || 'salinity_v2'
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
let themes
let imageryBase
let disposed = false
let initialFocus
const cityOutline = new VectorSource()
const selection = new VectorSource()
const themeStyle = getComputedStyle(document.documentElement)
const accent = themeStyle.getPropertyValue('--accent').trim()
const darkAccent = themeStyle.getPropertyValue('--dark-accent').trim()
const selectionFill = themeStyle.getPropertyValue('--selection-fill').trim()
const outlineStyles = [
  new Style({ stroke: new Stroke({ color: '#fffefa', width: 4.5 }) }),
  new Style({ stroke: new Stroke({ color: accent, width: 2 }) })
]
const selectedStyle = new Style({
  stroke: new Stroke({ color: darkAccent, width: 2 }),
  fill: new Fill({ color: selectionFill }),
  image: new CircleStyle({ radius: 4, fill: new Fill({ color: darkAccent }),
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
}

function updateImageryBase(info) {
  if (!imageryBase || !info) return
  const source = new ImageStatic({ url: info.url, imageExtent: info.extent })
  source.on('imageloaderror', () => markService('landsat', true))
  source.on('imageloadend', () => markService('landsat', false))
  imageryBase.setSource(source)
}

async function fetchProvince() {
  const response = await fetch(provinceUrl)
  if (!response.ok) throw new Error('省界加载失败')
  return response.json()
}

onMounted(async () => {
  let boundary
  try {
    cropMask.src = maskUrl
    const [loadedBoundary] = await Promise.all([fetchProvince(), cropMask.decode()])
    boundary = loadedBoundary
  } catch {
    if (!disposed) mapError.value = '无法载入省界或耕地覆盖图，请刷新页面重试。'
    return
  }
  if (disposed) return

  const border = new VectorSource({
    features: new GeoJSON().readFeatures(boundary, { featureProjection: 'EPSG:3857' })
  })
  provinceExtent = border.getExtent()
  const province = new VectorLayer({ source: border, zIndex: 20,
    style: new Style({ stroke: new Stroke({ color: '#24483ed9', width: 1.35 }) }) })
  themes = createThematicLayers({ extent, region, mask: cropMask, getGrid: () => props.cropland,
    getOpacity: () => props.opacity / 100, createWms: (name, onStatus) => wmsUrl ? createWmsSource(name, onStatus) : null,
    onCommit: presentation => emit('present', presentation), onServiceError: failed => markService('theme', failed) })
  const layers = [new ImageLayer({ extent, source: new ImageStatic({ url: coverUrl, imageExtent: extent }) })]
  if (wmsUrl) {
    layers.push(new ImageLayer({ extent, source: createWmsSource('land_cover', failed => markService('base', failed)) }))
  }
  imageryBase = new ImageLayer()
  updateImageryBase(props.landsatBase)
  layers.push(imageryBase)
  // 省内地表影像沿真实省界裁切，省外露出连续的区域底图。
  const geometry = border.getFeatures()[0].getGeometry()
  const coordinates = geometry.getCoordinates()
  const rings = geometry.getType() === 'MultiPolygon' ? coordinates.flat() : coordinates
  for (const layer of [...layers, ...themes.layers]) {
    let previousTransform
    let path
    layer.on('prerender', event => {
      const ctx = event.context
      const transform = multiply(event.inversePixelTransform.slice(), event.frameState.coordinateToPixelTransform)
      // 渐变期间重复使用同一视野的路径，只在画布或视野改变时重算。
      if (!previousTransform || transform.some((value, i) => value !== previousTransform[i])) {
        previousTransform = transform
        path = new Path2D()
        for (const ring of rings) {
          ring.forEach((coordinate, index) => {
            const [x, y] = apply(transform, [coordinate[0], coordinate[1]])
            if (index === 0) path.moveTo(x, y)
            else path.lineTo(x, y)
          })
          path.closePath()
        }
      }
      ctx.save()
      ctx.clip(path, 'evenodd')
    })
    layer.on('postrender', event => event.context.restore())
  }
  layers.unshift(new VectorLayer({
    source: new VectorSource({ url: import.meta.env.BASE_URL + 'spatial/regional-basemap.geojson', format: new GeoJSON() }),
    style: new Style({ fill: new Fill({ color: '#ebeade' }), stroke: new Stroke({ color: '#abae9e', width: 0.8 }) })
  }))
  layers.push(...themes.layers, province, new VectorLayer({ source: cityOutline, style: outlineStyles, zIndex: 21 }),
    new VectorLayer({ source: selection, style: selectedStyle, zIndex: 22 }))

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
  themes.show(props.presentation)
})

watch(() => props.landsatBase, updateImageryBase)
watch(() => props.presentation, presentation => themes?.show(presentation))
watch(() => props.cropland, () => themes?.updateDetails())
watch(() => props.opacity, () => themes?.updateOpacity())
watch(() => props.city, updateCity)
watch(() => props.selectedCell, updateSelection)

onUnmounted(() => {
  disposed = true
  observer?.disconnect()
  themes?.dispose()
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
    <div v-if="serviceErrors.size" class="map-fetch-status" role="status">
      {{ serviceErrors.has('landsat') ? 'Landsat 影像暂时无法加载，正在显示备用底图。' : 'GeoServer 图层暂时无法加载，正在显示本地地图。' }}
    </div>
    <div v-if="!mapReady" class="map-status" role="status">{{ mapError || '正在读取样区地图…' }}</div>
  </div>
</template>
