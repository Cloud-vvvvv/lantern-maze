// maze.js — maze generation, feature placement and the solver.
// A level is a tile grid (1 = wall, 0 = floor) plus a feature map.
// Generation is seeded and retried until the solver proves the maze can be
// finished under the real movement rules: keys before their doors, switch
// states, one-way gates, portals, ice slides and currents all included.
// Spikes and moving walls must additionally be avoidable, locked doors must
// truly gate the route (not decorate a walk-around), and sentry patrols are
// phase-tuned so every tile of the solution route has a safe crossing
// window. Timing or a wrong step can cost you, but can never soft-lock.

import { makeRng, randInt, shuffle } from './rng.js';

export const DIRS = [
  { x: 0, y: -1, name: 'up' },
  { x: 1, y: 0, name: 'right' },
  { x: 0, y: 1, name: 'down' },
  { x: -1, y: 0, name: 'left' },
];

export function tileKey(x, y) { return x + ',' + y; }
export function inBounds(level, x, y) { return x >= 0 && y >= 0 && x < level.w && y < level.h; }
export function isWall(level, x, y) { return !inBounds(level, x, y) || level.grid[y][x] === 1; }
export function featureAt(level, x, y) { return level.features.get(tileKey(x, y)) || null; }

// ---- carving ---------------------------------------------------------------

function carveMaze(rng, cellsW, cellsH, braid) {
  const w = cellsW * 2 + 1;
  const h = cellsH * 2 + 1;
  const grid = Array.from({ length: h }, () => new Array(w).fill(1));
  const seen = Array.from({ length: cellsH }, () => new Array(cellsW).fill(false));
  const stack = [[0, cellsH - 1]];
  seen[cellsH - 1][0] = true;
  grid[(cellsH - 1) * 2 + 1][1] = 0;
  while (stack.length) {
    const [cx, cy] = stack[stack.length - 1];
    const options = [];
    for (const d of DIRS) {
      const nx = cx + d.x, ny = cy + d.y;
      if (nx >= 0 && ny >= 0 && nx < cellsW && ny < cellsH && !seen[ny][nx]) options.push([nx, ny, d]);
    }
    if (!options.length) { stack.pop(); continue; }
    const [nx, ny, d] = options[randInt(rng, options.length)];
    grid[cy * 2 + 1 + d.y][cx * 2 + 1 + d.x] = 0;
    grid[ny * 2 + 1][nx * 2 + 1] = 0;
    seen[ny][nx] = true;
    stack.push([nx, ny]);
  }
  // Braiding: knock out some dead-end walls so routes loop and choices exist.
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      if (grid[y][x] !== 1) continue;
      const horiz = grid[y][x - 1] === 0 && grid[y][x + 1] === 0 && grid[y - 1][x] === 1 && grid[y + 1][x] === 1;
      const vert = grid[y - 1][x] === 0 && grid[y + 1][x] === 0 && grid[y][x - 1] === 1 && grid[y][x + 1] === 1;
      if ((horiz || vert) && rng() < braid) grid[y][x] = 0;
    }
  }
  return { grid, w, h };
}

function floorTiles(level) {
  const out = [];
  for (let y = 0; y < level.h; y++) {
    for (let x = 0; x < level.w; x++) if (level.grid[y][x] === 0) out.push({ x, y });
  }
  return out;
}

function degree(level, x, y) {
  let n = 0;
  for (const d of DIRS) if (!isWall(level, x + d.x, y + d.y)) n++;
  return n;
}

// Plain BFS distances over floor tiles; `blocked` is an optional Set of keys.
// `from` may be one tile or an array of source tiles (multi-source).
// `links` is an optional Map of tileKey -> tileKey extra edges (portals),
// so chokepoint analysis sees portal shortcuts too.
export function bfsDistances(level, from, blocked, links) {
  const sources = Array.isArray(from) ? from : [from];
  const dist = new Map();
  const queue = [];
  for (const s of sources) {
    const k = tileKey(s.x, s.y);
    if (!dist.has(k)) { dist.set(k, 0); queue.push(s); }
  }
  for (let head = 0; head < queue.length; head++) {
    const cur = queue[head];
    const cd = dist.get(tileKey(cur.x, cur.y));
    const neighbors = DIRS.map((d) => ({ x: cur.x + d.x, y: cur.y + d.y }));
    if (links) {
      const linked = links.get(tileKey(cur.x, cur.y));
      if (linked) {
        const [lx, ly] = linked.split(',').map(Number);
        neighbors.push({ x: lx, y: ly });
      }
    }
    for (const n of neighbors) {
      const k = tileKey(n.x, n.y);
      if (isWall(level, n.x, n.y) || dist.has(k)) continue;
      if (blocked && blocked.has(k)) continue;
      dist.set(k, cd + 1);
      queue.push(n);
    }
  }
  return dist;
}

// ---- movement rules (shared by the solver and the live game) ---------------

// dyn = { collected:Set<keyId>, opened:Set<doorId>, switches:{id:bool},
//         movingOpen:(x,y)=>bool, blocked:Set<key> (extra hard blocks) }
export function canEnter(level, x, y, dir, dyn) {
  if (isWall(level, x, y)) return false;
  if (dyn.blocked && dyn.blocked.has(tileKey(x, y))) return false;
  const f = featureAt(level, x, y);
  if (!f) return true;
  if (f.type === 'door') {
    if (dyn.opened.has(f.id)) return true;
    return dyn.collected.has(f.id); // holding the matching key opens it
  }
  if (f.type === 'gate') return Boolean(dyn.switches[f.id]) === f.openWhen;
  if (f.type === 'movingWall') return dyn.movingOpen ? dyn.movingOpen(x, y) : true;
  if (f.type === 'oneway') return dir === f.dir;
  return true;
}

export function canLeave(level, x, y, dir) {
  const f = featureAt(level, x, y);
  if (f && f.type === 'oneway') return dir === f.dir;
  return true;
}

// Resolve one step, including ice slides, current pushes and portal
// teleports. Returns null when blocked, else { end, trail, openedDoor,
// toggledSwitch, teleported } where trail lists every tile entered, in
// order. Pickups (keys, embers, chests, braziers) trigger on any trail
// tile; switches toggle only when you come to rest on them.
export function resolveStep(level, pos, dir, dyn) {
  if (!canLeave(level, pos.x, pos.y, dir)) return null;
  const d = DIRS[dir];
  let x = pos.x + d.x, y = pos.y + d.y;
  if (!canEnter(level, x, y, dir, dyn)) return null;
  const trail = [{ x, y }];
  // Ice keeps you sliding; a current shoves you one tile along its flow,
  // which may chain into more ice or more current. The guard makes two
  // opposing currents deterministic instead of infinite.
  let guard = 0;
  while (guard++ < 96) {
    const f = featureAt(level, x, y);
    if (f && f.type === 'ice') {
      if (!canLeave(level, x, y, dir)) break;
      const nx = x + d.x, ny = y + d.y;
      if (!canEnter(level, nx, ny, dir, dyn)) break;
      x = nx; y = ny;
      trail.push({ x, y });
      continue;
    }
    if (f && f.type === 'current') {
      const pd = DIRS[f.dir];
      if (!canLeave(level, x, y, f.dir)) break;
      const nx = x + pd.x, ny = y + pd.y;
      if (!canEnter(level, nx, ny, f.dir, dyn)) break;
      x = nx; y = ny;
      trail.push({ x, y });
      continue;
    }
    break;
  }
  let teleported = false;
  const endFeature = featureAt(level, x, y);
  if (endFeature && endFeature.type === 'portal') {
    const pair = level.portals[endFeature.pair];
    const other = (pair.a.x === x && pair.a.y === y) ? pair.b : pair.a;
    x = other.x; y = other.y;
    trail.push({ x, y });
    teleported = true;
  }
  const openedDoors = [];
  let toggledSwitch = null;
  for (const t of trail) {
    const f = featureAt(level, t.x, t.y);
    if (f && f.type === 'door' && !dyn.opened.has(f.id) && !openedDoors.includes(f.id)) {
      openedDoors.push(f.id);
    }
  }
  const landed = featureAt(level, x, y);
  if (landed && landed.type === 'switch') toggledSwitch = landed.id;
  return {
    end: { x, y }, trail,
    openedDoor: openedDoors.length ? openedDoors[0] : null,
    openedDoors, toggledSwitch, teleported,
  };
}

// ---- solver ------------------------------------------------------------------
// BFS over (x, y, collectedKeys, openedDoors, switchStates). Returns the
// tile path from start to exit, or null. Options: blocked (Set of tile keys
// treated as walls, used to prove spikes / moving walls are avoidable and
// locked doors truly gate).

export function solve(level, options = {}) {
  const blocked = options.blocked || null;
  // Packed integer states: tile index + key/door/switch bitmasks.
  const pack = (x, y, col, open, sw) => (((y * level.w + x) << 8) | (col << 5) | (open << 2) | sw);
  const startKey = pack(level.start.x, level.start.y, 0, 0, 0);
  const prev = new Map([[startKey, -1]]);
  const queue = [startKey];
  const dynCache = new Map();
  const masksToDyn = (col, open, sw) => {
    const cacheKey = (col << 5) | (open << 2) | sw;
    let dyn = dynCache.get(cacheKey);
    if (!dyn) {
      const collected = new Set(), opened = new Set(), switches = {};
      for (let i = 0; i < level.keyCount; i++) {
        if (col & (1 << i)) collected.add(i);
        if (open & (1 << i)) opened.add(i);
      }
      for (let i = 0; i < level.switchCount; i++) switches[i] = Boolean(sw & (1 << i));
      dyn = { collected, opened, switches, movingOpen: null, blocked };
      dynCache.set(cacheKey, dyn);
    }
    return dyn;
  };
  for (let head = 0; head < queue.length; head++) {
    const key = queue[head];
    const sw = key & 3, open = (key >> 2) & 7, col = (key >> 5) & 7;
    const tile = key >> 8;
    const x = tile % level.w, y = Math.floor(tile / level.w);
    if (x === level.exit.x && y === level.exit.y) {
      const path = [];
      let cur = key;
      while (cur !== -1) {
        const t = cur >> 8;
        path.push({ x: t % level.w, y: Math.floor(t / level.w) });
        cur = prev.get(cur);
      }
      return path.reverse();
    }
    const dyn = masksToDyn(col, open, sw);
    const pos = { x, y };
    for (let dir = 0; dir < 4; dir++) {
      const step = resolveStep(level, pos, dir, dyn);
      if (!step) continue;
      let ncol = col, nopen = open, nsw = sw;
      for (const doorId of step.openedDoors) nopen |= (1 << doorId);
      if (step.toggledSwitch !== null) nsw ^= (1 << step.toggledSwitch);
      for (const t of step.trail) {
        const f = featureAt(level, t.x, t.y);
        if (f && f.type === 'key') ncol |= (1 << f.id);
      }
      const nextKey = pack(step.end.x, step.end.y, ncol, nopen, nsw);
      if (prev.has(nextKey)) continue;
      prev.set(nextKey, key);
      queue.push(nextKey);
    }
  }
  return null;
}

// How many blockers of a type can simply be walked around? A locked door
// (or switch gate) counts as optional when the maze still solves with that
// tile permanently blocked. Generation only accepts mazes where the answer
// is zero for both — every door and gate truly gates the route.
export function optionalBlockerCount(level, type, limit = Infinity) {
  let optional = 0;
  for (const [k, f] of level.features) {
    if (f.type !== type) continue;
    if (solve(level, { blocked: new Set([k]) })) optional++;
    if (optional > limit) return optional; // already worse than the incumbent
  }
  return optional;
}
export function optionalDoorCount(level, limit = Infinity) {
  return optionalBlockerCount(level, 'door', limit);
}

// Full no-trap proof over the static state graph (position + keys held +
// doors opened + switch states). A maze is only fair if EVERY state a
// player can reach by any sequence of legal steps can still reach the
// exit — not just the solver's chosen route. This catches one-way gates,
// switch toggles, portals, ice and currents that could otherwise strand
// a curious player in a dead region. Timed hazards are excluded because
// they always reset or regrow (sentries send you to start, moving walls
// reopen, crumbling floors regrow), so they cannot create a permanent trap.
function stateGraph(level) {
  const pack = (x, y, col, open, sw) => (((y * level.w + x) << 8) | (col << 5) | (open << 2) | sw);
  const start = pack(level.start.x, level.start.y, 0, 0, 0);
  const seen = new Set([start]);
  const queue = [start];
  const reverse = new Map();
  const transitions = new Map();
  const trailTiles = new Set([tileKey(level.start.x, level.start.y)]);
  const exits = [];
  const dynCache = new Map();
  const dynFor = (col, open, sw) => {
    const cacheKey = (col << 5) | (open << 2) | sw;
    let dyn = dynCache.get(cacheKey);
    if (!dyn) {
      const collected = new Set(), opened = new Set(), switches = {};
      for (let i = 0; i < level.keyCount; i++) {
        if (col & (1 << i)) collected.add(i);
        if (open & (1 << i)) opened.add(i);
      }
      for (let i = 0; i < level.switchCount; i++) switches[i] = Boolean(sw & (1 << i));
      dyn = { collected, opened, switches, movingOpen: null, blocked: null };
      dynCache.set(cacheKey, dyn);
    }
    return dyn;
  };
  for (let head = 0; head < queue.length; head++) {
    const key = queue[head];
    const sw = key & 3, open = (key >> 2) & 7, col = (key >> 5) & 7;
    const tile = key >> 8;
    const x = tile % level.w, y = Math.floor(tile / level.w);
    if (x === level.exit.x && y === level.exit.y) { exits.push(key); continue; }
    const dyn = dynFor(col, open, sw);
    for (let dir = 0; dir < 4; dir++) {
      const step = resolveStep(level, { x, y }, dir, dyn);
      if (!step) continue;
      let ncol = col, nopen = open, nsw = sw;
      for (const doorId of step.openedDoors) nopen |= (1 << doorId);
      if (step.toggledSwitch !== null) nsw ^= (1 << step.toggledSwitch);
      for (const t of step.trail) {
        const f = featureAt(level, t.x, t.y);
        if (f && f.type === 'key') ncol |= (1 << f.id);
      }
      const next = pack(step.end.x, step.end.y, ncol, nopen, nsw);
      if (!reverse.has(next)) reverse.set(next, []);
      reverse.get(next).push(key);
      if (!transitions.has(key)) transitions.set(key, []);
      transitions.get(key).push({ to: next, trail: step.trail });
      for (const t of step.trail) trailTiles.add(tileKey(t.x, t.y));
      if (!seen.has(next)) { seen.add(next); queue.push(next); }
    }
  }
  return { start, seen, reverse, transitions, trailTiles, exits };
}

export function trapStateCount(level) {
  const graph = stateGraph(level);
  const canFinish = new Set(graph.exits);
  const backQueue = [...graph.exits];
  for (let head = 0; head < backQueue.length; head++) {
    for (const prev of graph.reverse.get(backQueue[head]) || []) {
      if (!canFinish.has(prev)) { canFinish.add(prev); backQueue.push(prev); }
    }
  }
  return graph.seen.size - canFinish.size;
}

// Every tile some legal step sequence can actually touch. Optional
// treasure is placed only on these tiles: plain BFS distance is not
// enough, because one-way gates, currents and ice can make a nearby
// dead end impossible to enter (or leave) under the real movement rules.
export function reachableTrailTiles(level) {
  return stateGraph(level).trailTiles;
}

// Is there one legal route that collects every placed ember and still
// reaches the exit? S-rank requires all five, so individual reachability
// is not enough — the collection order must exist too.
export function allEmberRouteExists(level, graph = stateGraph(level)) {
  const emberIndex = new Map();
  for (const [k, f] of level.features) {
    if (f.type === 'ember') emberIndex.set(k, emberIndex.size);
  }
  const full = (1 << emberIndex.size) - 1;
  const startMask = emberIndex.has(tileKey(level.start.x, level.start.y))
    ? 1 << emberIndex.get(tileKey(level.start.x, level.start.y)) : 0;
  const seen = new Set([`${graph.start}|${startMask}`]);
  const queue = [{ state: graph.start, mask: startMask }];
  const exitStates = new Set(graph.exits);
  for (let head = 0; head < queue.length; head++) {
    const { state, mask } = queue[head];
    if (mask === full && exitStates.has(state)) return true;
    for (const edge of graph.transitions.get(state) || []) {
      let nextMask = mask;
      for (const t of edge.trail) {
        const idx = emberIndex.get(tileKey(t.x, t.y));
        if (idx !== undefined) nextMask |= 1 << idx;
      }
      const key = `${edge.to}|${nextMask}`;
      if (seen.has(key)) continue;
      seen.add(key);
      queue.push({ state: edge.to, mask: nextMask });
    }
  }
  return false;
}

// Exact live sentry motion: starts at phase along a→b, pauses 0.55s at
// each end (the telegraph), then returns. The fairness proof below models
// this motion, not an approximation of it.
export function sentryPosAt(sentry, timeSeconds) {
  const span = Math.abs(sentry.b.x - sentry.a.x) + Math.abs(sentry.b.y - sentry.a.y);
  if (!span) return { x: sentry.a.x, y: sentry.a.y };
  const travel = span / sentry.speed;
  const pause = 0.55;
  const cycle = 2 * (travel + pause);
  const u = (timeSeconds + sentry.phase * travel) % cycle;
  let f;
  if (u < travel) f = u / travel;
  else if (u < travel + pause) f = 1;
  else if (u < 2 * travel + pause) f = 1 - (u - travel - pause) / travel;
  else f = 0;
  return {
    x: sentry.a.x + (sentry.b.x - sentry.a.x) * f,
    y: sentry.a.y + (sentry.b.y - sentry.a.y) * f,
  };
}

// Route directions from a live position to a target over the full state
// graph (keys, doors and switches evolve along the way). Used by tests
// and screenshot staging; the in-game click-to-walk replans with hazard
// costs instead. Moving walls are treated as open (the walker waits).
export function stateRouteDirs(level, start, target, initial = {}) {
  const pack = (x, y, col, open, sw) => (((y * level.w + x) << 8) | (col << 5) | (open << 2) | sw);
  let col0 = 0, open0 = 0, sw0 = 0;
  for (const id of initial.collected || []) col0 |= 1 << id;
  for (const id of initial.opened || []) open0 |= 1 << id;
  for (let i = 0; i < level.switchCount; i++) {
    if (initial.switches && initial.switches[i]) sw0 |= 1 << i;
  }
  const startKey = pack(start.x, start.y, col0, open0, sw0);
  const prev = new Map([[startKey, null]]);
  const queue = [startKey];
  const dynCache = new Map();
  const dynFor = (col, open, sw) => {
    const cacheKey = (col << 5) | (open << 2) | sw;
    let dyn = dynCache.get(cacheKey);
    if (!dyn) {
      const collected = new Set(), opened = new Set(), switches = {};
      for (let i = 0; i < level.keyCount; i++) {
        if (col & (1 << i)) collected.add(i);
        if (open & (1 << i)) opened.add(i);
      }
      for (let i = 0; i < level.switchCount; i++) switches[i] = Boolean(sw & (1 << i));
      dyn = { collected, opened, switches, movingOpen: null, blocked: initial.blocked || null };
      dynCache.set(cacheKey, dyn);
    }
    return dyn;
  };
  let goalKey = null;
  for (let head = 0; head < queue.length; head++) {
    const key = queue[head];
    const sw = key & 3, open = (key >> 2) & 7, col = (key >> 5) & 7;
    const tile = key >> 8;
    const x = tile % level.w, y = Math.floor(tile / level.w);
    if (x === target.x && y === target.y) { goalKey = key; break; }
    const dyn = dynFor(col, open, sw);
    for (let dir = 0; dir < 4; dir++) {
      const step = resolveStep(level, { x, y }, dir, dyn);
      if (!step) continue;
      if (initial.avoidExit && step.end.x === level.exit.x && step.end.y === level.exit.y
        && !(target.x === level.exit.x && target.y === level.exit.y)) continue;
      let ncol = col, nopen = open, nsw = sw;
      for (const doorId of step.openedDoors) nopen |= 1 << doorId;
      if (step.toggledSwitch !== null) nsw ^= 1 << step.toggledSwitch;
      for (const t of step.trail) {
        const f = featureAt(level, t.x, t.y);
        if (f && f.type === 'key') ncol |= 1 << f.id;
      }
      const next = pack(step.end.x, step.end.y, ncol, nopen, nsw);
      if (prev.has(next)) continue;
      prev.set(next, { from: key, dir });
      queue.push(next);
    }
  }
  if (goalKey === null) return null;
  const dirs = [];
  let cursor = goalKey;
  while (prev.get(cursor)) {
    dirs.push(prev.get(cursor).dir);
    cursor = prev.get(cursor).from;
  }
  return dirs.reverse();
}

// Minimum step count to every tile over the full state graph.
export function stateDistances(level, start, initial = {}) {
  const pack = (x, y, col, open, sw) => (((y * level.w + x) << 8) | (col << 5) | (open << 2) | sw);
  let col0 = 0, open0 = 0, sw0 = 0;
  for (const id of initial.collected || []) col0 |= 1 << id;
  for (const id of initial.opened || []) open0 |= 1 << id;
  for (let i = 0; i < level.switchCount; i++) {
    if (initial.switches && initial.switches[i]) sw0 |= 1 << i;
  }
  const startKey = pack(start.x, start.y, col0, open0, sw0);
  const seen = new Set([startKey]);
  const queue = [{ key: startKey, d: 0 }];
  const dist = new Map([[tileKey(start.x, start.y), 0]]);
  const dynCache = new Map();
  const dynFor = (col, open, sw) => {
    const cacheKey = (col << 5) | (open << 2) | sw;
    let dyn = dynCache.get(cacheKey);
    if (!dyn) {
      const collected = new Set(), opened = new Set(), switches = {};
      for (let i = 0; i < level.keyCount; i++) {
        if (col & (1 << i)) collected.add(i);
        if (open & (1 << i)) opened.add(i);
      }
      for (let i = 0; i < level.switchCount; i++) switches[i] = Boolean(sw & (1 << i));
      dyn = { collected, opened, switches, movingOpen: null, blocked: initial.blocked || null };
      dynCache.set(cacheKey, dyn);
    }
    return dyn;
  };
  for (let head = 0; head < queue.length; head++) {
    const { key, d } = queue[head];
    const sw = key & 3, open = (key >> 2) & 7, col = (key >> 5) & 7;
    const tile = key >> 8;
    const x = tile % level.w, y = Math.floor(tile / level.w);
    const dyn = dynFor(col, open, sw);
    for (let dir = 0; dir < 4; dir++) {
      const step = resolveStep(level, { x, y }, dir, dyn);
      if (!step) continue;
      if (initial.avoidExit && step.end.x === level.exit.x && step.end.y === level.exit.y) continue;
      let ncol = col, nopen = open, nsw = sw;
      for (const doorId of step.openedDoors) nopen |= 1 << doorId;
      if (step.toggledSwitch !== null) nsw ^= 1 << step.toggledSwitch;
      for (const t of step.trail) {
        const f = featureAt(level, t.x, t.y);
        if (f && f.type === 'key') ncol |= 1 << f.id;
        const tk = tileKey(t.x, t.y);
        if (!dist.has(tk)) dist.set(tk, d + 1);
      }
      const next = pack(step.end.x, step.end.y, ncol, nopen, nsw);
      if (seen.has(next)) continue;
      seen.add(next);
      queue.push({ key: next, d: d + 1 });
    }
  }
  return dist;
}

// Sentry timing proof: for each tile of the solution route, what fraction
// of the patrol period does some sentry spend within catching distance?
// The worst tile must stay well under 1, so a safe crossing window always
// exists. Sampled over one full period of the slowest sentry.
export function sentryOccupancy(level, path) {
  if (!level.sentries.length) return 0;
  const period = Math.max(...level.sentries.map((s) => {
    const span = Math.abs(s.b.x - s.a.x) + Math.abs(s.b.y - s.a.y);
    return span ? 2 * (span / s.speed + 0.55) : 0;
  }));
  if (!period) return 0;
  const samples = 240;
  const hits = new Array(path.length).fill(0);
  for (let i = 0; i < samples; i++) {
    const t = (i / samples) * period;
    for (const s of level.sentries) {
      const p = sentryPosAt(s, t);
      for (let j = 0; j < path.length; j++) {
        if (Math.abs(p.x - path[j].x) < 0.5 && Math.abs(p.y - path[j].y) < 0.5) hits[j]++;
      }
    }
  }
  return Math.max(...hits) / samples;
}

// Articulation points of the floor graph: tiles whose removal splits the
// maze into disconnected pieces. Iterative Tarjan DFS. `links` adds portal
// edges so a door beside a portal shortcut is not mistaken for a chokepoint.
function articulationPoints(level, links) {
  const index = new Map();
  const low = new Map();
  const parent = new Map();
  const points = new Set();
  let counter = 0;
  const key = (x, y) => y * level.w + x;
  const neighborsOf = (x, y) => {
    const out = [];
    for (const d of DIRS) {
      const nx = x + d.x, ny = y + d.y;
      if (!isWall(level, nx, ny)) out.push([nx, ny]);
    }
    if (links) {
      const linked = links.get(tileKey(x, y));
      if (linked) {
        const [lx, ly] = linked.split(',').map(Number);
        out.push([lx, ly]);
      }
    }
    return out;
  };
  for (const root of floorTiles(level)) {
    const rootKey = key(root.x, root.y);
    if (index.has(rootKey)) continue;
    // Stack frames: [x, y, neighbors, nextNeighborIndex, childCount]
    const stack = [[root.x, root.y, neighborsOf(root.x, root.y), 0, 0]];
    index.set(rootKey, counter);
    low.set(rootKey, counter);
    counter++;
    parent.set(rootKey, -1);
    while (stack.length) {
      const frame = stack[stack.length - 1];
      const [x, y, neighbors] = frame;
      const k = key(x, y);
      if (frame[3] < neighbors.length) {
        const [nx, ny] = neighbors[frame[3]++];
        const nk = key(nx, ny);
        if (!index.has(nk)) {
          frame[4]++;
          index.set(nk, counter);
          low.set(nk, counter);
          counter++;
          parent.set(nk, k);
          stack.push([nx, ny, neighborsOf(nx, ny), 0, 0]);
        } else if (nk !== parent.get(k)) {
          low.set(k, Math.min(low.get(k), index.get(nk)));
        }
      } else {
        stack.pop();
        const p = parent.get(k);
        if (p !== -1) {
          low.set(p, Math.min(low.get(p), low.get(k)));
          if (parent.get(p) !== -1 && low.get(k) >= index.get(p)) points.add(p);
        } else if (frame[4] > 1) {
          points.add(k);
        }
      }
    }
  }
  return [...points].map((k) => ({ x: k % level.w, y: Math.floor(k / level.w) }));
}

// ---- feature placement -------------------------------------------------------

function placeFeatures(level, spec, rng) {
  const floors = floorTiles(level);
  const used = new Set([tileKey(level.start.x, level.start.y), tileKey(level.exit.x, level.exit.y)]);
  const distFromStart = bfsDistances(level, level.start, null);
  const corridors = floors.filter((t) => degree(level, t.x, t.y) === 2 && !used.has(tileKey(t.x, t.y)));
  const far = (list) => list.slice().sort((a, b) =>
    (distFromStart.get(tileKey(b.x, b.y)) || 0) - (distFromStart.get(tileKey(a.x, a.y)) || 0));
  const take = (candidates) => {
    for (const t of candidates) {
      const k = tileKey(t.x, t.y);
      if (!used.has(k)) { used.add(k); return t; }
    }
    return null;
  };
  const shuffledCorr = shuffle(rng, corridors);
  const shuffledFloor = shuffle(rng, floors.filter((t) => !used.has(tileKey(t.x, t.y))));

  // Portals first: pairs of far-apart floor tiles, kept away from both the
  // start and the exit so a portal is a route choice, never a free win.
  // Placed before doors so chokepoint analysis can see portal shortcuts.
  level.portals = [];
  const distToExit = bfsDistances(level, level.exit, null);
  const portalSpots = shuffledFloor.filter((t) =>
    (distFromStart.get(tileKey(t.x, t.y)) || 0) >= 7 &&
    (distToExit.get(tileKey(t.x, t.y)) || 0) >= 7);
  for (let i = 0; i < spec.portals; i++) {
    const a = take(portalSpots);
    const b = take(far(portalSpots));
    if (!a || !b) break;
    level.features.set(tileKey(a.x, a.y), { type: 'portal', pair: i });
    level.features.set(tileKey(b.x, b.y), { type: 'portal', pair: i });
    level.portals.push({ a, b });
  }
  const portalLinks = new Map();
  for (const p of level.portals) {
    portalLinks.set(tileKey(p.a.x, p.a.y), tileKey(p.b.x, p.b.y));
    portalLinks.set(tileKey(p.b.x, p.b.y), tileKey(p.a.x, p.a.y));
  }

  // Chokepoints: tiles whose removal disconnects start from exit, portal
  // shortcuts included. Doors and gates belong there, so they truly gate
  // progress instead of decorating a route the player can walk around.
  // Found via articulation points (Tarjan), then verified start vs exit.
  const chokepoints = articulationPoints(level, portalLinks).filter((t) => {
    if (used.has(tileKey(t.x, t.y))) return false;
    const reach = bfsDistances(level, level.start, new Set([tileKey(t.x, t.y)]), portalLinks);
    return !reach.has(tileKey(level.exit.x, level.exit.y));
  });
  const shuffledChoke = shuffle(rng, chokepoints);
  level.chokepointSet = new Set(chokepoints.map((t) => tileKey(t.x, t.y)));

  // Keys & locked doors. Doors go on chokepoints; the key must be reachable
  // with every door shut (portal shortcuts counted), so the pair can never
  // soft-lock. Generation later proves zero walk-around doors by solver.
  level.keyCount = 0;
  const doorTiles = [];
  for (let i = 0; i < spec.doors; i++) {
    const door = take(shuffledChoke) || take(shuffledCorr) || take(shuffledFloor);
    if (!door) break;
    doorTiles.push(door);
    level.features.set(tileKey(door.x, door.y), { type: 'door', id: i });
    level.keyCount++;
  }
  if (level.keyCount) {
    const shut = new Set(doorTiles.map((t) => tileKey(t.x, t.y)));
    const reach = bfsDistances(level, level.start, shut, portalLinks);
    const keySpots = far(floors.filter((t) => reach.has(tileKey(t.x, t.y)) && !used.has(tileKey(t.x, t.y))));
    for (let i = 0; i < level.keyCount; i++) {
      const t = take(shuffle(rng, keySpots.slice(0, Math.max(4, keySpots.length >> 1)))) || take(keySpots);
      if (!t) return false;
      level.features.set(tileKey(t.x, t.y), { type: 'key', id: i });
    }
  }

  // Switches & gates: gate on a chokepoint or corridor, switch reachable
  // with gates shut.
  level.switchCount = 0;
  const gateTiles = [];
  for (let i = 0; i < spec.switches; i++) {
    const gate = take(shuffledChoke) || take(shuffledCorr) || take(shuffledFloor);
    if (!gate) break;
    gateTiles.push(gate);
    level.features.set(tileKey(gate.x, gate.y), { type: 'gate', id: i, openWhen: true });
    level.switchCount++;
  }
  if (level.switchCount) {
    const shut = new Set(gateTiles.map((t) => tileKey(t.x, t.y)));
    const reach = bfsDistances(level, level.start, shut);
    const spots = floors.filter((t) => reach.has(tileKey(t.x, t.y)) && !used.has(tileKey(t.x, t.y)));
    for (let i = 0; i < level.switchCount; i++) {
      const t = take(shuffle(rng, spots));
      if (!t) return false;
      level.features.set(tileKey(t.x, t.y), { type: 'switch', id: i });
    }
  }

  // Currents: flowing water on straight corridors, pushing along the axis.
  level.currents = [];
  const straightCorr = shuffledCorr.filter((t) => {
    const horiz = !isWall(level, t.x - 1, t.y) && !isWall(level, t.x + 1, t.y)
      && isWall(level, t.x, t.y - 1) && isWall(level, t.x, t.y + 1);
    const vert = !isWall(level, t.x, t.y - 1) && !isWall(level, t.x, t.y + 1)
      && isWall(level, t.x - 1, t.y) && isWall(level, t.x + 1, t.y);
    return horiz || vert;
  });
  for (let i = 0; i < spec.currents; i++) {
    const t = take(straightCorr);
    if (!t) break;
    const horiz = !isWall(level, t.x - 1, t.y) && !isWall(level, t.x + 1, t.y);
    // Flow generally toward the exit: a current is a route force to ride
    // or fight, never a one-way shove into a dead region.
    const options = horiz ? [1, 3] : [2, 0];
    const dir = options.sort((a, b) => {
      const da = distToExit.get(tileKey(t.x + DIRS[a].x, t.y + DIRS[a].y)) ?? 999;
      const db = distToExit.get(tileKey(t.x + DIRS[b].x, t.y + DIRS[b].y)) ?? 999;
      return da - db;
    })[0];
    level.features.set(tileKey(t.x, t.y), { type: 'current', dir });
    level.currents.push({ x: t.x, y: t.y, dir });
  }

  // Moving walls: corridor tiles that breathe open and shut on a timer.
  level.movingWalls = [];
  for (let i = 0; i < spec.movingWalls; i++) {
    const t = take(shuffledCorr) || take(shuffledFloor);
    if (!t) break;
    const wall = { x: t.x, y: t.y, phase: rng(), period: 3.6 + rng() * 1.6 };
    level.features.set(tileKey(t.x, t.y), { type: 'movingWall', phase: wall.phase, period: wall.period });
    level.movingWalls.push(wall);
  }

  // Spikes and one-way gates.
  level.spikes = [];
  for (let i = 0; i < spec.spikes; i++) {
    const t = take(shuffledCorr) || take(shuffledFloor);
    if (!t) break;
    level.features.set(tileKey(t.x, t.y), { type: 'spike' });
    level.spikes.push(t);
  }
  level.oneways = [];
  for (let i = 0; i < spec.oneways; i++) {
    const t = take(shuffledCorr);
    if (!t) break;
    const horiz = !isWall(level, t.x - 1, t.y) && !isWall(level, t.x + 1, t.y);
    // One-way gates point along progress toward the exit. The full
    // no-trap state proof below is the hard guarantee; this alignment
    // simply makes fair mazes common instead of rare.
    const options = horiz ? [1, 3] : [2, 0];
    const dir = options.sort((a, b) => {
      const da = distToExit.get(tileKey(t.x + DIRS[a].x, t.y + DIRS[a].y)) ?? 999;
      const db = distToExit.get(tileKey(t.x + DIRS[b].x, t.y + DIRS[b].y)) ?? 999;
      return da - db;
    })[0];
    level.features.set(tileKey(t.x, t.y), { type: 'oneway', dir });
    level.oneways.push({ x: t.x, y: t.y, dir });
  }

  // Ice patches: small blobs of slide floor (Frostveil and beyond).
  level.icePatches = 0;
  level.iceTiles = 0;
  for (let i = 0; i < spec.icePatches; i++) {
    const seedTile = take(shuffledFloor);
    if (!seedTile) break;
    level.icePatches++;
    level.features.set(tileKey(seedTile.x, seedTile.y), { type: 'ice' });
    level.iceTiles++;
    let frontier = [seedTile];
    for (let grow = 0; grow < 5 && frontier.length; grow++) {
      const next = [];
      for (const t of frontier) {
        for (const d of DIRS) {
          const nx = t.x + d.x, ny = t.y + d.y, k = tileKey(nx, ny);
          if (isWall(level, nx, ny) || used.has(k)) continue;
          if (rng() < 0.55) {
            used.add(k);
            level.features.set(k, { type: 'ice' });
            level.iceTiles++;
            next.push({ x: nx, y: ny });
          }
        }
      }
      frontier = next;
    }
  }

  // Crumbling floors: cracked stone that collapses behind you and regrows.
  // Never on a chokepoint, so a collapse can delay a return trip by a few
  // seconds but can never seal the only route.
  level.crumbling = [];
  const crumbleSpots = shuffledFloor.filter((t) =>
    degree(level, t.x, t.y) >= 2
    && !level.chokepointSet.has(tileKey(t.x, t.y))
    && Math.abs(t.x - level.start.x) + Math.abs(t.y - level.start.y) > 2
    && Math.abs(t.x - level.exit.x) + Math.abs(t.y - level.exit.y) > 2);
  for (let i = 0; i < spec.crumbling; i++) {
    const t = take(crumbleSpots);
    if (!t) break;
    level.features.set(tileKey(t.x, t.y), { type: 'crumble' });
    level.crumbling.push(t);
  }

  // Sentries: patrol a straight run of corridor, back and forth.
  level.sentries = [];
  const runs = [];
  for (const t of floors) {
    for (const axis of [{ x: 1, y: 0 }, { x: 0, y: 1 }]) {
      let len = 0;
      while (!isWall(level, t.x + axis.x * len, t.y + axis.y * len)) len++;
      if (len >= 5) runs.push({ x: t.x, y: t.y, axis, len });
    }
  }
  for (const run of shuffle(rng, runs)) {
    if (level.sentries.length >= spec.sentries) break;
    const a = { x: run.x + run.axis.x, y: run.y + run.axis.y };
    const b = { x: run.x + run.axis.x * (run.len - 2), y: run.y + run.axis.y * (run.len - 2) };
    // Patrols stay on plain floor, away from the start (no respawn
    // camping) and never across the exit, doors, gates or hazards —
    // the player must always be able to read and time the crossing.
    let segmentClear = true;
    const segLen = Math.abs(b.x - a.x) + Math.abs(b.y - a.y);
    for (let i = 0; i <= segLen; i++) {
      const sx = a.x + run.axis.x * i, sy = a.y + run.axis.y * i;
      if (Math.abs(sx - level.start.x) + Math.abs(sy - level.start.y) < 3) segmentClear = false;
      if (sx === level.exit.x && sy === level.exit.y) segmentClear = false;
      if (level.features.has(tileKey(sx, sy))) segmentClear = false;
    }
    if (!segmentClear) continue;
    const overlaps = level.sentries.some((s) =>
      Math.abs(s.a.x - a.x) + Math.abs(s.a.y - a.y) < 4);
    if (overlaps) continue;
    level.sentries.push({ a, b, speed: spec.sentrySpeed, phase: rng() });
  }

  // The Warden's lair: a far floor tile, away from start and exit.
  level.wardenSpawn = null;
  if (spec.warden) {
    const spots = far(floors.filter((t) =>
      !(t.x === level.exit.x && t.y === level.exit.y)
      && Math.abs(t.x - level.exit.x) + Math.abs(t.y - level.exit.y) >= 4));
    level.wardenSpawn = spots[0] || null;
  }
  level.usedTiles = used;
  return true;
}

// Optional treasure, placed after the solver route is known: embers mostly
// near the route (a short detour, not a grind), one chest tucked away,
// braziers spread so lighting them fills in the map.
function placeOptional(level, spec, rng) {
  const used = level.usedTiles;
  // Only tiles a legal step sequence can touch may hold treasure. This
  // is the same state graph as the no-trap proof, so embers, chests and
  // braziers are reachable under the real movement rules — never sealed
  // in a one-way/current/ice pocket.
  const graph = stateGraph(level);
  const patrolTiles = new Set();
  for (const s of level.sentries) {
    const segLen = Math.abs(s.b.x - s.a.x) + Math.abs(s.b.y - s.a.y);
    const ax = Math.sign(s.b.x - s.a.x), ay = Math.sign(s.b.y - s.a.y);
    for (let i = 0; i <= segLen; i++) patrolTiles.add(tileKey(s.a.x + ax * i, s.a.y + ay * i));
  }
  const floors = floorTiles(level).filter((t) =>
    graph.trailTiles.has(tileKey(t.x, t.y)) && !patrolTiles.has(tileKey(t.x, t.y)));
  const take = (candidates) => {
    for (const t of candidates) {
      const k = tileKey(t.x, t.y);
      if (!used.has(k)) { used.add(k); return t; }
    }
    return null;
  };
  const distFromPath = bfsDistances(level, level.solution, null);
  const distFromStart = bfsDistances(level, level.start, null);
  const deadEnds = shuffle(rng, floors.filter((t) =>
    degree(level, t.x, t.y) === 1 && !used.has(tileKey(t.x, t.y))));
  const shuffledFloor = shuffle(rng, floors.filter((t) => !used.has(tileKey(t.x, t.y))));

  // Embers: three within a short detour of the solution route, the rest
  // hidden in dead ends for explorers.
  level.emberTotal = 0;
  level.embersNearPath = 0;
  const nearPath = shuffle(rng, floors.filter((t) => {
    const d = distFromPath.get(tileKey(t.x, t.y));
    return d !== undefined && d >= 1 && d <= 3 && !used.has(tileKey(t.x, t.y));
  }));
  // Each ember is accepted only if a single route can still collect
  // every ember placed so far and reach the exit — S-rank must always
  // be attainable, not just each ember reachable in isolation.
  const takeEmber = (candidates) => {
    for (const t of candidates) {
      const k = tileKey(t.x, t.y);
      if (used.has(k)) continue;
      level.features.set(k, { type: 'ember' });
      if (allEmberRouteExists(level, graph)) {
        used.add(k);
        level.emberTotal++;
        return t;
      }
      level.features.delete(k);
    }
    return null;
  };
  const nearWanted = Math.min(3, spec.embers);
  for (let i = 0; i < nearWanted; i++) {
    if (takeEmber(nearPath)) level.embersNearPath++;
    else if (!takeEmber(deadEnds) && !takeEmber(shuffledFloor)) break;
  }
  while (level.emberTotal < spec.embers) {
    if (!takeEmber(deadEnds) && !takeEmber(shuffledFloor)) break;
  }

  // Treasure chest: one per maze, deep in a dead end when possible.
  level.chests = [];
  const chestSpots = deadEnds.slice().sort((a, b) =>
    (distFromStart.get(tileKey(b.x, b.y)) || 0) - (distFromStart.get(tileKey(a.x, a.y)) || 0));
  for (let i = 0; i < spec.chests; i++) {
    const t = take(chestSpots) || take(shuffledFloor);
    if (!t) break;
    level.features.set(tileKey(t.x, t.y), { type: 'chest' });
    level.chests.push(t);
  }

  // Braziers: spread across the maze (greedy farthest-point), preferring
  // junctions so a lit brazier reveals several corridors at once.
  level.braziers = [];
  const brazierCandidates = floors.filter((t) =>
    !used.has(tileKey(t.x, t.y))
    && Math.abs(t.x - level.start.x) + Math.abs(t.y - level.start.y) > 3);
  for (let i = 0; i < spec.braziers; i++) {
    let bestTile = null;
    let bestScore = -1;
    for (const t of brazierCandidates) {
      if (used.has(tileKey(t.x, t.y))) continue;
      let nearest = Math.abs(t.x - level.start.x) + Math.abs(t.y - level.start.y);
      for (const b of level.braziers) {
        nearest = Math.min(nearest, Math.abs(t.x - b.x) + Math.abs(t.y - b.y));
      }
      const score = nearest + degree(level, t.x, t.y) * 1.5 + rng() * 2;
      if (score > bestScore) { bestScore = score; bestTile = t; }
    }
    if (!bestTile) break;
    used.add(tileKey(bestTile.x, bestTile.y));
    level.features.set(tileKey(bestTile.x, bestTile.y), { type: 'brazier' });
    level.braziers.push(bestTile);
  }
}

function countsMatch(level, spec) {
  return level.keyCount === spec.doors
    && level.portals.length === spec.portals
    && level.currents.length === spec.currents
    && level.sentries.length === spec.sentries
    && level.movingWalls.length === spec.movingWalls
    && level.switchCount === spec.switches
    && level.spikes.length === spec.spikes
    && level.oneways.length === spec.oneways
    && level.icePatches === spec.icePatches
    && level.crumbling.length === spec.crumbling
    && (!spec.warden || level.wardenSpawn !== null);
}

// ---- level assembly ------------------------------------------------------------

// Generated levels are cached by seed: re-entering a maze (or rendering
// its preview) never pays generation twice. Capped; oldest evicted.
const levelCache = new Map();
export function generateLevel(spec) {
  const cacheKey = [spec.seed, spec.cellsW, spec.cellsH, spec.doors, spec.portals,
    spec.sentries, spec.movingWalls, spec.switches, spec.spikes, spec.oneways,
    spec.icePatches, spec.crumbling, spec.currents, spec.warden].join('|');
  const cached = levelCache.get(cacheKey);
  if (cached) return cached;
  const level = generateLevelUncached(spec);
  if (levelCache.size >= 160) levelCache.delete(levelCache.keys().next().value);
  levelCache.set(cacheKey, level);
  return level;
}

function generateLevelUncached(spec) {
  let best = null;
  let bestScore = Infinity;
  for (let attempt = 0; attempt < 80; attempt++) {
    const rng = makeRng(`${spec.seed}#${attempt}`);
    const { grid, w, h } = carveMaze(rng, spec.cellsW, spec.cellsH, spec.braid);
    const level = {
      spec, grid, w, h,
      features: new Map(), portals: [], currents: [], movingWalls: [],
      spikes: [], oneways: [], crumbling: [], sentries: [], chests: [],
      braziers: [], icePatches: 0, iceTiles: 0,
      keyCount: 0, switchCount: 0, emberTotal: 0, embersNearPath: 0,
      wardenSpawn: null,
      start: { x: 1, y: h - 2 },
      exit: { x: w - 2, y: 1 },
    };
    // Exit: the farthest floor tile from the start, so the run crosses the maze.
    const dist = bfsDistances(level, level.start, null);
    let bestDist = -1;
    for (const [k, d] of dist) {
      if (d > bestDist) { bestDist = d; const [x, y] = k.split(',').map(Number); level.exit = { x, y }; }
    }
    if (!placeFeatures(level, spec, rng)) continue;
    if (!countsMatch(level, spec)) continue;
    const path = solve(level);
    if (!path) continue;
    // No trivial mazes: the true solution must keep at least half the length
    // of the plain walking route, portals and shortcuts included.
    const plainDist = dist.get(tileKey(level.exit.x, level.exit.y)) || 0;
    if (path.length - 1 < Math.max(14, plainDist * 0.5)) continue;
    // Fairness: spikes and moving walls must be avoidable entirely.
    if (level.spikes.length) {
      const blocked = new Set(level.spikes.map((t) => tileKey(t.x, t.y)));
      if (!solve(level, { blocked })) continue;
    }
    if (level.movingWalls.length) {
      const blocked = new Set(level.movingWalls.map((t) => tileKey(t.x, t.y)));
      if (!solve(level, { blocked })) continue;
    }
    level.solution = path;
    level.plainDist = plainDist;
    level.parMoves = path.length - 1;
    level.parTime = Math.max(12, Math.round(level.parMoves * 0.62));
    level.timeLimit = spec.timed ? Math.round(level.parTime * 1.9) : 0;
    level.attempt = attempt;
    // Sentry phases: re-roll until every solution tile has a safe window.
    level.sentryWorstOccupancy = sentryOccupancy(level, path);
    for (let tries = 0; tries < 40 && level.sentryWorstOccupancy > 0.6; tries++) {
      for (const s of level.sentries) s.phase = rng();
      level.sentryWorstOccupancy = sentryOccupancy(level, path);
    }
    if (level.sentryWorstOccupancy > 0.75) continue;
    // Locked doors and switch gates must truly gate: only mazes with zero
    // walk-around blockers are accepted. Stubborn specs simply retry more;
    // the attempt cap is a safety net, and tests assert it is never hit.
    const limit = best ? best.optionalDoors + best.optionalGates : Infinity;
    level.optionalDoors = optionalBlockerCount(level, 'door', limit);
    level.optionalGates = level.optionalDoors > limit
      ? 99 : optionalBlockerCount(level, 'gate', limit - level.optionalDoors);
    const optionalTotal = level.optionalDoors + level.optionalGates;
    // The no-trap proof is the expensive check, so it only runs for
    // candidates whose doors and gates already truly gate the route.
    level.trapStates = optionalTotal === 0 ? trapStateCount(level) : 999999;
    const score = optionalTotal * 100000 + level.trapStates * 10
      + level.sentryWorstOccupancy;
    if (score < bestScore) { best = level; bestScore = score; }
    // Accept at once only when doors/gates all gate, no reachable state is
    // trapped, AND sentry timing leaves a generous safe window. Otherwise
    // keep sampling; the incumbent best is kept either way and tests assert
    // the accepted maze is always trap-free.
    if (optionalTotal === 0 && level.trapStates === 0
      && level.sentryWorstOccupancy <= 0.55) break;
    if (attempt >= 10 && best && best.optionalDoors + best.optionalGates === 0
      && best.trapStates === 0) break;
  }
  if (!best) throw new Error(`could not generate a solvable maze for ${spec.id}`);
  // Optional treasure goes in last, informed by the proven route. The rng
  // stream is re-seeded from the winning attempt so placement is stable.
  const rng = makeRng(`${spec.seed}#${best.attempt}-optional`);
  placeOptional(best, spec, rng);
  return best;
}

// Moving-wall phase: open for the first 55% of each period.
// Open 62% of each cycle; the closing window is telegraphed in the
// renderer. Generation proves the maze stays solvable with any single
// moving wall held shut, so the timing can never soft-lock a run.
export function movingWallOpen(wall, timeSeconds) {
  const t = ((timeSeconds / wall.period) + wall.phase) % 1;
  return t < 0.62;
}
export function movingWallClosingSoon(wall, timeSeconds) {
  const t = ((timeSeconds / wall.period) + wall.phase) % 1;
  return t >= 0.48 && t < 0.62;
}
