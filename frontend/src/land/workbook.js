import {zipSync,strToU8} from 'fflate'

const xml = s => String(s).replace(/[\x00-\x08\x0b\x0c\x0e-\x1f]/g,'').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;')
const ns = 'http://schemas.openxmlformats.org'
const base = ns+'/spreadsheetml/2006/main'
const rel = ns+'/officeDocument/2006/relationships'
const relations = targets => '<Relationships xmlns="'+ns+'/package/2006/relationships">'+targets.map(([type,path],i)=>'<Relationship Id="rId'+(i+1)+'" Type="'+rel+'/'+type+'" Target="'+path+'"/>').join('')+'</Relationships>'
function column(n){
 let s=''
 for(n++;n;n=Math.floor((n-1)/26)) s=String.fromCharCode(65+(n-1)%26)+s
 return s
}
// Inline strings keep project and class names literal, including leading "=".
export function workbook(tables){
 const files={}
 const write=(path,body)=>files[path]=strToU8('<?xml version="1.0" encoding="UTF-8"?>'+body)
 const names=Object.keys(tables)
 const targets=names.map((_,i)=>['worksheet','worksheets/sheet'+(i+1)+'.xml'])
 write('_rels/.rels',relations([['officeDocument','xl/workbook.xml']]))
 write('xl/_rels/workbook.xml.rels',relations(targets))
 write('xl/workbook.xml','<workbook xmlns="'+base+'" xmlns:r="'+rel+'"><sheets>'+names.map((s,i)=>'<sheet name="'+xml(s)+'" sheetId="'+(i+1)+'" r:id="rId'+(i+1)+'"/>').join('')+'</sheets></workbook>')
 const override=(file,type)=>'<Override PartName="/xl/'+file+'" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.'+type+'+xml"/>'
 write('[Content_Types].xml','<Types xmlns="'+ns+'/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>'+override('workbook.xml','sheet.main')+targets.map(([type,file])=>override(file,type)).join('')+'</Types>')
 names.forEach((name,i)=>{
  const rows=tables[name]
  const cols=rows[0].map((_,j)=>{
   let width=16
   for(const row of rows) width=Math.max(width,String(row[j]).replace(/[^\x00-\x7f]/g,'xx').length+3)
   return '<col min="'+(j+1)+'" max="'+(j+1)+'" width="'+Math.min(72,width)+'" customWidth="1"/>'
  })
  const data=rows.map((row,k)=>'<row r="'+(k+1)+'">'+row.map((v,j)=>'<c r="'+column(j)+(k+1)+'" '+(typeof v==='number'?'t="n"><v>'+v+'</v>':'t="inlineStr"><is><t>'+xml(v)+'</t></is>')+'</c>').join('')+'</row>')
  write('xl/'+targets[i][1],'<worksheet xmlns="'+base+'"><sheetViews><sheetView workbookViewId="0"><pane xSplit="1" ySplit="1" topLeftCell="B2" activePane="bottomRight" state="frozen"/></sheetView></sheetViews><cols>'+cols.join('')+'</cols><sheetData>'+data.join('')+'</sheetData></worksheet>')
 })
 return zipSync(files)
}
