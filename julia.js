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

// Render z -> z² + c. Opposite pixels have identical orbits after step one.
function render(moving) {
  const canvas = (explorer.open ? explorer : trigger).querySelector('canvas');
  const scale = Math.min(devicePixelRatio, (moving ? 530 : 2000)/canvas.clientWidth,
    Math.sqrt((moving ? 145000 : 2200000)/(canvas.clientWidth*canvas.clientHeight)));
  const w = Math.round(canvas.clientWidth*scale), h = Math.round(canvas.clientHeight*scale);
  if (!w || !h) return;
  if (canvas.width !== w || canvas.height !== h) {
    canvas.width=w;
    canvas.height=h;
  }
  const ctx=canvas.getContext('2d');
  const image=ctx.createImageData(w,h);
  const pixels=new Uint32Array(image.data.buffer);
  const step=Math.max(3.75/w,2.18/h)/zoom;
  const limit=moving ? 90 : 175;
  for(let p=0;p<w*h/2;p++){
    let x=(p%w-(w-1)/2)*step, y=((h-1)/2-Math.floor(p/w))*step;
    let a=x*x,b=y*y,n=0;
    while (n<limit && a+b<64) {
      y=2*x*y+cy;
      x=a-b+cx;
      a=x*x; b=y*y; n++;
    }
    const value=n+1-Math.log2(.5*Math.log(a+b));
    pixels[p]=pixels[w*h-1-p]=n===limit ? 0xff180e10 :
      colors[Math.max(0,Math.min(4095,Math.floor(value*32)))];
  }
  ctx.putImageData(image,0,0);
}
function paint(now) {
  frame=0;
  const fraction=reduced.matches ? 1 : 1-Math.exp(-Math.min(48,now-last)/95);
  last=now;
  cx+=(tx-cx)*fraction;
  cy+=(ty-cy)*fraction;
  zoom+=(zoomTarget-zoom)*fraction;
  const moving=Math.abs(zoomTarget-zoom)+Math.abs(tx-cx)+Math.abs(ty-cy)>.0001;
  if(moving) requestPaint();
  else {cx=tx; cy=ty; zoom=zoomTarget}
  render(moving);
}
function requestPaint(){
  if(!frame) frame=requestAnimationFrame(paint);
}
function target(x,y){
  tx=Math.max(-.89,Math.min(-.71,x));
  ty=Math.max(.07,Math.min(.24,y));
  requestPaint();
}
window.addEventListener('pointermove',e=>{
  if(!explorer.open && (reduced.matches || (e.pointerType==='touch' && !trigger.contains(e.target)))) return;
  target(-.8+(e.clientX/innerWidth-.5)*.15,.156+(e.clientY/innerHeight-.5)*.14);
});
trigger.onclick=()=>{explorer.showModal();requestPaint()};
explorer.querySelector('button').onclick=()=>explorer.close();
explorer.onclose=()=>{zoom=zoomTarget=1;target(-.8,.156)};
function magnify(factor){
  zoomTarget=Math.max(1,Math.min(12,zoomTarget*factor));
  requestPaint();
}
explorer.onwheel=e=>{e.preventDefault();magnify(Math.exp(-e.deltaY*.002))};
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
