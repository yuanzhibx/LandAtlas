import {test} from 'node:test'
import assert from 'node:assert/strict'
import {unzipSync,strFromU8} from 'fflate'
import {analyze} from '../src/land/analysis.js'
import {makeTables,mapLayers} from '../src/land/researchPack.js'
import {workbook} from '../src/land/workbook.js'
const classes=[{name:'田 & 林',code:12,color:'#229966'},{name:'=test',code:27,color:'#996633'}]
const a=[0,0,1,1,0], b=[1,0,1,-1,1]
const result=analyze(a,b,null,classes,[1,1,1,1,2],1)
const p={result,classes,frame:{a,b},area:0.09,unit:'公顷',years:[2000,2025],styles:{},region:'单元测试'}
test('zonal area, matrix direction and annual rates use common valid pixels',()=>{
 const tables=makeTables(p)
 assert.deepEqual(tables.转移面积矩阵[1].slice(1),[.09,.09])
 assert.deepEqual(tables.转移面积矩阵[2].slice(1),[0,.09])
 assert.equal(tables.增减与动态度[1].at(-1),-2)
 assert.equal(tables.转移方向排名[1].at(-1),100)
 assert.equal(tables.转出构成百分比[2][1],'—')
})
test('all five maps exclude both missing pixels and other zones',()=>{
 const maps=mapLayers(p)
 assert.equal(maps.length,5)
 for(const m of maps){
  assert.equal(m.pixels.colorAt(3),0)
  assert.equal(m.pixels.colorAt(4),0)
  assert.ok(m.pixels.colorAt(0))
 }
 assert.notEqual(maps[0].pixels.colorAt(0),maps[1].pixels.colorAt(0))
})
test('workbook has nine sheets, escapes names and writes literal text',()=>{
 const files=unzipSync(workbook(makeTables(p)))
 assert.equal(Object.keys(files).filter(x=>x.startsWith('xl/worksheets/')).length,9)
 const xml=strFromU8(files['xl/worksheets/sheet2.xml'])
 assert.ok(xml.includes('&amp;')&&xml.includes('<t>=test</t>')&&!xml.includes('<f>'))
})
