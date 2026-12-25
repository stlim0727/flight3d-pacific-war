import { writeFile } from 'node:fs/promises';
import { experiment } from './thach-weave-benchmark.mjs';

const runs = [];
for (const size of ['2v1','2v0','2v2','4v4']) {
  for (const policy of size === '2v1' ? ['both','stock','visual','zero','weave'] : ['both']) {
    const r = await experiment({ size, policy, seconds: 35 });
    runs.push(r);
    console.log(size, policy, { hits: r.hits, collisions: r.collisions,
      breaks: r.events.filter(e => e.transition && e.mode === 'BREAK').length,
      reattacks: r.events.filter(e => e.transition && e.mode === 'REENGAGE').length });
  }
}
await writeFile('thach-review.html', `<!doctype html><html lang="ko"><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Midway · Thach Weave</title>
<style>
body{margin:4vw auto;width:min(94vw,1120px);background:#091623;color:#e5eff5;font:16px system-ui}
h1{letter-spacing:-1px}small{color:#85b2c5}main{display:flex;flex-wrap:wrap;gap:22px}
canvas{width:100%;background:#102a39;border-radius:10px}section{flex:2;min-width:280px}
aside{flex:1;min-width:260px}select,button{background:#15394d;color:white;padding:10px;border:1px solid #467081;border-radius:6px}
input{width:70%;accent-color:#6ae3ce}pre{font:14px/1.7 monospace;white-space:pre-wrap}
</style>
<small>PACIFIC WAR　 /　 MIDWAY　 /　 SEED 72</small>
<h1>Thach Weave · 교전 기록</h1>
<main><section><canvas width="800" height="650"></canvas>
<p><button id="play">재생</button> <input type="range" min="0" id="slider"> <output></output></p>
<small>관전자 시점 · 위쪽이 북쪽 · 격자 500 m · 궤적 6초</small></section>
<aside><select></select><p id="stats"></p><div id="states"></div><h3>최근 판단과 교신</h3><pre></pre></aside></main>
<script>
const runs=${JSON.stringify(runs)};
const $=s=>document.querySelector(s), pick=$('select'), bar=$('input'), ctx=$('canvas').getContext('2d');
const labels={zero:'제로기 전술',both:'양측 전술',stock:'기존 AI',visual:'개별 관측',weave:'헬캣 전술'};
runs.forEach(r=>pick.add(new Option(r.size+' · '+labels[r.policy])));
function render(){
 const r=runs[pick.selectedIndex], n=+bar.value, frame=r.frames[n], time=n/5;
 const logs=r.events.filter(e=>e.time<=time+1e-6);
 $('output').textContent=time.toFixed(1)+' s';
 $('#stats').textContent='전체 피해 이벤트 '+r.hits+'건 · 충돌 '+r.collisions+'건';
 const points=r.frames.flat(), xs=points.map(p=>p[0]), zs=points.map(p=>p[2]);
 const scale=Math.min(720/(Math.max(...xs)-Math.min(...xs)),580/(Math.max(...zs)-Math.min(...zs)));
 const X=x=>40+(x-Math.min(...xs))*scale, Y=z=>35+(z-Math.min(...zs))*scale;
 ctx.clearRect(0,0,800,650);ctx.strokeStyle='#214553';ctx.lineWidth=1;
 for(let i=-8000;i<=8000;i+=500){ctx.beginPath();ctx.moveTo(X(i),0);ctx.lineTo(X(i),650);ctx.moveTo(0,Y(i));ctx.lineTo(800,Y(i));ctx.stroke()}
 $('#states').replaceChildren();
 frame.forEach(([x,y,z,vx,vz],i)=>{
  const color=i<Number(r.size[0])?'#65e0ff':'#ff9875', key=i+1;
  ctx.strokeStyle=ctx.fillStyle=color;ctx.lineWidth=2;ctx.beginPath();
  for(const f of r.frames.slice(Math.max(0,n-30),n+1))ctx.lineTo(X(f[i][0]),Y(f[i][2]));
  ctx.stroke();ctx.save();ctx.translate(X(x),Y(z));ctx.rotate(Math.atan2(vz,vx));
  ctx.beginPath();ctx.moveTo(13,0);ctx.lineTo(-9,-7);ctx.lineTo(-5,0);ctx.lineTo(-9,7);ctx.fill();ctx.restore();
  ctx.font='bold 16px system-ui';ctx.fillText(key,X(x)+10,Y(z)-9);
  const t=logs.findLast(e=>e.key===key&&e.mode), p=document.createElement('p');
  p.style.color=color;p.textContent='#'+key+'　'+(t?.mode||'STOCK')+'　'+y+' m';$('#states').append(p);
 });
 $('pre').textContent=logs.slice(-10).map(e=>e.time.toFixed(1)+'  #'+e.key+'  '+(e.tx?e.tx+' → #'+e.to:e.mode+' '+e.rx.join(' '))).join('\\n');
}
let timer;
function stop(){clearInterval(timer);timer=null;$('#play').textContent='재생'}
pick.onchange=()=>{stop();bar.max=runs[pick.selectedIndex].frames.length-1;bar.value=0;render()};
bar.oninput=render;
$('#play').onclick=()=>{if(timer)return stop();if(bar.value===bar.max)bar.value=0;
 $('#play').textContent='정지';timer=setInterval(()=>{bar.stepUp();render();if(bar.value===bar.max)stop()},200)};
pick.onchange();bar.value=71;render();
</script></html>`);
