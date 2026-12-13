// main.js — boot, screen routing and the frame loop for LANTERN MAZE.
// Screens: title → world select → play → end, plus achievements and stats.
// Modes: Campaign (96 mazes), Daily Maze, Time Trial (ghost racing),
// Endless Descent (procedural, escalating), Zen Explorer (no hazards).

import {
  dailySpec, endlessSpec, levelSpec, MAZES_PER_WORLD, TOTAL_MAZES,
} from './worlds.js';
import { Run, loadSave, storeSave } from './state.js';
import { checkAchievements } from './achievements.js';
import { attachInput } from './input.js';
import { setMuted, sfx } from './audio.js';
import { resolveStep, tileKey } from './maze.js';
import {
  drawAchievements, drawEnd, drawLoading, drawPlay, drawStats, drawTitle,
  drawToasts, drawWorlds, mazeLayout,
} from './render.js';
import { stageShot } from './shots.js';

const canvas = document.getElementById('game');
const ctx = canvas.getContext('2d');

const view = {
  screen: 'title',
  mode: 'campaign',
  run: null,
  save: loadSave(),
  buttons: [],
  hoverId: null,
  paused: false,
  clock: 0,
  hasNext: false,
  newBest: false,
  toasts: [],
  endlessSeed: 0,
  demo: false,
  focusId: null,
  loadingName: '',
  loadToken: 0,
};
setMuted(view.save.muted);

// The Daily Maze is seeded by UTC date, so it is the same maze for
// everyone on Earth on the same UTC day.
function todayText(offsetDays = 0) {
  return new Date(Date.now() + offsetDays * 86400000).toISOString().slice(0, 10);
}
function previousDayText(dateText) {
  return new Date(Date.parse(`${dateText}T00:00:00Z`) - 86400000)
    .toISOString().slice(0, 10);
}

function activeModifiers() {
  return view.mode === 'zen' || view.mode === 'endless'
    ? { darkness: false, fragile: false, swift: false }
    : { ...view.save.modifiers };
}

function startRun(spec, mode, options = {}) {
  // Generation proves fairness synchronously and can take a few hundred
  // milliseconds on the largest mazes: show a loading frame first so the
  // click never appears frozen, and never let a generation error escape.
  stopAutoWalk();
  view.screen = 'loading';
  view.loadingName = spec.name;
  view.focusId = null;
  const token = ++view.loadToken;
  requestAnimationFrame(() => setTimeout(() => {
    if (token !== view.loadToken) return;
    try {
      view.run = new Run(spec, mode, view.save, {
        modifiers: activeModifiers(),
        ...options,
      });
      view.mode = mode;
      view.screen = 'play';
      view.paused = false;
      view.newBest = false;
      const number = spec.world * MAZES_PER_WORLD + spec.index + 1;
      view.hasNext = mode === 'campaign' && number < TOTAL_MAZES;
    } catch (err) {
      view.screen = 'title';
      view.toasts.push({ icon: '🏮', name: 'That maze failed to light — try again', age: 0 });
    }
  }, 30));
}

function startEndless(depth, carry = {}) {
  if (depth === 1) view.endlessSeed = Math.floor(Math.random() * 1e9);
  startRun(endlessSpec(depth, view.endlessSeed), 'endless', {
    depth,
    flames: carry.flames ?? 3,
    score: carry.score ?? 0,
  });
}

// Keep the whole ghost run, not just its first 900 steps: long explorations
// are evenly downsampled so the ghost still finishes at the real time.
function sampledGhost(trail, cap = 900) {
  if (trail.length <= cap) return trail.slice();
  const out = [];
  for (let i = 0; i < cap; i++) {
    out.push(trail[Math.round(i * (trail.length - 1) / (cap - 1))]);
  }
  return out;
}

// Fold a finished run into lifetime stats, progress maps and achievements.
// Runs once per run (win or lose), guarded by run.recorded.
function recordResult() {
  const run = view.run;
  if (view.demo || !run || run.recorded || run.status === 'playing') return;
  run.recorded = true;
  const save = view.save;
  const stats = save.stats;
  const won = run.status === 'won';

  stats.moves += run.moves;
  stats.timePlayed += Math.round(run.time);
  for (const key of Object.keys(run.tally)) stats[key] = (stats[key] || 0) + run.tally[key];

  // Campaign records belong to campaign rules: Zen (no hazards) and the
  // Daily Maze must never overwrite campaign bests, ghosts, unique
  // ember/chest counts or S-ranks.
  const campaignRules = run.mode === 'campaign' || run.mode === 'trial';
  if (campaignRules) {
    save.emberBest[run.spec.id] = Math.max(save.emberBest[run.spec.id] || 0, run.embersGot);
    if (run.chestsGot > 0) save.chestGot[run.spec.id] = true;
  }

  if (won) {
    if (campaignRules) {
      const prevBest = save.best[run.spec.id];
      if (!prevBest || run.time < prevBest.time) {
        save.best[run.spec.id] = { time: Math.round(run.time * 10) / 10, moves: run.moves };
        save.ghosts[run.spec.id] = sampledGhost(run.ghostTrail);
        view.newBest = Boolean(prevBest);
      }
      if (run.rank().startsWith('S')) stats.sRanks++;
    }
    if (run.mode === 'campaign') {
      const firstClear = !save.stars[run.spec.id];
      save.stars[run.spec.id] = Math.max(save.stars[run.spec.id] || 0, run.stars());
      if (firstClear) stats.cleared++;
      const number = run.spec.world * MAZES_PER_WORLD + run.spec.index + 1;
      save.unlocked = Math.max(save.unlocked, Math.min(TOTAL_MAZES, number + 1));
      if (run.level.sentries.length && run.flamesLost === 0) stats.flags.untouchable = true;
      if (run.spec.world === 7 && run.warden
        && (run.warden.state === 'hunting' || run.warden.state === 'banished')) {
        stats.flags.wardenEscaped = true;
      }
    }
    if (run.mode === 'trial' && run.ghost && run.ghost.isPar
      && run.time <= run.level.parTime) {
      stats.flags.ghostBeaten = true;
    }
    if (run.mode === 'daily') {
      // Record against the maze's own date, not the finish time: a run
      // started at 23:59 UTC and finished after midnight still counts
      // for the day it was played, never for tomorrow.
      const date = run.spec.id.replace(/^daily-/, '');
      if (!save.dailyDone[date]) {
        save.dailyDone[date] = true;
        stats.dailyStreak = save.dailyDone[previousDayText(date)]
          ? stats.dailyStreak + 1 : 1;
        stats.dailyBestStreak = Math.max(stats.dailyBestStreak, stats.dailyStreak);
        stats.lastDailyDate = date;
      }
    }
    for (const id of Object.keys(run.modifiers)) {
      if (run.modifiers[id]) stats.modifierClears[id]++;
    }
    if (run.modifiers.darkness && run.modifiers.fragile && run.modifiers.swift) {
      stats.flags.modifierTrinity = true;
    }
  }

  if (run.mode === 'endless') {
    stats.endlessBestDepth = Math.max(stats.endlessBestDepth, run.depth);
    stats.endlessBestScore = Math.max(stats.endlessBestScore, run.score);
  }

  const fresh = checkAchievements(save);
  for (const def of fresh) {
    view.toasts.push({ icon: def.icon, id: def.id, name: def.name, age: 0 });
  }
  if (fresh.length) sfx.achievement();
  storeSave(save);
}

function nextLevel() {
  const spec = view.run.spec;
  const number = spec.world * MAZES_PER_WORLD + spec.index + 1;
  if (number >= TOTAL_MAZES) { view.screen = 'worlds'; return; }
  const world = Math.floor(number / MAZES_PER_WORLD);
  const index = number % MAZES_PER_WORLD;
  startRun(levelSpec(world, index), 'campaign');
}

// Click-to-walk: BFS over currently passable tiles (respecting doors, gates
// and one-way rules as they stand). The route is replanned before every
// step, so toggling a switch, opening a door, sliding on ice or being
// shoved by a current never desyncs it; a closed moving wall is waited
// out instead of cancelling the walk.
let autoTarget = null;
let autoTimer = null;
let autoWaits = 0;
function stopAutoWalk() {
  autoTarget = null;
  autoWaits = 0;
  if (autoTimer) { clearInterval(autoTimer); autoTimer = null; }
}
function routeDirs(run, tile) {
  const level = run.level;
  const dyn = run.dyn();
  // Dijkstra with hazard costs: auto-walk strongly prefers routes that
  // avoid spikes, sentries and the Warden instead of marching through.
  const startKey = tileKey(run.player.x, run.player.y);
  const dist = new Map([[startKey, 0]]);
  const prev = new Map([[startKey, null]]);
  const queue = [{ x: run.player.x, y: run.player.y, d: 0 }];
  const hazardCost = (step) => {
    let cost = 1;
    for (const t of step.trail) {
      const f = level.features.get(tileKey(t.x, t.y));
      if (f && f.type === 'spike') cost += 14;
    }
    for (const s of run.sentries) {
      if (Math.abs(s.pos.x - step.end.x) < 1.5 && Math.abs(s.pos.y - step.end.y) < 1.5) cost += 10;
    }
    if (run.warden && run.warden.state === 'hunting'
      && Math.abs(run.warden.pos.x - step.end.x) + Math.abs(run.warden.pos.y - step.end.y) <= 2) {
      cost += 18;
    }
    return cost;
  };
  while (queue.length) {
    let bestIdx = 0;
    for (let i = 1; i < queue.length; i++) if (queue[i].d < queue[bestIdx].d) bestIdx = i;
    const cur = queue.splice(bestIdx, 1)[0];
    if (cur.d > dist.get(tileKey(cur.x, cur.y))) continue;
    if (cur.x === tile.x && cur.y === tile.y) break;
    for (let dir = 0; dir < 4; dir++) {
      const step = resolveStep(level, cur, dir, dyn);
      if (!step) continue;
      const k = tileKey(step.end.x, step.end.y);
      const nd = cur.d + hazardCost(step);
      if (dist.has(k) && dist.get(k) <= nd) continue;
      dist.set(k, nd);
      prev.set(k, { from: cur, dir });
      queue.push({ x: step.end.x, y: step.end.y, d: nd });
    }
  }
  if (!prev.has(tileKey(tile.x, tile.y))) return null;
  const dirs = [];
  let cursor = tile;
  while (prev.get(tileKey(cursor.x, cursor.y))) {
    const entry = prev.get(tileKey(cursor.x, cursor.y));
    dirs.push(entry.dir);
    cursor = entry.from;
  }
  return dirs.reverse();
}
let autoFlamesLost = 0;
function clickToWalk(tile) {
  const run = view.run;
  if (!run || run.status !== 'playing') return;
  // Fog is real: auto-walk only targets ground already explored, so
  // clicking the ever-visible EXIT beacon cannot solve the maze.
  if (!run.explored.has(tileKey(tile.x, tile.y))) return;
  if (!routeDirs(run, tile)) return;
  autoTarget = { x: tile.x, y: tile.y };
  autoWaits = 0;
  autoFlamesLost = run.flamesLost;
  if (autoTimer) clearInterval(autoTimer);
  autoTimer = setInterval(() => {
    if (!autoTarget || view.screen !== 'play' || view.paused || view.run !== run
      || run.flamesLost !== autoFlamesLost) {
      // Any hurt (spike, sentry teleport, Warden) stops auto-walk: the
      // player re-decides instead of being marched back into danger.
      stopAutoWalk();
      return;
    }
    if (run.player.x === autoTarget.x && run.player.y === autoTarget.y) {
      stopAutoWalk();
      return;
    }
    const dirs = routeDirs(run, autoTarget);
    if (!dirs || !dirs.length) {
      // Temporarily sealed (a moving wall is shut): wait, then give up.
      if (++autoWaits > 48) stopAutoWalk();
      return;
    }
    autoWaits = 0;
    run.step(dirs[0]);
    if (run.status !== 'playing') { recordResult(); view.screen = 'end'; stopAutoWalk(); }
  }, 130);
}

const app = {
  onStep(dir) {
    if (view.screen !== 'play' || view.paused || !view.run) return;
    stopAutoWalk();
    view.run.step(dir);
    if (view.run.status !== 'playing') { recordResult(); view.screen = 'end'; }
  },
  onHover(x, y) {
    const hit = view.buttons.find((b) => x >= b.x && x <= b.x + b.w && y >= b.y && y <= b.y + b.h);
    view.hoverId = hit ? hit.id : null;
    canvas.style.cursor = hit ? 'pointer' : 'default';
  },
  onClick(x, y) {
    const hit = view.buttons.find((b) => x >= b.x && x <= b.x + b.w && y >= b.y && y <= b.y + b.h);
    if (hit) { sfx.click(); handleButton(hit.id); return; }
    if (view.screen === 'play' && view.run && !view.paused) {
      const layout = mazeLayout(view.run.level);
      const tx = Math.floor((x - layout.ox) / layout.cell);
      const ty = Math.floor((y - layout.oy) / layout.cell);
      if (tx >= 0 && ty >= 0 && tx < view.run.level.w && ty < view.run.level.h) {
        clickToWalk({ x: tx, y: ty });
      }
    }
  },
  onBlur() {
    stopAutoWalk();
    if (view.screen === 'play' && view.run && view.run.status === 'playing') {
      view.paused = true;
    }
  },
  isMenu() {
    return view.screen !== 'play' && view.screen !== 'loading';
  },
  onMenuKey(code, shiftKey) {
    const ids = [...new Set(view.buttons.map((b) => b.id))];
    if (!ids.length) return;
    const current = ids.indexOf(view.focusId);
    if (code === 'Enter' || code === 'Space') {
      if (current >= 0) { sfx.click(); handleButton(ids[current]); }
      else app.onAction('confirm');
      return;
    }
    let next = current;
    if (code === 'Tab') next = current + (shiftKey ? -1 : 1);
    else if (code === 'ArrowDown' || code === 'ArrowRight') next = current + 1;
    else if (code === 'ArrowUp' || code === 'ArrowLeft') next = current - 1;
    else if (code === 'Home') next = 0;
    else if (code === 'End') next = ids.length - 1;
    view.focusId = ids[(next + ids.length) % ids.length];
  },
  onAction(action) {
    if (action === 'pause-toggle' && view.screen === 'play') view.paused = !view.paused;
    else if (action === 'restart' && (view.screen === 'play' || view.screen === 'end') && view.run) {
      stopAutoWalk();
      if (view.run.mode === 'endless') startEndless(1);
      else startRun(view.run.spec, view.run.mode);
    } else if (action === 'mute') toggleMute();
    else if (action === 'confirm') {
      if (view.screen === 'title') { view.mode = 'campaign'; view.screen = 'worlds'; }
      else if (view.screen === 'end') {
        handleButton(view.run.mode === 'endless' && view.run.status === 'won' ? 'descend'
          : view.hasNext && view.run.status === 'won' ? 'next' : 'retry');
      }
    }
  },
};

function toggleMute() {
  view.save.muted = !view.save.muted;
  setMuted(view.save.muted);
  if (!view.demo) storeSave(view.save);
}

function handleButton(id) {
  stopAutoWalk();
  if (id === 'campaign') { view.mode = 'campaign'; view.screen = 'worlds'; }
  else if (id === 'trial') { view.mode = 'trial'; view.screen = 'worlds'; }
  else if (id === 'zen') { view.mode = 'zen'; view.screen = 'worlds'; }
  else if (id === 'daily') startRun(dailySpec(todayText()), 'daily');
  else if (id === 'endless' || id === 'endless-again') startEndless(1);
  else if (id === 'descend') {
    startEndless(view.run.depth + 1, {
      flames: Math.min(3, view.run.flames + 1), // +1 flame per depth cleared
      score: view.run.score,
    });
  } else if (id === 'achievements') view.screen = 'achievements';
  else if (id === 'stats') view.screen = 'stats';
  else if (id === 'back' || id === 'menu') { view.screen = 'title'; view.paused = false; }
  else if (id === 'worlds') view.screen = 'worlds';
  else if (id === 'pause') view.paused = true;
  else if (id === 'resume') view.paused = false;
  else if (id === 'restart' || id === 'retry') {
    if (view.run.mode === 'endless') startEndless(1);
    else startRun(view.run.spec, view.run.mode);
  } else if (id === 'mute') toggleMute();
  else if (id === 'next') nextLevel();
  else if (id.startsWith('modifier:')) {
    const key = id.split(':')[1];
    view.save.modifiers[key] = !view.save.modifiers[key];
    if (!view.demo) storeSave(view.save);
  } else if (id.startsWith('level:')) {
    const [, w, i] = id.split(':').map(Number);
    startRun(levelSpec(w, i), view.mode);
  }
}

// Screenshot staging (?shot=play|worlds|mechanic|win) and a self-test hook
// (?test=1 writes results into the DOM for headless verification).
const params = new URLSearchParams(location.search);
if (params.has('shot')) {
  document.body.classList.add('shot');
  // Screenshot staging runs on a deep-cloned demo save and never records
  // results, so staging a win cannot contaminate the player's progress.
  view.demo = true;
  const demoSave = JSON.parse(JSON.stringify(view.save));
  const staged = stageShot(params.get('shot'), demoSave);
  if (staged) {
    view.save = staged.saveOverride || demoSave;
    if (staged.mode) view.mode = staged.mode;
    if (staged.run) {
      view.run = staged.run;
      view.mode = staged.run.mode;
      const number = staged.run.spec.world * MAZES_PER_WORLD + staged.run.spec.index + 1;
      view.hasNext = number < TOTAL_MAZES;
      view.newBest = staged.run.status === 'won';
    }
    view.screen = staged.screen;
  }
}
if (params.has('test')) {
  const results = [];
  try {
    const run = new Run(levelSpec(7, 5), 'campaign', view.save);
    results.push(`level ${run.spec.id} par=${run.level.parMoves} sentries=${run.sentries.length} warden=${Boolean(run.warden)}`);
    results.push(`explored=${run.exploredPercent()}%`);
    view.run = run;
    view.screen = 'play';
    results.push('boot ok');
  } catch (err) {
    results.push('ERROR ' + err.message);
  }
  const el = document.createElement('div');
  el.id = 'test-results';
  el.textContent = results.join(' | ');
  document.body.appendChild(el);
}

attachInput(canvas, app);

let last = performance.now();
function frame(now) {
  const dt = Math.min(0.05, (now - last) / 1000);
  last = now;
  view.clock += dt;
  for (const toast of view.toasts) toast.age += dt;
  if (view.run && (view.screen === 'play' || view.screen === 'end') && !view.paused) {
    view.run.tick(dt);
    if (view.screen === 'play' && view.run.status !== 'playing') {
      recordResult();
      view.screen = 'end';
      stopAutoWalk();
    }
  }
  if (view.focusId && !view.buttons.some((b) => b.id === view.focusId)) view.focusId = null;
  if (view.screen === 'loading') drawLoading(ctx, view);
  else if (view.screen === 'title') drawTitle(ctx, view);
  else if (view.screen === 'worlds') drawWorlds(ctx, view);
  else if (view.screen === 'play') drawPlay(ctx, view);
  else if (view.screen === 'end') drawEnd(ctx, view);
  else if (view.screen === 'achievements') drawAchievements(ctx, view);
  else if (view.screen === 'stats') drawStats(ctx, view);
  drawToasts(ctx, view);
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
