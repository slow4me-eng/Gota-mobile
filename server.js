const express = require("express");
const http = require("http");
const WebSocket = require("ws");
const crypto = require("crypto");

const app = express();
const server = http.createServer(app);
const wss = new WebSocket.Server({ server, perMessageDeflate: false, maxPayload: 16 * 1024 });
const PORT = process.env.PORT || 3000;

// Gota-style arena simulation. Ordinary pellets are intentionally disabled:
// growth comes from eating ejected mass, viruses and other players.
const RULES = {
  tickRate: 30,
  startMass: 100000,
  maxCells: 256,
  minSplitMass: 36,
  eatRatio: 1.10,
  ejectCost: 200,
  ejectMass: 200,
  ejectSpeed: 26,
  ejectCooldown: 100,
  splitSpeed: 34,
  splitCooldown: 80,
  virusMass: 100,
  virusPopMass: 120,
  virusFeedCount: 7,
  virusCount: 20,
  mergeBaseMs: 30000,
  massDecayStart: 500,
  massDecayPerSecond: 0.0021
};
const WORLD = { width: 18000, height: 18000 };
const players = new Map();
const ejected = [];
const viruses = [];
const TICK_MS = 1000 / RULES.tickRate;
let lastTick = Date.now();
app.use(express.static("public", { etag: true, maxAge: "1h" }));
app.get("/health", (_req, res) => res.json({ ok: true, players: players.size, viruses: viruses.length }));

const rand = (a,b) => Math.random() * (b-a) + a;
const id = () => crypto.randomUUID();
const radius = mass => Math.sqrt(Math.max(0,mass)) * 4.1;
const clamp = (v,a,b) => Math.max(a,Math.min(b,v));
const totalMass = p => p.cells.reduce((s,c)=>s+c.mass,0);
function makeCell(x,y,mass) {
  return { id:id(), x,y,mass, vx:0,vy:0, boostX:0,boostY:0, born:Date.now(), mergeAt:0 };
}
function makeVirus(x=rand(300,WORLD.width-300),y=rand(300,WORLD.height-300),mass=RULES.virusMass) {
  return { id:id(),x,y,mass,r:34+Math.sqrt(mass)*2.2,spikes:16,feed:0,feedX:0,feedY:0 };
}
function placeVirus(v, awayX=v.x, awayY=v.y) {
  let x,y,tries=0;
  do { x=rand(400,WORLD.width-400); y=rand(400,WORLD.height-400); tries++; }
  while(tries<40 && Math.hypot(x-awayX,y-awayY)<1800);
  v.x=x;v.y=y;v.mass=RULES.virusMass;v.r=34+Math.sqrt(v.mass)*2.2;v.feed=0;v.feedX=0;v.feedY=0;
}
while(viruses.length<RULES.virusCount) viruses.push(makeVirus());

function spawnPlayer(ws,name,skin) {
  const x=rand(1200,WORLD.width-1200), y=rand(1200,WORLD.height-1200);
  const p={id:id(),ws,name:String(name||"Player").slice(0,18),color:"hsl("+Math.floor(rand(0,360))+" 78% 58%)",
    cells:[makeCell(x,y,RULES.startMass)],aimX:x,aimY:y,moveX:0,moveY:0,lastSplit:0,lastEject:0,spawnedAt:Date.now()};
  players.set(p.id,p); return p;
}
function send(ws,data) {
  if(ws && ws.readyState===WebSocket.OPEN && ws.bufferedAmount<512*1024) ws.send(data);
}
function splitCell(p,c,dx,dy,now) {
  if(p.cells.length>=RULES.maxCells || c.mass<RULES.minSplitMass) return false;
  const half=c.mass/2, len=Math.hypot(dx,dy)||1, nx=dx/len, ny=dy/len;
  c.mass=half;c.mergeAt=now+RULES.mergeBaseMs+radius(half)*20;
  const offset=radius(half)*1.8+radius(half);
  const child=makeCell(clamp(c.x+nx*offset,radius(half),WORLD.width-radius(half)),
    clamp(c.y+ny*offset,radius(half),WORLD.height-radius(half)),half);
  child.boostX=nx*RULES.splitSpeed;child.boostY=ny*RULES.splitSpeed;
  child.mergeAt=c.mergeAt;p.cells.push(child);return true;
}
function split(p,dx,dy,all=false) {
  const now=Date.now();
  if(now-p.lastSplit<RULES.splitCooldown || p.cells.length>=RULES.maxCells) return;
  p.lastSplit=now;
  const len=Math.hypot(dx,dy)||1;dx/=len;dy/=len;
  // A normal split divides every eligible cell once. MAX SPLIT repeats waves
  // immediately, preserving the 256-cell hard cap.
  let waves=all?12:1;
  while(waves-- && p.cells.length<RULES.maxCells) {
    const eligible=p.cells.slice().filter(c=>c.mass>=RULES.minSplitMass);
    if(!eligible.length) break;
    let changed=false;
    for(const c of eligible) {
      if(p.cells.length>=RULES.maxCells) break;
      if(p.cells.includes(c)) changed=splitCell(p,c,dx,dy,now)||changed;
    }
    if(!changed) break;
  }
}
function ejectMass(p,dx,dy) {
  const now=Date.now();
  if(now-p.lastEject<RULES.ejectCooldown || ejected.length>=2500) return;
  const len=Math.hypot(dx,dy)||1;dx/=len;dy/=len;
  const c=p.cells.filter(x=>x.mass>RULES.ejectCost+RULES.minSplitMass).sort((a,b)=>b.mass-a.mass)[0];
  if(!c) return;
  p.lastEject=now;c.mass-=RULES.ejectCost;
  const r=radius(RULES.ejectMass);
  ejected.push({id:id(),x:c.x+dx*(radius(c.mass)+r+5),y:c.y+dy*(radius(c.mass)+r+5),
    vx:dx*RULES.ejectSpeed,vy:dy*RULES.ejectSpeed,r,mass:RULES.ejectMass,born:now,ownerId:p.id});
}
function popByVirus(p,c,v) {
  if(!p.cells.includes(c) || c.mass<RULES.virusPopMass || p.cells.length>=RULES.maxCells) return;
  const idx=p.cells.indexOf(c), available=RULES.maxCells-p.cells.length+1;
  const pieces=Math.min(16,available,Math.max(2,Math.floor(c.mass/65)));
  if(pieces<2) return;
  const oldX=c.x,oldY=c.y,base=Math.atan2(c.y-v.y,c.x-v.x);
  const total=c.mass+v.mass,pieceMass=total/pieces;
  p.cells.splice(idx,1);
  for(let i=0;i<pieces;i++) {
    const angle=base+(i-(pieces-1)/2)*0.20;
    const nx=Math.cos(angle),ny=Math.sin(angle),r=radius(pieceMass);
    const child=makeCell(clamp(oldX+nx*(r+v.r*.35),r,WORLD.width-r),clamp(oldY+ny*(r+v.r*.35),r,WORLD.height-r),pieceMass);
    child.boostX=nx*RULES.splitSpeed*.72;child.boostY=ny*RULES.splitSpeed*.72;
    child.mergeAt=Date.now()+RULES.mergeBaseMs+radius(pieceMass)*20;p.cells.push(child);
  }
  placeVirus(v,oldX,oldY);
}
function feedVirus(pellet) {
  let best=null,bestD=Infinity;
  for(const v of viruses) {
    const d=(v.x-pellet.x)**2+(v.y-pellet.y)**2;
    if(d<(v.r+pellet.r+12)**2 && d<bestD){best=v;bestD=d;}
  }
  if(!best) return false;
  best.feed++;best.feedX=pellet.vx;best.feedY=pellet.vy;best.mass+=pellet.mass;
  if(best.feed>=RULES.virusFeedCount) {
    const nx=best.feedX/(Math.hypot(best.feedX,best.feedY)||1),ny=best.feedY/(Math.hypot(best.feedX,best.feedY)||1);
    const newVirus=makeVirus(clamp(best.x+nx*(best.r+55),100,WORLD.width-100),clamp(best.y+ny*(best.r+55),100,WORLD.height-100));
    newVirus.r=34+Math.sqrt(newVirus.mass)*2.2;viruses.push(newVirus);
    best.x=clamp(best.x+nx*180,100,WORLD.width-100);best.y=clamp(best.y+ny*180,100,WORLD.height-100);
    best.mass=RULES.virusMass;best.r=34+Math.sqrt(best.mass)*2.2;best.feed=0;
  }
  return true;
}

wss.on("connection",ws=>{
  let player=null;
  ws.on("message",raw=>{
    let m;try{m=JSON.parse(raw.toString())}catch{return}
    if(m.type==="join" && !player) {
      player=spawnPlayer(ws,m.name,m.skin);
      send(ws,JSON.stringify({type:"welcome",id:player.id,activeId:player.id,world:WORLD,maxCells:RULES.maxCells}));
      return;
    }
    if(!player)return;
    if(m.type==="move") {
      if(m.stop) { player.moving=false;player.moveX=0;player.moveY=0; return; }
      player.moving=true;
      const dx=Number(m.dx),dy=Number(m.dy);
      if(Number.isFinite(dx)&&Number.isFinite(dy)) {
        const len=Math.hypot(dx,dy)||1;
        player.moveX=dx/len;player.moveY=dy/len;
        player.aimX=clamp(player.cells[0].x+player.moveX*2000,0,WORLD.width);
        player.aimY=clamp(player.cells[0].y+player.moveY*2000,0,WORLD.height);
      }
    } else if(m.type==="split") split(player,Number(m.x)||1,Number(m.y)||0,!!m.all);
    else if(m.type==="feed") ejectMass(player,Number(m.x)||1,Number(m.y)||0);
  });
  const remove=()=>{if(player){players.delete(player.id);for(let i=ejected.length-1;i>=0;i--)if(ejected[i].ownerId===player.id)ejected.splice(i,1)}};
  ws.on("close",remove);ws.on("error",remove);
});

function moveCell(c,p,dt,centerX,centerY) {
  let dx=p.moving?p.moveX:0,dy=p.moving?p.moveY:0;
  // Shared movement plus a spring toward the group's centre prevents long trailing chains.
  const cx=centerX-c.x,cy=centerY-c.y,dist=Math.hypot(cx,cy);
  if(dist>90){const pull=Math.min(0.85,(dist-90)/520);dx+=cx/(dist||1)*pull;dy+=cy/(dist||1)*pull;}
  const len=Math.hypot(dx,dy);
  if(len>0.001){
    dx/=len;dy/=len;
    const speed=22/Math.pow(Math.max(10,totalMass(p)),0.18);
    const response=1-Math.pow(0.58,dt/TICK_MS);
    c.vx+=(dx*speed-c.vx)*response;c.vy+=(dy*speed-c.vy)*response;
  }
  c.x=clamp(c.x+c.vx*dt/TICK_MS+c.boostX*dt/TICK_MS,radius(c.mass),WORLD.width-radius(c.mass));
  c.y=clamp(c.y+c.vy*dt/TICK_MS+c.boostY*dt/TICK_MS,radius(c.mass),WORLD.height-radius(c.mass));
  const decay=Math.pow(0.84,dt/TICK_MS);c.boostX*=decay;c.boostY*=decay;
  const friction=p.moving?0.985:0.72;c.vx*=Math.pow(friction,dt/TICK_MS);c.vy*=Math.pow(friction,dt/TICK_MS);
}
function update() {
  const now=Date.now(),dt=clamp(now-lastTick,1,50);lastTick=now;
  const list=[...players.values()];
  for(const p of list) {
    const centerX=p.cells.reduce((sum,c)=>sum+c.x,0)/Math.max(1,p.cells.length);
    const centerY=p.cells.reduce((sum,c)=>sum+c.y,0)/Math.max(1,p.cells.length);
    for(const c of p.cells) {
      moveCell(c,p,dt,centerX,centerY);
      if(c.mass>RULES.massDecayStart) c.mass*=Math.pow(1-RULES.massDecayPerSecond,dt/1000);
    }
  }

  // Ejected mass moves, slows, can be eaten, and feeds a virus after seven shots.
  for(let i=ejected.length-1;i>=0;i--) {
    const e=ejected[i];e.x+=e.vx*dt/TICK_MS;e.y+=e.vy*dt/TICK_MS;
    e.vx*=Math.pow(.94,dt/TICK_MS);e.vy*=Math.pow(.94,dt/TICK_MS);
    let consumed=feedVirus(e);
    if(!consumed) {
      for(const p of list) {
        for(const c of p.cells) {
          if(c.mass>e.mass*RULES.eatRatio && (c.x-e.x)**2+(c.y-e.y)**2<(radius(c.mass)+e.r*.35)**2) {
            c.mass+=e.mass;consumed=true;break;
          }
        }
        if(consumed)break;
      }
    }
    if(consumed || now-e.born>18000)ejected.splice(i,1);
  }

  // Viruses pop large cells, while sufficiently small cells can consume them.
  for(const p of list) for(const c of p.cells.slice()) for(const v of viruses.slice()) {
    if(!p.cells.includes(c))continue;
    const d2=(c.x-v.x)**2+(c.y-v.y)**2,reach=radius(c.mass)+v.r;
    if(d2>=reach*reach)continue;
    if(c.mass>=RULES.virusPopMass) {popByVirus(p,c,v);break;}
    if(c.mass<RULES.virusPopMass && d2<(radius(c.mass)-v.r*.15)**2) {
      c.mass+=v.mass;placeVirus(v,c.x,c.y);break;
    }
  }

  // Spatial grid limits collision work after large multi-splits.
  const bucketSize=320,buckets=new Map(),entries=[];
  for(const p of list)for(const c of p.cells) {
    const ent={p,c,index:entries.length};entries.push(ent);
    const key=Math.floor(c.x/bucketSize)+","+Math.floor(c.y/bucketSize);
    if(!buckets.has(key))buckets.set(key,[]);buckets.get(key).push(ent);
  }
  const dead=new Set();
  for(const a of entries) {
    if(dead.has(a.c))continue;
    const ax=Math.floor(a.c.x/bucketSize),ay=Math.floor(a.c.y/bucketSize);
    for(let ox=-2;ox<=2;ox++)for(let oy=-2;oy<=2;oy++) {
      const near=buckets.get((ax+ox)+","+(ay+oy));if(!near)continue;
      for(const b of near) {
        if(b.index<=a.index||dead.has(b.c))continue;
        const dx=b.c.x-a.c.x,dy=b.c.y-a.c.y,d=Math.hypot(dx,dy)||.001;
        const ar=radius(a.c.mass),br=radius(b.c.mass);
        if(a.p===b.p) {
          const overlap=ar+br-d;if(overlap<=0)continue;
          if(now>=Math.max(a.c.mergeAt,b.c.mergeAt) && d<Math.max(ar,br)*.85) {
            const keep=a.c.mass>=b.c.mass?a.c:b.c,lose=keep===a.c?b.c:a.c;
            keep.mass+=lose.mass;keep.mergeAt=now;dead.add(lose);
          } else {
            const push=overlap*.16;
            a.c.x-=dx/d*push;b.c.x+=dx/d*push;a.c.y-=dy/d*push;b.c.y+=dy/d*push;
          }
        } else {
          const big=a.c.mass>=b.c.mass?a:b,small=big===a?b:a;
          const rb=radius(big.c.mass),rs=radius(small.c.mass);
          if(big.c.mass>=small.c.mass*RULES.eatRatio && d<rb-rs*.15) {
            big.c.mass+=small.c.mass;dead.add(small.c);
          }
        }
      }
    }
  }
  if(dead.size)for(const p of list){
    p.cells=p.cells.filter(c=>!dead.has(c));
    if(!p.cells.length){
      const x=rand(1200,WORLD.width-1200),y=rand(1200,WORLD.height-1200);
      p.cells.push(makeCell(x,y,RULES.startMass));p.aimX=x;p.aimY=y;p.moving=false;p.spawnedAt=now;
    }
  }

  const snapshot=list.map(p=>({id:p.id,name:p.name,color:p.color,score:Math.floor(totalMass(p)),
    cells:p.cells.map(c=>({id:c.id,x:c.x,y:c.y,vx:c.vx+c.boostX,vy:c.vy+c.boostY,mass:c.mass,r:radius(c.mass)}))}));
  const packet=JSON.stringify({type:"state",players:snapshot,food:ejected.map(e=>({id:e.id,x:e.x,y:e.y,r:e.r,color:"#b9f5ff"})),
    viruses:viruses.map(v=>({id:v.id,x:v.x,y:v.y,r:v.r,mass:v.mass,spikes:v.spikes}))});
  const sent=new Set();
  for(const p of list)if(p.ws&&p.ws.readyState===WebSocket.OPEN&&!sent.has(p.ws)) {
    sent.add(p.ws);send(p.ws,packet);
  }
}
setInterval(update,TICK_MS);
server.listen(PORT,"0.0.0.0",()=>console.log("Gota Mobile server listening on "+PORT));
