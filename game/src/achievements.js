// achievements.js — 32 unlockable badges. Each definition is a pure test
// over the save file (lifetime stats + progress maps), evaluated after
// every run; main.js toasts whatever newly unlocks.

import { MAZES_PER_WORLD, TOTAL_EMBERS, TOTAL_MAZES } from './worlds.js';

function clearedCount(save) { return Object.keys(save.stars).length; }
function starTotal(save) { return Object.values(save.stars).reduce((a, b) => a + b, 0); }
function perfectCount(save) { return Object.values(save.stars).filter((s) => s >= 3).length; }
const CAMPAIGN_ID = /^w\d+m\d+$/;
function uniqueEmbers(save) {
  return Object.entries(save.emberBest || {})
    .filter(([id]) => CAMPAIGN_ID.test(id))
    .reduce((a, [, b]) => a + Math.min(5, b || 0), 0);
}
function uniqueChests(save) {
  return Object.keys(save.chestGot || {}).filter((id) => CAMPAIGN_ID.test(id)).length;
}
function worldCleared(save, world) {
  for (let i = 0; i < MAZES_PER_WORLD; i++) {
    if (!save.stars[`w${world + 1}m${i + 1}`]) return false;
  }
  return true;
}

export const ACHIEVEMENTS = [
  { id: 'first-light', icon: '🏮', name: 'First Light', desc: 'Clear your first maze',
    test: (s) => clearedCount(s) >= 1 },
  { id: 'emberwood-done', icon: '🌲', name: 'Emberwood Keeper', desc: 'Clear all 12 Emberwood mazes',
    test: (s) => worldCleared(s, 0) },
  { id: 'tidecaves-done', icon: '🌊', name: 'Tidecaves Keeper', desc: 'Clear all 12 Tidecaves mazes',
    test: (s) => worldCleared(s, 1) },
  { id: 'ashen-done', icon: '🏜', name: 'Ashen Keeper', desc: 'Clear all 12 Ashen Deep mazes',
    test: (s) => worldCleared(s, 2) },
  { id: 'clockwork-done', icon: '⚙', name: 'Clockwork Keeper', desc: 'Clear all 12 Clockwork mazes',
    test: (s) => worldCleared(s, 3) },
  { id: 'thornspire-done', icon: '🌹', name: 'Thornspire Keeper', desc: 'Clear all 12 Thornspire mazes',
    test: (s) => worldCleared(s, 4) },
  { id: 'frostveil-done', icon: '❄', name: 'Frostveil Keeper', desc: 'Clear all 12 Frostveil mazes',
    test: (s) => worldCleared(s, 5) },
  { id: 'cinderworks-done', icon: '🏭', name: 'Cinderworks Keeper', desc: 'Clear all 12 Cinderworks mazes',
    test: (s) => worldCleared(s, 6) },
  { id: 'voidspire-done', icon: '🌌', name: 'Voidspire Keeper', desc: 'Clear all 12 Voidspire mazes',
    test: (s) => worldCleared(s, 7) },
  { id: 'lantern-master', icon: '👑', name: 'Lantern Master', desc: `Clear all ${TOTAL_MAZES} campaign mazes`,
    test: (s) => clearedCount(s) >= TOTAL_MAZES },
  { id: 'star-collector', icon: '⭐', name: 'Star Collector', desc: 'Earn 100 stars',
    test: (s) => starTotal(s) >= 100 },
  { id: 'perfect-10', icon: '💎', name: 'Flawless Ten', desc: 'Earn 3 stars on 10 mazes',
    test: (s) => perfectCount(s) >= 10 },
  { id: 's-rank', icon: '🏆', name: 'S Rank', desc: 'Finish a maze with an S rank',
    test: (s) => (s.stats.sRanks || 0) >= 1 },
  { id: 's-rank-10', icon: '🥇', name: 'S Rank Regular', desc: 'Finish 10 mazes with an S rank',
    test: (s) => (s.stats.sRanks || 0) >= 10 },
  { id: 'ember-100', icon: '🔥', name: 'Ember Gatherer', desc: 'Collect 100 embers in total',
    test: (s) => (s.stats.embers || 0) >= 100 },
  { id: 'ember-all', icon: '🌋', name: 'Every Last Ember', desc: `Collect all ${TOTAL_EMBERS} campaign embers`,
    test: (s) => uniqueEmbers(s) >= TOTAL_EMBERS },
  { id: 'chest-10', icon: '🧰', name: 'Treasure Hunter', desc: 'Open 10 treasure chests',
    test: (s) => (s.stats.chests || 0) >= 10 },
  { id: 'chest-all', icon: '💰', name: 'Vault Emptier', desc: 'Open the chest in every campaign maze',
    test: (s) => uniqueChests(s) >= TOTAL_MAZES },
  { id: 'brazier-25', icon: '🕯', name: 'Flame Keeper', desc: 'Light 25 braziers',
    test: (s) => (s.stats.braziers || 0) >= 25 },
  { id: 'keymaster', icon: '🗝', name: 'Keymaster', desc: 'Open 50 locked doors',
    test: (s) => (s.stats.doors || 0) >= 50 },
  { id: 'portal-hopper', icon: '🌀', name: 'Portal Hopper', desc: 'Teleport through portals 25 times',
    test: (s) => (s.stats.portals || 0) >= 25 },
  { id: 'untouchable', icon: '🛡', name: 'Untouchable', desc: 'Clear a campaign sentry maze without losing a flame',
    test: (s) => Boolean(s.stats.flags && s.stats.flags.untouchable) },
  { id: 'ghost-whisperer', icon: '👻', name: 'Ghost Whisperer', desc: 'Beat the par ghost in Time Trial',
    test: (s) => Boolean(s.stats.flags && s.stats.flags.ghostBeaten) },
  { id: 'daily-3', icon: '☀', name: 'Three Dawns', desc: 'Reach a 3-day Daily Maze streak',
    test: (s) => (s.stats.dailyBestStreak || 0) >= 3 },
  { id: 'daily-7', icon: '🌅', name: 'Week of Lanterns', desc: 'Reach a 7-day Daily Maze streak',
    test: (s) => (s.stats.dailyBestStreak || 0) >= 7 },
  { id: 'descent-5', icon: '🕳', name: 'Into the Deep', desc: 'Reach depth 5 in Endless Descent',
    test: (s) => (s.stats.endlessBestDepth || 0) >= 5 },
  { id: 'descent-10', icon: '🌌', name: 'Abyss Walker', desc: 'Reach depth 10 in Endless Descent',
    test: (s) => (s.stats.endlessBestDepth || 0) >= 10 },
  { id: 'warden-escape', icon: '👁', name: 'Warden Escaped', desc: 'Clear a Voidspire maze while the Warden hunts',
    test: (s) => Boolean(s.stats.flags && s.stats.flags.wardenEscaped) },
  { id: 'darkness-clear', icon: '🌑', name: 'Into Darkness', desc: 'Clear a maze with the Darkness modifier',
    test: (s) => (s.stats.modifierClears && s.stats.modifierClears.darkness || 0) >= 1 },
  { id: 'fragile-clear', icon: '🥚', name: 'One Flame', desc: 'Clear a maze with the Fragile modifier',
    test: (s) => (s.stats.modifierClears && s.stats.modifierClears.fragile || 0) >= 1 },
  { id: 'swift-clear', icon: '💨', name: 'Against the Clock', desc: 'Clear a maze with the Swift modifier',
    test: (s) => (s.stats.modifierClears && s.stats.modifierClears.swift || 0) >= 1 },
  { id: 'modifier-trinity', icon: '🔱', name: 'Modifier Trinity', desc: 'Clear a maze with all 3 modifiers at once',
    test: (s) => Boolean(s.stats.flags && s.stats.flags.modifierTrinity) },
];

// Evaluate all definitions; unlock and return the newly earned ones.
export function checkAchievements(save) {
  if (!save.achievements) save.achievements = {};
  const fresh = [];
  for (const def of ACHIEVEMENTS) {
    if (save.achievements[def.id]) continue;
    let ok = false;
    try { ok = def.test(save); } catch (err) { ok = false; }
    if (ok) {
      save.achievements[def.id] = true;
      fresh.push(def);
    }
  }
  return fresh;
}

export function achievementProgress(save) {
  const unlocked = ACHIEVEMENTS.filter((d) => save.achievements && save.achievements[d.id]).length;
  return { unlocked, total: ACHIEVEMENTS.length };
}
