<script setup>
import { defineAsyncComponent, onMounted, onUnmounted, ref } from 'vue'
import { YEARS, publicAtlas } from './api'
import MapQuery from './MapQuery.vue'
import RecordManager from './RecordManager.vue'

const LandAtlas = import.meta.env.MODE === 'pages' ? null : defineAsyncComponent(() => import('./land/LandAtlas.vue'))
const lastYear = YEARS.at(-1)

function readNavigation() {
  const url = new URL(location.href)
  const readYear = (key, fallback) => {
    const value = Number(url.searchParams.get(key))
    return YEARS.includes(value) ? value : fallback
  }
  const mapYear = readYear('year', lastYear)
  return {
    page: !publicAtlas && url.hash === '#land' ? 'land' : !publicAtlas && url.hash === '#manage' ? 'manage' : 'map',
    mapYear,
    unit: url.searchParams.get('unit') || '',
    managementYear: readYear('manageYear', mapYear)
  }
}

const navigation = ref(readNavigation())

function syncNavigation() {
  navigation.value = readNavigation()
}

function setYear(key, year) {
  const url = new URL(location.href)
  if (key === 'year' && year === lastYear) url.searchParams.delete(key)
  else url.searchParams.set(key, year)
  history.replaceState(null, '', url)
  syncNavigation()
}

function pageLink(page) {
  const url = new URL(location.href)
  url.searchParams.delete('unit')
  url.hash = page
  return url.pathname + url.search + url.hash
}

function openUnit(page, unit, year) {
  const url = new URL(location.href)
  url.hash = page
  url.searchParams.set('unit', unit)
  url.searchParams.set(page === 'manage' ? 'manageYear' : 'year', year)
  history.pushState(null, '', url)
  syncNavigation()
}

onMounted(() => {
  window.addEventListener('hashchange', syncNavigation)
  window.addEventListener('popstate', syncNavigation)
})
onUnmounted(() => {
  window.removeEventListener('hashchange', syncNavigation)
  window.removeEventListener('popstate', syncNavigation)
})
</script>

<template>
  <LandAtlas v-if="navigation.page === 'land'" :back="pageLink('map')" />
  <template v-else>
  <header class="site-header" :class="{ 'map-header': navigation.page === 'map' }">
    <div class="shell masthead">
      <a class="brand" :href="pageLink('map')" aria-label="耕地盐渍化图集，返回地图查询">
        <span class="brand-mark" aria-hidden="true"><i></i><i></i><i></i><i></i></span>
        <span>耕地盐渍化图集</span>
      </a>
      <nav aria-label="主导航">
        <a v-if="!publicAtlas" :href="pageLink('land')">土地图谱</a>
        <a v-if="publicAtlas" href="/">个人主页</a>
        <a v-if="navigation.page === 'manage'" :href="pageLink('map')">返回地图</a>
        <a v-if="!publicAtlas" :href="pageLink('manage')" :aria-current="navigation.page === 'manage' ? 'page' : undefined">数据管理</a>
      </nav>
    </div>
  </header>

  <main :class="navigation.page === 'map' ? 'map-workspace' : 'shell'">
    <h1 v-if="navigation.page === 'map'" class="visually-hidden">耕地土壤盐渍化时空变化可视化系统</h1>
    <div v-if="navigation.page === 'manage'" class="page-heading">
      <div>
        <p class="sample-label"><span aria-hidden="true"></span>山东全省 · 遥感反演</p>
        <h1>年度盐渍化记录</h1>
      </div>
      <p class="heading-note">历史范围 <strong>2015–2024</strong></p>
    </div>
    <MapQuery v-if="navigation.page === 'map'" :unit="navigation.unit" @manage="(unit, year) => openUnit('manage', unit, year)" :year="navigation.mapYear" @update:year="setYear('year', $event)" />
    <RecordManager v-else :unit="navigation.unit" @locate="openUnit('map', $event, navigation.managementYear)" :year="navigation.managementYear" @update:year="setYear('manageYear', $event)" />
    <component :is="navigation.page === 'map' ? 'details' : 'footer'" class="site-footer">
      <summary v-if="navigation.page === 'map'">数据来源</summary>
      <span>《软件开发与应用》课程项目</span>
      <span class="data-credits">
        区域底图 <a href="https://www.naturalearthdata.com/">Natural Earth 1:10m</a> ·
        真彩色底图 <a href="https://developers.google.com/earth-engine/datasets/catalog/LANDSAT_LC08_C02_T1_L2">USGS Landsat 8</a> ·
        盐渍化 <a href="https://doi.org/10.5281/zenodo.16430116">Wang 等 ECe 产品</a>
        <span aria-hidden="true">·</span>
        耕地 <a href="https://doi.org/10.5281/zenodo.7254221">ESA WorldCover 2021</a>
        <span aria-hidden="true">·</span>
        卫星观测 <a href="https://doi.org/10.5067/MODIS/MOD09A1.061">NASA Terra / MODIS</a>
        <span aria-hidden="true">·</span>
        省界和市界 <a href="https://doi.org/10.5281/zenodo.22179207">Cheng 等 CTAmap（2021 年初）</a>
      </span>
    </component>
  </main>
  </template>
</template>
