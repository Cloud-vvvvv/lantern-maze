// worlds.js — the 8 worlds and the 96 campaign maze specifications.
// Each world teaches new mechanics, then the last world mixes them all:
//   1 Emberwood      keys & locked doors, embers, braziers, wide lantern
//   2 Tidecaves      paired portals, flowing currents
//   3 Ashen Deep     patrolling sentries, short lantern radius
//   4 Clockwork Halls moving walls, switches & gates
//   5 Thornspire     spike traps, one-way gates, timed mazes
//   6 Frostveil      ice-slide floors
//   7 Cinderworks    crumbling floors, treasure chests, braziers matter
//   8 Voidspire      the Warden hunts you, every trick at once
// A spec is only numbers; maze.js turns a spec + seed into a real maze and
// proves it solvable before the player ever sees it.
//
// Palettes are built for thumbnail legibility: bright raised wall tops over
// near-black floors, so corridors read as corridors even scaled down.

export const WORLDS = [
  {
    id: 'emberwood', name: 'Emberwood', tagline: 'Keys, doors and first light',
    motif: 'leaves', focus: ['keys', 'braziers', 'embers'],
    palette: { bg: '#0c1710', wall: '#274a30', wallTop: '#57a05e', wallEdge: '#8fd694', floor: '#14231a', floorAlt: '#182a1f', accent: '#ffb347', fog: '#060b08' },
    lantern: 4.8,
  },
  {
    id: 'tidecaves', name: 'Tidecaves', tagline: 'Portals and currents under the water',
    motif: 'tide', focus: ['portals', 'currents', 'keys'],
    palette: { bg: '#081420', wall: '#1b4258', wallTop: '#3d94c4', wallEdge: '#7fd4f7', floor: '#0d1f2e', floorAlt: '#112839', accent: '#4dd8ff', fog: '#040a10' },
    lantern: 4.3,
  },
  {
    id: 'ashen', name: 'Ashen Deep', tagline: 'Sentries in the dark',
    motif: 'ash', focus: ['sentries', 'short lantern', 'braziers'],
    palette: { bg: '#161009', wall: '#6b4e2e', wallTop: '#c49a5e', wallEdge: '#ecca8f', floor: '#1c130b', floorAlt: '#231910', accent: '#ffcf6e', fog: '#0a0603' },
    lantern: 3.4,
  },
  {
    id: 'clockwork', name: 'Clockwork Halls', tagline: 'Walls that breathe, gates that obey switches',
    motif: 'gears', focus: ['moving walls', 'switches', 'gates'],
    palette: { bg: '#130f24', wall: '#43336e', wallTop: '#8a6fd6', wallEdge: '#bda6f2', floor: '#1a1430', floorAlt: '#201a3c', accent: '#ffd76e', fog: '#070512' },
    lantern: 4.0,
  },
  {
    id: 'thornspire', name: 'Thornspire', tagline: 'Spikes, one-way gates, the clock',
    motif: 'thorns', focus: ['spikes', 'one-way gates', 'timed'],
    palette: { bg: '#1a0b11', wall: '#63253a', wallTop: '#b04a68', wallEdge: '#e58aa5', floor: '#240f18', floorAlt: '#2c1420', accent: '#ff7a59', fog: '#0d0508' },
    lantern: 3.9,
  },
  {
    id: 'frostveil', name: 'Frostveil', tagline: 'Ice underfoot, long slides',
    motif: 'frost', focus: ['ice slides', 'sentries', 'timed'],
    palette: { bg: '#0a1826', wall: '#35617f', wallTop: '#7cc4e8', wallEdge: '#bde9ff', floor: '#10222f', floorAlt: '#142b3d', accent: '#aee9ff', fog: '#050e16' },
    lantern: 3.7,
  },
  {
    id: 'cinderworks', name: 'Cinderworks', tagline: 'Floors crumble, chests wait in the ash',
    motif: 'cinder', focus: ['crumbling floors', 'chests', 'braziers'],
    palette: { bg: '#1a0f08', wall: '#5c3a22', wallTop: '#d98a4a', wallEdge: '#ffb877', floor: '#211208', floorAlt: '#2a1a0d', accent: '#ff9a3e', fog: '#0e0703' },
    lantern: 3.6,
  },
  {
    id: 'voidspire', name: 'Voidspire', tagline: 'The Warden hunts. Every trick at once.',
    motif: 'void', focus: ['the Warden', 'every mechanic', 'timed'],
    palette: { bg: '#0d0818', wall: '#3d2a63', wallTop: '#9a6fe0', wallEdge: '#c9a6ff', floor: '#150e28', floorAlt: '#1b1333', accent: '#ff6ec7', fog: '#060310' },
    lantern: 3.1,
  },
];

export const MAZES_PER_WORLD = 12;
export const TOTAL_MAZES = WORLDS.length * MAZES_PER_WORLD; // 96
export const EMBERS_PER_MAZE = 5;
export const TOTAL_EMBERS = TOTAL_MAZES * EMBERS_PER_MAZE; // 480

// The fourteen mechanics, named once so title, README and tests agree.
export const MECHANICS = [
  'fog lantern', 'keys & locked doors', 'portal pairs', 'currents',
  'sentries', 'moving walls', 'switches & gates', 'spike traps',
  'one-way gates', 'ice floors', 'crumbling floors', 'braziers',
  'treasure chests', 'the Warden',
];

// Feature counts ramp inside each world. `doors` means key+door pairs.
function ramp(world, i) {
  // i is 0..11 inside the world; n is the global maze number 0..95.
  const n = world * MAZES_PER_WORLD + i;
  const base = {
    cellsW: Math.min(16, 7 + Math.floor(n / 9)),        // 7..16 cells wide
    cellsH: Math.min(11, 5 + Math.floor(n / 13)),       // 5..11 cells tall
    braid: 0.22,                                        // loopiness
    embers: EMBERS_PER_MAZE,
    braziers: 2, chests: 1,
    doors: 0, portals: 0, currents: 0, sentries: 0, movingWalls: 0,
    switches: 0, spikes: 0, oneways: 0, icePatches: 0, crumbling: 0,
    warden: 0, timed: false, sentrySpeed: 1.6,
  };
  if (world === 0) {
    base.doors = i < 2 ? 0 : i < 7 ? 1 : 2;
    base.braid = 0.13; // fewer loops: locked doors really gate the route
  } else if (world === 1) {
    base.braid = 0.17;
    base.doors = i < 6 ? 1 : 2;
    base.portals = i < 4 ? 1 : 2;
    base.currents = 3 + Math.floor(i / 2);              // 3..8
  } else if (world === 2) {
    base.doors = i < 6 ? 1 : 2;
    base.portals = 1;
    base.currents = 2;
    base.sentries = i < 4 ? 1 : i < 8 ? 2 : 3;
    base.sentrySpeed = 1.7 + i * 0.07;
    base.braziers = 3;
  } else if (world === 3) {
    base.doors = 2;
    base.portals = 1;
    base.movingWalls = 2 + Math.floor(i / 3);           // 2..5
    base.switches = i < 5 ? 1 : 2;
    base.sentries = i < 6 ? 0 : 1;
    base.currents = 2;
  } else if (world === 4) {
    base.doors = 2;
    base.portals = 1;
    base.spikes = 4 + i;                                // 4..15
    base.oneways = 2 + Math.floor(i / 4);               // 2..4
    base.sentries = i < 6 ? 1 : 2;
    base.sentrySpeed = 2.0 + i * 0.07;
    base.timed = i >= 3;
  } else if (world === 5) {
    base.doors = i < 7 ? 2 : 3;
    base.portals = i < 6 ? 1 : 2;
    base.icePatches = 2 + Math.floor(i / 3);            // 2..5
    base.sentries = 2;
    base.sentrySpeed = 2.05 + i * 0.06;
    base.movingWalls = 2;
    base.switches = 1;
    base.spikes = 3;
    base.oneways = 2;
    base.braziers = 3;
    base.timed = i >= 8;
    base.braid = 0.26;
  } else if (world === 6) {
    base.doors = i < 7 ? 2 : 3;
    base.crumbling = 6 + i;                             // 6..17
    base.spikes = 4;
    base.sentries = 2;
    base.sentrySpeed = 2.1 + i * 0.06;
    base.portals = 1;
    base.switches = 1;
    base.braziers = 4;
    base.timed = i >= 6;
    base.braid = 0.24;
  } else {
    base.doors = 3;
    base.portals = 2;
    base.currents = 3;
    base.sentries = i < 6 ? 2 : 3;
    base.sentrySpeed = 2.2 + i * 0.07;
    base.movingWalls = 3;
    base.switches = 2;
    base.spikes = 5;
    base.oneways = 3;
    base.icePatches = 2;
    base.crumbling = 6;
    base.braziers = 3;
    base.warden = 1;
    base.timed = i >= 4;
    base.braid = 0.18; // enough loops for choices, enough chokepoints for doors/gates
  }
  return base;
}

export function levelSpec(world, index) {
  const spec = ramp(world, index);
  spec.world = world;
  spec.index = index;
  spec.id = `w${world + 1}m${index + 1}`;
  spec.seed = `lantern-maze-${spec.id}-v2`;
  spec.lantern = WORLDS[world].lantern;
  spec.name = `${WORLDS[world].name} ${index + 1}`;
  return spec;
}

export function allLevelSpecs() {
  const out = [];
  for (let w = 0; w < WORLDS.length; w++) {
    for (let i = 0; i < MAZES_PER_WORLD; i++) out.push(levelSpec(w, i));
  }
  return out;
}

// The Daily Maze: one seeded maze per calendar day, same for everyone.
// The palette world rotates with the date so dailies feel different.
export function dailySpec(dateText) {
  const dayNumber = Math.floor(Date.parse(dateText + 'T00:00:00Z') / 86400000);
  const world = ((dayNumber % WORLDS.length) + WORLDS.length) % WORLDS.length;
  return {
    id: `daily-${dateText}`,
    name: `Daily Maze ${dateText}`,
    seed: `lantern-maze-daily-${dateText}`,
    world, index: 0,
    cellsW: 12, cellsH: 9, braid: 0.26, embers: EMBERS_PER_MAZE,
    braziers: 3, chests: 1,
    doors: 2, portals: 1, currents: 3, sentries: 2, movingWalls: 2,
    switches: 1, spikes: 4, oneways: 2, icePatches: 1, crumbling: 4,
    warden: 0, timed: false, sentrySpeed: 1.9, lantern: 3.6,
  };
}

// Endless Descent: procedurally generated mazes, deeper = bigger and meaner.
// `depth` starts at 1; `runSeed` makes each descent different.
export function endlessSpec(depth, runSeed) {
  const d = Math.max(1, depth);
  return {
    id: `endless-${runSeed}-${d}`,
    name: `Descent Depth ${d}`,
    seed: `lantern-maze-endless-${runSeed}-${d}`,
    world: (d - 1) % WORLDS.length, index: 0,
    cellsW: Math.min(16, 8 + Math.floor(d / 2)),
    cellsH: Math.min(11, 6 + Math.floor(d / 3)),
    braid: 0.24, embers: EMBERS_PER_MAZE,
    braziers: 3, chests: 1,
    doors: Math.min(3, 1 + Math.floor(d / 3)),
    portals: d >= 2 ? 1 : 0,
    currents: d >= 2 ? 3 : 0,
    sentries: Math.min(3, Math.floor(d / 2)),
    movingWalls: d >= 3 ? 2 : 0,
    switches: d >= 3 ? 1 : 0,
    spikes: Math.min(10, 2 + d),
    oneways: d >= 4 ? 2 : 0,
    icePatches: d >= 4 ? 2 : 0,
    crumbling: d >= 5 ? 6 : 0,
    warden: d >= 6 ? 1 : 0,
    timed: d >= 8,
    sentrySpeed: Math.min(2.9, 1.8 + d * 0.09),
    lantern: Math.max(2.9, 4.0 - d * 0.07),
  };
}

export const KEY_COLORS = ['#ffd23e', '#4dd8ff', '#ff6ec7'];
export const KEY_NAMES = ['gold', 'sky', 'rose'];
