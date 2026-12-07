const express = require("express");
const http = require("http");
const WebSocket = require("ws");
const crypto = require("crypto");

const app = express();
const server = http.createServer(app);
const wss = new WebSocket.Server({ server, perMessageDeflate: false, maxPayload: 16 * 1024 });
const PORT = process.env.PORT || 3000;
const WORLD = { width: 9000, height: 9000 };
const TICK_RATE = 20;
const players = new Map();
const food = [];
const viruses = [];
const MAX_CELLS = 256;
const VIRUS_COUNT = 38;
const VIRUS_MAX_MASS = 150;
const VIRUS_MIN_MASS = 100;
const MERGE_CHECK_MS = 140;
let lastMergeCheck = 0;
const FOOD_COUNT = 900;
const FOOD_BUCKET_SIZE = 160;

app.use(express.static("public", { etag: true, maxAge: "1h" }));
app.get("/health", (_req, res) => res.json({ ok: true, players: players.size }));

function rand(min, max) { return Math.random() * (max - min) + min; }
function makeFood() {
  return { id: crypto.randomUUID(), x: rand(30, WORLD.width - 30), y: rand(30, WORLD.height - 30), r: rand(4, 7), color: `hsl(${Math.floor(rand(0, 360))} 85% 65%)` };
}
while (food.length < FOOD_COUNT) food.push(makeFood());

function spawnCell(x, y, mass = 1000) {
  return { x, y, mass, vx: 0, vy: 0, targetX: x, targetY: y, born: Date.now() };
}
function spawnPlayer(ws, name) {
  const id = crypto.randomUUID();
  const x = rand(1000, WORLD.width - 1000), y = rand(1000, WORLD.height - 1000);
  const player = { id, ws, name: String(name || "Player").slice(0, 18), color: `hsl(${Math.floor(rand(0,360))} 78% 58%)`, cells: [spawnCell(x, y, 1000)], score: 1000, lastSplit: 0, lastFeed: 0, lastMove: 0 };
  players.set(id, player);
  return player;
}
function radius(mass) { return Math.sqrt(mass) * 4.1; }
function makeVirus(x = rand(250, WORLD.width - 250), y = rand(250, WORLD.height - 250), mass = VIRUS_MIN_MASS) {
  return { id: crypto.randomUUID(), x, y, mass, r: 34 + Math.sqrt(mass) * 2.2, spikes: 16 };
}
// Seed a visible spread of viruses across the playable map at startup.
while (viruses.length < VIRUS_COUNT) viruses.push(makeVirus());
function burstCell(player, cell, virus) {
  const index = player.cells.indexOf(cell);
  if (index < 0 || cell.mass < 120) return;
  const total = cell.mass * 0.96;
  const available = MAX_CELLS - player.cells.length + 1;
  const pieces = Math.min(16, available, Math.max(2, Math.floor(cell.mass / 65)));
  if (pieces < 2) return;
  player.cells.splice(index, 1);
  const baseAngle = Math.atan2(cell.y - virus.y, cell.x - virus.x);
  const pieceMass = total / pieces;
  for (let i=0;i<pieces;i++) {
    const angle = baseAngle + (Math.PI * 2 * i / pieces);
    const distance = virus.r + radius(pieceMass) * 0.8;
    const c = spawnCell(cell.x + Math.cos(angle)*distance, cell.y + Math.sin(angle)*distance, pieceMass);
    c.vx = Math.cos(angle) * 18;
    c.vy = Math.sin(angle) * 18;
    c.targetX = c.x + Math.cos(angle) * 500;
    c.targetY = c.y + Math.sin(angle) * 500;
    player.cells.push(c);
  }
}
function send(ws, data) {
  if (ws.readyState === WebSocket.OPEN && ws.bufferedAmount < 512 * 1024) ws.send(data);
}
function totalMass(p) { return p.cells.reduce((s, c) => s + c.mass, 0); }
function split(p, x, y, all = false) {
  const now = Date.now();
  // Gota-style split input acts on every eligible cell, not only the largest.
  // Rapid repeated inputs create the classic 2x -> 4x -> 8x -> 16x trick split.
  if (now - p.lastSplit < 20 || p.cells.length >= MAX_CELLS) return;
  p.lastSplit = now;
  const dx = Number.isFinite(x) ? x : 1, dy = Number.isFinite(y) ? y : 0;
  const len = Math.hypot(dx, dy) || 1, nx = dx / len, ny = dy / len;
  const eligible = p.cells.filter(c => c.mass >= 36);
  if (!eligible.length) return;
  for (const c of eligible) {
    if (p.cells.length >= MAX_CELLS) break;
    if (!p.cells.includes(c) || c.mass < 36) continue;
    const half = c.mass / 2;
    c.mass = half;
    const child = spawnCell(
      c.x + nx * radius(half) * 1.55,
      c.y + ny * radius(half) * 1.55,
      half
    );
    child.vx = nx * 21;
    child.vy = ny * 21;
    child.targetX = c.targetX;
    child.targetY = c.targetY;
    p.cells.push(child);
  }
  // Retain the legacy max-split action as a separate explicit command.
  if (all) {
    while (p.cells.length < MAX_CELLS) {
      let largest = null;
      for (const c of p.cells) if (c.mass >= 36 && (!largest || c.mass > largest.mass)) largest = c;
      if (!largest) break;
      const half = largest.mass / 2;
      largest.mass = half;
      const child = spawnCell(largest.x + nx * radius(half) * 0.9, largest.y + ny * radius(half) * 0.9, half);
      child.vx = nx * 13; child.vy = ny * 13;
      child.targetX = largest.targetX; child.targetY = largest.targetY;
      p.cells.push(child);
    }
  }
}
function feed(p, x, y) {
  const now = Date.now();
  if (now - p.lastFeed < 95) return;
  p.lastFeed = now;
  const len = Math.hypot(x, y) || 1, nx = x / len, ny = y / len;
  for (const c of p.cells) {
    if (c.mass < 24) continue;
    c.mass -= 12;
    const r = radius(c.mass);
    food.push({ id: crypto.randomUUID(), x: c.x + nx * (r + 12), y: c.y + ny * (r + 12), r: 7, color: p.color, vx: nx * 10, vy: ny * 10, ejected: true });
  }
}
function bucketKey(x, y) { return `${Math.floor(x / FOOD_BUCKET_SIZE)},${Math.floor(y / FOOD_BUCKET_SIZE)}`; }

wss.on("connection", ws => {
  let player = null;
  ws.on("message", raw => {
    let msg;
    try { msg = JSON.parse(raw.toString()); } catch { return; }
    if (msg.type === "join" && !player) {
      player = spawnPlayer(ws, msg.name);
      send(ws, JSON.stringify({ type: "welcome", id: player.id, world: WORLD, maxCells: MAX_CELLS }));
      return;
    }
    if (!player) return;
    if (msg.type === "move") {
      const now = Date.now();
      if (now - player.lastMove < 30) return;
      player.lastMove = now;
      const x = Number(msg.x), y = Number(msg.y);
      if (!Number.isFinite(x) || !Number.isFinite(y)) return;
      for (const c of player.cells) {
        c.targetX = Math.max(0, Math.min(WORLD.width, x));
        c.targetY = Math.max(0, Math.min(WORLD.height, y));
      }
    } else if (msg.type === "split") split(player, Number(msg.x) || 1, Number(msg.y) || 0, !!msg.all);
    else if (msg.type === "feed") feed(player, Number(msg.x) || 1, Number(msg.y) || 0);
  });
  ws.on("close", () => { if (player) players.delete(player.id); });
  ws.on("error", () => { if (player) players.delete(player.id); });
});

function update() {
  const now = Date.now();
  for (const p of players.values()) {
    for (const c of p.cells) {
      const dx = c.targetX - c.x, dy = c.targetY - c.y, d = Math.hypot(dx, dy) || 1;
      const speed = Math.max(2.2, 8.5 / Math.pow(c.mass / 100, 0.13));
      c.vx += (dx / d * speed - c.vx) * 0.12;
      c.vy += (dy / d * speed - c.vy) * 0.12;
      c.x = Math.max(radius(c.mass), Math.min(WORLD.width - radius(c.mass), c.x + c.vx));
      c.y = Math.max(radius(c.mass), Math.min(WORLD.height - radius(c.mass), c.y + c.vy));
      c.vx *= 0.88; c.vy *= 0.88;
    }
  }

  for (const f of food) if (f.ejected) {
    f.x += f.vx || 0; f.y += f.vy || 0;
    f.vx = (f.vx || 0) * 0.94; f.vy = (f.vy || 0) * 0.94;
  }

  // Spatial buckets avoid testing every cell against every food pellet.
  const buckets = new Map();
  for (let i = 0; i < food.length; i++) {
    const f = food[i], key = bucketKey(f.x, f.y);
    let bucket = buckets.get(key);
    if (!bucket) buckets.set(key, bucket = []);
    bucket.push(i);
  }
  const consumed = new Set();
  // Ejected mass feeds nearby viruses; once a virus reaches its cap it buds a new one.
  for (let fi=food.length-1;fi>=0;fi--) {
    const f=food[fi];
    if (!f.ejected) continue;
    for (const v of viruses) {
      const dx=f.x-v.x,dy=f.y-v.y;
      if (dx*dx+dy*dy < (v.r+f.r)*(v.r+f.r)) {
        v.mass += 8;
        v.r = 34 + Math.sqrt(v.mass)*2.2;
        consumed.add(fi);
        if (v.mass >= VIRUS_MAX_MASS) {
          const angle=rand(0,Math.PI*2),dist=v.r+28;
          viruses.push(makeVirus(
            Math.max(100,Math.min(WORLD.width-100,v.x+Math.cos(angle)*dist)),
            Math.max(100,Math.min(WORLD.height-100,v.y+Math.sin(angle)*dist)),
            VIRUS_MIN_MASS
          ));
          v.mass=VIRUS_MIN_MASS;
          v.r=34+Math.sqrt(v.mass)*2.2;
        }
        break;
      }
    }
  }
  for (const p of players.values()) for (const c of p.cells) {
    const reach = radius(c.mass) + 7;
    const range = Math.ceil(reach / FOOD_BUCKET_SIZE);
    const bx = Math.floor(c.x / FOOD_BUCKET_SIZE), by = Math.floor(c.y / FOOD_BUCKET_SIZE);
    for (let ox = -range; ox <= range; ox++) for (let oy = -range; oy <= range; oy++) {
      const bucket = buckets.get(`${bx + ox},${by + oy}`);
      if (!bucket) continue;
      for (const index of bucket) {
        if (consumed.has(index)) continue;
        const f = food[index], dx = c.x - f.x, dy = c.y - f.y;
        if (dx * dx + dy * dy < (radius(c.mass) + f.r) ** 2) {
          c.mass += f.ejected ? 12 : 1.5;
          consumed.add(index);
        }
      }
    }
  }
  if (consumed.size) {
    const remaining = [];
    for (let i = 0; i < food.length; i++) if (!consumed.has(i)) remaining.push(food[i]);
    food.length = 0;
    food.push(...remaining);
    for (let i = 0; i < consumed.size; i++) food.push(makeFood());
  }

  // Virus contact bursts sufficiently large cells into a fan of smaller cells.
  for (const p of players.values()) {
    for (const c of [...p.cells]) {
      for (const v of viruses) {
        const dx=c.x-v.x,dy=c.y-v.y,reach=radius(c.mass)+v.r;
        if (c.mass>=120 && dx*dx+dy*dy<reach*reach) {
          burstCell(p,c,v);
          break;
        }
      }
    }
  }

  const list = [...players.values()];

  // Cell separation/merging is less frequent than movement simulation.
  // This avoids spending a full collision pass on every 50 ms server tick.
  if (now - lastMergeCheck >= MERGE_CHECK_MS) {
  lastMergeCheck = now;

  // Broad-phase cell collision grid: compare nearby cells only, not every
  // cell against every other cell. This is especially important after splits.
  const CELL_BUCKET = 320;
  const cellBuckets = new Map();
  const entries = [];
  let maxRadius = 0;
  for (const owner of list) for (const cell of owner.cells) {
    maxRadius = Math.max(maxRadius, radius(cell.mass));
    const entry = { owner, cell, index: entries.length };
    entries.push(entry);
    const key = `${Math.floor(cell.x / CELL_BUCKET)},${Math.floor(cell.y / CELL_BUCKET)}`;
    let bucket = cellBuckets.get(key);
    if (!bucket) cellBuckets.set(key, bucket = []);
    bucket.push(entry);
  }
  const dead = new Set();
  const radiusRange = Math.max(1, Math.ceil((maxRadius * 2) / CELL_BUCKET));
  for (const a of entries) {
    if (dead.has(a.cell)) continue;
    const ax = Math.floor(a.cell.x / CELL_BUCKET), ay = Math.floor(a.cell.y / CELL_BUCKET);
    for (let ox = -radiusRange; ox <= radiusRange; ox++) {
      for (let oy = -radiusRange; oy <= radiusRange; oy++) {
        const bucket = cellBuckets.get(`${ax + ox},${ay + oy}`);
        if (!bucket) continue;
        for (const b of bucket) {
          if (b.index <= a.index || dead.has(b.cell)) continue;
          const dx = b.cell.x - a.cell.x, dy = b.cell.y - a.cell.y;
          const distanceSq = dx * dx + dy * dy;
          if (a.owner === b.owner) {
            const overlap = radius(a.cell.mass) + radius(b.cell.mass) - Math.sqrt(distanceSq);
            if (overlap <= 0) continue;
            if (now - Math.max(a.cell.born, b.cell.born) > 9000) {
              // Once recombination is allowed, ease the pair together over 2.4s.
              // Transfer mass gradually as the cells converge so the merge is visible.
              const duration = 2400;
              if (!a.cell.mergeStarted || !b.cell.mergeStarted) {
                a.cell.mergeStarted = b.cell.mergeStarted = now;
                a.cell.mergeMass = b.cell.mass;
                a.cell.mergeTransferred = 0;
              }
              const progress = Math.min(1, (now - Math.max(a.cell.mergeStarted, b.cell.mergeStarted)) / duration);
              const eased = progress * progress * (3 - 2 * progress);
              const distance = Math.sqrt(distanceSq) || 0.01;
              const centerX = (a.cell.x * a.cell.mass + b.cell.x * b.cell.mass) / (a.cell.mass + b.cell.mass);
              const centerY = (a.cell.y * a.cell.mass + b.cell.y * b.cell.mass) / (a.cell.mass + b.cell.mass);
              const pull = 0.045 + eased * 0.13;
              a.cell.x += (centerX - a.cell.x) * pull;
              a.cell.y += (centerY - a.cell.y) * pull;
              b.cell.x += (centerX - b.cell.x) * pull;
              b.cell.y += (centerY - b.cell.y) * pull;
              const desiredTransfer = (a.cell.mergeMass || 0) * eased;
              const transfer = Math.max(0, desiredTransfer - (a.cell.mergeTransferred || 0));
              a.cell.mass += transfer;
              b.cell.mass = Math.max(0.01, b.cell.mass - transfer);
              a.cell.mergeTransferred = desiredTransfer;
              if (progress >= 1) {
                a.cell.mass += b.cell.mass;
                dead.add(b.cell);
              }
            } else {
              a.cell.mergeStarted = 0;
              b.cell.mergeStarted = 0;
              a.cell.mergeMass = 0;
              a.cell.mergeTransferred = 0;
              const distance = Math.sqrt(distanceSq) || 0.01;
              const push = overlap * 0.08;
              a.cell.x -= dx / distance * push;
              a.cell.y -= dy / distance * push;
              b.cell.x += dx / distance * push;
              b.cell.y += dy / distance * push;
            }
          } else {
            const ar = radius(a.cell.mass), br = radius(b.cell.mass);
            if (a.cell.mass > b.cell.mass * 1.18 && distanceSq < (ar - br * 0.25) ** 2) {
              a.cell.mass += b.cell.mass * 0.9;
              dead.add(b.cell);
            } else if (b.cell.mass > a.cell.mass * 1.18 && distanceSq < (br - ar * 0.25) ** 2) {
              b.cell.mass += a.cell.mass * 0.9;
              dead.add(a.cell);
              break;
            }
          }
        }
      }
    }
  }
  if (dead.size) {
    for (const p of list) {
      if (!p.cells.some(c => dead.has(c))) continue;
      p.cells = p.cells.filter(c => !dead.has(c));
      if (!p.cells.length) p.cells.push(spawnCell(rand(500,WORLD.width-500), rand(500,WORLD.height-500), 1000));
    }
  }
  }

  // Serialize the shared player snapshot once per tick instead of once per client.
  const playerSnapshot = list.map(q => ({
    id:q.id, name:q.name, color:q.color, score:Math.floor(totalMass(q)),
    cells:q.cells.map(c=>({id:c.id,x:c.x,y:c.y,mass:c.mass,r:radius(c.mass)}))
  }));
  const virusSnapshot=viruses.map(v=>({id:v.id,x:v.x,y:v.y,r:v.r,mass:v.mass,spikes:v.spikes}));
  for (const p of list) {
    if (p.ws.readyState !== WebSocket.OPEN || p.ws.bufferedAmount > 512 * 1024) continue;
    const c = p.cells[0] || { x: WORLD.width/2, y: WORLD.height/2 };
    const visibleFood = food.filter(f => {
      const dx=f.x-c.x, dy=f.y-c.y;
      return dx*dx+dy*dy < 2600*2600;
    });
    // Send the full small virus set so camera zoom/viewport changes never hide
    // viruses because of a stale server-side visibility radius.
    const visibleViruses=virusSnapshot;
    send(p.ws, JSON.stringify({ type:"state", self:p.id, players:playerSnapshot, food:visibleFood, viruses:visibleViruses }));
  }
}
setInterval(update, 1000 / TICK_RATE);

server.listen(PORT, "0.0.0.0", () => console.log(`Gota Mobile server listening on ${PORT}`));
