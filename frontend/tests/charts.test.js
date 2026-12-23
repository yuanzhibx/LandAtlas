import test from 'node:test'
import assert from 'node:assert/strict'
import {example} from '../src/land/example.js'
import {analyze} from '../src/land/analysis.js'
import {chartData,draw} from '../src/land/charts.js'
import {writeFileSync} from 'node:fs'
const ex=example()
function verify(classes,a,b,preview=false){
 const result=analyze(a,b,null,classes),data=chartData(result,classes,{})
 assert.equal(data.flows.reduce((v,x)=>v+x.v,0),result.changed)
 for(const k of ['a','b'])assert.equal(data.cats.reduce((v,x)=>v+x[k],0),result.total)
 for(const v of [-1,0,1,2,3]){
  const svg=draw(data,{area:.09,unit:'公顷',years:[2000,2025],region:ex.name,result},v)
  assert.doesNotMatch(svg,/NaN|undefined|Infinity/)
  assert.equal(svg.match(/data-panel=/g).length,v<0?4:1)
  if(preview&&v<0&&process.env.CHART_SAMPLE)writeFileSync(process.env.CHART_SAMPLE,svg)
 }
}
test('four charts with simulated project',()=>verify(ex.classes,ex.load(2000),ex.load(2025),true))
test('stable land and missing cells',()=>verify(ex.classes,[0,1,-1],[0,1,0]))
test('grouping preserves internal changes',()=>verify(Array.from({length:14},(_,i)=>({...ex.classes[0],name:'class'+i})),Array.from({length:14},(_,i)=>i),Array.from({length:14},(_,i)=>(i+1)%14)))
