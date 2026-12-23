import textureUrl from './delta.png?inline'

// 封面的河口线条和数字纹理只用于装饰，不参与地类统计。
const coast = new Path2D(
  'M810 -40L832 22 842 74 828 91 797 96 812 121 844 131 836 168 883 156 912 151 919 176 946 149 958 120 974 147 1000 134 1028 108 1054 132 1042 149 1016 157 998 177 965 166 940 191 991 226 1023 250 1050 277 984 228 948 217 925 234 897 238 881 235 875 253 855 252 831 236 796 248 802 315 759 376 747 421 729 495 716 526 738 585 747 621 733 679 760 764',
)
const river = new Path2D(
  'M-12 720L83 662Q87 646 111 638C132 624 109 598 124 566L130 518Q131 508 151 502C191 488 222 460 266 470Q309 478 321 474L365 430 411 394Q421 387 424 368L446 296Q448 288 460 286L491 266Q501 259 519 272Q525 275 531 258Q539 232 557 236L586 242Q594 224 606 213C627 201 652 196 682 182C727 175 724 153 787 165L836 176Q850 178 863 185L909 180C942 181 969 158 1000 137',
)
function draw(canvas, texture) {
  const art = canvas.getContext('2d', { alpha: false })
  if (!art) return
  const w = canvas.clientWidth,
    h = canvas.clientHeight,
    d = Math.min(devicePixelRatio || 1, 2)
  if (!w || !h) return
  canvas.width = w * d
  canvas.height = h * d
  art.setTransform(d, 0, 0, d, 0, 0)
  const sx = w / 1188,
    sy = h / 660
  const land = new Path2D(coast)
  land.lineTo(-50, 764)
  land.lineTo(-50, -40)
  land.closePath()
  const ramp = art.createLinearGradient(0, 0, w, h)
  ramp.addColorStop(0, '#e3efff')
  ramp.addColorStop(0.45, '#f2f7ff')
  ramp.addColorStop(1, '#b2d2fc')
  art.fillStyle = ramp
  art.fillRect(0, 0, w, h)
  art.save()
  art.scale(sx, sy)
  art.lineJoin = 'round'
  art.lineCap = 'round'
  // 从外向内描边，让相邻岸线的同心曲线自然交汇。
  for (let i = 45; i > 0; i--) {
    art.lineWidth = i * 20 + 1.35
    art.strokeStyle = i % 5 === 0 ? '#9ebfea' : '#bad2f4'
    art.stroke(coast)
    art.lineWidth = i * 20
    art.strokeStyle = ramp
    art.stroke(coast)
  }
  art.fillStyle = '#e6effd'
  art.fill(land)
  art.strokeStyle = '#85adee'
  art.lineWidth = 1.2
  art.stroke(coast)
  art.restore()
  const off = document.createElement('canvas')
  off.width = texture.width
  off.height = texture.height
  const ctx = off.getContext('2d')
  ctx.drawImage(texture, 0, 0)
  const data = ctx.getImageData(0, 0, off.width, off.height).data
  const cell = w < 600 ? 6 : Math.max(7.3, Math.min(10.5, w / 176)),
    step = cell * 1.65
  art.font = '500 ' + cell * 1.54 + 'px Menlo,Consolas,monospace'
  art.textBaseline = 'middle'
  let seed = 1874
  function rand() {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
    return seed / 4294967296
  }
  for (let y = 0; y < h + step; y += step) {
    for (let x = -cell; x < w; x += cell) {
      const n =
        data[
          (Math.floor((y / h) * off.height) * off.width + Math.max(0, Math.floor((x / w) * off.width))) * 4
        ] || 0
      const alpha = n === 0 ? 0.21 : Math.min(0.52, 0.085 + 0.055 * n)
      art.fillStyle = n ? '#376fc6' : '#fff'
      art.globalAlpha = alpha * (0.46 + rand() * 0.82)
      art.fillText(String(Math.floor(rand() * 10)), x, y)
    }
  }
  art.globalAlpha = 1
  art.save()
  art.scale(sx, sy)
  art.lineJoin = 'round'
  art.lineCap = 'round'
  art.shadowColor = '#2770ff85'
  art.shadowBlur = 22 * d
  art.strokeStyle = '#f5faff'
  art.lineWidth = 6
  art.stroke(river)
  art.shadowBlur = 0
  art.strokeStyle = '#437eee'
  art.lineWidth = 3.6
  art.stroke(river)
  art.restore()
}

export function mountDelta(canvas) {
  const texture = new Image()
  let frame
  const observer = new ResizeObserver(() => {
    cancelAnimationFrame(frame)
    frame = requestAnimationFrame(() => draw(canvas, texture))
  })
  texture.onload = () => observer.observe(canvas)
  texture.src = textureUrl
  return () => {
    texture.onload = null
    observer.disconnect()
    cancelAnimationFrame(frame)
  }
}
