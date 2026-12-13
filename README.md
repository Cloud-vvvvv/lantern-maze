# LANTERN MAZE — 96 mazes · 8 worlds · 14 mechanics · 5 modes

[![make.fun · best-maze-game-20261212-1200](https://make.fun/badge/best-maze-game-20261212-1200.svg)](https://make.fun/bounty/best-maze-game-20261212-1200?utm_source=github&utm_medium=readme&utm_campaign=best-maze-game-20261212-1200)
[![rank](https://make.fun/badge/best-maze-game-20261212-1200/Cloud-vvvvv/lantern-maze/rank.svg)](https://make.fun/bounty/best-maze-game-20261212-1200/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=best-maze-game-20261212-1200)
[![reward](https://make.fun/badge/best-maze-game-20261212-1200/Cloud-vvvvv/lantern-maze/reward.svg)](https://make.fun/bounty/best-maze-game-20261212-1200?utm_source=github&utm_medium=readme&utm_campaign=best-maze-game-20261212-1200)


**Reach the glowing EXIT. Your lantern only lights where you have been — the
map fills in as you explore, and in the last world something hunts you
through the dark.**

A complete fog-of-war maze game that plays offline in a desktop browser from
its own files. Every maze is generated from a fixed seed and proven solvable
by an internal solver before you ever see it — keys before their doors,
switch states, one-way gates, portals, currents and ice slides included.
Generation only accepts a maze when **every locked door and switch gate
truly gates the route**: block any single one forever and the solver proves
the maze unsolvable, so there are no walk-around doors. A full state-graph
proof additionally shows **zero trap states** — every position a player can
reach by any legal steps can still reach the exit — and every ember, chest
and brazier sits on a tile some legal route can touch, with one route that
collects all five embers and exits, so S-rank is always attainable. Spikes
and moving walls are proven avoidable, and sentry patrols (modelled with
their exact live pause timing) leave the solution route a safe window — a
wrong step can cost you a flame but can never soft-lock a run.

## How to play

- **Move:** arrow keys / WASD (hold to keep walking), click explored
  ground to auto-walk there (the route replans around hazards and stops
  if you are hurt), or drag on touch screens.
- **P** pause · **R** restart · **M** mute · **Tab + Enter** navigate menus.
  The game pauses itself if the window loses focus.
- The HUD always shows the run **timed and counted**: time (with the limit
  on timed mazes), moves, score with a combo meter, flames, embers, and
  how much of the map you have filled in.
- You carry **3 flames**. Spikes cost one; a sentry catching you costs one
  and sends you back to the start; the Warden costs one and is banished
  for 12 seconds. Lose all three — or let a timed maze's clock run out —
  and the light goes out. The end screen lists exactly how the run went.
- Pickups chain into a **combo** (up to ×5) when collected within 4
  seconds of each other.
- Finish a maze for a rank (S Lantern Master → C Wanderer) and up to
  **3 stars**: finish, collect 4 of the 5 embers, beat 1.35× par time.
  S rank demands all 5 embers, par time, and no flames lost.

## The 8 worlds (12 mazes each, 96 total)

| World | What waits there |
|---|---|
| 1. Emberwood | colored keys & locked doors, embers, braziers, wide lantern light |
| 2. Tidecaves | paired portals, currents that shove you along the flow |
| 3. Ashen Deep | patrolling sentries (catch by contact, telegraphed pauses), short lantern radius |
| 4. Clockwork Halls | moving walls that breathe open and shut, switches & gates |
| 5. Thornspire | spike traps, one-way gates, timed mazes |
| 6. Frostveil | ice-slide floors, long slides into danger |
| 7. Cinderworks | crumbling floors that collapse behind you, treasure chests in the ash |
| 8. Voidspire | the Warden wakes after 8 seconds and pathfinds to you, floating over one-ways, currents, ice, crumble, spikes and portals (walls, shut doors/gates and closed moving walls still block it); every mechanic at once |

Fourteen mechanics in all: fog lantern, keys & locked doors, portal pairs,
currents, sentries, moving walls, switches & gates, spike traps, one-way
gates, ice floors, crumbling floors, braziers, treasure chests, and the
Warden. Across the campaign that is 193 locked doors, 67 switch gates, 110
portal pairs, 126 sentries, 102 moving walls, 258 spike traps, 96 one-way
gates, 150 current tiles, 272 ice tiles, 210 crumbling floors, 252
braziers, 96 treasure chests and 480 embers. Mazes grow from 15×11 to
33×23 tiles; par solutions run 15–109 moves. Braziers permanently light
the map around them and grow your lantern; chests restore a flame.

## The 5 modes

- **Campaign** — 96 mazes across the 8 worlds, stars and best times saved,
  plus three stackable **modifiers** (Darkness, Fragile, Swift — ×1.5 score
  each, ×3.375 together).
- **Daily Maze** — one seeded maze per UTC day, same for everyone on
  Earth, with a day streak. Active modifiers apply and are shown on the
  title button before you start.
- **Time Trial** — pick any maze and race a ghost: your recorded best run,
  or the solver's par route until you set a best.
- **Endless Descent** — chained procedurally-seeded mazes, score and
  flames carry down, mechanics accumulate with depth.
- **Zen Explorer** — no sentries, no Warden, no clock; just the lantern
  and the map filling in.

**32 achievements** (including a keeper badge per world and one for
clearing with all three modifiers at once) and a lifetime-stats screen
track everything: stars,
S ranks, unique embers (480) and chests (96), doors opened, portal trips,
daily streaks, deepest descent. Progress is saved in `localStorage`.

## Run it

Play in the browser — serve this folder with any static server:

```sh
python3 -m http.server 8080
# then open http://localhost:8080/game/
```

Verify every maze is solvable and the game logic holds (Node 22+):

```sh
node test.mjs   # 2,779 checks: 96 campaign + 31 daily + 12 endless mazes,
                # zero walk-around doors/gates, zero trap states, reachable
                # treasure, hazard fairness, win/lose/score/combo/modifiers/
                # Warden/achievements/save sanitation
```

Build the hand-in dossier (copies `game/` + `screenshots/` to the output
directory and writes `dossier.json` with the vendored make.fun library):

```sh
mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts
```

Screenshots are real renders of the game's own code, staged deterministically
by actually walking the mazes via `game/?shot=play|worlds|mechanic|win`
(see `game/src/shots.js`).

## Source layout

- `game/index.html` — page shell; loads `game/src/main.js` as a module.
- `game/src/worlds.js` — the 8 worlds, palettes, and all maze specifications
  (campaign, daily, endless).
- `game/src/maze.js` — seeded generation, chokepoint feature placement, and
  the solver that proves every maze (shared movement rules with the live game).
- `game/src/state.js` — one run: fog, flames, combo score, sentries, the
  Warden, modifiers, ghost, win/lose.
- `game/src/render.js` — all canvas drawing: title, world select, play HUD
  and fog maze, end screens, achievements, stats.
- `game/src/achievements.js` — the 32 achievement definitions.
- `game/src/input.js` — keyboard, click-to-walk, touch swipes.
- `game/src/audio.js` — WebAudio synth sound effects, no audio files.
- `game/src/shots.js` — deterministic screenshot staging.
- `main.ts` — hand-in program; `vendor/makefun-game.ts` is the kit library.

Original idea, art, sounds and names. MIT licensed (see `LICENSE`).
