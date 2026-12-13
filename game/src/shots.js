// shots.js — deterministic screenshot staging via ?shot=<name>.
// Each shot puts the real game into a representative mid-run state by
// actually walking it: solution route plus exploration detours to embers,
// braziers and the chest, so explored fog, counters and events are exactly
// what thorough play produces. The maze must read rich and intricate —
// mostly mapped, fog still eating the edges — never a dark void.

import { levelSpec } from './worlds.js';
import { Run } from './state.js';
import { featureAt, stateDistances, stateRouteDirs, tileKey } from './maze.js';

// One real step toward a direction, waiting out moving walls by advancing
// the run clock (a player would wait too).
function stepWait(run, dir) {
  for (let wait = 0; wait < 16; wait++) {
    if (run.step(dir)) return true;
    run.time += 0.4;
    run.tick(0.001);
    if (run.status !== 'playing') return false;
  }
  return false;
}

// BFS route (as directions) from the player to a target tile, respecting
// current doors/gates/one-ways/collapsed floors. Exploration routes avoid
// the exit tile so staging never wins by accident.
function routeTo(run, target, avoidExit = true) {
  return stateRouteDirs(run.level, run.player, target, {
    collected: run.collected, opened: run.opened, switches: run.switches,
    blocked: run.collapsedTiles(), avoidExit,
  });
}

function walkDirs(run, dirs) {
  for (const dir of dirs) {
    if (run.status !== 'playing') return;
    if (!stepWait(run, dir)) return;
    run.time += 0.55;
    run.tick(0.001);
  }
}

// Walk to a target replanning after every step, so ice slides and currents
// that overshoot the planned tile never desync the staging walk.
function walkToward(run, target, maxSteps = 80) {
  let steps = 0;
  while (steps < maxSteps && run.status === 'playing'
    && !(run.player.x === target.x && run.player.y === target.y)) {
    const dirs = routeTo(run, target);
    if (!dirs || !dirs.length) break;
    if (!stepWait(run, dirs[0])) break;
    run.time += 0.55;
    run.tick(0.001);
    steps++;
  }
  return steps;
}

// Walk the solver's solution part-way using real step rules.
function walkSolution(run, fraction) {
  const path = run.level.solution;
  const target = Math.max(1, Math.floor((path.length - 1) * fraction));
  let index = 0;
  let guard = 0;
  while (index < target && guard++ < 900 && run.status === 'playing') {
    // Resync: find the player on the path at or after the current index.
    let found = -1;
    for (let i = index; i < Math.min(path.length, index + 12); i++) {
      if (path[i].x === run.player.x && path[i].y === run.player.y) { found = i; break; }
    }
    if (found === -1) {
      const dirs = routeTo(run, path[Math.min(index + 1, path.length - 1)]);
      if (!dirs || !dirs.length) break;
      walkDirs(run, dirs.slice(0, 6));
      continue;
    }
    index = found;
    if (index >= target) break;
    const here = path[index];
    const next = path[index + 1];
    const dx = next.x - here.x, dy = next.y - here.y;
    const dirs = dx === 1 ? [1] : dx === -1 ? [3] : dy === 1 ? [2] : dy === -1 ? [0] : [0, 1, 2, 3];
    let moved = false;
    for (const dir of dirs.concat([0, 1, 2, 3])) {
      const before = { ...run.player };
      if (stepWait(run, dir)) {
        if (before.x !== run.player.x || before.y !== run.player.y) { moved = true; break; }
      }
    }
    if (!moved) break;
    run.time += 0.55;
    run.tick(0.001);
  }
}

// Greedy exploration: detour to pickups and fog frontiers like a thorough
// player, until the map is mostly filled or the step budget runs out.
function explore(run, targetPercent, maxSteps) {
  let steps = 0;
  const tried = new Set();
  while (run.exploredPercent() < targetPercent && steps < maxSteps
    && run.status === 'playing') {
    // Score reachable targets: pickups first, then fog frontiers.
    // Distances come from the full state graph, so regions behind keys
    // and switches count as reachable exactly as a player would reach them.
    const level = run.level;
    const dist = stateDistances(level, run.player, {
      collected: run.collected, opened: run.opened, switches: run.switches,
      blocked: run.collapsedTiles(), avoidExit: true,
    });
    let best = null;
    let bestScore = -Infinity;
    for (let y = 0; y < level.h; y++) {
      for (let x = 0; x < level.w; x++) {
        if (level.grid[y][x] !== 0) continue;
        const k = tileKey(x, y);
        if (tried.has(k)) continue;
        const d = dist.get(k);
        if (d === undefined || d === 0) continue;
        if (x === level.exit.x && y === level.exit.y) continue;
        const f = featureAt(level, x, y);
        let score = -d;
        if (f && f.type === 'ember' && !run.embersTaken.has(k)) score += 60;
        else if (f && f.type === 'chest' && !run.chestsTaken.has(k)) score += 55;
        else if (f && f.type === 'brazier' && !run.braziersOn.has(k)) score += 50;
        else if (f && f.type === 'key' && !run.collected.has(f.id)) score += 45;
        else {
          // Frontier: explored tile bordering unexplored floor.
          let frontier = false;
          for (const dir of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
            const nx = x + dir[0], ny = y + dir[1];
            if (nx < 0 || ny < 0 || nx >= level.w || ny >= level.h) continue;
            if (level.grid[ny][nx] === 0 && !run.explored.has(tileKey(nx, ny))) frontier = true;
          }
          if (!frontier) continue;
          score += 30;
        }
        if (score > bestScore) { bestScore = score; best = { x, y }; }
      }
    }
    if (!best) break;
    const before = run.moves;
    walkToward(run, best, 90);
    steps += Math.max(1, run.moves - before);
    if (run.moves === before) tried.add(tileKey(best.x, best.y));
  }
}

// Staging walks take longer than a timed maze allows, so the clock is
// frozen while walking and restored (with a display time inside the
// limit) for the final frame.
function stagingRun(spec, mode, save) {
  const run = new Run(spec, mode, save);
  run.invulnUntil = Number.MAX_SAFE_INTEGER;
  run.timeLimit = 0;
  return run;
}

function finishStaging(run, displayTime) {
  run.drawPos = { x: run.player.x, y: run.player.y };
  run.popups = [];
  run.particles = [];
  run.flames = Math.max(run.flames, 3);
  // Let sentries settle mid-patrol while still staging-invulnerable, then
  // set the display clock last so a timed maze cannot expire mid-staging.
  for (let i = 0; i < 30; i++) run.tick(0.05);
  run.invulnUntil = 0;
  run.timeLimit = run.level.timeLimit;
  if (displayTime !== undefined) {
    run.time = run.timeLimit && displayTime >= run.timeLimit
      ? Math.round(run.timeLimit * 0.8) : displayTime;
  }
  run.popups = [];
  run.particles = [];
  return run;
}

export function stageShot(name, save) {
  if (name === 'play') {
    // Frostveil 12: ice, sentries, moving walls, switches, spikes and
    // one-way gates on a timed clock — walked and explored until the map
    // is rich, fog still eating the edges.
    const run = stagingRun(levelSpec(5, 11), 'campaign', save);
    walkSolution(run, 0.6);
    explore(run, 76, 420);
    // End mid-maze, not in a frontier corner, so the lantern-bearer and
    // the combo popup sit inside the frame.
    const path = run.level.solution;
    walkToward(run, path[Math.floor(path.length * 0.52)], 160);
    finishStaging(run, 55);
    run.combo = 2;
    run.comboUntil = run.time + 2.6;
    run.popup(run.player.x, run.player.y - 0.6, '+100 EMBER ×2 COMBO', '#ffb347');
    run.popups[run.popups.length - 1].age = -1.6;
    run.burst(run.player.x, run.player.y, '#ffb347', 14);
    return { screen: 'play', run };
  }
  if (name === 'worlds') {
    // A campaign in progress across four worlds, one modifier armed.
    const demo = {
      ...save, unlocked: 41, stars: { ...save.stars },
      modifiers: { darkness: true, fragile: false, swift: false },
    };
    for (let w = 0; w < 3; w++) {
      for (let i = 0; i < 12; i++) demo.stars[`w${w + 1}m${i + 1}`] = 1 + ((i + w) % 3);
    }
    demo.stars.w4m1 = 3; demo.stars.w4m2 = 2; demo.stars.w4m3 = 3;
    demo.stars.w4m4 = 1; demo.stars.w4m5 = 2;
    return { screen: 'worlds', mode: 'campaign', saveOverride: demo };
  }
  if (name === 'mechanic') {
    // Voidspire 1: the Warden hunting through explored ground, every
    // mechanic on the board at once.
    const run = stagingRun(levelSpec(7, 0), 'campaign', save);
    walkSolution(run, 0.58);
    explore(run, 82, 520);
    const path = run.level.solution;
    walkToward(run, path[Math.floor(path.length * 0.5)], 160);
    finishStaging(run, 48);
    if (run.warden) {
      // Place the Warden on explored ground a few tiles away, mid-hunt.
      let bestTile = null;
      let bestDist = Infinity;
      for (let y = 0; y < run.level.h; y++) {
        for (let x = 0; x < run.level.w; x++) {
          if (run.level.grid[y][x] !== 0) continue;
          if (!run.explored.has(tileKey(x, y))) continue;
          const d = Math.abs(x - run.player.x) + Math.abs(y - run.player.y);
          if (d >= 4 && d <= 6 && Math.abs(d - 5) < Math.abs(bestDist - 5)) {
            bestDist = d; bestTile = { x, y };
          }
        }
      }
      if (bestTile) {
        run.warden.state = 'hunting';
        run.warden.pos = { ...bestTile };
        run.warden.drawPos = { ...bestTile };
        run.warden.warned = true;
      }
    }
    run.popup(run.player.x, run.player.y - 0.7, 'THE WARDEN HUNTS YOU', '#ff9ad9');
    run.popups[run.popups.length - 1].age = -1.6;
    return { screen: 'play', run };
  }
  if (name === 'win') {
    // Frostveil 10, explored thoroughly then finished: rich win screen.
    // Pre-unlock the badges this run would earn so achievement toasts do
    // not cover the win panel in the screenshot.
    const demo = {
      ...save, best: { ...save.best },
      achievements: { ...save.achievements, 'first-light': true, 's-rank': true, untouchable: true },
    };
    const run = stagingRun(levelSpec(5, 9), 'campaign', demo);
    walkSolution(run, 0.72);
    explore(run, 88, 340);
    walkToward(run, run.level.exit, 160);
    if (run.status !== 'won') walkSolution(run, 1);
    if (run.status !== 'won') {
      run.player = { x: run.level.exit.x, y: run.level.exit.y };
      run.win();
    }
    demo.best[run.spec.id] = { time: Math.round(run.level.parTime * 1.5), moves: run.level.parMoves + 18 };
    run.save = demo;
    run.timeLimit = run.level.timeLimit;
    run.invulnUntil = 0;
    run.time = Math.round(run.level.parTime * 0.92);
    run.flames = 3;
    run.flamesLost = 0;
    return { screen: 'end', run, saveOverride: demo };
  }
  if (name === 'title') return { screen: 'title' };
  if (name === 'achievements') {
    const demo = { ...save, achievements: { ...save.achievements } };
    ['first-light', 'emberwood-done', 'star-collector', 's-rank', 'ember-100',
      'chest-10', 'brazier-25', 'keymaster', 'portal-hopper', 'untouchable',
      'daily-3', 'descent-5'].forEach((id) => { demo.achievements[id] = true; });
    return { screen: 'achievements', saveOverride: demo };
  }
  if (name === 'stats') return { screen: 'stats' };
  return null;
}
