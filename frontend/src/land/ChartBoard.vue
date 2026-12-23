<script setup>
import {ref, computed} from 'vue'
import {chartPNG} from './researchPack.js'
import {draw,chartData,titles} from './charts'
const p=defineProps(['result','classes','area','unit','years','region','styles'])
const dlg=ref(),visible=ref(false),view=ref(-1),hint=ref(''),error=ref('')
const svg=computed(()=>visible.value?draw(chartData(p.result,p.classes,p.styles),p,view.value):'')
function change(i){view.value=i;hint.value='';error.value=''}
function open(){change(-1);visible.value=true;dlg.value.showModal()}
defineExpose({open})
function save(blob,ext){
 const a=document.createElement('a')
 a.href=URL.createObjectURL(blob)
 a.download=[p.region,...p.years,titles[view.value]||'土地利用四图总览'].join('_')+'.'+ext
 a.click()
 setTimeout(()=>URL.revokeObjectURL(a.href),30000)
}
async function download(png){
 const blob=new Blob([svg.value],{type:'image/svg+xml;charset=utf-8'})
 if(!png)return save(blob,'svg')
 try{save(await chartPNG(svg.value),'png')}
 catch{error.value='PNG 生成失败，请尝试 SVG。'}
}
function zoom(e){
 const panel=e.target.closest('[data-panel]')
 if(panel)change(view.value<0?Number(panel.dataset.panel):-1)
}
</script>
<template>
<dialog ref="dlg" class="charts-board" aria-label="图表总览" @close="visible=false">
 <div class="bar">
  <button :aria-pressed="view===-1" @click="change(-1)">四图总览</button>
  <button v-for="(title,i) in titles" :key="title" :aria-pressed="view===i" @click="change(i)">{{title}}</button>
  <button style="margin-left:auto" @click="download(false)">导出 SVG</button>
  <button @click="download(true)">导出 PNG</button>
  <button @click="dlg.close()">关闭</button>
 </div>
 <div class="plot" :class="{single:view>=0}" @click="zoom" @mousemove="hint=$event.target.closest('[data-tip]')?.dataset.tip||''" @mouseleave="hint=''" v-html="svg"></div>
 <div class="note">{{error||hint||'悬停查看数值 · 点击图表切换单图与总览 · 导出当前视图'}}</div>
</dialog>
</template>
<style scoped>
.charts-board{border:0;border-radius:14px;padding:0;margin:auto;background:#edf3f5;color:#143847;width:min(1240px,97vw);max-width:97vw;max-height:96dvh}
.charts-board::backdrop{background:#082533b8}
.bar{display:flex;gap:5px;flex-wrap:wrap;padding:9px;background:#133747}
.bar button{border:0;border-radius:6px;background:#284d60;color:white;padding:7px 11px;font-size:14px;cursor:pointer}
.bar button[aria-pressed=true],.bar button:hover{background:#baf7e4;color:#143847}
.plot{overflow:auto}
.plot :deep(svg){display:block;width:100%;height:auto;max-height:calc(95dvh - 92px);min-width:880px;margin:auto}
.single :deep(svg){min-width:520px}
.plot :deep([data-panel]){cursor:zoom-in}
.single :deep([data-panel]){cursor:zoom-out}
.plot :deep([data-tip]:hover path){opacity:1;stroke:#123947;stroke-width:1px}
.note{text-align:center;font-size:14px;background:white;padding:9px}
</style>
