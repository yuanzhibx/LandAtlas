<script setup>
import { ref, computed, shallowRef, watch, onUnmounted, nextTick } from 'vue'
import { demo,years } from './raster'
import { analyze, csv, number, percent, patterns } from './analysis'
import { paint } from './colors'
import MapSheet from './MapSheet.vue'
import ProjectInput from './ProjectInput.vue'
import AnalysisTable from './AnalysisTable.vue'
import './land.css'
defineProps(['back'])
const titleBefore=document.title
document.title='土地利用变化图谱 · V2.0 Alpha 1'
const project=shallowRef(null), frame=shallowRef(null), mode=ref('transfer'), focus=ref(null), start=ref(-1)
const first=ref(),last=ref(),middle=ref(),busy=ref(false),error=ref(''),table=ref(),input=ref(),map=ref()
const modes={annual:'地类现状',transfer:'转移图谱',gain:'涨势图谱',loss:'落势图谱',pattern:'三期模式'}
const labels={annual:'地类构成',transfer:'主要转移方向',gain:'新增地类',loss:'减少地类',pattern:'变化模式'}
const dates=computed(()=>project.value?.years||[])
const classes=computed(()=>project.value?.classes||[])
const area=computed(()=>frame.value?.grid.area)
const result=computed(()=>frame.value?.result)
const unit=v=>number(Number((v*area.value).toFixed(4)))
const inside=computed(()=>dates.value.filter(t=>t>first.value&&t<last.value))
const three=computed(()=>mode.value==='pattern')
const annual=computed(()=>mode.value==='annual')
const period=computed(()=>annual.value?String(last.value):[first.value,...(three.value?[middle.value]:[]),last.value].join(' — '))
const mapTitle=computed(()=>project.value.name+'  '+period.value+'  '+modes[mode.value]+(three.value&&start.value>=0?' · 初期'+classes.value[start.value].name:'')+(selected.value?' · '+selected.value.name:''))
let request=0
function openProject(value){
 request++
 frame.value=null; project.value=value
 mode.value='transfer';first.value=value.years[0];last.value=value.years.at(-1)
 middle.value=value.years[Math.floor((value.years.length-1)/2)]
 focus.value=null;start.value=-1;input.value?.close()
}
function setMode(k){
 if(k==='pattern'&&!inside.value.length){first.value=dates.value[0];last.value=dates.value.at(-1)}
 if(k!=='annual'&&first.value>=last.value){first.value=dates.value[0];last.value=dates.value.at(-1)}
 mode.value=k;focus.value=null
}
function setEnd(y){
 if(!annual.value&&y<=first.value)return
 if(three.value&&!dates.value.some(t=>t>first.value&&t<y))return
 last.value=y
}
watch([project,first,last,three,middle,annual],async()=>{
 const id=++request
 const p=project.value
 if(!p)return
 if(three.value&&!inside.value.includes(middle.value)){middle.value=inside.value[Math.floor((inside.value.length-1)/2)];return}
 busy.value=true;error.value='';focus.value=null
 try{
   const a=await p.load(annual.value?last.value:first.value)
   const b=await p.load(last.value)
   const m=three.value?await p.load(middle.value):null
   if(id!==request)return
   const result=analyze(a,b,m,p.classes)
   if(!result.total||m&&!result.modes.some(Boolean))throw Error('所选时期没有共同有效的像元，请更换年份。')
   frame.value={grid:p.grid,a,b,m,result}
 }catch(e){if(id===request){error.value=e.message;frame.value=null}}
 finally{if(id===request)busy.value=false}
})
if(years.length>1)openProject(demo())
else nextTick(()=>input.value.showModal())
onUnmounted(()=>{request++;document.title=titleBefore})
const rows=computed(()=>{
 const r=result.value
 if(!r)return []
 if(mode.value==='transfer')return r.sorted
 if(three.value){
  const counts=start.value<0?r.modes:r.modesByClass[start.value]
  return patterns.map(([name,color],key)=>({key,color,name,count:counts[key]}))
 }
 return r.summary.map(c=>({...c,count:annual.value?r.to[c.key]:c[mode.value]})).filter(c=>c.count).sort((a,b)=>b.count-a.count)
})
const selected=computed(()=>{
 if(focus.value===null)return null
 const item=rows.value.find(x=>x.key===focus.value)
 if(three.value&&focus.value===0)return {...item,color:'#386478'}
 if(!item&&mode.value==='transfer'){
  const i=Math.floor(focus.value/classes.value.length)
  return {key:focus.value,count:result.value.cells.get(focus.value),name:classes.value[i].name+' → 保持',color:'#126fb8'}
 }
 return item
})
const count=computed(()=>rows.value.reduce((sum,x)=>sum+x.count,0))
const denominator=computed(()=>three.value?result.value.modes.reduce((a,b)=>a+b,0):result.value.total)
const changed=computed(()=>three.value?count.value-rows.value[0].count:annual.value?count.value:result.value.changed)
const pixels=computed(()=>frame.value&&!busy.value?paint(result.value,frame.value.b,mode.value,rows.value,focus.value,classes.value.length,start.value):null)
const legend=computed(()=>{
 if(selected.value)return [selected.value,{color:'#d7dfdb',name:'其他有效像元'}]
 const list=mode.value==='transfer'?rows.value.slice(0,10):[...rows.value]
 if(mode.value==='transfer'&&rows.value.length>10)list.push({name:'其他转移',color:'#87989e'})
 if(!annual.value&&!three.value)list.push({name:'未变区域',color:'#d7dfdb'})
 if(three.value&&start.value>=0)list[0]={...list[0],name:'保持或未选中'}
 return list
})
function inspect(k){
 const {a,b,m}=frame.value
 if(a[k]<0||b[k]<0||m&&m[k]<0)return null
 return (annual.value?[b]:m?[a,m,b]:[a,b]).map(arr=>classes.value[arr[k]].name).join(' → ')
}
function toggle(key){focus.value=focus.value===key?null:key}
function pick(k){
 if(!inspect(k))return
 const {a,b,result}=frame.value
 if(three.value&&start.value>=0&&a[k]!==start.value)return
 if(!annual.value&&!three.value&&a[k]===b[k]&&mode.value!=='transfer'){focus.value=null;return}
 toggle(({annual:b[k],transfer:result.keys[k],gain:b[k],loss:a[k],pattern:result.types?.[k]})[mode.value])
}
function exportList(){
 const header=['研究区','时期','图层','类别或路径','像元数','面积(公顷)','占比','分母(公顷)']
 if(mode.value==='transfer')header.push('累计贡献率','初期编码','末期编码')
 else if(!three.value)header.push('地类编码')
 const list=rows.value.map(x=>[project.value.name,period.value,modes[mode.value]+(three.value&&start.value>=0?' · 初期'+classes.value[start.value].name:''),x.name,x.count,+(x.count*area.value).toFixed(6),percent(x.count,count.value),+(count.value*area.value).toFixed(6),...(x.cumulative?[percent(x.cumulative,count.value),classes.value[x.i].code,classes.value[x.j].code]:three.value?[]:[x.code])])
 csv([header,...list],period.value+modes[mode.value])
}
</script>
<template>
<div class="land">
<header class="land-top">
 <div class="land-brand"><svg viewBox="0 0 32 32" width="33" height="33" fill="none"><path d="M2 19l14 8 14-8v5l-14 8L2 24" fill="#8ad3c9"/><path d="M2 11l14 8 14-8v5l-14 8L2 16" fill="#41b6aa"/><path d="M2 8L16 0l14 8-14 8z" fill="#ffce82"/></svg>土地利用变化图谱 <small class="land-version">V2.0 Alpha 1</small></div>
 <div class="land-actions"><a :href="back" target="_blank" rel="noopener">盐渍化地图 ↗</a><button @click="input.showModal()">＋ 数据与分类</button>
 <button class="primary" :disabled="!pixels||legend.length>100" @click="map.save()"><svg viewBox="0 0 20 20" width="16" height="16" stroke="currentColor" fill="none" stroke-width="1.6"><path d="M10 2v11m-5-5 5 5 5-5M3 12v5h14v-5"/></svg>导出地图</button></div>
</header>
<div v-if="project" class="land-bar">
 <div class="dataset"><b>{{project.name}}</b><small>{{project.source}} · {{dates.length}} 期</small></div>
 <nav><button v-for="(name,k) in modes" :key="k" :disabled="k==='pattern'&&dates.length<3" :aria-pressed="mode===k" @click="setMode(k)">{{name}}</button></nav>
 <div class="dates">
 <template v-if="!annual"><select aria-label="起始年" v-model.number="first"><option v-for="t in dates.filter(t=>t<last&&(!three||t<dates[dates.indexOf(last)-1]))" :key="t">{{t}}</option></select> →
 <template v-if="three"><select aria-label="中间年" v-model.number="middle"><option v-for="t in inside" :key="t">{{t}}</option></select> →</template></template>
 <select aria-label="终止年" v-model.number="last"><option v-for="t in dates.filter(t=>annual||t>first&&(!three||t>dates[dates.indexOf(first)+1]))" :key="t">{{t}}</option></select>
 </div>
</div>
<div v-if="!project" class="blank">选择本地数据开始分析。<button @click="input.showModal()">导入数据</button></div>
<div v-else class="land-work">
 <section class="land-view">
 <MapSheet v-if="frame" ref="map" :grid="frame.grid" :pixels="pixels" :inspect="inspect" :title="mapTitle" :legend="legend" :source="project.source" @pick="pick"/>
 <div v-else></div>
 <div v-if="busy||error" class="shade" role="status">{{error||'正在配对各期像元…'}}</div>
 <div class="map-info" v-if="frame&&!busy"><span>{{frame.grid.dx}} m · EPSG:{{frame.grid.epsg}}</span><span>{{period}} 年</span></div>
 <div class="strip">
 <small>{{annual?'年份':'终期'}}</small><div class="ticks">
 <button v-for="(y,i) in dates" :key="y" :aria-label="y+'年'" :class="{current:y===last,begin:!annual&&y===first,between:!annual&&y>first&&y<last,mid:three&&y===middle}" :disabled="!annual&&(y<=first||three&&i<=dates.indexOf(first)+1)" @click="setEnd(y)">
 <i></i><span v-if="dates.length<=8||i%5===0||y===dates.at(-1)">{{y}}</span></button>
 </div>
 </div>
 </section>
 <aside v-if="frame&&!busy" class="land-side">
 <div class="totals">
 <div class="split"><h2>{{annual?'有效面积':three?'三期变化面积':mode==='gain'?'新增总面积':mode==='loss'?'减少总面积':'转移面积'}} <small>公顷</small></h2><button v-if="!three&&!annual" class="matrix-link" @click="table.open()">转移矩阵 ↗</button>
 <select v-if="three" v-model.number="start" aria-label="初期地类" @change="focus=null"><option :value="-1">全部初期地类</option><option v-for="(c,i) in classes" :value="i" :key="i">{{c.name}}</option></select></div>
 <div class="amount">{{unit(changed)}} <em v-if="!annual">{{percent(changed,three?count:denominator)}}</em></div>
 <div class="split meta"><span>{{three?'所选有效区':annual?'有效像元':'两期共同有效区'}} {{annual?number(count):unit(three?count:denominator)+' ha'}}</span><button @click="exportList">导出 CSV ↓</button></div>
 </div>
 <div class="rank-header"><div class="split"><h2>{{labels[mode]}}</h2><button v-if="focus!==null" @click="focus=null">清除筛选 ×</button><small v-else>点击定位</small></div>
 <div class="split" v-if="selected"><strong>{{selected.name}}</strong><strong>{{unit(selected.count)}} ha</strong></div>
 <div class="stack" v-if="count"><span v-for="row in rows" :key="row.key" :style="{width:row.count/count*100+'%',background:row.key===focus?selected.color:row.color}"></span></div>
 <div class="rank-row heads"><span>{{mode==='transfer'?'初期 → 末期':'类别'}}</span><span>面积 / ha</span><span>{{mode==='transfer'?'贡献率':'占比'}}</span></div></div>
 <div class="rank-list">
 <p v-if="!count">所选范围内没有符合条件的像元。</p>
 <button v-for="row in rows" class="rank-row" :key="row.key" :title="mode==='transfer'?classes[row.i].code+' → '+classes[row.j].code:three?row.name:'类别编码 '+row.code" :disabled="!row.count" :aria-pressed="row.key===focus" @click="toggle(row.key)">
 <span><i :style="{background:row.key===focus?selected.color:row.color}"></i>{{row.name}}</span><span>{{unit(row.count)}}</span><span>{{percent(row.count,count)}}</span></button>
 </div>
 <div class="info-note">
 <div v-if="!annual&&!three"><i style="background:#d7dfdb"></i>未变区域　{{unit(result.total-result.changed)}} ha</div>
 {{annual?'按该年有效面积计算。':three?'三期均有效才参与统计。各模式占所选初期类别有效面积的比例。':mode==='transfer'?'贡献率按全部变化面积计算。前十种转移分别着色，其余为灰蓝色。':'按全部变化面积计算。涨势按终点汇总，落势按起点汇总。'}}
 <span v-if="project.sample">数据为公开分类产品，未经本地独立验证。</span>
 </div>
 </aside>
</div>
<AnalysisTable v-if="frame" ref="table" :result="result" :area="area" :years="[first,last]" :classes="classes" @select="key=>{mode='transfer';focus=key}"/>
<dialog ref="input" class="land-dialog"><ProjectInput v-if="input" :project="project" @apply="openProject" @close="input.close()"/></dialog>
</div>
</template>
