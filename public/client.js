const canvas = document.getElementById("arena");
const ctx = canvas.getContext("2d", { alpha: false, desynchronized: true });
const join = document.getElementById("join");
const controls = document.getElementById("controls");
const statusEl = document.getElementById("status");
const scoreEl = document.getElementById("score");
let selectedSkin="skin1";
let ws, selfId = null, activeId = null, world = {width:9000,height:9000}, players = [], food = [], viruses = [], camera = {x:4500,y:4500,scale:1};
let aim = {x:1,y:0}, joystickActive = false, joystickPointer = null, lastMoveSend = 0;
let target = {x:4500,y:4500};
let viewWidth = window.innerWidth, viewHeight = window.innerHeight, pixelRatio = 1;
let feedTimer = null, feedPointer = null;
let zoomFactor = 1;
let previousPlayers = [], currentPlayers = [], snapshotAt = 0;
const snapshotBuffer = [];
const SNAPSHOT_MS = 1000 / 30;
const RENDER_DELAY_MS = 78;
let lastFrameAt = 0;
let fpsFrames = 0, fpsSampleAt = performance.now();
const fpsBadge = document.createElement("div");
fpsBadge.id = "fpsCounter";
fpsBadge.textContent = "FPS --";
Object.assign(fpsBadge.style, { position:"fixed", left:"10px", top:"52px", zIndex:"20", padding:"4px 7px", borderRadius:"6px", background:"rgba(4,12,24,.72)", color:"#b9f7d0", font:"600 11px system-ui", pointerEvents:"none" });
document.body.appendChild(fpsBadge);
let cameraInitialized = false;

function resize(){
  viewWidth = window.innerWidth;
  viewHeight = window.innerHeight;
  // Cap backing resolution on phones to avoid expensive 3x/4x canvas redraws.
  const mobile = matchMedia("(pointer:coarse)").matches;
  pixelRatio = Math.min(window.devicePixelRatio || 1, mobile ? 1.2 : 1.75);
  canvas.width = Math.round(viewWidth * pixelRatio);
  canvas.height = Math.round(viewHeight * pixelRatio);
  canvas.style.width = viewWidth + "px";
  canvas.style.height = viewHeight + "px";
  ctx.setTransform(pixelRatio,0,0,pixelRatio,0,0);
}
window.addEventListener("resize",resize,{passive:true});
window.addEventListener("orientationchange",()=>setTimeout(resize,120),{passive:true});
if(window.visualViewport) window.visualViewport.addEventListener("resize",resize,{passive:true});
resize();

const skinImages={skin1:new Image(),skin2:new Image()};
skinImages.skin1.src=document.querySelector('[data-skin="skin1"] img').src;skinImages.skin2.src=document.querySelector('[data-skin="skin2"] img').src;
document.querySelectorAll(".skin-option").forEach(button=>{
  button.addEventListener("click",()=>{
    selectedSkin=button.dataset.skin;
    document.querySelectorAll(".skin-option").forEach(option=>{
      const chosen=option===button;option.classList.toggle("selected",chosen);option.setAttribute("aria-pressed",String(chosen));
    });
  });
});
function connect(name){
  const scheme=location.protocol==="https:"?"wss":"ws";
  statusEl.textContent="Connecting...";
  try {
    ws=new WebSocket(`${scheme}://${location.host}`);
  } catch(error) {
    statusEl.textContent="Could not connect";
    join.classList.remove("hidden");
    return;
  }
  let welcomed=false;
  const connectionTimeout=setTimeout(()=>{
    if(!welcomed && ws && ws.readyState!==WebSocket.OPEN){
      statusEl.textContent="Server connection timed out";
      join.classList.remove("hidden");
    }
  },10000);
  ws.onopen=()=>{
    statusEl.textContent="Joining...";
    ws.send(JSON.stringify({type:"join",name,skin:selectedSkin}));
  };
  ws.onmessage=e=>{
    let m;try{m=JSON.parse(e.data)}catch{return}
    if(m.type==="welcome"){
      welcomed=true;clearTimeout(connectionTimeout);
      selfId=m.id;activeId=m.id;world=m.world;target={x:world.width/2,y:world.height/2};
      statusEl.textContent="Online";
      join.classList.add("hidden");controls.classList.remove("hidden");
    }
    if(m.type==="state"){
      previousPlayers=currentPlayers.length?currentPlayers: m.players;
      currentPlayers=m.players;
      players=currentPlayers;
      snapshotAt=performance.now();
      snapshotBuffer.push({time:snapshotAt,players:m.players});
      while(snapshotBuffer.length>8 || (snapshotBuffer.length>2 && snapshotAt-snapshotBuffer[0].time>360)) snapshotBuffer.shift();
      const firstSelf=m.players.find(p=>p.id===activeId);
      if(firstSelf && firstSelf.cells && firstSelf.cells[0] && !cameraInitialized){
        camera.x=firstSelf.cells[0].x; camera.y=firstSelf.cells[0].y;
        cameraInitialized=true;
      }
      food=m.food||[];
      viruses=m.viruses||[];
      updateLeaderboard(currentPlayers);
      const me=currentPlayers.find(p=>p.id===activeId);
      if(me) scoreEl.textContent="MASS "+me.score;
    }
  };
  ws.onclose=()=>{
    clearTimeout(connectionTimeout);
    statusEl.textContent="Disconnected";
    if(!welcomed) join.classList.remove("hidden");
    else setTimeout(()=>{if(!ws||ws.readyState===WebSocket.CLOSED)connect(name)},1600);
  };
  ws.onerror=()=>{
    statusEl.textContent="Connection failed - try again";
    if(!welcomed) join.classList.remove("hidden");
  };
}
function updateLeaderboard(snapshot){
  const panel=document.getElementById("leaderboard");
  if(!panel)return;
  panel.classList.remove("hidden");
  const list=panel.querySelector(".leaderboard-list");
  const grouped=new Map();
  for(const p of snapshot){
    if(p.isBot)continue;
    const key=p.groupId||p.id;
    let entry=grouped.get(key);
    if(!entry){entry={id:key,name:p.name||"Player",mass:0};grouped.set(key,entry);}
    entry.mass+=Number(p.score)||0;
  }
  const top=[...grouped.values()].sort((a,b)=>b.mass-a.mass).slice(0,5);
  const ownGroup=(snapshot.find(p=>p.id===selfId)||{}).groupId||selfId;
  list.replaceChildren();
  top.forEach((entry,index)=>{
    const row=document.createElement("div");
    row.className="leaderboard-row"+(entry.id===ownGroup?" you":"");
    const rank=document.createElement("span");rank.className="leaderboard-rank";rank.textContent=String(index+1);
    const name=document.createElement("span");name.className="leaderboard-name";name.textContent=entry.name;
    const mass=document.createElement("span");mass.className="leaderboard-mass";mass.textContent=entry.mass.toLocaleString();
    row.append(rank,name,mass);list.appendChild(row);
  });
}
function send(type,extra={}){if(ws&&ws.readyState===WebSocket.OPEN)ws.send(JSON.stringify({type,...extra}))}
const playButton=document.getElementById("play");
let playRequested=false;
function startGame(event){
  if(event){event.preventDefault();event.stopPropagation();}
  if(playRequested || (ws && (ws.readyState===WebSocket.CONNECTING || ws.readyState===WebSocket.OPEN))) return;
  playRequested=true;
  playButton.disabled=true;
  playButton.textContent="CONNECTING...";
  join.classList.remove("hidden");
  connect(document.getElementById("nickname").value.trim()||"Player");
  const resetButton=()=>{if(!selfId){playRequested=false;playButton.disabled=false;playButton.textContent="PLAY";}};
  setTimeout(resetButton,11000);
}
playButton.addEventListener("click",startGame);
playButton.addEventListener("pointerup",event=>{
  if(!playRequested) startGame(event);
});

const joy=document.getElementById("joystick"), stick=document.getElementById("stick");
function sendMove(){ send("move",{dx:aim.x,dy:aim.y}); }
function setJoy(e){
  const r=joy.getBoundingClientRect(),cx=r.left+r.width/2,cy=r.top+r.height/2;
  let dx=e.clientX-cx,dy=e.clientY-cy;
  const max=Math.min(r.width,r.height)*.35,d=Math.hypot(dx,dy)||1;
  if(d>max){dx=dx/d*max;dy=dy/d*max}
  stick.style.transform=`translate3d(${dx}px,${dy}px,0)`;
  const magnitude=Math.hypot(dx,dy);
  if(magnitude>1) aim={x:dx/magnitude,y:dy/magnitude};
  joystickActive=true;
  sendMove();
}
function resetJoy(){joystickActive=false;joystickPointer=null;stick.style.transform="translate3d(0,0,0)";send("move",{stop:true});}
joy.addEventListener("contextmenu",e=>e.preventDefault());
joy.addEventListener("pointerdown",e=>{
  if(joystickPointer!==null)return;
  e.preventDefault();joystickPointer=e.pointerId;
  try{joy.setPointerCapture(e.pointerId)}catch{}
  setJoy(e);
});
joy.addEventListener("pointermove",e=>{if(e.pointerId===joystickPointer){e.preventDefault();setJoy(e)}});
joy.addEventListener("pointerup",e=>{if(e.pointerId===joystickPointer)resetJoy()});
joy.addEventListener("pointercancel",e=>{if(e.pointerId===joystickPointer)resetJoy()});
joy.addEventListener("lostpointercapture",resetJoy);

function act(type,all=false){send(type,{x:aim.x,y:aim.y,all})}
function bindTapButton(id,callback,repeatMs=0){
  const el=document.getElementById(id);
  let pointer=null,repeatTimer=null;
  el.addEventListener("pointerdown",e=>{
    if(pointer!==null)return;
    e.preventDefault();pointer=e.pointerId;el.classList.add("pressed");
    try{el.setPointerCapture(e.pointerId)}catch{}
    callback();
    if(repeatMs>0) repeatTimer=setInterval(callback,repeatMs);
  });
  const release=e=>{if(pointer===e.pointerId){pointer=null;if(repeatTimer!==null){clearInterval(repeatTimer);repeatTimer=null}el.classList.remove("pressed")}};
  el.addEventListener("pointerup",release);
  el.addEventListener("pointercancel",release);
  el.addEventListener("lostpointercapture",()=>{pointer=null;el.classList.remove("pressed")});
  el.addEventListener("contextmenu",e=>e.preventDefault());
}
bindTapButton("split",()=>act("split",false));
bindTapButton("maxsplit",()=>act("split",true));
bindTapButton("zoomIn",()=>{zoomFactor=Math.min(2.4,zoomFactor*1.18)});
bindTapButton("zoomOut",()=>{zoomFactor=Math.max(.12,zoomFactor/1.18)});



const feedBtn=document.getElementById("feed");
feedBtn.addEventListener("pointerdown",e=>{
  if(feedPointer!==null)return;
  e.preventDefault();feedPointer=e.pointerId;feedBtn.classList.add("pressed");
  try{feedBtn.setPointerCapture(e.pointerId)}catch{}
  act("feed");
  feedTimer=setInterval(()=>act("feed"),100);
});
function stopFeed(e){
  if(e&&feedPointer!==e.pointerId)return;
  if(feedTimer!==null){clearInterval(feedTimer);feedTimer=null}
  feedPointer=null;feedBtn.classList.remove("pressed");
}
feedBtn.addEventListener("pointerup",stopFeed);
feedBtn.addEventListener("pointercancel",stopFeed);
feedBtn.addEventListener("lostpointercapture",()=>stopFeed());

function screen(x,y){return {x:(x-camera.x)*camera.scale+viewWidth/2,y:(y-camera.y)*camera.scale+viewHeight/2}}
function draw(){
  const now=performance.now();
  const dt=lastFrameAt?Math.min(40,now-lastFrameAt):16.7;
  lastFrameAt=now;
  fpsFrames++;
  if(now-fpsSampleAt>=500){
    const fps=Math.round(fpsFrames*1000/(now-fpsSampleAt));
    fpsBadge.textContent="FPS "+fps;
    fpsBadge.style.color=fps>=50?"#8ff0b2":fps>=30?"#ffd479":"#ff8b8b";
    fpsFrames=0;fpsSampleAt=now;
  }
  const renderTime=now-RENDER_DELAY_MS;
  let older=snapshotBuffer[0], newer=snapshotBuffer[snapshotBuffer.length-1];
  for(let i=1;i<snapshotBuffer.length;i++){
    if(snapshotBuffer[i].time>=renderTime){older=snapshotBuffer[i-1];newer=snapshotBuffer[i];break;}
  }
  const span=older&&newer?Math.max(1,newer.time-older.time):1;
  const alpha=older&&newer?Math.max(0,Math.min(1,(renderTime-older.time)/span)):1;
  const oldById=new Map((older?older.players:currentPlayers).map(p=>[p.id,p]));
  const renderPlayers=(newer?newer.players:currentPlayers).map(p=>{
    const old=oldById.get(p.id);
    if(!old)return p;
    const oldCells=new Map(old.cells.map(c=>[c.id,c]));
    return {...p,cells:p.cells.map(c=>{
      const before=oldCells.get(c.id);
      if(!before)return c;
      // Cubic Hermite interpolation uses server velocity to preserve
      // momentum between 30 Hz snapshots instead of changing direction at
      // every packet boundary. Clamp against endpoint bounds to avoid overshoot.
      const ticks = Math.max(0.5, Math.min(3, span / SNAPSHOT_MS));
      const t2 = alpha * alpha, t3 = t2 * alpha;
      const h00 = 2*t3 - 3*t2 + 1, h10 = t3 - 2*t2 + alpha;
      const h01 = -2*t3 + 3*t2, h11 = t3 - t2;
      const vx0 = Number(before.vx)||0, vy0 = Number(before.vy)||0;
      const vx1 = Number(c.vx)||0, vy1 = Number(c.vy)||0;
      const rawX = h00*before.x + h10*ticks*vx0 + h01*c.x + h11*ticks*vx1;
      const rawY = h00*before.y + h10*ticks*vy0 + h01*c.y + h11*ticks*vy1;
      const padX = Math.max(8,Math.abs(c.x-before.x)*0.12);
      const padY = Math.max(8,Math.abs(c.y-before.y)*0.12);
      return {...c,
        x:Math.max(Math.min(before.x,c.x)-padX,Math.min(Math.max(before.x,c.x)+padX,rawX)),
        y:Math.max(Math.min(before.y,c.y)-padY,Math.min(Math.max(before.y,c.y)+padY,rawY)),
        r:before.r+(c.r-before.r)*alpha
      };
    })};
  });
  const me=renderPlayers.find(p=>p.id===activeId);
  if(me&&me.cells.length){
    // Include Agnozia in the camera bounds so the teammate stays in view.
    const cameraCells=me.cells;
    // Center on the formation bounds so split children remain visible.
    let minX=Infinity,minY=Infinity,maxX=-Infinity,maxY=-Infinity;
    for(const c of cameraCells){minX=Math.min(minX,c.x-c.r);minY=Math.min(minY,c.y-c.r);maxX=Math.max(maxX,c.x+c.r);maxY=Math.max(maxY,c.y+c.r);}
    const centerX=(minX+maxX)/2,centerY=(minY+maxY)/2;
    const spanX=Math.max(1,maxX-minX),spanY=Math.max(1,maxY-minY);
    const fit=Math.min(viewWidth/(spanX+260),viewHeight/(spanY+300));
    const massZoom=1.05/Math.pow(Math.max(1,me.score)/100,.12);
    const desired=Math.max(.035,Math.min(1.2,massZoom,fit))*zoomFactor;
    const smooth=1-Math.pow(.0005,dt/1000);
    if(!cameraInitialized){camera.x=centerX;camera.y=centerY;camera.scale=desired;cameraInitialized=true;}
    else {camera.x+=(centerX-camera.x)*smooth;camera.y+=(centerY-camera.y)*smooth;}
    camera.scale+=(desired-camera.scale)*(1-Math.pow(.0005,dt/1000));
  }
  if(joystickActive&&now-lastMoveSend>33){
    sendMove();
    lastMoveSend=now;
  }
  const w=viewWidth,h=viewHeight;
  ctx.clearRect(0,0,w,h);
  const spacing=Math.max(24,100*camera.scale);
  ctx.beginPath();ctx.strokeStyle="#ffffff09";ctx.lineWidth=1;
  const ox=((w/2-camera.x*camera.scale)%spacing+spacing)%spacing,oy=((h/2-camera.y*camera.scale)%spacing+spacing)%spacing;
  for(let x=ox;x<w;x+=spacing){ctx.moveTo(x,0);ctx.lineTo(x,h)}
  for(let y=oy;y<h;y+=spacing){ctx.moveTo(0,y);ctx.lineTo(w,y)}
  ctx.stroke();
  const tl=screen(0,0),br=screen(world.width,world.height);
  ctx.strokeStyle="#7de8d755";ctx.lineWidth=4;ctx.strokeRect(tl.x,tl.y,br.x-tl.x,br.y-tl.y);
  for(const f of food){
    const p=screen(f.x,f.y),r=Math.max(1.5,f.r*camera.scale);
    if(p.x<-20||p.y<-20||p.x>w+20||p.y>h+20)continue;
    ctx.beginPath();ctx.fillStyle=f.color||"#65dfad";ctx.arc(p.x,p.y,r,0,Math.PI*2);ctx.fill();
  }
  for(const p of renderPlayers)for(const c of p.cells){
    const q=screen(c.x,c.y),r=c.r*camera.scale;
    if(q.x<-r||q.y<-r||q.x>w+r||q.y>h+r)continue;
    // Subtle motion-only jelly: no idle wobble; deformation fades as the cell settles.
    const speed=Math.hypot(c.vx||0,c.vy||0);
    const moveStretch=Math.min(0.035,speed*0.0012);
    const squash=1+moveStretch;
    const angle=speed>0.35?Math.atan2(c.vy,c.vx):0;
    ctx.save();ctx.translate(q.x,q.y);ctx.rotate(angle);ctx.scale(squash,1/squash);
    ctx.beginPath();ctx.arc(0,0,r,0,Math.PI*2);ctx.closePath();
    const skin=skinImages[p.skin];
    if(skin&&skin.complete&&skin.naturalWidth){ctx.save();ctx.clip();ctx.drawImage(skin,-r,-r,r*2,r*2);ctx.restore();}
    else {ctx.fillStyle=p.color;ctx.fill();}
    ctx.lineWidth=Math.max(1.5,r*.045);ctx.strokeStyle=(p.id===activeId && p.id===selfId)?"#35bfff":"#ffffffbb";ctx.shadowColor=p.id===activeId?"#159dff":"transparent";ctx.shadowBlur=p.id===activeId?Math.min(14,r*.12):0;ctx.stroke();ctx.shadowBlur=0;
    ctx.restore();
    if(p.id===selfId && p.id===activeId && r>9){
      const angle=Math.atan2(aim.y,aim.x),len=Math.max(4,Math.min(11,r*.18));
      const cardinal=Math.abs(aim.x)<0.10 || Math.abs(aim.y)<0.10;
      const perfect=me.cells.length===1 && cardinal;
      const gap=3;
      ctx.save();ctx.translate(q.x+Math.cos(angle)*(r+gap),q.y+Math.sin(angle)*(r+gap));ctx.rotate(angle);
      ctx.beginPath();ctx.moveTo(-len*.55,-len*.38);ctx.lineTo(len*.45,0);ctx.lineTo(-len*.55,len*.38);
      ctx.strokeStyle=perfect?"#35bfff":"#ffffffee";ctx.shadowColor=perfect?"#159dff":"transparent";ctx.shadowBlur=perfect?12:0;
      ctx.lineWidth=Math.max(1.2,r*.018);ctx.lineCap="round";ctx.lineJoin="round";ctx.stroke();ctx.restore();
    }
    if(r>13){
      ctx.fillStyle="#fff";ctx.textAlign="center";ctx.textBaseline="middle";
      ctx.font=`700 ${Math.max(10,Math.min(22,r*.28))}px system-ui`;
      ctx.fillText(p.name,q.x,q.y);
      if(r>27){ctx.font=`600 ${Math.max(9,Math.min(15,r*.17))}px system-ui`;ctx.fillStyle="#ffffffcc";ctx.fillText(Math.floor(c.mass),q.x,q.y+r*.28)}
    }
  }
  // Gota-style green viruses with a spiked silhouette and shaded core.
  for(const v of viruses){
    const q=screen(v.x,v.y),r=Math.max(9,v.r*camera.scale);
    if(q.x<-r-8||q.y<-r-8||q.x>w+r+8||q.y>h+r+8)continue;
    ctx.beginPath();
    for(let i=0;i<v.spikes*2;i++){
      const a=i*Math.PI/v.spikes-Math.PI/2;
      const rr=r*(i%2===0?1:0.82);
      const x=q.x+Math.cos(a)*rr,y=q.y+Math.sin(a)*rr;
      if(i===0)ctx.moveTo(x,y);else ctx.lineTo(x,y);
    }
    ctx.closePath();
    const grad=ctx.createRadialGradient(q.x-r*.25,q.y-r*.3,r*.08,q.x,q.y,r);
    grad.addColorStop(0,"#b7ff9a");grad.addColorStop(.55,"#42d65e");grad.addColorStop(1,"#087b36");
    ctx.fillStyle=grad;ctx.fill();
    ctx.lineWidth=Math.max(2,r*.08);ctx.strokeStyle="#d8ffbf";ctx.stroke();
    ctx.shadowColor="#36ff68";ctx.shadowBlur=Math.min(18,r*.35);
    ctx.beginPath();ctx.arc(q.x-r*.18,q.y-r*.2,r*.18,0,Math.PI*2);ctx.fillStyle="#e1ffd5";ctx.fill();
    ctx.shadowBlur=0;
  }
  const mw=72,mh=72,mx=w-mw-12,my=52;
  ctx.fillStyle="#06101dcc";ctx.fillRect(mx,my,mw,mh);ctx.strokeStyle="#ffffff55";ctx.strokeRect(mx,my,mw,mh);
  for(const p of renderPlayers){const c=p.cells[0];if(!c)continue;ctx.fillStyle=p.id===selfId?"#35bfff":"#ff7777";ctx.fillRect(mx+c.x/world.width*mw-1.5,my+c.y/world.height*mh-1.5,3,3)}
  if(!document.hidden) requestAnimationFrame(draw);
}
document.addEventListener("visibilitychange",()=>{
  if(!document.hidden){lastFrameAt=0;requestAnimationFrame(draw)}
});
requestAnimationFrame(draw);
