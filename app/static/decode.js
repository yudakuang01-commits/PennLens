/* CPU inference shared by the offline page and the Node parity runner. */
const PennLens = (() => {
  'use strict';
  const size = 224, unit = 2 ** 22;
  function shape(w, h) {
    if (!(w > 0 && h > 0) || w * h > 24000000 || Math.max(w, h) > 12000)
      throw Error("Image exceeds 24 MP / 12000 px or has invalid dimensions.");
  }
  // Half-pixel centers, antialiased triangle filter, 22-bit weights, round each pass.
  function axis(length) {
    const scale = length / size, width = Math.max(1, scale);
    return Array.from({length: size}, (_, j) => {
      const center = (j + 0.5) * scale;
      const left = Math.max(0, Math.floor(center - width + .5));
      const right = Math.min(length, Math.floor(center + width + .5));
      const raw = [];
      let sum = 0;
      for (let i = left; i < right; i++) {
        const v = Math.max(0, 1 - Math.abs((i + .5 - center) / width));
        raw.push(v);
        sum += v;
      }
      return [left, raw.map(v => Math.round(unit * v / sum))];
    });
  }
  function resize(rgb, w, h) {
    shape(w, h);
    if (rgb.length !== 3*w*h) throw Error("Bad RGB buffer");
    const mid = new Uint8ClampedArray(size*h*3);
    const result = new Uint8ClampedArray(size*size*3);
    const col = axis(w), row = axis(h);
    for (let y=0; y<h; y++) for (let x=0; x<size; x++) {
      const [left, weights] = col[x];
      for (let c=0; c<3; c++) {
        let sum = unit/2;
        for (let k=0; k<weights.length; k++) sum += rgb[(y*w+left+k)*3+c] * weights[k];
        mid[(y*size+x)*3+c] = Math.floor(sum/unit);
      }
    }
    for (let y=0; y<size; y++) {
      const [top, weights] = row[y];
      for (let x=0; x<size*3; x++) {
        let sum = unit/2;
        for (let k=0; k<weights.length; k++) sum += mid[(top+k)*size*3+x]*weights[k];
        result[y*size*3+x] = Math.floor(sum/unit);
      }
    }
    return result;
  }
  const bytes = s => Uint8Array.from(atob(s), ch => ch.charCodeAt(0));
  function create(weights) {
    const f = key => new Float32Array(bytes(weights[key]).buffer);
    function layer(id, n, channels, depth) {
      const bias = f('features.'+id+'.bias'), kernel = f('features.'+id+'.weight');
      const m = n/2;
      return a => {
        const out = new Float32Array(depth*m*m);
        for (let d=0; d<depth; d++) for (let y=0; y<m; y++) for (let x=0; x<m; x++) {
          let value = bias[d];
          for (let c=0; c<channels; c++) for (let dy=0; dy<3; dy++) for (let dx=0; dx<3; dx++) {
            const r = 2*y+dy-1, t = 2*x+dx-1;
            if (r>=0 && t>=0 && r<n && t<n)
              value += a[(c*n+r)*n+t] * kernel[((d*channels+c)*3+dy)*3+dx];
          }
          out[(d*m+y)*m+x] = Math.max(0, value);
        }
        return out;
      };
    }
    const layers = [layer(0,56,3,12), layer(2,28,12,24), layer(4,14,24,32)];
    const head = f('head.weight'), bias = f('head.bias');
    return rgb => {
      if (rgb.length !== 224*224*3) throw Error("Expected 224 x 224 RGB");
      const input = new Float32Array(3*56*56);
      for (let c=0; c<3; c++) for (let y=0; y<56; y++) for (let x=0; x<56; x++) {
        let sum = 0;
        for (let i=0; i<4; i++) for (let j=0; j<4; j++)
          sum += rgb[((4*y+i)*224+4*x+j)*3+c];
        input[(c*56+y)*56+x] = Math.fround(sum/2040)-1;
      }
      const h = layers.reduce((a, fn) => fn(a), input);
      const result = [0,1].map(i => {
        let z = bias[i];
        for (let j=0; j<h.length; j++) z += head[i*h.length+j]*h[j];
        return weights.origin[i]+weights.scale[i]*z;
      });
      if (!result.every(Number.isFinite)) throw Error("Invalid model output");
      return result;
    };
  }
  return {create, resize, shape, bytes};
})();
if (typeof module !== 'undefined') module.exports = PennLens;


// Inspect file signatures before decoding, and reject multi-frame files.
async function decode(file) {
  if (file.size > 12*1024*1024) throw Error("File exceeds 12 MiB.");
  const v = new DataView(await file.arrayBuffer());
  const tag = i => String.fromCharCode(...new Uint8Array(v.buffer,i,4));
  const multi = () => { throw Error("Animated inputs are unsupported."); };
  if (v.byteLength < 12) throw Error("Empty or truncated file.");
  if (v.getUint32(0) === 0x89504e47 && v.getUint32(4) === 0x0d0a1a0a) {
    PennLens.shape(v.getUint32(16),v.getUint32(20));
    if (v.getUint8(24)>8) throw Error("Use 8-bit PNG.");
    for(let p=8; p+8<=v.byteLength; p+=v.getUint32(p)+12)
      if(tag(p+4)==='acTL') multi();
  } else if (tag(0)==="RIFF" && tag(8)==="WEBP") {
    if (v.byteLength>20 && tag(12)==="VP8X" && (v.getUint8(20)&2)) multi();
  } else if (v.getUint16(0)===0xffd8) {
    let p=2,checked=false;
    while(p+4<v.byteLength && v.getUint8(p)===255) {
      while(p<v.byteLength && v.getUint8(p)===255) p++;
      const marker=v.getUint8(p++);
      if(marker===218 || marker===217) break;
      if([192,193,194,195].includes(marker)) {
        PennLens.shape(v.getUint16(p+5),v.getUint16(p+3));
        if(v.getUint8(p+7)===4) throw Error("Export CMYK as sRGB first.");
        checked=true;break;
      }
      const length=v.getUint16(p);
      if(length<2) throw Error("Invalid JPEG.");
      p+=length;
    }
    if(!checked) throw Error("Invalid or unsupported JPEG frame.");
    return decodeJPEG(v.buffer);
  } else throw Error("Use a static JPEG, PNG or WebP image.");
  const bitmap = await createImageBitmap(file,{imageOrientation:"from-image",colorSpaceConversion:"none"});
  try {
    const {width:w,height:h} = bitmap;
    PennLens.shape(w,h);
    const canvas=document.createElement("canvas");
    canvas.width=w; canvas.height=h;
    const ctx=canvas.getContext("2d",{willReadFrequently:true});
    ctx.fillStyle="white";ctx.fillRect(0,0,w,h);ctx.drawImage(bitmap,0,0);
    const pixels=ctx.getImageData(0,0,w,h).data;
    const rgb=new Uint8Array(w*h*3);
    for(let i=0,j=0; i<pixels.length; i+=4) {
      rgb[j++]=pixels[i];rgb[j++]=pixels[i+1];rgb[j++]=pixels[i+2];
    }
    return PennLens.resize(rgb,w,h);
  } finally {bitmap.close();}
}


// Each JPEG uses a fresh worker. Discard the decoder heap when the task finishes.
function decodeJPEG(buffer) {
  return new Promise((resolve,reject)=>{
    const url="jpeg.js";
    let worker,timer;
    function finish(err,result){
      clearTimeout(timer);
      if(worker)worker.terminate();
      
      if(err)reject(Error(err));else resolve(result);
    }
    try {
      worker=new Worker(url);
      timer=setTimeout(()=>finish("JPEG decoding timed out."),30000);
      worker.onmessage=({data})=>finish(data.error,data.result);
      worker.onerror=()=>finish("JPEG worker could not start.");
      worker.postMessage(buffer,[buffer]);
    } catch(e){finish(e.message)}
  });
}
