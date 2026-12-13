// state.js — one run of one maze: player, fog, flames, score, combo,
// sentries, the Warden, crumbling floors, braziers, chests, ghost
// recording, win/lose. Rendering and input live elsewhere; this file only
// decides what happens when the player steps, waits or gets caught.

import {
  DIRS, bfsDistances, canEnter, featureAt, generateLevel, isWall,
  movingWallOpen, resolveStep, tileKey,
} from './maze.js';
import { WORLDS } from './worlds.js';
import { sfx } from './audio.js';

const SAVE_KEY = 'lantern-maze-save-v2';
const OLD_SAVE_KEY = 'lantern-maze-save-v1';

export function defaultStats() {
  return {
    cleared: 0, embers: 0, chests: 0, braziers: 0, keys: 0, doors: 0,
    portals: 0, moves: 0, timePlayed: 0, flamesLost: 0, sentryCaught: 0,
    sRanks: 0, dailyStreak: 0, dailyBestStreak: 0, lastDailyDate: '',
    endlessBestDepth: 0, endlessBestScore: 0,
    modifierClears: { darkness: 0, fragile: 0, swift: 0 },
    flags: {},
  };
}

function defaultSave() {
  return {
    unlocked: 1, stars: {}, best: {}, ghosts: {}, dailyDone: {},
    emberBest: {}, chestGot: {}, achievements: {},
    modifiers: { darkness: false, fragile: false, swift: false },
    stats: defaultStats(), muted: false,
  };
}

function asMap(value) {
  return value && typeof value === 'object' && !Array.isArray(value) ? value : {};
}

function sanitizeSave(save) {
  save.unlocked = Math.max(1, Math.min(96, Math.floor(save.unlocked) || 1));
  for (const field of ['stars', 'best', 'ghosts', 'dailyDone', 'emberBest',
    'chestGot', 'achievements']) {
    save[field] = asMap(save[field]);
  }
  // Best times and ghosts belong to campaign mazes only; prune any
  // daily/endless entries older builds recorded so the save stays bounded.
  for (const field of ['best', 'ghosts']) {
    for (const id of Object.keys(save[field])) {
      if (!/^w\d+m\d+$/.test(id)) delete save[field][id];
    }
  }
  save.modifiers = Object.assign(
    { darkness: false, fragile: false, swift: false }, asMap(save.modifiers));
  save.stats = Object.assign(defaultStats(), asMap(save.stats));
  save.stats.modifierClears = Object.assign(
    { darkness: 0, fragile: 0, swift: 0 }, asMap(save.stats.modifierClears));
  save.stats.flags = asMap(save.stats.flags);
  save.muted = Boolean(save.muted);
  return save;
}

export function loadSave() {
  try {
    const raw = localStorage.getItem(SAVE_KEY);
    if (raw) return sanitizeSave(Object.assign(defaultSave(), JSON.parse(raw)));
    // Migrate the 60-maze save: every progress field carries over.
    const old = localStorage.getItem(OLD_SAVE_KEY);
    if (old) {
      const prev = asMap(JSON.parse(old));
      const save = defaultSave();
      save.unlocked = prev.unlocked || 1;
      save.stars = prev.stars;
      save.best = prev.best;
      save.ghosts = prev.ghosts;
      save.dailyDone = prev.dailyDone;
      save.emberBest = prev.emberBest;
      save.chestGot = prev.chestGot;
      save.achievements = prev.achievements;
      save.modifiers = prev.modifiers;
      save.stats = prev.stats;
      save.muted = prev.muted;
      sanitizeSave(save);
      if (!save.stats.cleared) save.stats.cleared = Object.keys(save.stars).length;
      return save;
    }
  } catch (err) { /* private mode: play without saving */ }
  return defaultSave();
}

export function storeSave(save) {
  try { localStorage.setItem(SAVE_KEY, JSON.stringify(save)); } catch (err) { /* ignore */ }
}

export const MODIFIERS = [
  { id: 'darkness', icon: '🌑', name: 'Darkness', desc: 'Lantern radius −1.2 (min 2.2)', mult: 1.5 },
  { id: 'fragile', icon: '🥚', name: 'Fragile', desc: 'Only 1 flame', mult: 1.5 },
  { id: 'swift', icon: '💨', name: 'Swift', desc: 'Beat par × 1.25 or lose', mult: 1.5 },
];

export class Run {
  // mode: 'campaign' | 'daily' | 'trial' | 'endless' | 'zen'
  // options: { modifiers: {darkness,fragile,swift}, flames, score, depth }
  constructor(spec, mode, save, options = {}) {
    this.spec = spec;
    this.mode = mode;
    this.save = save;
    this.zen = mode === 'zen';
    this.modifiers = options.modifiers || { darkness: false, fragile: false, swift: false };
    this.scoreMult = MODIFIERS.reduce(
      (m, def) => m * (this.modifiers[def.id] ? def.mult : 1), 1);
    this.depth = options.depth || 0;
    this.level = generateLevel(spec);
    this.palette = WORLDS[spec.world].palette;
    this.player = { x: this.level.start.x, y: this.level.start.y };
    this.drawPos = { x: this.player.x, y: this.player.y };
    this.facing = 1;
    this.moves = 0;
    this.time = 0;
    this.maxFlames = this.zen ? 99 : (this.modifiers.fragile ? 1 : 3);
    this.flames = this.zen ? 99
      : Math.max(1, Math.min(this.maxFlames, options.flames ?? this.maxFlames));
    this.flamesLost = 0;
    this.score = options.score || 0;
    this.scoreAtStart = this.score;
    this.embersGot = 0;
    this.chestsGot = 0;
    this.braziersLit = 0;
    this.collected = new Set();   // key ids picked up
    this.opened = new Set();      // door ids opened
    this.switches = {};           // switch id -> bool
    for (let i = 0; i < this.level.switchCount; i++) this.switches[i] = false;
    this.embersTaken = new Set();
    this.chestsTaken = new Set();
    this.braziersOn = new Set();
    this.crumble = new Map();     // tileKey -> { stage, timer }
    this.explored = new Set();
    this.floorTotal = 0;
    for (const row of this.level.grid) for (const cell of row) if (cell === 0) this.floorTotal++;
    this.exploredFloors = 0;
    this.visited = new Set([tileKey(this.player.x, this.player.y)]);
    this.popups = [];             // {x,y,text,color,age}
    this.particles = [];
    this.events = [];             // human-readable run log for the end screen
    this.status = 'playing';      // playing | won | lost
    this.loseReason = '';
    this.invulnUntil = 0;
    this.lastSafe = { x: this.player.x, y: this.player.y };
    this.combo = 0;
    this.comboUntil = 0;
    this.ghostTrail = [{ t: 0, x: this.player.x, y: this.player.y }];
    this.ghost = this.pickGhost();
    this.sentries = this.zen ? [] : this.level.sentries.map((s) => ({
      ...s, pos: { x: s.a.x, y: s.a.y }, t: s.phase, dirSign: 1, pauseUntil: 0, alert: 0,
    }));
    this.warden = (!this.zen && spec.warden && this.level.wardenSpawn) ? {
      state: 'sleeping', // sleeping -> stirring -> hunting -> banished
      pos: { ...this.level.wardenSpawn },
      drawPos: { ...this.level.wardenSpawn },
      wakeAt: 8, stepTimer: 0, banishUntil: 0, warned: false, heartbeatAt: 0,
      graceUntil: 0,
    } : null;
    // Swift modifier imposes its own clock; Zen never has one.
    this.timeLimit = this.zen ? 0
      : this.modifiers.swift ? Math.round(this.level.parTime * 1.25)
      : this.level.timeLimit;
    // Lifetime-stat tally for this run, folded into the save by main.js.
    this.tally = {
      embers: 0, chests: 0, braziers: 0, keys: 0, doors: 0, portals: 0,
      flamesLost: 0, sentryCaught: 0,
    };
    this.reveal();
  }

  pickGhost() {
    if (this.mode !== 'trial') return null;
    const saved = this.save.ghosts[this.spec.id];
    if (saved && saved.length > 1) return { trail: saved, label: 'YOUR BEST GHOST', isPar: false };
    // No recorded best yet: race the solver's par route at par pace.
    const path = this.level.solution;
    const stepTime = this.level.parTime / Math.max(1, path.length - 1);
    return {
      trail: path.map((p, i) => ({ t: i * stepTime, x: p.x, y: p.y })),
      label: 'PAR GHOST', isPar: true,
    };
  }

  ghostPosAt(time) {
    if (!this.ghost) return null;
    const trail = this.ghost.trail;
    if (time >= trail[trail.length - 1].t) return trail[trail.length - 1];
    let lo = 0, hi = trail.length - 1;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (trail[mid].t <= time) lo = mid + 1; else hi = mid;
    }
    const b = trail[lo], a = trail[Math.max(0, lo - 1)];
    const span = Math.max(0.0001, b.t - a.t);
    const f = Math.min(1, Math.max(0, (time - a.t) / span));
    return { x: a.x + (b.x - a.x) * f, y: a.y + (b.y - a.y) * f };
  }

  lanternRadius() {
    let r = this.spec.lantern + this.embersGot * 0.22 + this.braziersLit * 0.12;
    if (this.modifiers.darkness) r -= 1.2;
    if (this.zen) r += 2.4;
    return Math.max(2.2, r);
  }

  reveal() {
    const r = this.lanternRadius();
    this.revealAround(this.player.x, this.player.y, r);
  }

  revealAround(cx, cy, r) {
    const r2 = r * r;
    for (let y = Math.floor(cy - r); y <= cy + r; y++) {
      for (let x = Math.floor(cx - r); x <= cx + r; x++) {
        if (x < 0 || y < 0 || x >= this.level.w || y >= this.level.h) continue;
        const dx = x - cx, dy = y - cy;
        if (dx * dx + dy * dy <= r2) {
          const k = tileKey(x, y);
          if (!this.explored.has(k)) {
            this.explored.add(k);
            if (this.level.grid[y][x] === 0) this.exploredFloors++;
          }
        }
      }
    }
  }

  exploredPercent() {
    return this.floorTotal
      ? Math.round((this.exploredFloors / this.floorTotal) * 100) : 0;
  }

  keysHeld() {
    const held = [];
    for (const id of this.collected) if (!this.opened.has(id)) held.push(id);
    return held;
  }

  collapsedTiles() {
    const out = new Set();
    for (const [k, c] of this.crumble) if (c.stage === 2) out.add(k);
    return out;
  }

  // A bounce-back target must still be safe when it is used: its floor may
  // have crumbled or a moving wall may have closed over it since it was
  // recorded. The start tile is always safe.
  safeFallback() {
    const t = this.lastSafe;
    const f = featureAt(this.level, t.x, t.y);
    const collapsed = this.collapsedTiles().has(tileKey(t.x, t.y));
    const wallShut = f && f.type === 'movingWall' && !this.dyn().movingOpen(t.x, t.y);
    if (collapsed || wallShut || (f && f.type === 'spike')) {
      return { x: this.level.start.x, y: this.level.start.y };
    }
    return { x: t.x, y: t.y };
  }

  dyn() {
    const level = this.level;
    const time = this.time;
    return {
      collected: this.collected,
      opened: this.opened,
      switches: this.switches,
      movingOpen: (x, y) => {
        const wall = level.movingWalls.find((w) => w.x === x && w.y === y);
        return wall ? movingWallOpen(wall, time) : true;
      },
      blocked: this.collapsedTiles(),
    };
  }

  popup(x, y, text, color) {
    this.popups.push({ x, y, text, color: color || '#ffd76e', age: 0 });
  }

  burst(x, y, color, n = 14) {
    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI * 2;
      const sp = 0.6 + Math.random() * 1.8;
      this.particles.push({
        x, y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp - 0.6,
        age: 0, life: 0.5 + Math.random() * 0.5, color,
      });
    }
  }

  // Score with combo chain and modifier multiplier. Pickups within 4s of
  // each other raise the combo (up to x5); the popup shows the final gain.
  award(base, x, y, label, color) {
    if (this.time <= this.comboUntil) this.combo = Math.min(5, this.combo + 1);
    else this.combo = 1;
    this.comboUntil = this.time + 4;
    const gain = Math.round(base * this.combo * this.scoreMult);
    this.score += gain;
    const suffix = this.combo > 1 ? ` ×${this.combo} COMBO` : '';
    this.popup(x, y - 0.4, `+${gain} ${label}${suffix}`, color);
    if (this.combo > 1) sfx.combo(this.combo);
    return gain;
  }

  // Attempt one step. Returns true when the player moved.
  step(dir) {
    if (this.status !== 'playing') return false;
    this.facing = dir;
    const from = { ...this.player };
    const result = resolveStep(this.level, this.player, dir, this.dyn());
    if (!result) {
      // Locked door without its key deserves a clearer answer than a bump.
      const d = DIRS[dir];
      const ahead = featureAt(this.level, this.player.x + d.x, this.player.y + d.y);
      if (ahead && ahead.type === 'door' && !this.opened.has(ahead.id)) {
        this.popup(this.player.x + d.x, this.player.y + d.y - 0.4, 'LOCKED — FIND THE KEY', '#ff9d7a');
      } else if (ahead && ahead.type === 'gate') {
        this.popup(this.player.x + d.x, this.player.y + d.y - 0.4, 'GATE SHUT — FIND ITS SWITCH', '#c9b8ff');
      } else if (ahead && ahead.type === 'movingWall') {
        this.popup(this.player.x + d.x, this.player.y + d.y - 0.4, 'WAIT FOR THE WALL…', '#c9b8ff');
      }
      sfx.bump();
      return false;
    }
    this.moves++;
    for (const doorId of result.openedDoors) {
      this.opened.add(doorId);
      this.tally.doors++;
      const gain = this.award(25, result.end.x, result.end.y, 'DOOR OPEN', '#ffd76e');
      this.events.push(`Opened a locked door (+${gain})`);
      const doorTile = result.trail.find((t) => {
        const f = featureAt(this.level, t.x, t.y);
        return f && f.type === 'door' && f.id === doorId;
      });
      if (doorTile) this.burst(doorTile.x, doorTile.y, '#ffd76e');
      sfx.door();
    }
    if (result.toggledSwitch !== null) {
      this.switches[result.toggledSwitch] = !this.switches[result.toggledSwitch];
      this.popup(result.end.x, result.end.y - 0.4,
        this.switches[result.toggledSwitch] ? 'GATE OPEN' : 'GATE SHUT', '#c9b8ff');
      this.events.push(this.switches[result.toggledSwitch] ? 'Threw a switch — a gate opened' : 'Threw a switch — a gate shut');
      sfx.switchOn();
    }
    if (result.teleported) {
      this.tally.portals++;
      this.popup(result.end.x, result.end.y - 0.4, 'PORTAL', '#4dd8ff');
      this.burst(result.end.x, result.end.y, '#4dd8ff');
      sfx.portal();
    }
    const usedCurrent = result.trail.some((t) => {
      const f = featureAt(this.level, t.x, t.y);
      return f && f.type === 'current';
    });
    if (usedCurrent) sfx.current();

    // Crumbling floors collapse behind you (every crumble tile you crossed
    // or left), then regrow after a few seconds. The tile you rest on only
    // cracks — it never drops you.
    const crossed = [from, ...result.trail.slice(0, -1)];
    for (const t of crossed) {
      const f = featureAt(this.level, t.x, t.y);
      if (f && f.type === 'crumble' && !(t.x === result.end.x && t.y === result.end.y)) {
        const k = tileKey(t.x, t.y);
        const c = this.crumble.get(k);
        if (!c || c.stage < 2) {
          this.crumble.set(k, { stage: 2, timer: 6 });
          this.burst(t.x, t.y, '#c98a5a', 8);
          sfx.crumble();
        }
      }
    }
    const endFeature = featureAt(this.level, result.end.x, result.end.y);
    if (endFeature && endFeature.type === 'crumble') {
      const k = tileKey(result.end.x, result.end.y);
      if (!this.crumble.has(k)) {
        this.crumble.set(k, { stage: 1, timer: 0 });
        sfx.crack();
      }
    }

    this.player = { x: result.end.x, y: result.end.y };
    this.ghostTrail.push({ t: this.time, x: this.player.x, y: this.player.y });
    for (const t of result.trail) this.visited.add(tileKey(t.x, t.y));
    this.reveal();
    this.collectTrail(result.trail);
    if (this.status === 'playing') sfx.step();
    return true;
  }

  // Pickups and hazards trigger on every tile crossed (ice slides and
  // currents carry you over things), in trail order.
  collectTrail(trail) {
    for (const tile of trail) {
      if (this.status !== 'playing') return;
      if (tile.x === this.level.exit.x && tile.y === this.level.exit.y) {
        this.win();
        return;
      }
      const f = featureAt(this.level, tile.x, tile.y);
      const k = tileKey(tile.x, tile.y);
      if (!f) { this.lastSafe = { x: tile.x, y: tile.y }; continue; }
      if (f.type === 'ember' && !this.embersTaken.has(k)) {
        this.embersTaken.add(k);
        this.embersGot++;
        this.tally.embers++;
        const gain = this.award(50, tile.x, tile.y, 'EMBER', '#ffb347');
        this.burst(tile.x, tile.y, '#ffb347', 10);
        this.events.push(`Collected ember ${this.embersGot}/${this.level.emberTotal} (+${gain})`);
        this.reveal(); // lantern grew
        sfx.ember();
        this.lastSafe = { x: tile.x, y: tile.y };
      } else if (f.type === 'key' && !this.collected.has(f.id)) {
        this.collected.add(f.id);
        this.tally.keys++;
        const gain = this.award(25, tile.x, tile.y, 'KEY', '#ffd23e');
        this.burst(tile.x, tile.y, '#ffd23e', 10);
        this.events.push(`Picked up a key (+${gain})`);
        sfx.key();
        this.lastSafe = { x: tile.x, y: tile.y };
      } else if (f.type === 'chest' && !this.chestsTaken.has(k)) {
        this.chestsTaken.add(k);
        this.chestsGot++;
        this.tally.chests++;
        const gain = this.award(150, tile.x, tile.y, 'TREASURE', '#ffe08a');
        this.burst(tile.x, tile.y, '#ffe08a', 22);
        this.events.push(`Opened a treasure chest (+${gain})`);
        sfx.chest();
        if (!this.zen && this.flames < this.maxFlames) {
          this.flames++;
          this.popup(tile.x, tile.y - 1.0, 'FLAME RESTORED', '#ffb347');
          this.events.push('The chest held a spare flame');
        }
        this.lastSafe = { x: tile.x, y: tile.y };
      } else if (f.type === 'brazier' && !this.braziersOn.has(k)) {
        this.braziersOn.add(k);
        this.braziersLit++;
        this.tally.braziers++;
        const gain = this.award(75, tile.x, tile.y, 'BRAZIER LIT', '#ff9a3e');
        this.burst(tile.x, tile.y, '#ff9a3e', 16);
        this.events.push(`Lit a brazier — the map grew (+${gain})`);
        this.revealAround(tile.x, tile.y, 3.4);
        this.reveal();
        sfx.brazier();
        this.lastSafe = { x: tile.x, y: tile.y };
      } else if (f.type === 'spike' && !this.zen) {
        const hurtApplied = this.hurt('spikes', 'Stepped on spikes');
        if (hurtApplied && this.status === 'playing') {
          this.player = this.safeFallback();
          this.lastSafe = { ...this.player };
          this.drawPos = { x: this.player.x, y: this.player.y };
          this.reveal();
          return; // bounced back; the rest of the trail no longer happens
        }
        // Invulnerable (just hurt): cross the spikes without bouncing.
      } else if (f.type !== 'ice' && f.type !== 'current') {
        this.lastSafe = { x: tile.x, y: tile.y };
      }
    }
  }

  hurt(kind, message) {
    if (this.zen || this.time < this.invulnUntil || this.status !== 'playing') return false;
    this.flames--;
    this.flamesLost++;
    this.tally.flamesLost++;
    this.combo = 0;
    this.invulnUntil = this.time + 1.4;
    this.popup(this.player.x, this.player.y - 0.5,
      this.flames > 0 ? `FLAME LOST — ${this.flames} LEFT` : 'LAST FLAME OUT', '#ff6b5e');
    this.burst(this.player.x, this.player.y, '#ff6b5e', 16);
    this.events.push(`${message} — lost a flame (${Math.max(0, this.flames)} left)`);
    if (kind === 'sentry') { sfx.caught(); this.tally.sentryCaught++; }
    else if (kind === 'warden') sfx.wardenCatch();
    else sfx.hurt();
    if (this.flames <= 0) {
      this.lose(kind === 'sentry'
        ? 'A sentry caught you and your last flame went out.'
        : kind === 'warden'
          ? 'The Warden took your last flame.'
          : 'The spikes took your last flame.');
    }
    return true;
  }

  win() {
    this.status = 'won';
    const timeBonus = Math.max(0, Math.round((this.level.parTime * 1.6 - this.time) * 5));
    const flameBonus = this.zen ? 0 : Math.min(3, this.flames) * 100;
    const gain = Math.round((500 + timeBonus + flameBonus) * this.scoreMult);
    this.score += gain;
    this.events.push(`Reached the exit (+${gain})`);
    this.burst(this.level.exit.x, this.level.exit.y, '#7dff9a', 36);
    sfx.win();
  }

  lose(reason) {
    this.status = 'lost';
    this.loseReason = reason;
    sfx.lose();
  }

  rank() {
    if (this.status !== 'won') return '—';
    const allEmbers = this.embersGot >= this.level.emberTotal;
    if (this.time <= this.level.parTime && allEmbers && this.flamesLost === 0) return 'S — Lantern Master';
    if (this.time <= this.level.parTime * 1.35) return 'A — Pathfinder';
    if (this.time <= this.level.parTime * 2) return 'B — Trailblazer';
    return 'C — Wanderer';
  }

  // Star 2 asks for 4 of 5 embers: three sit near the solution route, so a
  // good run earns it without tedious backtracking; the fifth is for S rank.
  stars() {
    if (this.status !== 'won') return 0;
    let n = 1;
    if (this.embersGot >= Math.max(1, this.level.emberTotal - 1)) n++;
    if (this.time <= this.level.parTime * 1.35) n++;
    return n;
  }

  wardenDistance() {
    if (!this.warden || this.warden.state !== 'hunting') return Infinity;
    return Math.abs(this.warden.pos.x - this.player.x)
      + Math.abs(this.warden.pos.y - this.player.y);
  }

  // Advance timers, sentries, the Warden, crumbling floors, particles.
  tick(dt) {
    for (const p of this.popups) p.age += dt;
    this.popups = this.popups.filter((p) => p.age < 1.4);
    for (const p of this.particles) {
      p.age += dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.vy += 2.2 * dt;
    }
    this.particles = this.particles.filter((p) => p.age < p.life);
    // Smooth-draw the player toward its tile.
    const k = Math.min(1, dt * 14);
    this.drawPos.x += (this.player.x - this.drawPos.x) * k;
    this.drawPos.y += (this.player.y - this.drawPos.y) * k;
    if (this.warden) {
      const wk = Math.min(1, dt * 8);
      this.warden.drawPos.x += (this.warden.pos.x - this.warden.drawPos.x) * wk;
      this.warden.drawPos.y += (this.warden.pos.y - this.warden.drawPos.y) * wk;
    }

    if (this.status !== 'playing') return;
    this.time += dt;
    if (this.combo && this.time > this.comboUntil) this.combo = 0;
    if (this.timeLimit && this.time >= this.timeLimit) {
      this.time = this.timeLimit;
      this.lose(this.modifiers.swift
        ? 'The Swift clock ran out before you reached the exit.'
        : 'The clock ran out before you reached the exit.');
      return;
    }
    // Crumbling floors regrow.
    for (const [key, c] of this.crumble) {
      if (c.stage === 2) {
        c.timer -= dt;
        if (c.timer <= 0) this.crumble.delete(key);
      }
    }
    // A moving wall closing on the player shoves them back to safety.
    const under = featureAt(this.level, this.player.x, this.player.y);
    if (under && under.type === 'movingWall' && !this.dyn().movingOpen(this.player.x, this.player.y)) {
      this.player = this.safeFallback();
      this.lastSafe = { ...this.player };
      this.popup(this.player.x, this.player.y - 0.5, 'WALL SHOVED YOU BACK', '#c9b8ff');
      this.events.push('A moving wall closed and shoved you back');
      this.reveal();
    }
    this.tickSentries(dt);
    this.tickWarden(dt);
  }

  tickSentries(dt) {
    for (const s of this.sentries) {
      const span = Math.abs(s.b.x - s.a.x) + Math.abs(s.b.y - s.a.y);
      if (span === 0) continue;
      // Telegraph: sentries pause and flash at each end of their patrol,
      // so a first-time player can read the timing before crossing.
      if (this.time < s.pauseUntil) {
        s.alert = Math.min(1, s.alert + dt * 3);
      } else {
        s.alert = Math.max(0, s.alert - dt * 2);
        s.t += (dt * s.speed) / span * s.dirSign;
        if (s.t >= 1) { s.t = 1; s.dirSign = -1; s.pauseUntil = this.time + 0.55; }
        if (s.t <= 0) { s.t = 0; s.dirSign = 1; s.pauseUntil = this.time + 0.55; }
      }
      s.pos = { x: s.a.x + (s.b.x - s.a.x) * s.t, y: s.a.y + (s.b.y - s.a.y) * s.t };
      const dx = Math.abs(s.pos.x - this.player.x);
      const dy = Math.abs(s.pos.y - this.player.y);
      if (dx < 0.5 && dy < 0.5 && this.time >= this.invulnUntil) {
        const caught = this.hurt('sentry', 'A sentry caught you');
        if (caught && this.status === 'playing') {
          this.player = { x: this.level.start.x, y: this.level.start.y };
          this.drawPos = { x: this.player.x, y: this.player.y };
          this.lastSafe = { x: this.player.x, y: this.player.y };
          this.popup(this.player.x, this.player.y - 0.5, 'BACK TO THE START', '#ff6b5e');
          this.reveal();
        }
      }
    }
  }

  tickWarden(dt) {
    const w = this.warden;
    if (!w) return;
    if (w.state === 'sleeping') {
      if (!w.warned && this.time >= w.wakeAt - 2) {
        w.warned = true;
        w.state = 'stirring';
        this.popup(this.player.x, this.player.y - 0.7, 'THE WARDEN STIRS…', '#ff6ec7');
        this.events.push('The Warden began to stir');
        sfx.wardenStir();
      }
      return;
    }
    if (w.state === 'stirring') {
      if (this.time >= w.wakeAt) {
        w.state = 'hunting';
        w.pos = { ...this.level.wardenSpawn };
        w.drawPos = { ...this.level.wardenSpawn };
        // Grace window: waking on top of the player is never an
        // unavoidable instant catch.
        w.graceUntil = this.time + 1.2;
        this.popup(this.player.x, this.player.y - 0.7, 'THE WARDEN HUNTS YOU', '#ff6ec7');
        this.events.push('The Warden woke and started hunting');
      }
      return;
    }
    if (w.state === 'banished') {
      if (this.time >= w.banishUntil) {
        w.state = 'hunting';
        w.pos = { ...this.level.wardenSpawn };
        w.drawPos = { ...this.level.wardenSpawn };
        w.graceUntil = this.time + 1.2;
        this.popup(this.player.x, this.player.y - 0.7, 'THE WARDEN RETURNS', '#ff6ec7');
      }
      return;
    }
    // Hunting: BFS pathfind toward the player, one tile per step interval.
    // The Warden floats — it ignores one-way gates, currents, ice and
    // crumbling floors — but walls, shut doors, shut gates and closed
    // moving walls still block it, so breaking line of route buys time.
    w.stepTimer -= dt;
    const dist = this.wardenDistance();
    if (dist <= 6 && this.time >= w.heartbeatAt) {
      w.heartbeatAt = this.time + Math.max(0.45, dist * 0.22);
      sfx.heartbeat();
    }
    if (w.stepTimer <= 0) {
      w.stepTimer = 0.44;
      const next = this.wardenNextStep();
      if (next) w.pos = next;
    }
    // Catch is checked after the Warden's step (it stepped onto you) and
    // also holds if you stepped onto it: same tile, same consequence.
    if (w.pos.x === this.player.x && w.pos.y === this.player.y
      && this.time >= this.invulnUntil && this.time >= w.graceUntil) {
      const caught = this.hurt('warden', 'The Warden caught you');
      if (caught && this.status === 'playing') {
        w.state = 'banished';
        w.banishUntil = this.time + 12;
        this.popup(this.player.x, this.player.y - 1.1, 'WARDEN BANISHED — 12s', '#ff6ec7');
        this.events.push('The Warden was banished for 12 seconds');
      }
    }
  }

  wardenNextStep() {
    // Already on the player's tile: stay, so the catch check fires instead
    // of the Warden politely stepping away.
    if (this.warden.pos.x === this.player.x && this.warden.pos.y === this.player.y) return null;
    const level = this.level;
    const dyn = this.dyn();
    const passable = (x, y) => {
      if (isWall(level, x, y)) return false;
      const f = featureAt(level, x, y);
      if (!f) return true;
      if (f.type === 'door') return dyn.opened.has(f.id);
      if (f.type === 'gate') return Boolean(dyn.switches[f.id]) === f.openWhen;
      if (f.type === 'movingWall') return dyn.movingOpen(x, y);
      return true;
    };
    // BFS from the player outward; the Warden descends the distance field.
    // If the player is unreachable (behind a shut door), it moves to the
    // reachable tile closest to the player and waits there.
    const dist = new Map([[tileKey(this.player.x, this.player.y), 0]]);
    const queue = [{ x: this.player.x, y: this.player.y }];
    for (let head = 0; head < queue.length; head++) {
      const cur = queue[head];
      const cd = dist.get(tileKey(cur.x, cur.y));
      for (const d of DIRS) {
        const nx = cur.x + d.x, ny = cur.y + d.y;
        const k = tileKey(nx, ny);
        if (dist.has(k) || !passable(nx, ny)) continue;
        dist.set(k, cd + 1);
        queue.push({ x: nx, y: ny });
      }
    }
    const w = this.warden;
    let best = null;
    let bestScore = Infinity;
    for (const d of DIRS) {
      const nx = w.pos.x + d.x, ny = w.pos.y + d.y;
      if (!passable(nx, ny)) continue;
      const field = dist.get(tileKey(nx, ny));
      const score = field !== undefined
        ? field
        : 1000 + Math.abs(nx - this.player.x) + Math.abs(ny - this.player.y);
      if (score < bestScore) { bestScore = score; best = { x: nx, y: ny }; }
    }
    return best;
  }
}

export function formatTime(seconds) {
  const s = Math.max(0, Math.floor(seconds));
  return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
}
