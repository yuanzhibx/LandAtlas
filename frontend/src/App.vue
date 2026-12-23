<script setup>
import { onUnmounted, ref } from 'vue'
import CoverPage from './cover/CoverPage.vue'
import LandAtlas from './land/LandAtlas.vue'

// 只用片段切换页面，保留原有入口、端口和课堂分类的查询参数。
const onCover = ref(false)
const atlasTitle = document.title
const theme = document.querySelector('meta[name="theme-color"]')
const atlasTheme = theme?.content
function syncPage() {
  onCover.value = location.hash === '#home'
  document.title = onCover.value ? 'LandAtlas · 土地利用时空演变分析系统' : atlasTitle
  if (theme) theme.content = onCover.value ? '#e9f2ff' : atlasTheme
}
syncPage()
window.addEventListener('hashchange', syncPage)
onUnmounted(() => window.removeEventListener('hashchange', syncPage))
</script>

<template>
  <CoverPage v-if="onCover" />
  <!-- 首次进入时才读取栅格，返回封面后保留已打开的项目、年份和视图。 -->
  <KeepAlive>
    <LandAtlas v-if="!onCover" />
  </KeepAlive>
</template>
