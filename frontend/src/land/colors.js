// 将颜色转换为画布像元，区外透明、缺测和保持分别处理。
export function rgba(hex){
 const v=parseInt(hex.slice(1),16)
 return (0xff000000|((v&255)<<16)|(v&0xff00)|(v>>16))>>>0
}
export function paint(result,b,mode,items,focus,n,start){
 const output=new Uint32Array(b.length), keep=rgba('#d7dfdb'),other=rgba('#87989e')
 const colors=new Map(items.map(x=>[x.key,rgba(x.color)]))
 if(mode==='pattern'&&focus===0)colors.set(0,rgba('#386478'))
 const colorByPair=new Map()
 for(const [key] of result.cells){
   const i=Math.floor(key/n),j=key%n
   const id=mode==='gain'?j:mode==='loss'?i:key
   const color=focus!==null?(focus===id&&(mode==='transfer'||i!==j)?colors.get(id)??rgba('#126fb8'):keep)
    :i===j?keep:colors.get(id)??other
   colorByPair.set(key,color)
 }
 for(let k=0;k<b.length;k++){
   if(mode==='annual'||mode==='pattern'){
    const id=mode==='annual'?b[k]:result.types[k]
    if(id>=0)output[k]=(focus!==null&&id!==focus)||(mode==='pattern'&&start>=0&&Math.floor(result.keys[k]/n)!==start)?keep:colors.get(id)
   }else if(result.keys[k]>=0)output[k]=colorByPair.get(result.keys[k])
 }
 return output
}
