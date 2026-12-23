<script setup>
import { computed, onMounted, onUnmounted, ref } from 'vue'
import logo from '../land/atlas.svg'
import { version } from '../land/cloud/flow.js'
import { mountDelta } from './delta.js'

const canvas = ref()
const dialog = ref()
const menuButton = ref()
const menuOpen = ref(false)
const view = ref('')
const titles = { features: '功能概览', data: '数据说明', about: '关于 LandAtlas', guide: '使用指南' }
const canFullscreen = ref(document.fullscreenEnabled)
const fullscreen = ref(!!document.fullscreenElement)
const fullscreenLabel = computed(() => (fullscreen.value ? '退出全屏' : '全屏展示'))

function closeMenu() {
  if (menuOpen.value) {
    menuOpen.value = false
    menuButton.value.focus()
  }
}
function showInfo(key) {
  closeMenu()
  view.value = key
  dialog.value.showModal()
  dialog.value.scrollTop = 0
}
function closeOutside(event) {
  const rect = dialog.value.getBoundingClientRect()
  if (
    event.clientX < rect.left ||
    event.clientX > rect.right ||
    event.clientY < rect.top ||
    event.clientY > rect.bottom
  )
    dialog.value.close()
}
async function toggleFullscreen() {
  try {
    if (document.fullscreenElement) await document.exitFullscreen()
    else await document.documentElement.requestFullscreen()
  } catch {
    canFullscreen.value = false
  }
}
function updateFullscreen() {
  fullscreen.value = !!document.fullscreenElement
}
let stopDrawing
onMounted(() => {
  stopDrawing = mountDelta(canvas.value)
  document.addEventListener('fullscreenchange', updateFullscreen)
})
onUnmounted(() => {
  stopDrawing?.()
  document.removeEventListener('fullscreenchange', updateFullscreen)
})
</script>

<template>
  <div class="cover-page" id="home" @click="menuOpen = false" @keydown.esc="closeMenu">
    <svg style="display: none" aria-hidden="true" xmlns="http://www.w3.org/2000/svg">
      <symbol id="arrow" viewBox="0 0 24 24"><path d="M3 12h17m-7-7 7 7-7 7" /></symbol>
      <symbol id="expand" viewBox="0 0 24 24"><path d="M9 4H4v5m11-5h5v5M9 20H4v-5m11 5h5v-5" /></symbol>
      <symbol id="shrink" viewBox="0 0 24 24"><path d="M4 9h5V4m11 5h-5V4M4 15h5v5m11-5h-5v5" /></symbol>
      <symbol id="cross" viewBox="0 0 24 24"><path d="m6 6 12 12M6 18 18 6" /></symbol>
    </svg>
    <div class="page">
      <canvas ref="canvas" class="art" aria-hidden="true"></canvas>
      <div class="grid"></div>
      <div class="wash"></div>
      <i class="beacon" aria-hidden="true"></i>
      <header>
        <a class="cover-brand" href="#home"><img :src="logo" alt="" />LandAtlas</a>
        <nav aria-label="主导航" id="cover-nav" :class="{ open: menuOpen }">
          <a href="#home" aria-current="page">首页</a>
          <button @click="showInfo('features')">功能概览</button>
          <button @click="showInfo('data')">数据说明</button>
          <button @click="showInfo('about')">关于</button>
        </nav>
        <div class="tools">
          <button
            v-if="canFullscreen"
            class="screen"
            :aria-label="fullscreenLabel"
            :title="fullscreenLabel"
            @click="toggleFullscreen"
          >
            <svg aria-hidden="true"><use :href="fullscreen ? '#shrink' : '#expand'" /></svg>
          </button>
          <i v-if="canFullscreen" class="separator"></i>
          <a
            class="repo"
            href="https://github.com/yuanzhibx/LandAtlas"
            target="_blank"
            rel="noopener noreferrer"
            aria-label="在 GitHub 打开 LandAtlas 项目"
          >
            <svg viewBox="0 0 24 24" aria-hidden="true">
              <path
                d="M12 .6C5.59.6.4 5.81.4 12.24c0 5.14 3.32 9.49 7.94 11.03.58.11.79-.25.79-.56v-2.16c-3.23.71-3.91-1.37-3.91-1.37-.53-1.35-1.29-1.71-1.29-1.71-1.05-.72.08-.71.08-.71 1.16.08 1.78 1.2 1.78 1.2 1.03 1.79 2.72 1.27 3.39.97.1-.75.4-1.27.73-1.56-2.58-.29-5.29-1.29-5.29-5.75 0-1.27.45-2.31 1.2-3.13-.12-.29-.52-1.47.11-3.08 0 0 .98-.31 3.19 1.2a11.1 11.1 0 0 1 5.8 0c2.22-1.51 3.19-1.2 3.19-1.2.63 1.61.23 2.79.11 3.08.75.82 1.2 1.86 1.2 3.13 0 4.47-2.72 5.45-5.31 5.74.41.36.78 1.07.78 2.16v3.19c0 .31.21.68.8.56A11.64 11.64 0 0 0 23.6 12.24C23.6 5.81 18.41.6 12 .6Z"
              />
            </svg>
            <span>GitHub</span
            ><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 19 19 5H7m12 0v12" /></svg>
          </a>
          <button
            class="menu-toggle"
            ref="menuButton"
            aria-label="导航菜单"
            aria-controls="cover-nav"
            :aria-expanded="menuOpen"
            @click.stop="menuOpen = !menuOpen"
          >
            <svg viewBox="0 0 24 24"><path d="M3 6h18M3 12h18M3 18h18" /></svg>
          </button>
        </div>
      </header>
      <main class="hero">
        <div class="kicker">
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <path d="m2 7 10-5 10 5-10 5z" fill="currentColor" />
            <path d="m2 12 10 5 10-5m-20 5 10 5 10-5" /></svg
          >SPATIOTEMPORAL LAND USE ANALYSIS
        </div>
        <h1><span class="english">LandAtlas</span><span class="headline">土地利用时空演变分析系统</span></h1>
        <p class="intro">对比历年土地利用，<span>查看地类转移的方向、面积与分布。</span></p>
        <div class="cover-actions">
          <a class="action enter" href="#atlas"
            >进入系统 <svg aria-hidden="true"><use href="#arrow" /></svg
          ></a>
          <button class="action secondary" @click="showInfo('guide')">
            <svg viewBox="0 0 24 24" aria-hidden="true">
              <path
                d="M12 6C9.5 4 5 3.5 2 4.5V19c3-1 7.5-.5 10 1.5C14.5 18.5 19 18 22 19V4.5C19 3.5 14.5 4 12 6v14.5"
              /></svg
            >使用指南
          </button>
        </div>
      </main>
      <footer>
        <div class="place">
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <circle cx="12" cy="12" r="8" />
            <circle cx="12" cy="12" r="2" fill="currentColor" />
            <path d="M12 1v5m0 12v5M1 12h5m12 0h5" /></svg
          >鲁北滨海平原
        </div>
        <div class="time" aria-label="2000 年至 2025 年">2000 <i class="ticks"></i> 2025</div>
      </footer>
    </div>
    <dialog ref="dialog" aria-labelledby="cover-title" @click.self="closeOutside">
      <button class="close" aria-label="关闭" @click="dialog.close()">
        <svg aria-hidden="true"><use href="#cross" /></svg>
      </button>
      <h2 id="cover-title">{{ titles[view] }}</h2>
      <section v-if="view === 'features'">
        <dl>
          <dt>地类现状</dt>
          <dd>选定年份，查看各类土地的空间分布、面积和占比。</dd>
          <dt>转移图谱与涨落势图谱</dt>
          <dd>对照两个年份，定位发生变化的地块，区分某一地类的新增与减少。</dd>
          <dt>三期模式与图表总览</dt>
          <dd>用中间年份识别变化过程，或在桑基图和转移矩阵中核对不同地类间的转移面积。</dd>
        </dl>
      </section>
      <section v-if="view === 'data'">
        <dl>
          <dt>鲁北滨海平原</dt>
          <dd>
            本机示例涵盖滨州、东营、潍坊的 16 个县区，分区范围依据 DB37/T 3772—2019 表 B.2，边界采用 CTAmap
            2025。
          </dd>
          <dt>CLCD 年度土地覆盖数据</dt>
          <dd>
            2000—2025 年，共 26 期。像元大小为 30 米 × 30 米，采用 Albers
            等积投影。两期统计仅计入两年均有有效分类的像元。
          </dd>
          <dt>封面图案</dt>
          <dd>依据黄河入海口一带的地表纹理绘制。数字和蓝色线条用于装饰，实际分类与面积请进入系统查看。</dd>
        </dl>
      </section>
      <section v-if="view === 'about'">
        <p>
          LandAtlas {{ version }}（土地利用时空演变分析系统）由 yuanzhibx
          开发，用于分析和展示不同年份的土地利用变化。
        </p>
        <p>可以直接导入多期分类栅格，也可以对遥感影像进行监督分类，再将结果用于变化分析和制图。</p>
      </section>
      <section v-if="view === 'guide'">
        <dl>
          <dt>1　选择年份</dt>
          <dd>
            本机已配置鲁北样区时，首次进入会打开转移图谱。也可以导入分类图或选择「体验模拟示例」。用地图下方的时间轴调整起止年份。
          </dd>
          <dt>2　查看土地去向</dt>
          <dd>
            在「主要转移方向」中点选「耕地 → 不透水面」，地图会高亮对应地块。可在「全研究区」中切换县区。
          </dd>
          <dt>3　查看或导出结果</dt>
          <dd>
            点击顶部「图表总览」查看不同地类间的流向，点击右上角「导出成果」保存地图或统计表。点击左上角的
            LandAtlas 可返回封面。
          </dd>
        </dl>
      </section>
      <a class="action enter" href="#atlas"
        >进入系统 <svg aria-hidden="true"><use href="#arrow" /></svg
      ></a>
    </dialog>
  </div>
</template>

<style scoped src="./cover.css"></style>
