import ImageState from 'ol/ImageState.js'
import { intersects } from 'ol/extent.js'
import ImageLayer from 'ol/layer/Image.js'
import { fromLonLat } from 'ol/proj.js'
import ImageCanvasSource from 'ol/source/ImageCanvas.js'
import { drawCroplandDetail } from './croplandDetail.js'

const detailResolution = 120
const transitionMs = 280
const imageTimeoutMs = 4500

export function createThematicLayers({ extent, region, mask, getGrid, getOpacity, createWms, onCommit, onServiceError }) {
  const { naturalWidth: width, naturalHeight: height } = mask
  const [west, south, , north] = region.bounds
  const { rows, columns } = region
  const columnsPx = Array.from({ length: columns + 1 }, (_, col) => Math.round(col / columns * width))
  const rowsPx = Array.from({ length: rows + 1 }, (_, row) => {
    const [, y] = fromLonLat([west, north - row * (north - south) / rows])
    return Math.round((extent[3] - y) / (extent[3] - extent[1]) * height)
  })
  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)')
  let current = null
  let incoming = null
  let desired = null
  let committed = null
  let progress = 0
  let frameId = 0
  let previousTime
  let disposed = false

  function overview(snapshot) {
    const canvas = document.createElement('canvas')
    canvas.width = width
    canvas.height = height
    const context = canvas.getContext('2d')
    const styles = new Map(snapshot.stats.map(stat => [String(stat.code), stat]))
    const codes = snapshot.gradeCodes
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
    context.drawImage(mask, 0, 0)
    return canvas
  }

  function drawImage(context, image, imageExtent, bounds, scale) {
    context.drawImage(image, (imageExtent[0] - bounds[0]) * scale, (bounds[3] - imageExtent[3]) * scale,
      (imageExtent[2] - imageExtent[0]) * scale, (imageExtent[3] - imageExtent[1]) * scale)
  }

  function createSlot(index) {
    const slot = { payload: null }
    slot.source = new ImageCanvasSource({ projection: 'EPSG:3857', ratio: 1, interpolate: false,
      canvasFunction(bounds, resolution, pixelRatio, size, projection) {
        const canvas = document.createElement('canvas')
        canvas.width = size[0]
        canvas.height = size[1]
        const payload = slot.payload
        if (!payload) return canvas
        const context = canvas.getContext('2d')
        const scale = pixelRatio / resolution
        const { raster } = payload.presentation
        let ready = true
        if (raster) {
          if (intersects(bounds, raster.extent)) {
            drawImage(context, raster.rgb, raster.extent, bounds, scale)
            context.globalAlpha = getOpacity()
            context.imageSmoothingEnabled = false
            drawImage(context, raster.overlay, raster.extent, bounds, scale)
          }
        } else {
          const grid = getGrid()
          const inRegion = intersects(bounds, extent)
          const detail = resolution <= detailResolution && grid?.gridKey === payload.snapshot.gridKey
          const image = !inRegion || detail ? null : payload.wms?.getImage(bounds, resolution, pixelRatio, projection)
          const state = image?.getState()
          if (state === ImageState.IDLE) image.load()
          if (state === ImageState.LOADED) drawImage(context, image.getImage(), image.getExtent(), bounds, scale)
          else if (inRegion && detail) drawCroplandDetail(context, bounds, scale, grid, payload.snapshot)
          else if (inRegion) {
            payload.overview ??= overview(payload.snapshot)
            drawImage(context, payload.overview, extent, bounds, scale)
          }
          ready = !image || state === ImageState.LOADED || state === ImageState.ERROR || state === ImageState.EMPTY
        }

        // 候选层先在透明状态画出完整影像，再开始切换。等待 WMS 时旧层仍可见。
        if (slot === incoming) {
          payload.ready = ready
          if (ready) queueMicrotask(() => {
            if (slot === incoming && slot.payload === payload && payload.ready) reconcile()
          })
        }
        return canvas
      } })
    slot.layer = new ImageLayer({ className: `ol-layer atlas-theme atlas-theme-${index}`, source: slot.source, visible: false })
    return slot
  }
  const slots = [createSlot(0), createSlot(1)]

  function release(slot) {
    if (!slot) return
    clearTimeout(slot.payload?.timeout)
    slot.payload?.wms?.dispose()
    slot.payload = null
    slot.layer.setVisible(false)
  }

  function paint() {
    const opacity = getOpacity()
    if (current) current.layer.setOpacity((current.payload.presentation.raster ? 1 : opacity) * (1 - progress))
    if (incoming) incoming.layer.setOpacity((incoming.payload.presentation.raster ? 1 : opacity) * progress)
  }

  function stage(presentation) {
    const slot = slots.find(item => item !== current)
    const { snapshot, mode } = presentation
    const payload = { presentation, snapshot, ready: false, wms: null, failed: false }
    slot.payload = payload
    incoming = slot
    if (snapshot && !snapshot.overrideCount && (mode === 'annual' || mode === 'observation')) {
      const name = (mode === 'annual' ? 'ece_' : 'ndvi_') + snapshot.year
      payload.wms = createWms(name, failed => {
        if (disposed || slot.payload !== payload || !payload.wms) return
        clearTimeout(payload.timeout)
        payload.failed = failed
        if (slot === current) onServiceError(failed)
        slot.source.changed()
      })
      if (payload.wms) payload.timeout = setTimeout(() => {
        if (slot !== incoming || slot.payload !== payload) return
        payload.wms.dispose()
        payload.wms = null
        payload.failed = true
        slot.source.changed()
      }, imageTimeoutMs)
    }
    slot.layer.setZIndex(11)
    slot.layer.setOpacity(0)
    slot.source.changed()
    slot.layer.setVisible(true)
  }

  function commit(presentation) {
    committed = presentation
    onCommit(presentation)
  }

  function finish() {
    release(current)
    current = incoming
    current.layer.setZIndex(10)
    incoming = null
    progress = 0
    paint()
    clearTimeout(current.payload.timeout)
    onServiceError(current.payload.failed)
    commit(current.payload.presentation)
  }

  function animate(time) {
    frameId = 0
    const elapsed = previousTime === undefined ? 0 : time - previousTime
    previousTime = time
    const forward = desired === incoming.payload.presentation && incoming.payload.ready
    const step = reducedMotion.matches ? 1 : elapsed / transitionMs
    progress = Math.max(0, Math.min(1, progress + (forward ? step : -step)))
    paint()
    reconcile()
  }

  function reconcile() {
    if (disposed) return
    if (frameId) {
      cancelAnimationFrame(frameId)
      frameId = 0
    }
    if (incoming) {
      const wanted = incoming.payload.presentation === desired
      if (wanted && incoming.payload.ready && (!current || progress === 1 || reducedMotion.matches)) {
        finish()
      } else if ((!wanted || !incoming.payload.ready) && progress === 0) {
        if (wanted) { previousTime = undefined; return }
        release(incoming)
        incoming = null
      } else {
        frameId = requestAnimationFrame(animate)
        return
      }
    }
    previousTime = undefined
    if (!desired || committed === desired) return
    if (desired.mode === 'base') {
      release(current)
      current = null
      onServiceError(false)
      commit(desired)
    } else stage(desired)
  }

  return {
    layers: slots.map(slot => slot.layer),
    show(presentation) {
      desired = presentation
      reconcile()
    },
    updateDetails() { for (const slot of slots) if (slot.payload) slot.source.changed() },
    updateOpacity() {
      for (const slot of slots) if (slot.payload?.presentation.raster) slot.source.changed()
      paint()
    },
    dispose() {
      disposed = true
      cancelAnimationFrame(frameId)
      for (const slot of slots) release(slot)
    }
  }
}
