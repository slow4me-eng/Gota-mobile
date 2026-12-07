const express = require("express");
const http = require("http");
const WebSocket = require("ws");
const crypto = require("crypto");

const app = express();
const server = http.createServer(app);
const wss = new WebSocket.Server({ server, perMessageDeflate: false, maxPayload: 16 * 1024 });
const PORT = process.env.PORT || 3000;
// Tunable Gota-inspired physics. These are our own starting values, not
// claimed copies of Gota's unpublished server constants.
const PHYSICS = {
  tickRate: 30,
  steeringAcceleration: 0.26,
  steeringDrag: 0.92,
  baseSpeed: 12,
  massSpeedExponent: 0.09,
  splitLaunchSpeed: 32,
  splitLaunchDrag: 0.92,
  splitInputCooldownMs: 25,
  mergeDelayMs: 10000,
  minimumSplitMass: 36
};

const WORLD = { width: 9000, height: 9000 };
const TICK_RATE = PHYSICS.tickRate;
const players = new Map();
const food = [];
const viruses = [];
const MAX_CELLS = 256;
const VIRUS_COUNT = 4;
const VIRUS_MAX_MASS = 150;
const VIRUS_MIN_MASS = 100;
const MERGE_CHECK_MS = 33;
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

function spawnCell(x, y, mass = 80000) {
  return { id: crypto.randomUUID(), x, y, mass, vx: 0, vy: 0, launchVx: 0, launchVy: 0, targetX: x, targetY: y, born: Date.now() };
}
function spawnPlayer(ws, name) {
  const id = crypto.randomUUID();
  const x = rand(1000, WORLD.width - 1000), y = rand(1000, WORLD.height - 1000);
  const player = { id, ws, name: String(name || "Player").slice(0, 18), color: `hsl(${Math.floor(rand(0,360))} 78% 58%)`, cells: [spawnCell(x, y, 80000)], score: 80000, lastSplit: 0, lastFeed: 0, lastMove: 0 };
  players.set(id, player);
  return player;
}
function spawnAgnozia(owner) {
  const angle = rand(0, Math.PI * 2);
  const bot = {
    id: crypto.randomUUID(), ws: null, name: "Agnozia",
    color: "#b58cff", isBot: true, ownerId: owner.id,
    cells: [spawnCell(owner.cells[0].x + Math.cos(angle) * 180, owner.cells[0].y + Math.sin(angle) * 180, 20000)],
    score: 20000, lastSplit: 0, lastFeed: 0, lastMove: 0,
    brainAt: 0, mode: "follow", transferCooldown: 0, lastBotSplit: 0
  };
  players.set(bot.id, bot);
  return bot;
}
function radius(mass) { return Math.sqrt(mass) * 4.1; }
function makeVirus(x = rand(250, WORLD.width - 250), y = rand(250, WORLD.height - 250), mass = VIRUS_MIN_MASS) {
  return { id: crypto.randomUUID(), x, y, mass, r: 34 + Math.sqrt(mass) * 2.2, spikes: 16 };
}
function relocateVirus(v, awayX = v.x, awayY = v.y) {
  let x, y, tries = 0;
  do {
    x = rand(350, WORLD.width - 350);
    y = rand(350, WORLD.height - 350);
    tries++;
  } while (tries < 30 && Math.hypot(x-awayX,y-awayY) < 2800);
  v.x = x; v.y = y; v.mass = VIRUS_MIN_MASS;
  v.r = 34 + Math.sqrt(v.mass) * 2.2;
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
  relocateVirus(virus, cell.x, cell.y);
  player.cells.splice(index, 1);
  const baseAngle = Math.atan2(cell.y - virus.y, cell.x - virus.x);
  const pieceMass = total / pieces;
  for (let i=0;i<pieces;i++) {
    const angle = baseAngle + (Math.PI * 2 * i / pieces);
    const distance = virus.r + radius(pieceMass) * 0.8;
    const c = spawnCell(cell.x + Math.cos(angle)*distance, cell.y + Math.sin(angle)*distance, pieceMass);
    c.launchVx = Math.cos(angle) * PHYSICS.splitLaunchSpeed * 0.9;
    c.launchVy = Math.sin(angle) * PHYSICS.splitLaunchSpeed * 0.9;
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
  if (now - p.lastSplit < PHYSICS.splitInputCooldownMs || p.cells.length >= MAX_CELLS) return;
  p.lastSplit = now;
  const dx = Number.isFinite(x) ? x : 1, dy = Number.isFinite(y) ? y : 0;
  const len = Math.hypot(dx, dy) || 1, nx = dx / len, ny = dy / len;
  const eligible = p.cells.filter(c => c.mass >= PHYSICS.minimumSplitMass);
  if (!eligible.length) return;
  for (const c of eligible) {
    if (p.cells.length >= MAX_CELLS) break;
    if (!p.cells.includes(c) || c.mass < PHYSICS.minimumSplitMass) continue;
    const half = c.mass / 2;
    c.mass = half;
    const child = spawnCell(
      c.x + nx * radius(half) * 1.55,
      c.y + ny * radius(half) * 1.55,
      half
    );
    child.launchVx = nx * PHYSICS.splitLaunchSpeed;
    child.launchVy = ny * PHYSICS.splitLaunchSpeed;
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
      child.launchVx = nx * PHYSICS.splitLaunchSpeed * 0.82; child.launchVy = ny * PHYSICS.splitLaunchSpeed * 0.82;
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

function runAgnoziaBrain(bot, now) {
  const owner = players.get(bot.ownerId);
  if (!owner || owner.isBot || !owner.cells.length) return;
  if (now - bot.brainAt < 90) return;
  bot.brainAt = now;

  const ownerCells = owner.cells;
  const largestOwner = ownerCells.reduce((a,b) => a.mass > b.mass ? a : b);
  const botCell = bot.cells.reduce((a,b) => a.mass > b.mass ? a : b);
  if (!owner.splitrunEnabled) {
    const tx = owner.cells.reduce((a,b) => a.mass > b.mass ? a : b).targetX;
    const ty = owner.cells.reduce((a,b) => a.mass > b.mass ? a : b).targetY;
    const dx = botCell.x - largestOwner.x, dy = botCell.y - largestOwner.y;
    const len = Math.hypot(dx,dy) || 1;
    botCell.targetX = Math.max(0,Math.min(WORLD.width,tx + dx/len*240));
    botCell.targetY = Math.max(0,Math.min(WORLD.height,ty + dy/len*240));
    bot.mode = "follow";
    return;
  }
  const smallestOwner = ownerCells
    .filter(c => c.mass >= 36 && c.mass <= largestOwner.mass * 1.05 && botCell.mass > c.mass * 1.18)
    .sort((a,b) => a.mass - b.mass)[0];
  const returnCell = bot.cells.find(c => c.returnToOwner);
  const pending = bot.cells.find(c => c.pendingReturn);

  // In active splitrun, Agnozia actively splits toward the owner's main group.
  // This creates a clearly designated return piece rather than waiting passively.
  if (now - bot.lastBotSplit > 700 && bot.cells.length < 8 &&
      botCell.mass >= 240 && largestOwner.mass > botCell.mass * 0.62) {
    const dx = largestOwner.x - botCell.x, dy = largestOwner.y - botCell.y;
    const len = Math.hypot(dx,dy) || 1, half = botCell.mass / 2;
    botCell.mass = half;
    const child = spawnCell(botCell.x + dx/len * radius(half) * 1.5,
      botCell.y + dy/len * radius(half) * 1.5, half);
    child.launchVx = dx/len * PHYSICS.splitLaunchSpeed;
    child.launchVy = dy/len * PHYSICS.splitLaunchSpeed;
    child.targetX = largestOwner.x; child.targetY = largestOwner.y;
    child.returnToOwner = true;
    bot.cells.push(child);
    bot.lastBotSplit = now;
  }

  // Return a controlled half-split only when the owner's largest cell can eat it.
  if (pending && now > bot.transferCooldown) {
    const childMass = pending.mass / 2;
    if (largestOwner.mass > childMass * 1.2 && bot.cells.length < MAX_CELLS) {
      pending.mass = childMass;
      const dx = largestOwner.x - pending.x, dy = largestOwner.y - pending.y;
      const len = Math.hypot(dx,dy) || 1;
      const child = spawnCell(pending.x + dx/len * radius(childMass) * 1.45,
        pending.y + dy/len * radius(childMass) * 1.45, childMass);
      child.launchVx = dx/len * PHYSICS.splitLaunchSpeed;
      child.launchVy = dy/len * PHYSICS.splitLaunchSpeed;
      child.targetX = largestOwner.x; child.targetY = largestOwner.y;
      child.returnToOwner = true;
      bot.cells.push(child);
      pending.pendingReturn = false;
      bot.transferCooldown = now + 1800;
      bot.mode = "return";
    } else {
      pending.targetX = largestOwner.x;
      pending.targetY = largestOwner.y;
    }
  }

  if (returnCell) {
    returnCell.targetX = largestOwner.x;
    returnCell.targetY = largestOwner.y;
    bot.mode = "return";
  } else if (smallestOwner && now > bot.transferCooldown) {
    // Stay close to the user's smallest split piece, approaching from its movement side.
    const dx = smallestOwner.x - botCell.x, dy = smallestOwner.y - botCell.y;
    const len = Math.hypot(dx,dy) || 1;
    botCell.targetX = Math.max(0, Math.min(WORLD.width, smallestOwner.x - dx/len * (radius(smallestOwner.mass)*0.45)));
    botCell.targetY = Math.max(0, Math.min(WORLD.height, smallestOwner.y - dy/len * (radius(smallestOwner.mass)*0.45)));
    bot.mode = "setup";
  } else {
    // Formation follow: keep Agnozia near the owner's main mass without stacking.
    const dx = botCell.x - largestOwner.x, dy = botCell.y - largestOwner.y;
    const len = Math.hypot(dx,dy) || 1;
    botCell.targetX = largestOwner.x + dx/len * 230;
    botCell.targetY = largestOwner.y + dy/len * 230;
    bot.mode = "follow";
  }
}

wss.on("connection", ws => {
  let player = null, twin = null, activeId = null;
  ws.on("message", raw => {
    let msg;
    try { msg = JSON.parse(raw.toString()); } catch { return; }
    if (msg.type === "join" && !player) {
      player = spawnPlayer(ws, msg.name);
      twin = spawnPlayer(ws, msg.name);
      twin.color = player.color;
      player.groupId = player.id;
      twin.groupId = player.id;
      twin.isTwin = true;
      const primaryCell = player.cells[0], twinCell = twin.cells[0];
      twinCell.x = Math.max(100, Math.min(WORLD.width-100, primaryCell.x + 260));
      twinCell.y = Math.max(100, Math.min(WORLD.height-100, primaryCell.y));
      twinCell.targetX = twinCell.x; twinCell.targetY = twinCell.y;
      activeId = player.id;
      send(ws, JSON.stringify({ type: "welcome", id: player.id, twinId: twin.id, activeId, world: WORLD, maxCells: MAX_CELLS }));
      return;
    }
    if (!player) return;
    if (msg.type === "switch") {
      activeId = activeId === player.id ? twin.id : player.id;
      send(ws, JSON.stringify({ type:"active", activeId }));
      return;
    }
    const controlled = activeId === twin?.id ? twin : player;
    if (msg.type === "splitrun") {
      controlled.splitrunEnabled = !!msg.enabled;
      send(ws, JSON.stringify({ type: "splitrun", enabled: controlled.splitrunEnabled }));
    } else if (msg.type === "move") {
      const now = Date.now();
      if (msg.stop) {
        controlled.moving = false;
        controlled.regrouping = true;
        for (const c of controlled.cells) { c.launchVx = 0; c.launchVy = 0; }
        return;
      }
      if (now - controlled.lastMove < 30) return;
      controlled.lastMove = now;
      const dx = Number(msg.dx), dy = Number(msg.dy);
      if (!Number.isFinite(dx) || !Number.isFinite(dy)) return;
      controlled.moving = Math.hypot(dx,dy) > 0.05;
      controlled.regrouping = false;
      if (!controlled.moving) return;
      for (const c of controlled.cells) {
        c.targetX = Math.max(0, Math.min(WORLD.width, c.x + dx * 1200));
        c.targetY = Math.max(0, Math.min(WORLD.height, c.y + dy * 1200));
      }
    } else if (msg.type === "split") split(controlled, Number.isFinite(Number(msg.x)) ? Number(msg.x) : 1, Number.isFinite(Number(msg.y)) ? Number(msg.y) : 0, !!msg.all);
    else if (msg.type === "feed") feed(controlled, Number.isFinite(Number(msg.x)) ? Number(msg.x) : 1, Number.isFinite(Number(msg.y)) ? Number(msg.y) : 0);
  });
  const removeOwner = () => {
    if (!player) return;
    players.delete(player.id);
    if (twin) players.delete(twin.id);
    for (const [id, q] of players) if (q.isBot && q.ownerId === player.id) players.delete(id);
  };
  ws.on("close", removeOwner);
  ws.on("error", removeOwner);
});

let tickMetricCount = 0, tickMetricTotal = 0, tickMetricMax = 0, tickMetricLastLog = Date.now();
function update() {
  const tickStarted = process.hrtime.bigint();
  const now = Date.now();
  for (const p of players.values()) if (p.isBot) runAgnoziaBrain(p, now);
  for (const p of players.values()) {
    if (p.regrouping && p.cells.length > 1) {
      const cx = p.cells.reduce((n,c)=>n+c.x,0) / p.cells.length;
      const cy = p.cells.reduce((n,c)=>n+c.y,0) / p.cells.length;
      for (const c of p.cells) { c.targetX = cx; c.targetY = cy; }
    }
    for (const c of p.cells) {
      const dx = c.targetX - c.x, dy = c.targetY - c.y, d = Math.hypot(dx, dy) || 1;
      const normalSpeed = Math.max(2.4, PHYSICS.baseSpeed / Math.pow(Math.max(1, c.mass) / 100, PHYSICS.massSpeedExponent));
      const speed = p.regrouping ? Math.max(7, normalSpeed * 1.8) : normalSpeed;
      const acceleration = p.regrouping ? Math.min(0.48, PHYSICS.steeringAcceleration * 1.9) : PHYSICS.steeringAcceleration;
      c.vx += (dx / d * speed - c.vx) * acceleration;
      c.vy += (dy / d * speed - c.vy) * acceleration;
      // Split launch is independent from steering so the normal follow force
      // cannot cancel the attack impulse immediately.
      c.x = Math.max(radius(c.mass), Math.min(WORLD.width - radius(c.mass), c.x + c.vx + c.launchVx));
      c.y = Math.max(radius(c.mass), Math.min(WORLD.height - radius(c.mass), c.y + c.vy + c.launchVy));
      c.vx *= PHYSICS.steeringDrag; c.vy *= PHYSICS.steeringDrag;
      c.launchVx *= PHYSICS.splitLaunchDrag; c.launchVy *= PHYSICS.splitLaunchDrag;
      if (Math.abs(c.launchVx) < 0.04) c.launchVx = 0;
      if (Math.abs(c.launchVy) < 0.04) c.launchVy = 0;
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
            const mergeReady = now - Math.max(a.cell.born, b.cell.born) >= PHYSICS.mergeDelayMs;
            if (mergeReady) {
              // Keep the existing slow approach, but merge on the first
              // server collision tick where eligible cells overlap.
              a.cell.mass += b.cell.mass;
              dead.add(b.cell);
            } else {
              // Before the merge timer expires, gently keep the pieces apart.
              const distance = Math.sqrt(distanceSq) || 0.01;
              const push = overlap * (a.owner.regrouping ? 0 : 0.08);
              a.cell.x -= dx / distance * push;
              a.cell.y -= dy / distance * push;
              b.cell.x += dx / distance * push;
              b.cell.y += dy / distance * push;
            }
          } else if ((a.owner.isBot && a.owner.ownerId === b.owner.id) || (b.owner.isBot && b.owner.ownerId === a.owner.id)) {
            const botEntry = a.owner.isBot ? a : b;
            const humanEntry = a.owner.isBot ? b : a;
            const botCell = botEntry.cell, humanCell = humanEntry.cell;
            const humanLargest = humanEntry.owner.cells.reduce((x,y) => x.mass > y.mass ? x : y);
            const ar = radius(botCell.mass), br = radius(humanCell.mass);
            const overlap = ar + br - Math.sqrt(distanceSq);
            if (overlap > 0 && botCell.returnToOwner && humanCell.mass > botCell.mass * 1.18 &&
                distanceSq < (br - ar * 0.25) ** 2) {
              humanCell.mass += botCell.mass * 0.9;
              dead.add(botCell);
              botCell.returnToOwner = false;
            } else if (overlap > 0 && !botCell.returnToOwner &&
                botCell.mass > humanCell.mass * 1.18) {
              botCell.mass += humanCell.mass * 0.9;
              botCell.pendingReturn = true;
              dead.add(humanCell);
              botEntry.owner.transferCooldown = now + 900;
            } else if (overlap > 0) {
              const distance = Math.sqrt(distanceSq) || 0.01;
              const push = overlap * 0.08;
              botCell.x -= (humanCell.x - botCell.x) / distance * push;
              botCell.y -= (humanCell.y - botCell.y) / distance * push;
              humanCell.x += (humanCell.x - botCell.x) / distance * push;
              humanCell.y += (humanCell.y - botCell.y) / distance * push;
            }
          } else {
            const ar = radius(a.cell.mass), br = radius(b.cell.mass);
            if (a.cell.mass > b.cell.mass * 1.10 && distanceSq < (ar - br * 0.15) ** 2) {
              a.cell.mass += b.cell.mass;
              dead.add(b.cell);
            } else if (b.cell.mass > a.cell.mass * 1.10 && distanceSq < (br - ar * 0.15) ** 2) {
              b.cell.mass += a.cell.mass;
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
      if (!p.cells.length) p.cells.push(spawnCell(rand(500,WORLD.width-500), rand(500,WORLD.height-500), 80000));
    }
  }
  }

  // Serialize the shared player snapshot once per tick instead of once per client.
  const playerSnapshot = list.map(q => ({
    id:q.id, name:q.name, color:q.color, score:Math.floor(totalMass(q)),
    isBot:!!q.isBot, ownerId:q.ownerId || null,
    cells:q.cells.map(c=>({id:c.id,x:c.x,y:c.y,vx:c.vx+c.launchVx,vy:c.vy+c.launchVy,mass:c.mass,r:radius(c.mass)}))
  }));
  const virusSnapshot=viruses.map(v=>({id:v.id,x:v.x,y:v.y,r:v.r,mass:v.mass,spikes:v.spikes}));
  // Index food once, then query nearby buckets for each player instead of scanning all food.
  const networkFoodBuckets = new Map();
  for (const f of food) {
    const key = bucketKey(f.x, f.y);
    let bucket = networkFoodBuckets.get(key);
    if (!bucket) networkFoodBuckets.set(key, bucket = []);
    bucket.push(f);
  }
  const networkRange = Math.ceil(2600 / FOOD_BUCKET_SIZE);
  for (const p of list) {
    if (!p.ws || p.ws.readyState !== WebSocket.OPEN || p.ws.bufferedAmount > 512 * 1024) continue;
    if (p.isTwin) continue;
    const cameraCells = p.cells.length ? p.cells : [{ x: WORLD.width/2, y: WORLD.height/2 }];
    const candidateFood = new Set();
    for (const c of cameraCells) {
      const bx = Math.floor(c.x / FOOD_BUCKET_SIZE), by = Math.floor(c.y / FOOD_BUCKET_SIZE);
      for (let ox=-networkRange; ox<=networkRange; ox++) for (let oy=-networkRange; oy<=networkRange; oy++) {
        const bucket = networkFoodBuckets.get((bx+ox) + "," + (by+oy));
        if (bucket) for (const f of bucket) candidateFood.add(f);
      }
    }
    const visibleFood = [];
    for (const f of candidateFood) {
      for (const c of cameraCells) {
        const dx=f.x-c.x, dy=f.y-c.y;
        if (dx*dx+dy*dy < 2600*2600) { visibleFood.push(f); break; }
      }
    }
    // Send the full small virus set so camera zoom/viewport changes never hide
    // viruses because of a stale server-side visibility radius.
    const visibleViruses=virusSnapshot;
    send(p.ws, JSON.stringify({ type:"state", self:p.id, players:playerSnapshot, food:visibleFood, viruses:visibleViruses }));
  }
  const tickMs = Number(process.hrtime.bigint() - tickStarted) / 1e6;
  tickMetricCount++; tickMetricTotal += tickMs; tickMetricMax = Math.max(tickMetricMax, tickMs);
  if (now - tickMetricLastLog >= 10000) {
    console.log("[perf] tick avg=" + (tickMetricTotal / tickMetricCount).toFixed(2) + "ms max=" + tickMetricMax.toFixed(2) + "ms players=" + players.size + " food=" + food.length);
    tickMetricCount = 0; tickMetricTotal = 0; tickMetricMax = 0; tickMetricLastLog = now;
  }
}
setInterval(update, 1000 / TICK_RATE);

server.listen(PORT, "0.0.0.0", () => console.log(`Gota Mobile server listening on ${PORT}`));
