// Aggregate small classes only for display. Keep internal changes distinct from persistence.
export function chartData(r, classes, styles) {
  const n=classes.length
  let ids=classes.map((_,i)=>i).filter(i=>r.from[i]+r.to[i])
  const grouped=ids.length>10
  if(grouped) ids=ids.sort((a,b)=>r.from[b]+r.to[b]-r.from[a]-r.to[a]).slice(0,9).sort((a,b)=>a-b)
  const cats=ids.map(i=>({...classes[i],...styles['class-'+i],a:0,b:0}))
  if(grouped) cats.push({name:'其他地类',color:'#84949c',a:0,b:0})
  const index=new Map(ids.map((id,i)=>[id,i]))
  const links=new Map()
  for(const [key,v] of r.cells){
    const a=Math.floor(key/n),b=key%n,i=index.get(a)??9,j=index.get(b)??9
    cats[i].a+=v; cats[j].b+=v
    if(a===b) continue
    const k=i*10+j
    links.set(k,(links.get(k)||0)+v)
  }
  return {cats,grouped,flows:[...links].sort(([a],[b])=>a-b).map(([k,v])=>({i:Math.floor(k/10),j:k%10,v}))}
}
const esc=s=>String(s).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;')
const txt=(x,y,s,size=13,anchor='start',color='#25465a',weight=400)=>
  `<text x="${x}" y="${y}" text-anchor="${anchor}" font-size="${size}" fill="${color}" font-weight="${weight}">${esc(s)}</text>`
const rect=(x,y,w,h,c)=>`<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="${esc(c)}"/>`
const tip=(name,body)=>`<g data-tip="${esc(name)}">${body}</g>`
const path=(d,color,o=1)=>`<path d="${d}" fill="${esc(color)}" opacity="${o}"/>`
const point=(a,r=98)=>[300+r*Math.cos(a),178+r*Math.sin(a)]
const arc=(a,b,r)=>`A${r},${r} 0 ${b-a>Math.PI?1:0} 1 ${point(b,r)}`
export const titles=['转移桑基图','转移矩阵热力图','地类转移弦图','土地利用结构']
export function draw(data,p,view){
  const {cats:c,flows:f,grouped}=data,n=c.length,{area,unit,years,result:r}=p
  const fmt=v=>(v*area).toLocaleString('zh-CN',{maximumFractionDigits:5})
  const pct=v=>(100*v/r.total).toFixed(2)+'%'
  const name=i=>c[i].name.length>8?c[i].name.slice(0,7)+'…':c[i].name
  const desc=({i,j,v})=>c[i].name+' → '+c[j].name+' · '+fmt(v)+' '+unit
  const out=c.map(()=>0),inc=out.slice()
  for(const {i,j,v} of f){out[i]+=v;inc[j]+=v}
  function sankey(){
    let s='',nodes=''
    const scale=(231-7*(Math.max(out.filter(Boolean).length,inc.filter(Boolean).length)-1))/r.changed
    const offsets=[out,inc].map((arr,k)=>{
      let y=80
      const x=k?466:124
      s+=txt(x+5,65,years[k]+' 年',13,'middle')
      return arr.map((v,i)=>{
        if(!v)return 0
        const start=y,h=v*scale
        nodes+=tip(c[i].name+' · '+fmt(v)+' '+unit,rect(x,y,10,Math.max(.6,h),c[i].color))
        y+=h+7
        return start
      })
    })
    for(const k of [0,1]){
      const arr=k?inc:out
      const labels=arr.flatMap((v,i)=>v?[{i,y:offsets[k][i]+v*scale/2}]:[])
      let end=64
      for(const l of labels) end=l.pos=Math.max(end+19,l.y)
      end=329
      for(const l of labels.reverse()){
        end=Math.min(end-19,l.pos)
        nodes+=`<path d="M${k?476:124} ${l.y} L${k?486:114} ${end}" stroke="#96aab3"/>`+txt(k?490:110,end+4,name(l.i),12,k?'start':'end')
      }
    }
    for(const link of f){
      const {i,j,v}=link,a=offsets[0][i],b=offsets[1][j],h=v*scale
      s+=tip(desc(link),path(`M134 ${a} C300 ${a} 300 ${b} 466 ${b} v${h} C300 ${b+h} 300 ${a+h} 134 ${a+h}Z`,c[i].color,.64))
      offsets[0][i]+=h; offsets[1][j]+=h
    }
    return s+nodes
  }
  function chord(){
    const active=c.map((_,i)=>i).filter(i=>inc[i]+out[i])
    const step=(2*Math.PI-.055*active.length)/(2*r.changed)
    let a=-Math.PI/2,s='',labels=''
    const starts=[],ends=[]
    for(const i of active){
      const b=a+(out[i]+inc[i])*step,m=(a+b)/2
      starts[i]=a;ends[i]=a+out[i]*step
      s+=path(`M${point(a,108)}${arc(a,b,108)}L${point(b,100)}A100,100 0 ${b-a>Math.PI?1:0} 0 ${point(a,100)}Z`,c[i].color)
      const [x,y]=point(m,active.indexOf(i)%2?130:115)
      labels+=txt(x,y+4,i+1,13,'middle','#183646',600)
      a=b+.055
    }
    for(const link of f){
      const {i,j,v}=link,a=starts[i],b=ends[j],w=v*step
      s+=tip(desc(link),path(`M${point(a)}${arc(a,a+w,98)} Q300 178 ${point(b,89)} L${point(b+w/2)} L${point(b+w,89)} Q300 178 ${point(a)}Z`,c[i].color,.65))
      starts[i]+=w;ends[j]+=w
    }
    return s+labels+txt(300,329,'弦色表示来源，尖端指向去向 · 数字对应下方图例',12,'middle')
  }
  function heat(){
    const w=Math.min(68,436/n),h=Math.min(40,206/n),x=340-w*n/2,y=185-h*n/2
    let s=txt(300,48,'行 · '+years[0]+' 年来源      列 · '+years[1]+' 年去向',13,'middle')
    const max=Math.max(...f.map(l=>l.v),1)
    for(let i=0;i<n;i++){
      s+=txt(x-9,y+(i+.5)*h+4,(i+1)+' '+name(i),12,'end')+txt(x+(i+.5)*w,y-5,i+1,12,'middle')
      for(let j=0;j<n;j++){
        const link=f.find(l=>l.i===i&&l.j===j),v=link?.v||0,t=Math.sqrt(v/max)
        const color=v?`rgb(${Math.round(216-t*209)},${Math.round(241-t*133)},${Math.round(239-t*134)})`:'#f0f4f6'
        const value=Number((v*area).toPrecision(w<55?3:4))
        const label=!v?'–':value>=10000?(value/10000).toFixed(1)+'万':value<.01?'<0.01':String(value)
        const cell=rect(x+j*w,y+i*h,w-2,h-2,color)+txt(x+(j+.5)*w,y+(i+.5)*h+3,label,w<55?10:12,'middle',t>.62?'white':'#244658')
        s+=link?tip(desc(link),cell):cell
      }
    }
    return s+txt(300,326,'转移面积（'+unit+'） · 颜色越深，面积越大 · – 表示无转移',12,'middle')
  }
  function bars(){
    let s=''
    for(const t of [0,25,50,75,100]){
      const x=84+t*4.84
      s+=rect(x,88,1,187,'#dae5e9')+txt(x,298,t+'%',12,'middle')
    }
    years.forEach((year,k)=>{
      let x=84,y=103+k*94
      s+=txt(70,y+31,year,15,'end')
      c.forEach((item,i)=>{
        const v=k?item.b:item.a,w=v*484/r.total
        if(!v)return
        s+=tip(year+' · '+item.name+' · '+fmt(v)+' '+unit+' · '+pct(v),rect(x,y,w,54,item.color)+(w>52?rect(x+w/2-24,y+16,48,22,'#ffffffed')+txt(x+w/2,y+31,(100*v/r.total).toFixed(1)+'%',12,'middle'):''))
        x+=w
      })
    })
    return s+txt(300,327,'各地类占两期共同有效面积的比例（含保持）',12,'middle')
  }
  const all=view<0,W=all?1240:632,cols=all?(n<=6?6:5):3,foot=all?788:434,H=foot+Math.ceil(n/cols)*25+22+(grouped?24:0)
  let s=rect(0,0,W,H,'#edf3f5')+txt(18,30,String(p.region).slice(0,22)+'   /   '+years.join(' – '),18,'start','#133747',650)
  s+=txt(18,55,`共同有效面积  ${fmt(r.total)} ${unit}     转移面积  ${fmt(r.changed)} ${unit}    （${pct(r.changed)}）`,13)
  const render=[sankey,heat,chord,bars]
  for(const i of all?[0,1,2,3]:[view]){
    const x=16+(all?i%2*608:0),y=73+(all?Math.floor(i/2)*353:0)
    const body=!r.changed&&i!==3?txt(300,175,'两期未发生地类转移',16,'middle'):render[i]()
    s+=`<g data-panel="${i}" transform="translate(${x} ${y})">`+rect(0,0,600,344,'white')+txt(18,31,'('+('abcd'[i])+')  '+titles[i],18,'start','#11394a',650)+txt(580,30,i===3?'含保持':'仅变化',12,'end','#52727a')+body+'</g>'
  }
  c.forEach((item,i)=>{
    const x=19+i%cols*((W-28)/cols),y=foot+25*Math.floor(i/cols)
    s+=tip(item.name,rect(x,y,13,13,item.color)+txt(x+20,y+12,(i+1)+'  '+name(i),13))
  })
  if(grouped)s+=txt(18,H-13,'按两期面积之和保留前九类，其余合并。其他地类内部的跨类转移仍计入变化。',12)
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" font-family="Arial, PingFang SC, Microsoft YaHei, sans-serif">${s}</svg>`
}
