const trigger = document.querySelector('.figure');
const explorer = document.querySelector('dialog');
const reduced = matchMedia('(prefers-reduced-motion: reduce)');
let zoomTarget = 1;
let cx = -.8, cy = .156, tx = cx, ty = cy, zoom = 1, frame, last = 0;
const palette = [[16,14,24],[22,17,40],[52,32,100],[109,62,194],
  [179,124,255],[239,212,255],[156,125,255],[93,57,193],[43,26,85]];
const colors = new Uint32Array(4096);
for (let i = 0; i < colors.length; i++) {
  const t = Math.max(0, Math.log2(1 + Math.max(0,i/32-3)*.25)*1.6);
  const k = Math.min(7,Math.floor(t));
  const rgb = palette[k].map((v,j)=>Math.round(v+(palette[k+1][j]-v)*Math.min(1,t-k)));
  colors[i] = 0xff000000 | rgb[2]<<16 | rgb[1]<<8 | rgb[0];
}

// Use the same escape-time palette for GPU and software rendering.
const renderers = new WeakMap();
let centerX=0, centerY=0, drag;
function gpuRenderer(canvas) {
  const gl=canvas.getContext('webgl2',{alpha:false,antialias:false,depth:false});
  if (!gl) return null;
  function shader(type,source) {
    const s=gl.createShader(type);
    gl.shaderSource(s,'#version 300 es\n'+source);
    gl.compileShader(s);
    if (!gl.getShaderParameter(s,gl.COMPILE_STATUS)) throw Error(gl.getShaderInfoLog(s));
    return s;
  }
  const program=gl.createProgram();
  gl.attachShader(program,shader(gl.VERTEX_SHADER,`
    void main(){
      vec2 p=vec2(gl_VertexID==1 ? 3. : -1., gl_VertexID==2 ? 3. : -1.);
      gl_Position=vec4(p,0.,1.);
    }`));
  gl.attachShader(program,shader(gl.FRAGMENT_SHADER,`
    precision highp float;
    precision highp int;
    uniform vec2 size,center,c;
    uniform float stepSize;
    uniform int limit;
    uniform bool refine;
    uniform highp sampler2D ramp;
    out vec4 color;
    vec3 julia(vec2 z){
      int n=0;
      while(n<limit && dot(z,z)<64.){
        z=vec2(z.x*z.x-z.y*z.y,2.*z.x*z.y)+c;
        n++;
      }
      if(n==limit) return vec3(16.,14.,24.)/255.;
      float value=float(n)+1.-log2(.5*log(dot(z,z)));
      int i=int(clamp(value*32.,0.,4095.));
      return texelFetch(ramp,ivec2(i%256,i/256),0).rgb;
    }
    void main(){
      vec2 z=center+(gl_FragCoord.xy-size*.5)*stepSize;
      vec2 d=vec2(.25,-.25)*stepSize;
      vec3 rgb=refine ? .25*(julia(z+d)+julia(z-d)+julia(z+d.xx)+julia(z-d.xx)) : julia(z);
      color=vec4(rgb,1.);
    }`));
  gl.linkProgram(program);
  if(!gl.getProgramParameter(program,gl.LINK_STATUS)) throw Error(gl.getProgramInfoLog(program));
  gl.useProgram(program);
  gl.bindTexture(gl.TEXTURE_2D,gl.createTexture());
  gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.NEAREST);
  gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MAG_FILTER,gl.NEAREST);
  gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,256,16,0,gl.RGBA,gl.UNSIGNED_BYTE,new Uint8Array(colors.buffer));
  const loc=Object.fromEntries(['size','center','c','stepSize','limit','refine'].map(k=>[k,gl.getUniformLocation(program,k)]));
  return (w,h,step,limit,moving)=>{
    gl.viewport(0,0,w,h);
    gl.uniform2f(loc.size,w,h);
    gl.uniform2f(loc.center,centerX,centerY);
    gl.uniform2f(loc.c,cx,cy);
    gl.uniform1f(loc.stepSize,step);
    gl.uniform1i(loc.limit,limit);
    gl.uniform1i(loc.refine,!moving && w*h<=2400000);
    gl.drawArrays(gl.TRIANGLES,0,3);
  };
}

// Keep slower devices responsive, even when hardware acceleration is disabled.
let revision=0, motionBudget=3600000;
function software(canvas,w,h,step,limit,moving) {
  const ctx=canvas.getContext('2d');
  const image=ctx.createImageData(w,h);
  const pixels=new Uint32Array(image.data.buffer);
  const id=revision;
  let row=0;
  function batch(){
    if(id!==revision) return;
    const start=performance.now();
    while(row<h){
      for(let col=0;col<w;col++){
        let x=centerX+(col-(w-1)/2)*step,y=centerY+((h-1)/2-row)*step;
        let a=x*x,b=y*y,n=0;
        while(n<limit && a+b<64){
          y=2*x*y+cy;
          x=a-b+cx;
          a=x*x; b=y*y; n++;
        }
        const value=n+1-Math.log2(.5*Math.log(a+b));
        pixels[row*w+col]=n===limit ? 0xff180e10 : colors[Math.max(0,Math.min(4095,Math.floor(value*32)))];
      }
      row++;
      if(!moving && performance.now()-start>12) return setTimeout(batch,0);
    }
    canvas.width=w;canvas.height=h;
    ctx.putImageData(image,0,0);
  }
  batch();
}
function render(moving){
  revision++;
  let canvas=(explorer.open?explorer:trigger).querySelector('canvas');
  if(!renderers.has(canvas)){
    try {renderers.set(canvas,gpuRenderer(canvas))}
    catch(error){
      console.warn(error);
      const replacement=canvas.cloneNode();
      canvas.replaceWith(replacement);
      canvas=replacement;
      renderers.set(canvas,null);
    }
  }
  const gpu=renderers.get(canvas);
  const area=canvas.clientWidth*canvas.clientHeight;
  if(!area) return;
  const budget=moving ? (gpu?motionBudget:240000) : 12000000;
  const scale=Math.min(devicePixelRatio,Math.sqrt(budget/area));
  const w=Math.round(canvas.clientWidth*scale),h=Math.round(canvas.clientHeight*scale);
  const step=Math.max(3.75/w,2.18/h)/zoom;
  const limit=(moving?105:210)+Math.ceil(32*Math.log2(zoom));
  if(!gpu) return software(canvas,w,h,step,limit,moving);
  if(canvas.width!==w || canvas.height!==h){canvas.width=w;canvas.height=h}
  gpu(w,h,step,limit,moving);
}
for(const canvas of document.querySelectorAll('canvas')){
  canvas.addEventListener('webglcontextlost',e=>e.preventDefault());
  canvas.addEventListener('webglcontextrestored',()=>{renderers.delete(canvas);requestPaint()});
}
function paint(now) {
  frame=0;
  const elapsed=Math.max(0,now-last);
  // Adapt only the interactive pass to frame time. The final pass stays sharp.
  if(elapsed>0 && elapsed<1000 && explorer.open){
    if(elapsed>42) motionBudget=Math.max(600000,motionBudget*.62);
    if(elapsed<21) motionBudget=Math.min(3600000,motionBudget*1.08);
  }
  const fraction=reduced.matches ? 1 : 1-Math.exp(-elapsed/85);
  last=now;
  cx+=(tx-cx)*fraction;
  cy+=(ty-cy)*fraction;
  const nextZoom = Math.abs(zoomTarget-zoom)<.001 ? zoomTarget : zoom+(zoomTarget-zoom)*fraction;
  if(zoomTarget===1 && zoom>1){
    centerX*=(nextZoom-1)/(zoom-1);
    centerY*=(nextZoom-1)/(zoom-1);
    zoom=nextZoom;
  } else if(nextZoom!==zoom){
    centerX+=anchorX*(1/zoom-1/nextZoom);
    centerY+=anchorY*(1/zoom-1/nextZoom);
    zoom=nextZoom;

  }
  const moving=Math.abs(zoomTarget-zoom)+Math.abs(tx-cx)+Math.abs(ty-cy)>.0001;
  if(moving) requestPaint();
  else {cx=tx; cy=ty; zoom=zoomTarget}
  render(moving || !!drag);
}
function requestPaint(){
  if(!frame) frame=requestAnimationFrame(paint);
}
function target(x,y){
  tx=Math.max(-.89,Math.min(-.71,x));
  ty=Math.max(.07,Math.min(.24,y));
  requestPaint();
}
let anchorX=0,anchorY=0;
const view=explorer.querySelector('canvas');
function units(){return Math.max(3.75/view.clientWidth,2.18/view.clientHeight)}
view.onpointerdown=e=>{
  if(zoom<=1) return;
  view.setPointerCapture(e.pointerId);
  drag={x:e.clientX,y:e.clientY};
};
view.onlostpointercapture=()=>{drag=null;requestPaint()};
window.addEventListener('pointermove',e=>{
  if(explorer.open && (zoom>1 || zoomTarget>1)){
    if(drag){
      centerX+=(drag.x-e.clientX)*units()/zoom;
      centerY+=(e.clientY-drag.y)*units()/zoom;
      drag={x:e.clientX,y:e.clientY};
      requestPaint();
    }
    return;
  }
  if(!explorer.open && (reduced.matches || (e.pointerType==='touch' && !trigger.contains(e.target)))) return;
  target(-.8+(e.clientX/innerWidth-.5)*.15,.156+(e.clientY/innerHeight-.5)*.14);
});
trigger.onclick=()=>{explorer.showModal();requestPaint()};
explorer.querySelector('button').onclick=()=>explorer.close();
explorer.onclose=()=>{drag=null;centerX=centerY=0;zoom=zoomTarget=1;target(-.8,.156)};
function magnify(factor,event){
  const rect=view.getBoundingClientRect();
  anchorX=event?(event.clientX-rect.left-rect.width/2)*units():0;
  anchorY=event?(rect.top+rect.height/2-event.clientY)*units():0;
  if(!frame) last=performance.now();
  tx=cx; ty=cy;
  zoomTarget=Math.max(1,Math.min(128,zoomTarget*factor));
  requestPaint();
}
explorer.onwheel=e=>{e.preventDefault();magnify(Math.exp(-e.deltaY*.002),e)};
explorer.onkeydown=e=>{
  switch(e.key){
    case 'ArrowLeft': target(tx-.005,ty); break;
    case 'ArrowRight': target(tx+.005,ty); break;
    case 'ArrowUp': target(tx,ty+.005); break;
    case 'ArrowDown': target(tx,ty-.005); break;
    case '+': case '=': magnify(1.2); break;
    case '-': magnify(1/1.2); break;
    default: return;
  }
  e.preventDefault();
};
new ResizeObserver(requestPaint).observe(trigger);
window.addEventListener('resize',requestPaint);
requestPaint();
