const $=s=>document.getElementById(s);
const Campus=(()=>{
 const el=$('map'),canvas=$('campus'),ctx=canvas.getContext('2d');
 let db,w,h,zoom=1,cx=0,cy=0,hits=[],label,focus=0,drag;
 const meters=p=>[(p.lon+75.19130)*85350,(39.95171-p.lat)*111195];
 const scale=()=>Math.max(.89,Math.min(w/325,h/285))*zoom;
 const xy=([x,y])=>[(x-cx)*scale()+w/2,(y-cy)*scale()+h*.45];
 function reset(){
   zoom=1;cx=0;cy=0;
   if(hits.length){const [x,y]=meters(hits[focus]);cx=x*.72;cy=y*.75+(w<550?18:0)}
   draw();
 }
 function dot(p,r,col){
   ctx.beginPath();ctx.arc(...xy(p),r,0,2*Math.PI);ctx.fillStyle=col;ctx.fill()
 }
 function draw(){
   if(!db||!w||!h)return;
   const s=scale();
   ctx.fillStyle='#e5eddd';ctx.fillRect(0,0,w,h);
   ctx.lineJoin='round';ctx.lineCap='round';
   function layer(name,fill,line,width=1,dy=0){
     ctx.save();ctx.translate(0,dy);
     ctx.fillStyle=fill||'transparent';ctx.strokeStyle=line||'transparent';ctx.lineWidth=width;
     for(const path of db[name]){
       ctx.beginPath();ctx.moveTo(...xy(path[0]));
       for(let i=1;i<path.length;i++)ctx.lineTo(...xy(path[i]));
       if(fill)ctx.fill(); if(line)ctx.stroke();
     }ctx.restore()
   }
   layer('park','#c7e3bd');layer('field','#b5dbbb');layer('water','#add8e5');layer('plaza','#f7f6ed');
   layer('street',null,'#d8d7cc',s*12+2);layer('small',null,'#fffefa',s*5);
   layer('foot',null,'#fafaf4',s*2.9);layer('street',null,'#fffefa',s*12);
   for(const t of db.tree){dot(t,Math.max(2,s*2.2),'#bedbb6');dot(t,s*1.35,'#b2d2aa')}
   layer('building','#c7c5bc','#c7c5bc',1,Math.min(s*2,6));layer('building','#e5dfd3','#ccc6bb',1);
   const boxes=[];
   function text(t,p,rot=0,road=false){
     const [x,y]=xy(p);if(x<5||x>w-5||y<8||y>h-6)return;
     ctx.save();ctx.font=(road?'650 ':'500 ')+Math.min(15,Math.max(12.5,11+s*.95))+'px -apple-system, sans-serif';
     const lines=t.split('|'),len=Math.max(...lines.map(l=>ctx.measureText(l).width)),bw=(Math.abs(Math.cos(rot))*len+Math.abs(Math.sin(rot))*18)/2+4,bh=(Math.abs(Math.sin(rot))*len+15*lines.length)/2+4;
     if(boxes.some(b=>Math.abs(b.x-x)<b.bw+bw&&Math.abs(b.y-y)<b.bh+bh)){ctx.restore();return}
     boxes.push({x,y,bw,bh});ctx.translate(x,y);ctx.rotate(rot);ctx.textAlign='center';ctx.textBaseline='middle';
     ctx.lineWidth=3.6;ctx.strokeStyle=road?'#fff':'#faf9f3cc';ctx.fillStyle=road?'#677779':'#526260';
     lines.forEach((line,i)=>{let yy=15*(i-(lines.length-1)/2);ctx.strokeText(line,0,yy);ctx.fillText(line,0,yy)});ctx.restore()
   }
   for(const [t,x,y,r] of [['Walnut St',-9,-115,.16],['S 34th St',-83,-25,-1.42],['S 33rd St',92,-23,-1.405],['Spruce St',-69,147,.16],['Smith Walk',18,24,.16],['Woodland Walk',-118,-94,-.48]])text(t,[x,y],r,true);
   const pretty={'Moore School Building':'Moore School','Department of Earth and Environmental Science':'Hayden Hall','Roy and Diana Vagelos Laboratories of the IAST':'Vagelos Labs','Chemistry Laboratories 1973 Wing':'Chemistry|Labs','David Rittenhouse Laboratories':'Rittenhouse|Laboratories','Krishna P. Singh Center for Nanotechnology':'Singh Center','Fisher Bennett Hall':'Fisher Bennett|Hall','Towne Building':'Towne Building','Graduate Research Wing':'Research Wing','H. A. Hare Building':'Hare Building'};
   for(const [k,name,a,b,c] of db.names)if(k==='building'&&name&&name!=='Morgan'&&(pretty[name]||name.length<22))text(pretty[name]||name,c);
   if(hits.length){
    const point=meters(hits[focus]),[x,y]=xy(point);
    if($('neighbors').checked)hits.forEach((v,i)=>{if(i!==focus){dot(meters(v),7,'#fff');dot(meters(v),5,'#188573')}});
    if(label&&$('truth').checked){const p=meters(label);ctx.save();ctx.setLineDash([5,5]);ctx.beginPath();ctx.moveTo(x,y);ctx.lineTo(...xy(p));ctx.strokeStyle='#a45526';ctx.lineWidth=2;ctx.stroke();ctx.restore();dot(p,9,'white');dot(p,6,'#d67037')}
    dot(point,22,'#00856826');dot(point,9,'#00775933');
    $('pin').style.left=x+'px';$('pin').style.top=(y+1)+'px';
   }
   $('pin').hidden=!hits.length;
   const size=s>3?10:25;
   ctx.fillStyle='#364f49';ctx.textAlign='right';ctx.font='600 12px system-ui';ctx.fillText(size+' m',w-20,h-39);ctx.fillRect(w-20-size*s,h-34,size*s,2)
 }
 function change(f){zoom=Math.min(4,Math.max(.78,zoom*f));draw()}
 function pan(dx,dy){cx=Math.min(200,Math.max(-200,cx-dx/scale()));cy=Math.min(185,Math.max(-185,cy-dy/scale()));draw()}
 $('in').onclick=()=>change(1.32);$('out').onclick=()=>change(1/1.32);$('home').onclick=reset;
 $('neighbors').onchange=$('truth').onchange=draw;
 el.onpointerdown=e=>{drag=e;el.setPointerCapture(e.pointerId)};
 el.onpointermove=e=>{if(drag&&drag.pointerId===e.pointerId){pan(e.clientX-drag.clientX,e.clientY-drag.clientY);drag=e}};
 el.onlostpointercapture=()=>drag=null;
 el.addEventListener('wheel',e=>{e.preventDefault();change(e.deltaY>0?.9:1.1)},{passive:false});
 el.onkeydown=e=>{const d={ArrowUp:[0,36],ArrowLeft:[36,0],ArrowRight:[-36,0],ArrowDown:[0,-36]}[e.key];if(d){e.preventDefault();pan(...d)}if(e.key==='+'||e.key==='-')change(e.key==='+'?1.3:1/1.3)};
 new ResizeObserver(()=>{w=el.clientWidth;h=el.clientHeight;const r=Math.min(devicePixelRatio,2);canvas.width=w*r;canvas.height=h*r;ctx.setTransform(r,0,0,r,0,0);draw()}).observe(el);
 fetch('campus.json').then(r=>r.json()).then(m=>{db=m;draw()}).catch(()=>$('status').textContent='Map unavailable. Reload to retry.');
 return {show(v,l,i=0){hits=v;label=l;focus=i;$('pinText').textContent=i?'Match '+(i+1):'Estimated location';reset()}}
})();
