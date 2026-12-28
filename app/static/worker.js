importScripts('runtime/ort.wasm.min.js');
ort.env.wasm.numThreads=1;
ort.env.wasm.wasmPaths=new URL('runtime/',self.location.href).href;
let ready;
async function load(){
 const info=await (await fetch('runtime/model.json')).json();
 const data=await Promise.all([...info.parts,'gallery.bin'].map(async name=>{
   const response=await fetch('runtime/'+name);
   if(!response.ok)throw Error('Model download failed.');
   const bytes=await response.arrayBuffer();
   const hash=new Uint8Array(await crypto.subtle.digest('SHA-256',bytes));
   if([...hash].map(x=>x.toString(16).padStart(2,'0')).join('')!==info.sha256[name])throw Error('Model checksum mismatch.');
   return bytes;
 }));
 const gallery=new Float32Array(data.pop());
 const bytes=new Uint8Array(info.bytes);
 let pos=0;
 for(const part of data){bytes.set(new Uint8Array(part),pos);pos+=part.byteLength}
 const session=await ort.InferenceSession.create(bytes,{executionProviders:['wasm']});
 return {session,gallery};
}
onmessage=async({data:{id,rgb}})=>{
 try{
  if(!ready)ready=load();
  const {session,gallery}=await ready;
  const t=performance.now(),n=224*224,chw=new Uint8Array(n*3);
  for(let i=0;i<n;i++)for(let c=0;c<3;c++)chw[n*c+i]=rgb[3*i+c];
  const out=await session.run({pixels:new ort.Tensor('uint8',chw,[1,3,224,224])});
  const q=out.descriptor.data,rows=[];
  for(let j=0;j<gallery.length;j+=770){
    let s=0;
    for(let i=0;i<768;i++)s+=gallery[j+2+i]*q[i];
    if(!Number.isFinite(s))throw Error('Invalid embedding');
    rows.push({id:j/770,lat:gallery[j],lon:gallery[j+1],similarity:s})
  }
  rows.sort((a,b)=>b.similarity-a.similarity);
  postMessage({id,matches:rows.slice(0,5),elapsed_ms:performance.now()-t});
 }catch(e){ready=null;postMessage({id,error:String(e.message||e)})}
};
