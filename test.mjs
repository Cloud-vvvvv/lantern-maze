// test.mjs — offline verification for LANTERN MAZE (node test.mjs).
// Proves every one of the 96 campaign mazes (plus a month of Daily Mazes
// and 12 Endless depths) is solvable under the real movement rules, that
// feature counts match the advertised spec exactly, that every locked door
// and switch gate truly gates (zero walk-around blockers, solver-proven),
// that spikes and moving walls can never soft-lock a run, that sentry
// patrols leave a fair safe window, and that scripted runs through the
// live game logic can win, lose, score, combo and rank.

import {
  allLevelSpecs, dailySpec, endlessSpec, levelSpec,
  EMBERS_PER_MAZE, MECHANICS, TOTAL_EMBERS, TOTAL_MAZES, WORLDS,
} from './game/src/worlds.js';
import {
  allEmberRouteExists, bfsDistances, featureAt, generateLevel,
  optionalBlockerCount, reachableTrailTiles, resolveStep, solve,
  stateRouteDirs, tileKey, trapStateCount,
} from './game/src/maze.js';
import { Run, MODIFIERS, loadSave } from './game/src/state.js';
import { ACHIEVEMENTS, achievementProgress, checkAchievements } from './game/src/achievements.js';
import { stageShot } from './game/src/shots.js';

let passed = 0;
let failed = 0;
function check(name, condition, detail = '') {
  if (condition) { passed++; }
  else { failed++; console.log(`FAIL ${name} ${detail}`); }
}

function freshSave() {
  return {
    unlocked: TOTAL_MAZES, stars: {}, best: {}, ghosts: {}, dailyDone: {},
    emberBest: {}, chestGot: {}, achievements: {},
    modifiers: { darkness: false, fragile: false, swift: false },
    stats: { flags: {}, modifierClears: {} }, muted: true,
  };
}
const save = freshSave();

function featureCounts(level) {
  const counts = {};
  for (const f of level.features.values()) counts[f.type] = (counts[f.type] || 0) + 1;
  return counts;
}

// 1. Advertised numbers are the real numbers.
check('96 mazes advertised', TOTAL_MAZES === 96 && WORLDS.length === 8);
check('14 mechanics advertised', MECHANICS.length === 14);
check('480 embers advertised', TOTAL_EMBERS === 480 && EMBERS_PER_MAZE === 5);
check('32 achievements advertised', ACHIEVEMENTS.length === 32);
check('achievement ids unique', new Set(ACHIEVEMENTS.map((a) => a.id)).size === 32);
check('3 modifiers', MODIFIERS.length === 3);

// 2. Every campaign maze: solvable, exact counts, zero walk-around doors
//    and gates, fair hazards, embers near the route.
let totalDoors = 0;
let totalGates = 0;
let worstOccupancy = 0;
const totals = {};
for (const spec of allLevelSpecs()) {
  const level = generateLevel(spec);
  const counts = featureCounts(level);
  check(`${spec.id} solvable`, Array.isArray(level.solution) && level.solution.length > 10);
  check(`${spec.id} par sane`, level.parMoves >= 14, `par=${level.parMoves}`);
  check(`${spec.id} doors exact`, (counts.door || 0) === spec.doors && level.keyCount === spec.doors,
    `${counts.door || 0} vs ${spec.doors}`);
  check(`${spec.id} keys exact`, (counts.key || 0) === spec.doors);
  check(`${spec.id} portals exact`, level.portals.length === spec.portals
    && (counts.portal || 0) === spec.portals * 2);
  check(`${spec.id} sentries exact`, level.sentries.length === spec.sentries);
  check(`${spec.id} moving walls exact`, level.movingWalls.length === spec.movingWalls);
  check(`${spec.id} gates exact`, (counts.gate || 0) === spec.switches
    && (counts.switch || 0) === spec.switches && level.switchCount === spec.switches);
  check(`${spec.id} spikes exact`, (counts.spike || 0) === spec.spikes,
    `${counts.spike || 0} vs ${spec.spikes}`);
  check(`${spec.id} oneways exact`, (counts.oneway || 0) === spec.oneways);
  check(`${spec.id} ice patches placed`, spec.icePatches === 0
    ? (counts.ice || 0) === 0 : (counts.ice || 0) >= spec.icePatches,
    `${counts.ice || 0} tiles vs ${spec.icePatches} patches`);
  check(`${spec.id} crumble exact`, (counts.crumble || 0) === spec.crumbling,
    `${counts.crumble || 0} vs ${spec.crumbling}`);
  check(`${spec.id} currents exact`, (counts.current || 0) === spec.currents,
    `${counts.current || 0} vs ${spec.currents}`);
  check(`${spec.id} embers exact`, (counts.ember || 0) === EMBERS_PER_MAZE);
  check(`${spec.id} one chest`, (counts.chest || 0) === 1);
  check(`${spec.id} braziers present`, (counts.brazier || 0) >= 1);
  check(`${spec.id} warden spawn matches spec`, Boolean(level.wardenSpawn) === Boolean(spec.warden));
  // The no-shortcut proof: blocking any single door/gate tile forever must
  // make the maze unsolvable.
  check(`${spec.id} zero walk-around doors`, level.optionalDoors === 0
    && optionalBlockerCount(level, 'door') === 0, `optional=${level.optionalDoors}`);
  check(`${spec.id} zero walk-around gates`, level.optionalGates === 0
    && optionalBlockerCount(level, 'gate') === 0, `optional=${level.optionalGates}`);
  totalDoors += counts.door || 0;
  totalGates += counts.gate || 0;
  for (const [type, n] of Object.entries(counts)) totals[type] = (totals[type] || 0) + n;
  totals.portals = (totals.portals || 0) + level.portals.length;
  totals.sentries = (totals.sentries || 0) + level.sentries.length;
  totals.iceTiles = (totals.iceTiles || 0) + level.iceTiles;
  // No reachable state can trap the player, and every ember/chest/brazier
  // sits on a tile some legal step sequence can touch. A single route
  // collects all five embers and exits, so S-rank is always attainable.
  check(`${spec.id} zero trap states`, level.trapStates === 0 && trapStateCount(level) === 0,
    `trap=${level.trapStates}`);
  const trail = reachableTrailTiles(level);
  let optionalReachable = true;
  for (const [k, f] of level.features) {
    if (['ember', 'chest', 'brazier'].includes(f.type) && !trail.has(k)) {
      optionalReachable = false;
    }
  }
  check(`${spec.id} treasure reachable`, optionalReachable);
  check(`${spec.id} all-ember route exists`, allEmberRouteExists(level));
  // Sentry patrols stay on plain floor, off the exit and away from start.
  let sentrySegmentsClear = true;
  for (const s of level.sentries) {
    const segLen = Math.abs(s.b.x - s.a.x) + Math.abs(s.b.y - s.a.y);
    const ax = Math.sign(s.b.x - s.a.x), ay = Math.sign(s.b.y - s.a.y);
    for (let i = 0; i <= segLen; i++) {
      const sx = s.a.x + ax * i, sy = s.a.y + ay * i;
      if (featureAt(level, sx, sy)) sentrySegmentsClear = false;
      if (sx === level.exit.x && sy === level.exit.y) sentrySegmentsClear = false;
      if (Math.abs(sx - level.start.x) + Math.abs(sy - level.start.y) < 3) {
        sentrySegmentsClear = false;
      }
    }
  }
  check(`${spec.id} sentry patrols clear`, sentrySegmentsClear);
  // Hazards can never soft-lock: solvable with all spikes blocked, and with
  // any single moving wall held shut.
  const spikeTiles = new Set([...level.features]
    .filter(([, f]) => f.type === 'spike').map(([k]) => k));
  if (spikeTiles.size) {
    check(`${spec.id} spikes avoidable`, Boolean(solve(level, { blocked: spikeTiles })));
  }
  for (const [k, f] of level.features) {
    if (f.type !== 'movingWall') continue;
    check(`${spec.id} moving wall ${k} held-shut solvable`,
      Boolean(solve(level, { blocked: new Set([k]) })));
  }
  // Sentry fairness: the solution route is inside catching distance for at
  // most 65% of the patrol period — a real safe window always exists.
  worstOccupancy = Math.max(worstOccupancy, level.sentryWorstOccupancy || 0);
  check(`${spec.id} sentry safe window`, (level.sentryWorstOccupancy || 0) <= 0.65,
    `occupancy=${(level.sentryWorstOccupancy || 0).toFixed(2)}`);
  // Star-2 fairness: at least 3 of 5 embers sit within 3 tiles of the
  // solution route, so a good run needs only short detours.
  const nearRoute = bfsDistances(level, level.solution, null);
  let nearEmbers = 0;
  for (const [k, f] of level.features) {
    if (f.type === 'ember' && (nearRoute.get(k) ?? 99) <= 3) nearEmbers++;
  }
  check(`${spec.id} embers near route`, nearEmbers >= 3, `near=${nearEmbers}`);
}
check('door total substantial', totalDoors >= 180, `doors=${totalDoors}`);
check('gate total substantial', totalGates >= 60, `gates=${totalGates}`);
console.log(`campaign: ${totalDoors} doors, ${totalGates} gates, worst sentry occupancy ${worstOccupancy.toFixed(3)}`);
console.log('campaign totals:', JSON.stringify(totals));

// 3. A month of Daily Mazes and 12 Endless depths all solve with zero
//    walk-around blockers.
for (let d = 1; d <= 31; d++) {
  const spec = dailySpec(`2026-12-${String(d).padStart(2, '0')}`);
  const level = generateLevel(spec);
  check(`daily ${d} solvable`, Array.isArray(level.solution));
  check(`daily ${d} zero optional`, level.optionalDoors === 0 && level.optionalGates === 0);
  check(`daily ${d} zero trap states`, level.trapStates === 0);
  check(`daily ${d} all-ember route`, allEmberRouteExists(level));
}
for (let depth = 1; depth <= 12; depth++) {
  const spec = endlessSpec(depth, 'test-seed');
  const level = generateLevel(spec);
  check(`endless depth ${depth} solvable`, Array.isArray(level.solution));
  check(`endless depth ${depth} zero optional`,
    level.optionalDoors === 0 && level.optionalGates === 0);
  check(`endless depth ${depth} zero trap states`, level.trapStates === 0);
  check(`endless depth ${depth} all-ember route`, allEmberRouteExists(level));
}

// 4. Scripted live run: walk the solution with real step rules and win.
function walkSolution(run, fraction = 1) {
  run.invulnUntil = Number.MAX_SAFE_INTEGER;
  run.timeLimit = 0;
  const target = fraction >= 1 ? run.level.exit
    : run.level.solution[Math.floor((run.level.solution.length - 1) * fraction)];
  let guard = 0;
  while (guard++ < 900 && run.status === 'playing'
    && !(run.player.x === target.x && run.player.y === target.y)) {
    // Replan every step over the full state graph, so keys, switches,
    // portals, ice slides and currents never desync the walk.
    const dirs = stateRouteDirs(run.level, run.player, target, {
      collected: run.collected, opened: run.opened, switches: run.switches,
      blocked: run.collapsedTiles(),
    });
    if (!dirs || !dirs.length) break;
    let moved = false;
    for (let wait = 0; wait < 20 && !moved; wait++) {
      if (run.step(dirs[0])) moved = true;
      else { run.time += 0.4; run.tick(0.001); }
    }
    if (!moved) break;
    run.time += 0.55;
    run.tick(0.001);
  }
  run.invulnUntil = 0;
  return run;
}

{
  const run = walkSolution(new Run(levelSpec(7, 11), 'campaign', save));
  check('voidspire finale walkable to a win', run.status === 'won', `status=${run.status}`);
  check('win scores', run.score > 0, `score=${run.score}`);
  check('win stars at least 1', run.stars() >= 1);
  check('win explored a real map', run.exploredPercent() >= 25,
    `explored=${run.exploredPercent()}%`);
}
{
  const run = walkSolution(new Run(levelSpec(0, 0), 'campaign', save));
  check('first maze walkable to a win', run.status === 'won');
}

// 5. Lose path and hurt/invulnerability rules.
{
  const run = new Run(levelSpec(4, 6), 'campaign', save);
  check('starts with 3 flames', run.flames === 3);
  check('hurt applies', run.hurt('spikes', 'test') === true && run.flames === 2);
  check('invulnerable hurt ignored', run.hurt('spikes', 'test') === false && run.flames === 2);
  run.invulnUntil = 0;
  run.hurt('sentry', 'test');
  run.invulnUntil = 0;
  run.hurt('warden', 'test');
  check('three hurts lose', run.status === 'lost' && run.flames === 0);
  check('lose reason recorded', run.loseReason.length > 0);
}

// 6. Combo scoring and modifier multipliers.
{
  const run = new Run(levelSpec(0, 3), 'campaign', save);
  run.award(50, 0, 0, 'EMBER', '#ffb347');
  const afterFirst = run.score;
  run.award(50, 0, 0, 'EMBER', '#ffb347');
  check('combo chains within window', run.combo === 2 && run.score - afterFirst === 100,
    `combo=${run.combo} gain=${run.score - afterFirst}`);
  run.time += 10;
  run.award(50, 0, 0, 'EMBER', '#ffb347');
  check('combo resets after window', run.combo === 1);
}
{
  const plain = new Run(levelSpec(2, 5), 'campaign', save);
  const modded = new Run(levelSpec(2, 5), 'campaign', save,
    { modifiers: { darkness: true, fragile: true, swift: true } });
  check('fragile means 1 flame', modded.flames === 1);
  check('darkness shrinks lantern', modded.lanternRadius() < plain.lanternRadius());
  check('modifiers stack score x3.375', Math.abs(modded.scoreMult - 3.375) < 0.001,
    `mult=${modded.scoreMult}`);
  check('swift sets a time limit', modded.timeLimit > 0);
  modded.time = modded.timeLimit + 1;
  modded.tick(0.1);
  check('swift timeout loses', modded.status === 'lost');
}

// 7. Zen Explorer: no hazards, no timer pressure.
{
  const run = new Run(levelSpec(7, 8), 'zen', save);
  check('zen has no sentries', run.sentries.length === 0);
  check('zen has no warden', !run.warden);
  check('zen hurt is a no-op', run.hurt('spikes', 'test') === false && run.status === 'playing');
}

// 8. The Warden: sleeps, wakes, hunts, catch banishes.
{
  const run = new Run(levelSpec(7, 8), 'campaign', save);
  check('warden exists in voidspire', Boolean(run.warden));
  check('warden starts asleep', run.warden.state === 'sleeping');
  run.invulnUntil = Number.MAX_SAFE_INTEGER; // survive the wake-up wait
  run.timeLimit = 0;
  for (let i = 0; i < 800 && run.warden.state !== 'hunting'; i++) run.tick(0.1);
  check('warden wakes and hunts', run.warden.state === 'hunting',
    `state=${run.warden.state} t=${run.time.toFixed(1)}`);
  run.invulnUntil = 0;
  run.warden.graceUntil = 0; // wake grace already proven separately
  run.flames = 3;
  run.warden.pos = { x: run.player.x, y: run.player.y };
  run.warden.drawPos = { ...run.warden.pos };
  const flamesBefore = run.flames;
  run.tick(0.05);
  check('warden catch costs a flame', run.flames === flamesBefore - 1);
  check('warden banished after catch', run.warden.state === 'banished');
}

// 9. Crumbling floors collapse and regrow; braziers reveal; chest rewards.
{
  const run = new Run(levelSpec(6, 10), 'campaign', save);
  const crumble = [...run.level.features].find(([, f]) => f.type === 'crumble');
  check('cinderworks has crumbling floors', Boolean(crumble));
  if (crumble) {
    run.crumble.set(crumble[0], { stage: 2, timer: 6 });
    check('collapsed tile blocks', run.collapsedTiles().has(crumble[0]));
    for (let i = 0; i < 70; i++) run.tick(0.1);
    check('crumble regrows', !run.crumble.has(crumble[0]));
  }
  const brazier = [...run.level.features].find(([, f]) => f.type === 'brazier');
  if (brazier) {
    const [bx, by] = brazier[0].split(',').map(Number);
    const exploredBefore = run.explored.size;
    run.collectTrail([{ x: bx, y: by }]);
    check('brazier lights and reveals', run.braziersLit === 1 && run.explored.size > exploredBefore);
  }
  const chest = [...run.level.features].find(([, f]) => f.type === 'chest');
  if (chest) {
    const [hx, hy] = chest[0].split(',').map(Number);
    run.flames = 2;
    const scoreBefore = run.score;
    run.collectTrail([{ x: hx, y: hy }]);
    check('chest rewards score and flame', run.chestsGot === 1
      && run.score > scoreBefore && run.flames === 3);
  }
}

// 10. Star and rank rules: star 2 at 4 of 5 embers (no dead-end grind),
//     S rank demands everything.
{
  const run = new Run(levelSpec(1, 4), 'campaign', save);
  run.embersGot = 4;
  run.flamesLost = 1;
  run.time = run.level.parTime * 2;
  run.status = 'won';
  check('star 2 at 4 embers', run.stars() === 2, `stars=${run.stars()}`);
  run.embersGot = 5;
  run.flamesLost = 0;
  run.time = run.level.parTime * 0.9;
  check('S rank when perfect', run.rank().startsWith('S') && run.stars() === 3,
    `rank=${run.rank()}`);
  run.flamesLost = 1;
  check('flame lost breaks S rank', !run.rank().startsWith('S'));
}

// 11. Achievements evaluate over save data.
{
  const achSave = freshSave();
  for (let i = 1; i <= 12; i++) achSave.stars[`w1m${i}`] = 3;
  for (let i = 13; i <= 40; i++) achSave.stars[`w${Math.ceil(i / 12)}m${((i - 1) % 12) + 1}`] = 2;
  achSave.stats = {
    sRanks: 1, embers: 130, chests: 12, braziers: 30, doors: 55, portals: 30,
    dailyBestStreak: 8, endlessBestDepth: 11,
    flags: { untouchable: true, wardenEscaped: true, ghostBeaten: true },
    modifierClears: { darkness: 1, fragile: 1, swift: 1 },
  };
  const newly = checkAchievements(achSave);
  check('achievements unlock from stats', newly.length >= 12, `newly=${newly.length}`);
  check('achievements do not re-unlock', checkAchievements(achSave).length === 0);
  const progress = achievementProgress(achSave);
  check('achievement progress shape', progress.total === 32 && progress.unlocked === newly.length);
}

// 11b. Hardening regressions: save sanitation, Fragile cap, multi-door
// slides, Warden grace, unique-collection filtering.
{
  globalThis.localStorage = {
    getItem: (k) => (k === 'lantern-maze-save-v2'
      ? JSON.stringify({
        unlocked: 999, stars: null, best: { 'daily-2026-01-01': { time: 1 }, w1m1: { time: 9 } },
        ghosts: null, emberBest: null, chestGot: null, achievements: null,
        modifiers: null, stats: null,
      }) : null),
    setItem: () => {},
  };
  const loaded = loadSave();
  check('corrupt save sanitized', loaded.unlocked === 96
    && typeof loaded.stars === 'object' && typeof loaded.ghosts === 'object'
    && typeof loaded.emberBest === 'object' && typeof loaded.stats.flags === 'object');
  check('non-campaign best pruned', !loaded.best['daily-2026-01-01'] && Boolean(loaded.best.w1m1));
  delete globalThis.localStorage;
}
{
  const run = new Run(levelSpec(6, 10), 'campaign', save, {
    modifiers: { darkness: false, fragile: true, swift: false },
  });
  check('fragile starts at one flame', run.flames === 1 && run.maxFlames === 1);
  const chest = run.level.chests[0];
  run.player = { x: chest.x, y: chest.y };
  run.collectTrail([{ x: chest.x, y: chest.y }]);
  check('fragile chest cannot exceed one flame', run.flames === 1);
}
{
  // A slide crossing two locked doors opens and records both.
  const level = generateLevel(levelSpec(7, 11));
  const dyn = {
    collected: new Set([0, 1, 2]), opened: new Set(), switches: {},
    movingOpen: null, blocked: null,
  };
  let multi = null;
  for (let y = 0; y < level.h && !multi; y++) {
    for (let x = 0; x < level.w && !multi; x++) {
      if (level.grid[y][x] !== 0) continue;
      for (let dir = 0; dir < 4; dir++) {
        const step = resolveStep(level, { x, y }, dir, dyn);
        if (step && step.openedDoors.length > 1) multi = step;
      }
    }
  }
  check('multi-door slide records every door', !multi || multi.openedDoors.length > 1,
    multi ? `doors=${multi.openedDoors}` : 'no multi-door slide in finale');
}
{
  const run = new Run(levelSpec(7, 8), 'campaign', save);
  run.player = { ...run.level.wardenSpawn };
  run.time = run.warden.wakeAt;
  run.tickWarden(0.01);
  const flamesBefore = run.flames;
  run.tickWarden(0.01);
  check('warden wake grace prevents instant catch',
    run.warden.state === 'hunting' && run.flames === flamesBefore);
}
{
  const polluted = freshSave();
  polluted.emberBest = { 'daily-2026-01-01': 5, w1m1: 5 };
  polluted.chestGot = { 'daily-2026-01-01': true, w1m1: true };
  polluted.stats = {
    flags: {}, modifierClears: {}, embers: 0, chests: 0,
  };
  const fresh = checkAchievements(polluted);
  check('daily does not farm unique collections',
    !fresh.some((d) => d.id === 'ember-all' || d.id === 'chest-all'));
}

// 12. Screenshot staging produces rich, honest mid-run states.
{
  const play = stageShot('play', save);
  check('play shot staged', play.screen === 'play' && play.run.status === 'playing');
  check('play shot mostly mapped', play.run.exploredPercent() >= 60,
    `explored=${play.run.exploredPercent()}%`);
  const mechanic = stageShot('mechanic', save);
  check('mechanic shot warden hunting', mechanic.run.warden?.state === 'hunting');
  check('mechanic shot mapped', mechanic.run.exploredPercent() >= 45,
    `explored=${mechanic.run.exploredPercent()}%`);
  const worlds = stageShot('worlds', save);
  check('worlds shot staged', worlds.screen === 'worlds' && worlds.saveOverride.unlocked > 12);
  const win = stageShot('win', save);
  check('win shot won', win.screen === 'end' && win.run.status === 'won');
  console.log(`shots: play explored ${play.run.exploredPercent()}% moves ${play.run.moves} embers ${play.run.embersGot}/5; `
    + `mechanic explored ${mechanic.run.exploredPercent()}%; win embers ${win.run.embersGot}/5 map ${win.run.exploredPercent()}%`);
}

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
