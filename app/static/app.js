let photo,previewURL,runId=0,worker,thumbnail=false;
const coords=m=>m.lat.toFixed(6)+', '+m.lon.toFixed(6);
function distance(a,b){return Math.hypot((a.lat-b.lat)*111195,(a.lon-b.lon)*85350)}
function mode(){
 const api=$('engine').value==='api';
 $('privacy').textContent=api?'Photos are sent to the local API for processing. No image history is kept.':'Your photo stays on this device. First live run downloads about 40 MB.';
}
$('engine').onchange=mode;
if(['127.0.0.1','localhost','[::1]'].includes(location.hostname)){
 fetch('/readyz').then(r=>r.json()).then(r=>{if(r.ready&&r.rows===1940){$('engine').add(new Option('Local API','api'));thumbnail=r.thumbnails}}).catch(()=>{})
}
function cancel(){
 runId++;if(worker?.busy){worker.terminate();worker=null}
 $('rerun').disabled=false;$('engine').disabled=false;
}
function clear(){
 cancel();photo=null;Campus.show([]);$('preview').hidden=$('badge').hidden=$('clear').hidden=$('detail').hidden=true;$('empty').hidden=false;
 $('preview').removeAttribute('src');if(previewURL)URL.revokeObjectURL(previewURL);
 $('status').textContent='Choose a campus photo to begin';$('file').value='';
 $('truth').checked=false;$('truth').parentElement.hidden=true;
 for(const b of $('examples').children)b.setAttribute('aria-pressed','false');
}
function pick(p){
 clear();photo=p;
 $('preview').src=p.path||(previewURL=URL.createObjectURL(p.file));
 $('preview').hidden=$('badge').hidden=$('clear').hidden=false;$('empty').hidden=true;$('badge').textContent=p.name;
 $('truth').parentElement.hidden=!p.actual;
 $('list').open=false;
 if(p.matches){show(p,'Saved example');$('examples').children[p.i].setAttribute('aria-pressed','true')}
}
function show(d,origin){
 const hits=d.matches;
 const actual=photo.actual?{lat:photo.actual[0],lon:photo.actual[1]}:null;
 $('hits').replaceChildren();
 function select(i){
   const m=hits[i];Campus.show(hits,actual,i);
   $('coords').textContent=coords(m);
   $('status').textContent=i?'ALTERNATIVE MATCH '+(i+1):'ESTIMATED COORDINATES';
   $('source').textContent=origin+(actual?' · '+distance(actual,m).toFixed(1)+' m from label':'');
   [...$('hits').children].forEach((b,j)=>b.classList.toggle('active',i===j))
 }
 hits.forEach((m,i)=>{
    const b=document.createElement('button');b.onclick=()=>select(i);
    if(thumbnail){const img=new Image();img.loading='lazy';img.alt='Training reference';img.src='/api/v1/reference/'+m.id;b.append(img)}
    for(const v of [i+1,coords(m),m.similarity.toFixed(3)]){const t=document.createElement('span');t.textContent=v;b.append(t)}
    $('hits').append(b)
 });
 $('detail').hidden=false;select(0)
}
function failed(msg){
 $('status').textContent=msg;
 $('detail').hidden=true;Campus.show([]);
 if(photo){const b=document.createElement('button');b.textContent='Retry';b.style.marginLeft='10px';b.onclick=run;$('status').append(b)}
}
async function run(){
 if(!photo)return;
 cancel();const id=runId;
 const api=$('engine').value==='api';
 $('engine').disabled=$('rerun').disabled=true;
 $('detail').hidden=true;Campus.show([]);$('status').textContent=api?'Processing on local API…':'Loading local model and finding matches…';
 try{
  const file=photo.file||await (await fetch(photo.path)).blob();
  if(id!==runId)return;
  let d;
  if(api){
   const r=await fetch('/api/v1/predict',{method:'POST',headers:{'Content-Type':file.type||'image/jpeg'},body:file,signal:AbortSignal.timeout(35000)});
   d=await r.json();if(!r.ok)throw Error(d.detail||'Could not process image.');
  }else{
   const rgb=await decode(file);if(id!==runId)return;
   if(!worker)worker=new Worker('worker.js');
   worker.busy=true;
   d=await new Promise((resolve,reject)=>{
    const timeout=setTimeout(()=>reject(Error('Model load timed out.')),90000);
    worker.onmessage=({data})=>{clearTimeout(timeout);if(data.error)reject(Error(data.error));else resolve(data)};
    worker.onerror=()=>{clearTimeout(timeout);reject(Error('Browser engine unavailable.'))};
    worker.postMessage({id,rgb},[rgb.buffer])
   });if(id===runId)worker.busy=false;
  }
  if(id===runId)show(d,(api?'API':'Browser')+' · '+Math.round(d.elapsed_ms)+' ms');
 }catch(e){if(id===runId){if(worker){worker.terminate();worker=null}failed('Cannot run inference. '+e.message.slice(0,100))}}
 finally{if(id===runId)$('engine').disabled=$('rerun').disabled=false}
}
function upload(f){
 if(!f)return;
 if(f.size>12*1024**2||!['image/png','image/jpeg','image/webp'].includes(f.type)){clear();failed('Use a JPEG, PNG or WebP file up to 12 MiB.');return}
 pick({name:f.name,file:f});run()
}
$('file').onchange=e=>upload(e.target.files[0]);
$('clear').onclick=clear;$('choose').onclick=()=>$('file').click();$('rerun').onclick=run;
$('photo').ondragover=e=>e.preventDefault();$('photo').ondrop=e=>{e.preventDefault();upload(e.dataTransfer.files[0])};
$('copy').onclick=async()=>{const b=$('copy'),old=b.innerHTML;b.disabled=true;try{await navigator.clipboard.writeText($('coords').textContent);b.textContent='Copied'}catch(e){b.textContent='Select text'}setTimeout(()=>{b.innerHTML=old;b.disabled=false},1300)};
function tab(study){$('tool').hidden=study;$('study').hidden=!study;$('locate').setAttribute('aria-pressed',!study);$('results').setAttribute('aria-pressed',study);scrollTo(0,0)}
$('results').onclick=()=>tab(true);$('locate').onclick=$('back').onclick=()=>tab(false);$('about').onclick=()=>$('info').showModal();$('close').onclick=()=>$('info').close();
for(const [m,v] of [['INT8 · 1-NN',39.34],['FP32 · 1-NN',39.50],['INT8 · 5-NN',42.38],['Trained MLP',47.00],['Median baseline',90.50]]){
 const row=document.createElement('div');row.innerHTML='<span>'+m+'</span><i style="width:'+v+'%"></i><b>'+v.toFixed(2)+' m</b>';$('bars').append(row)
}
clear();
fetch('examples.json').then(r=>r.json()).then(examples=>{
 examples.forEach((p,i)=>{p.i=i;const b=document.createElement('button'),img=new Image();img.src=p.path;img.alt=p.name;b.title=p.name;b.append(img);b.onclick=()=>pick(p);$('examples').append(b)});
 if(!photo)pick(examples[0])
}).catch(()=>failed('Examples unavailable. Choose a photo instead.'));
