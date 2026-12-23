import {Zip,ZipDeflate,ZipPassThrough,strToU8} from 'fflate'
import {paint} from './colors.js'
import {geoTiff,drawSheet,png} from './output.js'
import {chartData,draw,chartTitle} from './charts.js'
import {workbook} from './workbook.js'

const round=x=>+x.toFixed(8)
const ratio=(v,d)=>d?round(100*v/d):'—'
const csv=rows=>'\ufeff'+rows.map(row=>row.map(x=>{
 let s=String(x)
 if(typeof x==='string' && /^\s*[=+@-]/.test(s)) s="'"+s
 return '"'+s.replaceAll('"','""')+'"'
}).join(',')).join('\r\n')

export function makeTables(p){
 const {classes:c,result:r,years:[a,b],unit,area}=p
 const size=v=>round(v*area)
 const rows=fn=>c.map((x,i)=>fn(x,i,r.summary[i]))
 const matrix=fn=>[['初期 ↓ / 末期 →',...c.map(x=>x.name)],...rows((x,i)=>[x.name,...c.map((_,j)=>fn(r.cells.get(i*c.length+j)||0,i,j))])]
 const tables={
  研究说明:[['项目','内容'],['研究区',p.region],['来源',p.source||'未提供'],['年份',a+' — '+b],['面积单位',unit],['共同有效像元数',r.total],['共同有效面积',size(r.total)],['变化面积',size(r.changed)],['变化占比 (%)',ratio(r.changed,r.total)],['统计范围','两期共同有效像元，包含当前分区筛选，不受单项高亮影响'],['符号说明','— 表示分母为零或不适用']],
  地类面积:[['地类','编码',a+'年面积',a+'年占比 (%)',b+'年面积',b+'年占比 (%)'],...rows((x,i)=>[x.name,x.code,size(r.from[i]),ratio(r.from[i],r.total),size(r.to[i]),ratio(r.to[i],r.total)])],
  增减与动态度:[['地类','转入','转出','保持','净变化','保持率 (%)','单一年动态度 (%)'],...rows((x,i,t)=>[x.name,size(t.gain),size(t.loss),size(t.keep),size(t.delta),ratio(t.keep,r.from[i]),ratio(t.delta,r.from[i]*(b-a))])],
  转移方向排名:[['来源','去向','像元数','转移面积','贡献率 (%)','累计贡献率 (%)'],...r.sorted.map(t=>[c[t.i].name,c[t.j].name,t.count,size(t.count),ratio(t.count,r.changed),ratio(t.cumulative,r.changed)])],
  转移编码:[['栅格值','初期编码','末期编码','来源','去向','像元数','面积'],...[...r.cells].sort(([a],[b])=>a-b).map(([key,v])=>{
    const x=c[Math.floor(key/c.length)],y=c[key%c.length]
    return [key+1,x.code,y.code,x.name,y.name,v,size(v)]
  })]
 }
 // Avoid allocating dense matrices for very large class dictionaries.
 if(c.length<=256){
  tables.转移面积矩阵=matrix(size)
  tables.转移概率百分比=matrix((v,i)=>ratio(v,r.from[i]))
  tables.转入构成百分比=matrix((v,i,j)=>i===j?'—':ratio(v,r.summary[j].gain))
  tables.转出构成百分比=matrix((v,i,j)=>i===j?'—':ratio(v,r.summary[i].loss))
 }
 return tables
}

export async function chartPNG(svg){
 const img=new Image()
 img.src=URL.createObjectURL(new Blob([svg],{type:'image/svg+xml;charset=utf-8'}))
 try{
  await img.decode()
  const canvas=document.createElement('canvas')
  canvas.width=img.width*3;canvas.height=img.height*3
  canvas.getContext('2d').drawImage(img,0,0,canvas.width,canvas.height)
  return await png(canvas,300)
 }finally{URL.revokeObjectURL(img.src)}
}

export function mapLayers(p){
 const {classes:c,result:r,years,frame:{a,b},styles}=p
 const keep={name:'未变区域',color:'#d7dfdb'}
 const defs=[
  ['初期现状 '+years[0],'annual',a,r.from],
  ['末期现状 '+years[1],'annual',b,r.to],
  ['转移图谱','transfer',b],
  ['涨势图谱','gain',b,r.summary.map(x=>x.gain)],
  ['落势图谱','loss',a,r.summary.map(x=>x.loss)]
 ]
 return defs.map(([name,mode,arr,counts])=>{
  const items=counts?c.map((x,key)=>({...x,key})).filter(x=>counts[x.key]):r.sorted.map(t=>({...t,name:c[t.i].name+' → '+c[t.j].name,...styles['pair-'+t.key]}))
  const top=items.slice(0,24)
  const legend=[...top]
  if(items.length>24)legend.push({name:'其他类别或方向',color:'#87989e'})
  if(mode!=='annual')legend.push(keep)
  const colors=mode==='annual'?items.map((x,i)=>i<24?x:{...x,color:'#87989e'}):top
  return {name,legend,pixels:paint(r,arr,mode,colors,null,c.length,-1,true)}
 })
}
export async function researchPack(input,progress=()=>{},render=chartPNG){
 const {frame,styles,region,years,source,unit,area}=input
 const {grid,result:r,a,b}=frame
 const c=input.classes.map((x,i)=>({...x,...styles['class-'+i]}))
 const p={...input,result:r,classes:c}
 const parts=[]
 let failed,done=false,bytes=0
 const zip=new Zip((err,data,final)=>{
   if(err){failed=err;return}
   bytes+=data.length
   if(bytes>=3900000000)throw Error('超过 ZIP 容量，请缩小研究区。')
   parts.push(data)
   done=final
 })
 async function add(path,file){
  progress(path)
  await new Promise(resolve=>setTimeout(resolve,0))
  const raw=/\.(png|xlsx)$/.test(path)
  const entry=raw?new ZipPassThrough(path):new ZipDeflate(path,{level:1})
  zip.add(entry)
  if(file instanceof Blob){
   const chunk=4*1024*1024
   for(let i=0;i<file.size;i+=chunk){
    entry.push(new Uint8Array(await file.slice(i,i+chunk).arrayBuffer()),i+chunk>=file.size)
   }
  }else entry.push(typeof file==='string'?strToU8(file):file,true)
  if(failed)throw failed
 }
 const tables=makeTables(p)
 if(p.series){
   const {years: dates,counts,common}=p.series
   tables.面积时序=[['年份','地类','面积（'+unit+'）','各期共同有效像元数']]
   dates.forEach((year,k)=>c.forEach((item,i)=>{
     tables.面积时序.push([year,item.name,round(counts[k][i]*area),common])
   }))
 }
 await add('03 统计表/土地利用变化.xlsx',workbook(tables))
 for(const [name,rows] of Object.entries(tables))await add('03 统计表/'+name+'.csv',csv(rows))
 const data=chartData(r,c,styles)
 // 多期项目同时保存时序与排名两张单图，总览沿用用户选择。
 const views=[-1,0,1,2,3,4,5].map(i=>({i,trend:p.trend}))
 if(p.series) views.push({i:5,trend:!p.trend})
 for(const {i,trend} of views){
  const path='02 统计图/'+chartTitle(i,trend)
  const svg=draw(data,{...p,trend},i)
  await add(path+'.svg',svg)
  await add(path+'.png',await render(svg))
 }
 for(const layer of mapLayers(p)){
  const canvas=drawSheet({...layer,grid,title:region+' · '+(layer.name.includes('现状')?'':years.join('–')+' · ')+layer.name,source:source||'来源未提供'})
  await add('01 专题地图/'+layer.name+'.png',await png(canvas,300))
 }
 const wide=c.some(x=>x.code<=-2147483648||x.code>2147483647)
 for(const [name,at,isWide] of [
  [years[0]+'年地类',k=>c[a[k]].code,wide],
  [years[1]+'年地类',k=>c[b[k]].code,wide],
  ['转移编码',k=>r.keys[k]+1,false],
  ['变化分布',k=>Number(a[k]!==b[k]),false]
 ]){
  progress('生成栅格 · '+name)
  await add('04 空间数据/'+name+'.tif',geoTiff(grid,k=>r.keys[k]<0?null:at(k),isWide?NaN:undefined,isWide))
 }
 await add('05 说明/分析参数.json',JSON.stringify({region,years,source,unit,areaPerPixel:area,version:input.version,exportedAt:new Date().toISOString(),grid:{w:grid.w,h:grid.h,x:grid.x,y:grid.y,dx:grid.dx,dy:grid.dy,epsg:grid.epsg,projection:grid.projection},classes:c.map(({code,name,color})=>({code,name,color})),valid:r.total,changed:r.changed},null,2))
 await add('阅读说明.txt',[region+' · '+years.join('–')+' · '+unit,source||'来源未提供',
 '两期统计使用当前分区内首末两期共同有效像元，不限于高亮项或当前视野。初末期现状也按此范围计算。',
 p.series?'时序图和面积时序表仅统计所选区间各期均有效的像元，按实际观测年份绘制。':input.trendIssue?'未生成面积时序。'+input.trendIssue:'',
 '桑基图、弦图、热力图及贡献率只统计变化。结构图和面积矩阵包含保持。面积矩阵行为初期、列为末期。',
 '单一年动态度 = 净变化面积 ÷ 初期面积 ÷ 间隔年数 × 100%。转移概率按初期面积计算，转入与转出构成排除保持。',
 '变化分布中 1 表示变化，0 表示保持。区外与缺失值为 NoData。配对编码详见转移编码表。',
 '专题图最多单列 24 项，其余合并为灰色。前五图超过 10 个有效地类时合并小类，时序与排名按原始地类统计，表格保留原始类别。',
 c.length>256?'地类超过 256，使用转移编码长表代替稠密矩阵。':'',
 '结果描述分类图之间的差异，未独立验证真实地类变化。'].join('\r\n'))
 zip.end()
 if(failed||!done)throw failed||Error('压缩未完成')
 return new Blob(parts,{type:'application/zip'})
}
