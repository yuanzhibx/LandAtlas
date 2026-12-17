import test from 'node:test'
import assert from 'node:assert/strict'
import { analyze, classifyGrid, percent } from '../src/land/analysis.js'
import { paint, rgba } from '../src/land/colors.js'

const classes = [{code:0,name:'林地',values:[0]}, {code:101,name:'耕地',values:[11,12]}, {code:200,name:'建设用地',values:[20]}]
test('原始零值、多位编码、合并和缺测可区分',()=>{
  assert.deepEqual([...classifyGrid([0,11,12,20,NaN],classes)], [0,1,1,2,-1])
  assert.throws(()=>classifyGrid([8],classes),/未映射/)
})

test('变化面积、保持和缺测守恒，转移方向不混淆',()=>{
  const result=analyze([0,1,1,0,-1,-1],[1,1,0,-1,0,-1],null,classes)
  assert.equal(result.total,3)
  assert.equal(result.missing,2)
  assert.equal(result.changed,2)
  assert.equal(result.cells.get(1),1)
  assert.equal(result.cells.get(3),1)
  assert.equal(result.summary[1].keep,1)
  for(const field of ['loss','gain']) assert.equal(result.summary.reduce((s,c)=>s+c[field],0),2)
  assert.equal(percent(1,result.from[1]),'50.00%')
  assert.equal(percent(0,result.from[2]),'—')
})
test('三期保持、前期、后期、反复、持续变化及中间缺测',()=>{
  const b=[0,1,1,0,2,0]
  const r=analyze([0,0,0,0,0,0],b,[0,1,0,1,1,-1],classes)
  assert.deepEqual([...r.types],[0,1,2,3,4,-1])
  assert.deepEqual(r.modes,[1,1,1,1,1])
  const map=paint(r,b,'pattern',[{key:0,color:'#d7dfdb'}],0,3,-1)
  assert.notEqual(map[0],map[1])
  assert.equal(map[1],rgba('#d7dfdb'))
  assert.equal(map[5],0)
})
