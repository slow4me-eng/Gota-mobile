const canvas = document.getElementById("arena");
const ctx = canvas.getContext("2d");
const join = document.getElementById("join");
const controls = document.getElementById("controls");
const statusEl = document.getElementById("status");
const scoreEl = document.getElementById("score");
let ws, selfId = null, world = {width:9000,height:9000}, players = [], food = [], camera = {x:4500,y:4500,scale:1};
let aim = {x:1,y:0}, joystickActive = false, joystickPointer = null, lastMoveSend = 0;
let target = {x:4500,y:4500}, lastState = 0;

function resize(){const dpr=Math.min(devicePixelRatio||1,2);canvas.width=Math.floor(innerWidth*dpr);canvas.height=Math.floor(innerHeight*dpr);ctx.setTransform(dpr,0,0,dpr,0,0)}
addEventListener("resize",resize);resize();
function connect(name){
  const scheme=location.protocol==="https:"?"wss":"ws";
  ws=new WebSocket(`${scheme}://${location.host}`);
  ws.onopen=()=>{statusEl.textContent="Online";ws.send(JSON.stringify({type:"join",name}))};
  ws.onmessage=e=>{const m=JSON.parse(e.data);if(m.type==="welcome"){selfId=m.id;world=m.world;target={x:world.width/2,y:world.height/2};join.classList.add("hidden");controls.classList.remove("hidden")}if(m.type==="state"){players=m.players;food=m.food;lastState=performance.now();const me=players.find(p=>p.id===selfId);if(me){scoreEl.textContent="MASS "+me.score;const c=me.cells[0];if(c){camera.x+=(c.x-camera.x)*.18;camera.y+=(c.y-camera.y)*.18;camera.scale+=(Math.max(.34,Math.min(1.2,1.05/Math.pow(me.cells.length?me.score/100:1,.12)))-camera.scale)*.06}}}};
  ws.onclose=()=>{statusEl.textContent="Disconnected - reconnecting";setTimeout(()=>connect(name),1600)};
}
function send(type,extra={}){if(ws&&ws.readyState===1)ws.send(JSON.stringify({type,...extra}))}
document.getElementById("play").onclick=()=>connect(document.getElementById("nickname").value.trim()||"Player");

const joy=document.getElementById("joystick"), stick=document.getElementById("stick");
function setJoy(e){const r=joy.getBoundingClientRect(),cx=r.left+r.width/2,cy=r.top+r.height/2;let dx=e.clientX-cx,dy=e.clientY-cy;const max=43,d=Math.hypot(dx,dy)||1;if(d>max){dx=dx/d*max;dy=dy/d*max}stick.style.transform=`translate(${dx}px,${dy}px)`;aim={x:dx/max,y:dy/max};joystickActive=true;const me=players.find(p=>p.id===selfId),cell=me&&me.cells[0];if(cell){target={x:Math.max(0,Math.min(world.width,cell.x+aim.x*1200)),y:Math.max(0,Math.min(world.height,cell.y+aim.y*1200))};send("move",target)}}
function resetJoy(){joystickActive=false;stick.style.transform="translate(0,0)"}
joy.addEventListener("pointerdown",e=>{e.preventDefault();joystickPointer=e.pointerId;joy.setPointerCapture(e.pointerId);setJoy(e)});
joy.addEventListener("pointermove",e=>{if(e.pointerId===joystickPointer)setJoy(e)});
joy.addEventListener("pointerup",e=>{if(e.pointerId===joystickPointer){joystickPointer=null;resetJoy()}});
joy.addEventListener("pointercancel",resetJoy);
function act(type,all=false){send(type,{x:aim.x,y:aim.y,all})}
document.getElementById("split").addEventListener("pointerdown",e=>{e.preventDefault();act("split",false)});
document.getElementById("maxsplit").addEventListener("pointerdown",e=>{e.preventDefault();act("split",true)});
let feedTimer=null;
const feedBtn=document.getElementById("feed");
feedBtn.addEventListener("pointerdown",e=>{e.preventDefault();act("feed");feedTimer=setInterval(()=>act("feed"),110)});
function stopFeed(){clearInterval(feedTimer);feedTimer=null}
feedBtn.addEventListener("pointerup",stopFeed);feedBtn.addEventListener("pointercancel",stopFeed);feedBtn.addEventListener("pointerleave",stopFeed);

function screen(x,y){return {x:(x-camera.x)*camera.scale+innerWidth/2,y:(y-camera.y)*camera.scale+innerHeight/2}}
function draw(){
  const now=performance.now();
  if(joystickActive && now-lastMoveSend>70){
    const me=players.find(p=>p.id===selfId),cell=me&&me.cells[0];
    if(cell) send("move",{x:Math.max(0,Math.min(world.width,cell.x+aim.x*1200)),y:Math.max(0,Math.min(world.height,cell.y+aim.y*1200))});
    lastMoveSend=now;
  }
  const w=innerWidth,h=innerHeight;ctx.clearRect(0,0,w,h);
  const spacing=100*camera.scale;ctx.beginPath();ctx.strokeStyle="#ffffff09";ctx.lineWidth=1;
  const ox=((w/2-camera.x*camera.scale)%spacing+spacing)%spacing,oy=((h/2-camera.y*camera.scale)%spacing+spacing)%spacing;
  for(let x=ox;x<w;x+=spacing){ctx.moveTo(x,0);ctx.lineTo(x,h)}for(let y=oy;y<h;y+=spacing){ctx.moveTo(0,y);ctx.lineTo(w,y)}ctx.stroke();
  // World boundary
  const tl=screen(0,0),br=screen(world.width,world.height);ctx.strokeStyle="#7de8d755";ctx.lineWidth=5;ctx.strokeRect(tl.x,tl.y,br.x-tl.x,br.y-tl.y);
  for(const f of food){const p=screen(f.x,f.y),r=Math.max(1.5,f.r*camera.scale);if(p.x<-20||p.y<-20||p.x>w+20||p.y>h+20)continue;ctx.beginPath();ctx.fillStyle=f.color||"#65dfad";ctx.arc(p.x,p.y,r,0,Math.PI*2);ctx.fill()}
  for(const p of players){for(const c of p.cells){const q=screen(c.x,c.y),r=c.r*camera.scale;if(q.x<-r||q.y<-r||q.x>w+r||q.y>h+r)continue;ctx.beginPath();ctx.fillStyle=p.color;ctx.arc(q.x,q.y,r,0,Math.PI*2);ctx.fill();ctx.lineWidth=Math.max(1.5,r*.045);ctx.strokeStyle="#ffffffaa";ctx.stroke();if(r>13){ctx.fillStyle="#fff";ctx.textAlign="center";ctx.textBaseline="middle";ctx.font=`700 ${Math.max(10,Math.min(22,r*.28))}px system-ui`;ctx.fillText(p.name,q.x,q.y);if(r>27){ctx.font=`600 ${Math.max(9,Math.min(15,r*.17))}px system-ui`;ctx.fillStyle="#ffffffbb";ctx.fillText(Math.floor(c.mass),q.x,q.y+r*.28)}}}}
  // Compact minimap
  const mw=90,mh=90,mx=w-104,my=76;ctx.fillStyle="#06101dcc";ctx.fillRect(mx,my,mw,mh);ctx.strokeStyle="#ffffff40";ctx.strokeRect(mx,my,mw,mh);
  for(const p of players){const c=p.cells[0];if(!c)continue;ctx.fillStyle=p.id===selfId?"#fff":"#ff7777";ctx.fillRect(mx+c.x/world.width*mw-1.5,my+c.y/world.height*mh-1.5,3,3)}
  requestAnimationFrame(draw);
}
requestAnimationFrame(draw);
