// audio.js — tiny WebAudio synth for sound effects. No audio files:
// every sound is an oscillator envelope, created on first user gesture.

let ctx = null;
let master = null;
let muted = false;
let unlocked = false;

export function setMuted(value) { muted = value; }
export function isMuted() { return muted; }

// Browsers require a user gesture before audio; tick-driven sounds must
// never create a suspended context (console warnings, silent game).
if (typeof window !== 'undefined') {
  const unlock = () => { unlocked = true; };
  window.addEventListener('pointerdown', unlock, { once: true });
  window.addEventListener('keydown', unlock, { once: true });
  window.addEventListener('touchstart', unlock, { once: true });
}

function ensureContext() {
  if (typeof window === 'undefined' || !unlocked) return null;
  if (ctx) { if (ctx.state === 'suspended') ctx.resume(); return ctx; }
  const AC = window.AudioContext || window.webkitAudioContext;
  if (!AC) return null;
  ctx = new AC();
  // Master limiter so stacked tones can never clip harshly.
  master = ctx.createDynamicsCompressor();
  master.threshold.value = -18;
  master.ratio.value = 12;
  master.connect(ctx.destination);
  return ctx;
}

function tone(freq, dur, type = 'sine', gain = 0.12, when = 0, slideTo = null) {
  if (muted) return;
  const ac = ensureContext();
  if (!ac) return;
  const t0 = ac.currentTime + when;
  const osc = ac.createOscillator();
  const amp = ac.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(freq, t0);
  if (slideTo) osc.frequency.exponentialRampToValueAtTime(slideTo, t0 + dur);
  amp.gain.setValueAtTime(gain, t0);
  amp.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
  osc.connect(amp).connect(master);
  osc.start(t0);
  osc.stop(t0 + dur + 0.02);
}

export const sfx = {
  step() { tone(220 + Math.random() * 40, 0.05, 'triangle', 0.03); },
  bump() { tone(90, 0.08, 'square', 0.05); },
  ember() { tone(880, 0.12, 'sine', 0.1); tone(1320, 0.16, 'sine', 0.08, 0.05); },
  combo(n) { const base = 660 + Math.min(5, n) * 110; tone(base, 0.1, 'sine', 0.1); tone(base * 1.5, 0.14, 'sine', 0.08, 0.04); },
  key() { tone(660, 0.1, 'triangle', 0.12); tone(990, 0.18, 'triangle', 0.12, 0.07); },
  door() { tone(180, 0.25, 'sawtooth', 0.06, 0, 90); tone(523, 0.2, 'triangle', 0.1, 0.12); },
  portal() { tone(300, 0.35, 'sine', 0.12, 0, 1200); },
  current() { tone(500, 0.22, 'sine', 0.07, 0, 900); },
  switchOn() { tone(440, 0.08, 'square', 0.07); tone(880, 0.12, 'square', 0.07, 0.06); },
  brazier() { tone(392, 0.3, 'triangle', 0.1, 0, 587); tone(784, 0.35, 'sine', 0.08, 0.08); },
  chest() { [523, 659, 784, 1046, 1318].forEach((f, i) => tone(f, 0.22, 'triangle', 0.11, i * 0.07)); },
  crumble() { tone(140, 0.28, 'sawtooth', 0.09, 0, 55); tone(90, 0.3, 'square', 0.06, 0.05, 45); },
  crack() { tone(300, 0.06, 'square', 0.05, 0, 180); },
  hurt() { tone(320, 0.3, 'sawtooth', 0.12, 0, 80); },
  caught() { tone(196, 0.4, 'sawtooth', 0.14, 0, 65); tone(98, 0.5, 'square', 0.1, 0.1); },
  wardenStir() { tone(110, 0.9, 'sawtooth', 0.1, 0, 165); tone(116, 0.9, 'sawtooth', 0.08, 0.1, 174); },
  wardenCatch() { tone(147, 0.6, 'sawtooth', 0.16, 0, 49); tone(73, 0.7, 'square', 0.12, 0.05); },
  heartbeat() { tone(58, 0.14, 'sine', 0.16); tone(52, 0.12, 'sine', 0.12, 0.16); },
  achievement() { [784, 988, 1175, 1568].forEach((f, i) => tone(f, 0.3, 'triangle', 0.12, i * 0.09)); },
  win() { [523, 659, 784, 1046].forEach((f, i) => tone(f, 0.28, 'triangle', 0.13, i * 0.11)); },
  lose() { [392, 330, 262, 196].forEach((f, i) => tone(f, 0.32, 'triangle', 0.12, i * 0.14)); },
  click() { tone(700, 0.05, 'triangle', 0.06); },
};
