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
let centerX=0, centerY=0;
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
    uniform float stepSize,phase,angle;
    uniform bool guided;
    uniform int limit;
    uniform bool refine;
    uniform highp sampler2D ramp;
    out vec4 color;
    vec3 julia(vec2 z){
      int n=0;
      if(guided){
        // Relative coordinates avoid losing the low bits near the fixed point.
        vec2 p=center;
        z=mat2(cos(angle),sin(angle),-sin(angle),cos(angle))*z;
        for(int j=0;j<10;j++){
          z=vec2(z.x*z.x-z.y*z.y,2.*z.x*z.y)+2.*vec2(p.x*z.x-p.y*z.y,p.x*z.y+p.y*z.x);
        }
        z+=p;
        n=10;
      }
      while(n<limit && dot(z,z)<64.){
        z=vec2(z.x*z.x-z.y*z.y,2.*z.x*z.y)+c;
        n++;
      }
      if(n==limit) return vec3(16.,14.,24.)/255.;
      float value=float(n)+1.-log2(.5*log(dot(z,z)));
      value-=phase;
      if(value>20.) value=13.+7.*cos((value-20.)*.35);
      int i=int(clamp(value*32.,0.,4095.));
      return texelFetch(ramp,ivec2(i%256,i/256),0).rgb;
    }
    void main(){
      vec2 z=(guided?vec2(0.):center)+(gl_FragCoord.xy-size*.5)*stepSize;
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
  const loc=Object.fromEntries(['size','center','c','stepSize','limit','refine','guided','phase','angle'].map(k=>[k,gl.getUniformLocation(program,k)]));
  return (w,h,step,limit,moving)=>{
    gl.viewport(0,0,w,h);
    gl.uniform2f(loc.size,w,h);
    gl.uniform1i(loc.guided,guided);
    gl.uniform1f(loc.angle,angle);
    gl.uniform1f(loc.phase,guided?10+phase:0);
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
  const ca=Math.cos(angle),sa=Math.sin(angle);
  let row=0;
  function batch(){
    if(id!==revision) return;
    const start=performance.now();
    while(row<h){
      for(let col=0;col<w;col++){
        let x=centerX+(col-(w-1)/2)*step,y=centerY+((h-1)/2-row)*step;
        if(angle){
          const dx=x-centerX,dy=y-centerY;
          x=centerX+ca*dx-sa*dy;
          y=centerY+sa*dx+ca*dy;
        }
        let a=x*x,b=y*y,n=0;
        while(n<limit && a+b<64){
          y=2*x*y+cy;
          x=a-b+cx;
          a=x*x; b=y*y; n++;
        }
        let value=n+1-Math.log2(.5*Math.log(a+b))-(guided?10+phase:0);
        if(value>20) value=13+7*Math.cos((value-20)*.35);
        pixels[row*w+col]=n===limit ? 0xff180e10 : colors[Math.max(0,Math.min(4095,Math.floor(value*32)))];
      }
      row++;
      if(!moving && performance.now()-start>12) return setTimeout(batch,0);
    }
    canvas.width=w;canvas.height=h;
    ctx.putImageData(image,0,0);
    canvas.hidden=false;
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
  const precise=explorer.open && !guided && zoom>512;
  const gpu=precise?null:renderers.get(canvas);
  if(explorer.open && !precise) deep.hidden=true;
  const area=canvas.clientWidth*canvas.clientHeight;
  if(!area) return;
  const budget=moving ? (gpu?motionBudget:precise?65000:130000) : 12000000;
  const scale=Math.min(devicePixelRatio,Math.sqrt(budget/area));
  const w=Math.round(canvas.clientWidth*scale),h=Math.round(canvas.clientHeight*scale);
  const step=Math.max(3.75/w,2.18/h)/zoom;
  const limit=(moving?105:210)+Math.ceil(32*Math.log2(zoom));
  if(!gpu) return software(precise?deep:canvas,w,h,step,limit,moving);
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
  if(guided){
    if(running){
      phase+=Math.min(elapsed,80)/3700;
      if(phase>=1){
        // One iteration expands tiny offsets by 2p. Rebase the scale and
        // carry its rotation forward to keep following the same detail.
        phase-=1;
        angle=(angle+Math.atan2(centerY,centerX))%(2*Math.PI);
      }
      requestPaint();
    }
    zoom=zoomTarget=Math.pow(2*Math.hypot(centerX,centerY),10+phase);
    render(running);
    return;
  }
  const fraction=reduced.matches ? 1 : 1-Math.exp(-elapsed/75);
  cx+=(tx-cx)*fraction;
  cy+=(ty-cy)*fraction;
  const next=Math.abs(Math.log(zoomTarget/zoom))<.001 ? zoomTarget :
    zoom*Math.pow(zoomTarget/zoom,fraction);
  if(zoomTarget===1 && zoom>1){
    centerX*=(next-1)/(zoom-1);
    centerY*=(next-1)/(zoom-1);
  } else {
    centerX+=anchorX*(1/zoom-1/next);
    centerY+=anchorY*(1/zoom-1/next);
  }
  zoom=next;
  if(zoom<=512 && !guided) angle=0;
  const moving=zoom!==zoomTarget || Math.abs(tx-cx)+Math.abs(ty-cy)>.0001;
  if(moving) requestPaint();
  else {cx=tx;cy=ty}
  level.value=Intl.NumberFormat('en',{notation:'compact',maximumFractionDigits:1}).format(zoom)+'×';
  render(moving || pointers.size>0);
}
function requestPaint(){
  if(!frame) frame=requestAnimationFrame(paint);
}
const deep=document.querySelector('#deep'), level=document.querySelector('#level');
const dive=document.querySelector('#dive'), pointers=new Map();
let anchorX=0,anchorY=0,guided=false,running=false,phase=0,angle=0;
const units=()=>Math.max(3.75/explorer.clientWidth,2.18/explorer.clientHeight);
function reset(){
  guided=running=false;
  pointers.clear();
  deep.hidden=true;
  dive.textContent='Endless zoom';
  centerX=centerY=angle=phase=0;
  zoom=zoomTarget=1;
  cx=tx=-.8; cy=ty=.156;
  requestPaint();
}
dive.onclick=()=>{
  if(!guided){
    reset();
    guided=true;
    // Repelling fixed point p of p² + c = p, positive real branch.
    const a=.25-cx;
    centerX=.5+Math.sqrt((Math.hypot(a,cy)+a)/2);
    centerY=-cy/(2*centerX-1);
    level.value='∞';
  }
  running=!running;
  dive.textContent=running?'Pause':'Resume';
  last=performance.now();
  requestPaint();
};
function magnify(factor,x=innerWidth/2,y=innerHeight/2){
  if(guided){
    // Continue by hand at the current scale and orientation.
    guided=running=false;
    dive.textContent='Endless zoom';
  }
  const dx=(x-innerWidth/2)*units(),dy=(innerHeight/2-y)*units();
  anchorX=dx*Math.cos(angle)-dy*Math.sin(angle);
  anchorY=dx*Math.sin(angle)+dy*Math.cos(angle);
  if(!frame) last=performance.now();
  zoomTarget=Math.max(1,Math.min(1e10,zoomTarget*factor));
  requestPaint();
}
function pan(dx,dy){
  centerX-=(dx*Math.cos(angle)+dy*Math.sin(angle))*units()/zoom;
  centerY+=(dy*Math.cos(angle)-dx*Math.sin(angle))*units()/zoom;
}
trigger.onclick=()=>{tx=cx;ty=cy;explorer.showModal();requestPaint()};
explorer.querySelector('.close').onclick=()=>explorer.close();
explorer.onclose=reset;
document.querySelector('#reset').onclick=reset;
document.querySelector('#more').onclick=()=>magnify(2);
document.querySelector('#less').onclick=()=>magnify(.5);
explorer.onwheel=e=>{
  e.preventDefault();
  magnify(Math.exp(-e.deltaY*(e.ctrlKey ? .01 : .002)),e.clientX,e.clientY);
};
explorer.onpointerdown=e=>{
  if(e.target.tagName!=='CANVAS')return;
  explorer.setPointerCapture(e.pointerId);
  pointers.set(e.pointerId,{x:e.clientX,y:e.clientY,startX:e.clientX,startY:e.clientY,pan:e.shiftKey||e.button===1});
};
explorer.onlostpointercapture=e=>{pointers.delete(e.pointerId);requestPaint()};
window.addEventListener('pointermove',e=>{
  if(!explorer.open){
    if(reduced.matches || (e.pointerType==='touch'&&!trigger.contains(e.target)))return;
    tx=-.8+(e.clientX/innerWidth-.5)*.15;
    ty=.156+(e.clientY/innerHeight-.5)*.14;
    requestPaint();
    return;
  }
  const p=pointers.get(e.pointerId);
  if(!p)return;
  const dx=e.clientX-p.x,dy=e.clientY-p.y;
  if(pointers.size===2){
    const q=[...pointers.values()].find(v=>v!==p);
    const before=Math.hypot(p.x-q.x,p.y-q.y);
    const after=Math.hypot(e.clientX-q.x,e.clientY-q.y);
    if(before>1 && after>1) magnify(after/before,(q.x+p.x)/2,(q.y+p.y)/2);
    pan(dx*.5,dy*.5);
    p.pan=q.pan=true;
  }else if(p.pan){
    if(guided)magnify(1);
    pan(dx,dy);
    requestPaint();
  }else magnify(Math.exp(-dy*.012),p.startX,p.startY);
  p.x=e.clientX;p.y=e.clientY;
});
explorer.onkeydown=e=>{
  switch(e.key){
    case '+':case '=': magnify(2);break;
    case '-':magnify(.5);break;
    case '0':reset();break;
    default:return;
  }
  e.preventDefault();
};
new ResizeObserver(requestPaint).observe(trigger);
window.addEventListener('resize',requestPaint);
requestPaint();
