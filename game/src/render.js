// render.js — every pixel of LANTERN MAZE, drawn on one 1280x720 canvas.
// Screens: title, world select (96 maze nodes), play (fog-of-war lantern
// maze + full HUD), win/lose, pause, achievements, stats. Buttons are
// registered into view.buttons while drawing so input.js can hit-test.
//
// Art direction: raised stone walls with bright tops and rim light over
// near-black floors, warm lantern light against cool remembered corridors,
// mist instead of void in the unexplored fog — the maze must read as a
// rich, intricate maze even scaled down to thumbnail size.

import {
  DIRS, featureAt, generateLevel, movingWallClosingSoon, movingWallOpen, tileKey,
} from './maze.js';
import {
  KEY_COLORS, MAZES_PER_WORLD, MECHANICS, TOTAL_EMBERS, TOTAL_MAZES, WORLDS, levelSpec,
} from './worlds.js';
import { MODIFIERS, formatTime } from './state.js';
import { ACHIEVEMENTS, achievementProgress } from './achievements.js';

export const VIEW_W = 1280;
export const VIEW_H = 720;
const FONT = '"Segoe UI", "Helvetica Neue", Arial, sans-serif';
const REDUCED_MOTION = typeof matchMedia !== 'undefined'
  && matchMedia('(prefers-reduced-motion: reduce)').matches;
function pulse(time, speed, amp) {
  return REDUCED_MOTION ? 1 : 1 + Math.sin(time * speed) * amp;
}

function rr(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

function text(ctx, str, x, y, size, color, align = 'left', weight = '700') {
  ctx.font = `${weight} ${size}px ${FONT}`;
  ctx.fillStyle = color;
  ctx.textAlign = align;
  ctx.textBaseline = 'middle';
  ctx.fillText(str, x, y);
}

// Deterministic per-tile hash for texture speckle (stable across frames).
function tileHash(x, y, salt = 0) {
  let h = (x * 374761393 + y * 668265263 + salt * 2246822519) >>> 0;
  h = Math.imul(h ^ (h >> 13), 1274126177);
  return ((h ^ (h >> 16)) >>> 0) / 4294967296;
}

function panel(ctx, x, y, w, h, r, fill, stroke, lineWidth = 2) {
  rr(ctx, x, y, w, h, r);
  ctx.fillStyle = fill;
  ctx.fill();
  if (stroke) {
    ctx.strokeStyle = stroke;
    ctx.lineWidth = lineWidth;
    ctx.stroke();
  }
  ctx.save();
  ctx.globalAlpha = 0.16;
  ctx.strokeStyle = '#ffffff';
  ctx.lineWidth = 1;
  rr(ctx, x + 1.5, y + 1.5, w - 3, h - 3, Math.max(2, r - 1.5));
  ctx.stroke();
  ctx.restore();
}

function pill(ctx, x, y, w, h, fill, stroke) {
  panel(ctx, x, y, w, h, h / 2, fill, stroke, 1.4);
}

function starPath(ctx, cx, cy, outer, inner = outer * 0.46, points = 5, rot = -Math.PI / 2) {
  ctx.beginPath();
  for (let i = 0; i < points * 2; i++) {
    const r = i % 2 ? inner : outer;
    const a = rot + i * Math.PI / points;
    const px = cx + Math.cos(a) * r, py = cy + Math.sin(a) * r;
    if (i === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
  }
  ctx.closePath();
}

function flamePath(ctx, cx, cy, s) {
  ctx.beginPath();
  ctx.moveTo(cx, cy - s);
  ctx.quadraticCurveTo(cx + s * 0.72, cy - s * 0.12, cx + s * 0.55, cy + s * 0.48);
  ctx.quadraticCurveTo(cx, cy + s * 1.02, cx - s * 0.55, cy + s * 0.48);
  ctx.quadraticCurveTo(cx - s * 0.72, cy - s * 0.12, cx, cy - s);
  ctx.closePath();
}

// One consistent code-drawn icon set. Emoji render differently on every
// platform and read as clip-art at thumbnail size; these shapes do not.
function drawIcon(ctx, kind, cx, cy, size, color = '#ffd76e', accent = '#ffffff') {
  const s = size;
  ctx.save();
  ctx.strokeStyle = color;
  ctx.fillStyle = color;
  ctx.lineWidth = Math.max(1.6, s * 0.14);
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  if (kind === 'clock') {
    ctx.beginPath(); ctx.arc(cx, cy, s * 0.82, 0, Math.PI * 2); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(cx, cy); ctx.lineTo(cx, cy - s * 0.52);
    ctx.moveTo(cx, cy); ctx.lineTo(cx + s * 0.42, cy + s * 0.2); ctx.stroke();
  } else if (kind === 'steps') {
    ctx.beginPath(); ctx.ellipse(cx - s * 0.34, cy - s * 0.34, s * 0.3, s * 0.48, -0.25, 0, Math.PI * 2); ctx.fill();
    ctx.beginPath(); ctx.ellipse(cx + s * 0.36, cy + s * 0.36, s * 0.3, s * 0.48, -0.25, 0, Math.PI * 2); ctx.fill();
  } else if (kind === 'star') {
    starPath(ctx, cx, cy, s * 0.9); ctx.fill();
  } else if (kind === 'flame' || kind === 'ember') {
    flamePath(ctx, cx, cy, s * 0.86); ctx.fill();
    ctx.fillStyle = accent;
    ctx.beginPath(); ctx.ellipse(cx, cy + s * 0.34, s * 0.24, s * 0.38, 0, 0, Math.PI * 2); ctx.fill();
  } else if (kind === 'map') {
    ctx.beginPath();
    ctx.moveTo(cx - s * 0.85, cy - s * 0.55); ctx.lineTo(cx - s * 0.28, cy - s * 0.78);
    ctx.lineTo(cx + s * 0.3, cy - s * 0.52); ctx.lineTo(cx + s * 0.85, cy - s * 0.78);
    ctx.lineTo(cx + s * 0.85, cy + s * 0.58); ctx.lineTo(cx + s * 0.3, cy + s * 0.82);
    ctx.lineTo(cx - s * 0.28, cy + s * 0.56); ctx.lineTo(cx - s * 0.85, cy + s * 0.82);
    ctx.closePath(); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(cx - s * 0.28, cy - s * 0.78); ctx.lineTo(cx - s * 0.28, cy + s * 0.56);
    ctx.moveTo(cx + s * 0.3, cy - s * 0.52); ctx.lineTo(cx + s * 0.3, cy + s * 0.82); ctx.stroke();
  } else if (kind === 'key') {
    ctx.beginPath(); ctx.arc(cx - s * 0.38, cy - s * 0.38, s * 0.42, 0, Math.PI * 2); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(cx - s * 0.08, cy - s * 0.08); ctx.lineTo(cx + s * 0.72, cy + s * 0.72);
    ctx.moveTo(cx + s * 0.36, cy + s * 0.36); ctx.lineTo(cx + s * 0.78, cy + s * 0.18);
    ctx.moveTo(cx + s * 0.58, cy + s * 0.58); ctx.lineTo(cx + s * 0.92, cy + s * 0.42); ctx.stroke();
  } else if (kind === 'portal' || kind === 'current') {
    for (let i = 0; i < 3; i++) {
      ctx.beginPath();
      ctx.arc(cx, cy, s * (0.82 - i * 0.24), i * 1.25, i * 1.25 + Math.PI * 1.45);
      ctx.stroke();
    }
    ctx.beginPath(); ctx.arc(cx, cy, s * 0.13, 0, Math.PI * 2); ctx.fill();
  } else if (kind === 'eye' || kind === 'warden') {
    ctx.beginPath();
    ctx.moveTo(cx - s * 0.9, cy);
    ctx.quadraticCurveTo(cx, cy - s * 0.85, cx + s * 0.9, cy);
    ctx.quadraticCurveTo(cx, cy + s * 0.85, cx - s * 0.9, cy);
    ctx.stroke();
    ctx.beginPath(); ctx.arc(cx, cy, s * 0.3, 0, Math.PI * 2); ctx.fill();
    if (kind === 'warden') {
      ctx.beginPath();
      ctx.moveTo(cx - s * 0.55, cy - s * 0.72); ctx.lineTo(cx - s * 0.34, cy - s * 1.08);
      ctx.lineTo(cx, cy - s * 0.78); ctx.lineTo(cx + s * 0.34, cy - s * 1.08);
      ctx.lineTo(cx + s * 0.55, cy - s * 0.72); ctx.stroke();
    }
  } else if (kind === 'switch') {
    ctx.beginPath();
    ctx.moveTo(cx, cy - s * 0.88); ctx.lineTo(cx + s * 0.62, cy);
    ctx.lineTo(cx, cy + s * 0.88); ctx.lineTo(cx - s * 0.62, cy);
    ctx.closePath(); ctx.fill();
    ctx.fillStyle = accent;
    ctx.beginPath(); ctx.arc(cx, cy, s * 0.18, 0, Math.PI * 2); ctx.fill();
  } else if (kind === 'spike') {
    for (let i = -1; i <= 1; i++) {
      ctx.beginPath();
      ctx.moveTo(cx + i * s * 0.55 - s * 0.24, cy + s * 0.72);
      ctx.lineTo(cx + i * s * 0.55, cy - s * 0.78);
      ctx.lineTo(cx + i * s * 0.55 + s * 0.24, cy + s * 0.72);
      ctx.closePath(); ctx.fill();
    }
  } else if (kind === 'arrow' || kind === 'play') {
    ctx.beginPath();
    ctx.moveTo(cx - s * 0.55, cy - s * 0.78); ctx.lineTo(cx + s * 0.82, cy);
    ctx.lineTo(cx - s * 0.55, cy + s * 0.78); ctx.closePath(); ctx.fill();
  } else if (kind === 'ice') {
    for (let i = 0; i < 3; i++) {
      const a = i * Math.PI / 3;
      ctx.beginPath();
      ctx.moveTo(cx - Math.cos(a) * s * 0.85, cy - Math.sin(a) * s * 0.85);
      ctx.lineTo(cx + Math.cos(a) * s * 0.85, cy + Math.sin(a) * s * 0.85);
      ctx.stroke();
    }
  } else if (kind === 'crumble' || kind === 'wall') {
    ctx.strokeRect(cx - s * 0.78, cy - s * 0.68, s * 1.56, s * 1.36);
    ctx.beginPath();
    ctx.moveTo(cx - s * 0.78, cy - s * 0.2); ctx.lineTo(cx + s * 0.78, cy - s * 0.2);
    ctx.moveTo(cx - s * 0.78, cy + s * 0.28); ctx.lineTo(cx + s * 0.78, cy + s * 0.28);
    ctx.moveTo(cx - s * 0.2, cy - s * 0.68); ctx.lineTo(cx - s * 0.2, cy - s * 0.2);
    ctx.moveTo(cx + s * 0.28, cy - s * 0.2); ctx.lineTo(cx + s * 0.28, cy + s * 0.28);
    ctx.moveTo(cx - s * 0.2, cy + s * 0.28); ctx.lineTo(cx - s * 0.2, cy + s * 0.68);
    ctx.stroke();
  } else if (kind === 'brazier') {
    flamePath(ctx, cx, cy - s * 0.34, s * 0.55); ctx.fill();
    ctx.beginPath();
    ctx.moveTo(cx - s * 0.82, cy + s * 0.28); ctx.lineTo(cx + s * 0.82, cy + s * 0.28);
    ctx.lineTo(cx + s * 0.42, cy + s * 0.72); ctx.lineTo(cx - s * 0.42, cy + s * 0.72);
    ctx.closePath(); ctx.stroke();
  } else if (kind === 'chest') {
    ctx.strokeRect(cx - s * 0.82, cy - s * 0.18, s * 1.64, s * 0.86);
    ctx.beginPath(); ctx.arc(cx, cy - s * 0.18, s * 0.82, Math.PI, 0); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(cx, cy - s * 0.96); ctx.lineTo(cx, cy + s * 0.68); ctx.stroke();
    ctx.fillStyle = accent; ctx.fillRect(cx - s * 0.18, cy - s * 0.18, s * 0.36, s * 0.42);
  } else if (kind === 'lock') {
    ctx.strokeRect(cx - s * 0.62, cy - s * 0.08, s * 1.24, s * 0.92);
    ctx.beginPath(); ctx.arc(cx, cy - s * 0.08, s * 0.46, Math.PI, 0); ctx.stroke();
    ctx.beginPath(); ctx.arc(cx, cy + s * 0.36, s * 0.14, 0, Math.PI * 2); ctx.fill();
  } else if (kind === 'check') {
    ctx.beginPath(); ctx.moveTo(cx - s * 0.78, cy + s * 0.05);
    ctx.lineTo(cx - s * 0.22, cy + s * 0.68); ctx.lineTo(cx + s * 0.82, cy - s * 0.72); ctx.stroke();
  } else if (kind === 'trophy') {
    ctx.beginPath();
    ctx.moveTo(cx - s * 0.55, cy - s * 0.78); ctx.lineTo(cx + s * 0.55, cy - s * 0.78);
    ctx.quadraticCurveTo(cx + s * 0.48, cy + s * 0.22, cx, cy + s * 0.3);
    ctx.quadraticCurveTo(cx - s * 0.48, cy + s * 0.22, cx - s * 0.55, cy - s * 0.78);
    ctx.stroke();
    ctx.beginPath(); ctx.moveTo(cx, cy + s * 0.3); ctx.lineTo(cx, cy + s * 0.68);
    ctx.moveTo(cx - s * 0.48, cy + s * 0.82); ctx.lineTo(cx + s * 0.48, cy + s * 0.82); ctx.stroke();
  } else if (kind === 'pause') {
    ctx.fillRect(cx - s * 0.52, cy - s * 0.78, s * 0.34, s * 1.56);
    ctx.fillRect(cx + s * 0.18, cy - s * 0.78, s * 0.34, s * 1.56);
  } else if (kind === 'restart') {
    ctx.beginPath(); ctx.arc(cx, cy, s * 0.72, -0.5, Math.PI * 1.45); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(cx + s * 0.82, cy - s * 0.72);
    ctx.lineTo(cx + s * 0.34, cy - s * 0.78); ctx.lineTo(cx + s * 0.68, cy - s * 0.3);
    ctx.closePath(); ctx.fill();
  } else if (kind === 'menu') {
    for (let i = -1; i <= 1; i++) {
      ctx.beginPath(); ctx.moveTo(cx - s * 0.78, cy + i * s * 0.48);
      ctx.lineTo(cx + s * 0.78, cy + i * s * 0.48); ctx.stroke();
    }
  } else if (kind === 'sound' || kind === 'muted') {
    ctx.beginPath();
    ctx.moveTo(cx - s * 0.82, cy - s * 0.28); ctx.lineTo(cx - s * 0.38, cy - s * 0.28);
    ctx.lineTo(cx + s * 0.18, cy - s * 0.78); ctx.lineTo(cx + s * 0.18, cy + s * 0.78);
    ctx.lineTo(cx - s * 0.38, cy + s * 0.28); ctx.lineTo(cx - s * 0.82, cy + s * 0.28);
    ctx.closePath(); ctx.fill();
    if (kind === 'sound') {
      ctx.beginPath(); ctx.arc(cx + s * 0.28, cy, s * 0.48, -0.8, 0.8); ctx.stroke();
      ctx.beginPath(); ctx.arc(cx + s * 0.28, cy, s * 0.78, -0.8, 0.8); ctx.stroke();
    } else {
      ctx.beginPath(); ctx.moveTo(cx + s * 0.38, cy - s * 0.48); ctx.lineTo(cx + s * 0.9, cy + s * 0.48);
      ctx.moveTo(cx + s * 0.9, cy - s * 0.48); ctx.lineTo(cx + s * 0.38, cy + s * 0.48); ctx.stroke();
    }
  } else if (kind === 'sun') {
    ctx.beginPath(); ctx.arc(cx, cy, s * 0.48, 0, Math.PI * 2); ctx.fill();
    for (let i = 0; i < 8; i++) {
      const a = i * Math.PI / 4;
      ctx.beginPath();
      ctx.moveTo(cx + Math.cos(a) * s * 0.66, cy + Math.sin(a) * s * 0.66);
      ctx.lineTo(cx + Math.cos(a) * s * 0.94, cy + Math.sin(a) * s * 0.94);
      ctx.stroke();
    }
  } else if (kind === 'moon') {
    ctx.beginPath(); ctx.arc(cx, cy, s * 0.82, Math.PI * 0.32, Math.PI * 1.68); ctx.stroke();
    ctx.beginPath(); ctx.arc(cx + s * 0.38, cy - s * 0.12, s * 0.68, Math.PI * 1.35, Math.PI * 0.65, true); ctx.stroke();
  } else if (kind === 'ghost') {
    ctx.beginPath();
    ctx.arc(cx, cy - s * 0.12, s * 0.72, Math.PI, 0);
    ctx.lineTo(cx + s * 0.72, cy + s * 0.82);
    ctx.lineTo(cx + s * 0.36, cy + s * 0.52); ctx.lineTo(cx, cy + s * 0.82);
    ctx.lineTo(cx - s * 0.36, cy + s * 0.52); ctx.lineTo(cx - s * 0.72, cy + s * 0.82);
    ctx.closePath(); ctx.stroke();
    ctx.beginPath(); ctx.arc(cx - s * 0.28, cy - s * 0.18, s * 0.1, 0, Math.PI * 2); ctx.fill();
    ctx.beginPath(); ctx.arc(cx + s * 0.28, cy - s * 0.18, s * 0.1, 0, Math.PI * 2); ctx.fill();
  } else if (kind === 'lantern') {
    const glow = ctx.createRadialGradient(cx, cy, 1, cx, cy, s * 1.55);
    glow.addColorStop(0, 'rgba(255,196,92,0.55)');
    glow.addColorStop(1, 'rgba(255,196,92,0)');
    ctx.fillStyle = glow;
    ctx.beginPath(); ctx.arc(cx, cy, s * 1.55, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = color;
    ctx.beginPath(); ctx.arc(cx, cy - s * 0.92, s * 0.28, Math.PI, 0); ctx.stroke();
    rr(ctx, cx - s * 0.58, cy - s * 0.72, s * 1.16, s * 1.52, s * 0.22);
    ctx.fillStyle = 'rgba(58,42,18,0.92)'; ctx.fill(); ctx.stroke();
    flamePath(ctx, cx, cy + s * 0.02, s * 0.52);
    ctx.fillStyle = '#ffd76e'; ctx.fill();
    ctx.fillStyle = accent;
    ctx.beginPath(); ctx.ellipse(cx, cy + s * 0.28, s * 0.18, s * 0.3, 0, 0, Math.PI * 2); ctx.fill();
  } else {
    starPath(ctx, cx, cy, s * 0.82, s * 0.34, 4); ctx.fill();
  }
  ctx.restore();
}

function wrapText(ctx, str, maxWidth, size, weight = '600') {
  ctx.font = `${weight} ${size}px ${FONT}`;
  const lines = [];
  let line = '';
  for (const word of str.split(' ')) {
    const next = line ? `${line} ${word}` : word;
    if (ctx.measureText(next).width <= maxWidth || !line) line = next;
    else { lines.push(line); line = word; }
  }
  if (line) lines.push(line);
  return lines;
}

function labelPill(ctx, str, cx, cy, size, color, bg = 'rgba(5,8,14,0.82)') {
  ctx.font = `900 ${size}px ${FONT}`;
  const w = ctx.measureText(str).width + size * 1.15;
  const h = size * 1.55;
  pill(ctx, cx - w / 2, cy - h / 2, w, h, bg, color);
  text(ctx, str, cx, cy + 0.5, size, color, 'center', '900');
  return w;
}

// Shape coding beside color coding: gold/sky/rose keys are also
// circle/triangle/diamond, so matching never depends on color alone.
function shapeGlyph(ctx, id, cx, cy, size, color) {
  ctx.save();
  ctx.strokeStyle = color;
  ctx.fillStyle = color;
  ctx.lineWidth = Math.max(1.6, size * 0.22);
  ctx.beginPath();
  if (id % 3 === 0) ctx.arc(cx, cy, size * 0.72, 0, Math.PI * 2);
  else if (id % 3 === 1) {
    ctx.moveTo(cx, cy - size * 0.85);
    ctx.lineTo(cx + size * 0.82, cy + size * 0.68);
    ctx.lineTo(cx - size * 0.82, cy + size * 0.68);
    ctx.closePath();
  } else {
    ctx.moveTo(cx, cy - size * 0.9);
    ctx.lineTo(cx + size * 0.72, cy);
    ctx.lineTo(cx, cy + size * 0.9);
    ctx.lineTo(cx - size * 0.72, cy);
    ctx.closePath();
  }
  ctx.stroke();
  ctx.restore();
}

// Small world-identity motif, drawn on floors, walls, cards and backdrop.
function drawWorldMotif(ctx, motif, cx, cy, size, color, alpha = 0.2) {
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.strokeStyle = color;
  ctx.fillStyle = color;
  ctx.lineWidth = Math.max(1.2, size * 0.1);
  ctx.lineCap = 'round';
  if (motif === 'leaves') {
    ctx.beginPath();
    ctx.moveTo(cx - size * 0.7, cy + size * 0.7);
    ctx.quadraticCurveTo(cx - size * 0.7, cy - size * 0.7, cx + size * 0.7, cy - size * 0.7);
    ctx.quadraticCurveTo(cx + size * 0.7, cy + size * 0.7, cx - size * 0.7, cy + size * 0.7);
    ctx.stroke();
    ctx.beginPath(); ctx.moveTo(cx - size * 0.55, cy + size * 0.55);
    ctx.lineTo(cx + size * 0.55, cy - size * 0.55); ctx.stroke();
  } else if (motif === 'tide') {
    for (let i = -1; i <= 1; i++) {
      ctx.beginPath();
      ctx.arc(cx - size * 0.45, cy + i * size * 0.45, size * 0.45, Math.PI * 0.15, Math.PI * 0.85, true);
      ctx.arc(cx + size * 0.45, cy + i * size * 0.45, size * 0.45, Math.PI * 1.15, Math.PI * 1.85, true);
      ctx.stroke();
    }
  } else if (motif === 'ash') {
    for (let i = 0; i < 5; i++) {
      ctx.beginPath();
      ctx.arc(cx + Math.sin(i * 2.4) * size * 0.55, cy + Math.cos(i * 1.9) * size * 0.5,
        size * (0.1 + (i % 3) * 0.05), 0, Math.PI * 2);
      ctx.fill();
    }
  } else if (motif === 'gears') {
    ctx.beginPath(); ctx.arc(cx, cy, size * 0.42, 0, Math.PI * 2); ctx.stroke();
    for (let i = 0; i < 8; i++) {
      const a = i * Math.PI / 4;
      ctx.beginPath();
      ctx.moveTo(cx + Math.cos(a) * size * 0.48, cy + Math.sin(a) * size * 0.48);
      ctx.lineTo(cx + Math.cos(a) * size * 0.78, cy + Math.sin(a) * size * 0.78);
      ctx.stroke();
    }
  } else if (motif === 'thorns') {
    ctx.beginPath();
    ctx.moveTo(cx - size * 0.75, cy + size * 0.75);
    ctx.quadraticCurveTo(cx, cy - size * 0.2, cx + size * 0.75, cy - size * 0.75);
    ctx.stroke();
    for (let i = 0; i < 3; i++) {
      const t = i / 2;
      const x = cx - size * 0.5 + t * size;
      const y = cy + size * 0.45 - t * size * 0.9;
      ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x + size * 0.34, y - size * 0.1);
      ctx.lineTo(x + size * 0.08, y + size * 0.28); ctx.closePath(); ctx.fill();
    }
  } else if (motif === 'frost') {
    drawIcon(ctx, 'ice', cx, cy, size * 0.8, color);
  } else if (motif === 'cinder') {
    for (let i = 0; i < 4; i++) {
      flamePath(ctx, cx - size * 0.55 + i * size * 0.36, cy + size * 0.25, size * 0.34);
      ctx.fill();
    }
  } else {
    starPath(ctx, cx, cy, size * 0.8, size * 0.3, 4);
    ctx.fill();
    ctx.beginPath(); ctx.arc(cx + size * 0.55, cy - size * 0.55, size * 0.12, 0, Math.PI * 2); ctx.fill();
  }
  ctx.restore();
}

function button(ctx, view, id, x, y, w, h, label, opts = {}) {
  const hover = view.hoverId === id;
  const focused = view.focusId === id;
  ctx.save();
  ctx.shadowColor = 'rgba(0,0,0,0.45)';
  ctx.shadowBlur = hover ? 14 : 8;
  ctx.shadowOffsetY = 3;
  rr(ctx, x, y, w, h, 12);
  const grad = ctx.createLinearGradient(x, y, x, y + h);
  if (opts.primary) {
    grad.addColorStop(0, hover ? '#ffd07a' : '#ffb347');
    grad.addColorStop(1, hover ? '#f59a2e' : '#e8890c');
  } else if (opts.active) {
    grad.addColorStop(0, '#3d5a8a');
    grad.addColorStop(1, '#2b4470');
  } else {
    grad.addColorStop(0, hover ? '#33415e' : '#232f47');
    grad.addColorStop(1, hover ? '#27334d' : '#1a2438');
  }
  ctx.fillStyle = grad;
  ctx.fill();
  ctx.shadowBlur = 0;
  ctx.shadowOffsetY = 0;
  ctx.strokeStyle = focused ? '#ffffff'
    : opts.primary ? '#ffe1a8' : opts.active ? '#9fc2ff' : '#54678c';
  ctx.lineWidth = focused ? 3.4 : 2;
  ctx.stroke();
  ctx.save();
  ctx.globalAlpha = 0.22;
  ctx.strokeStyle = '#ffffff';
  ctx.lineWidth = 1;
  rr(ctx, x + 2, y + 2, w - 4, h - 4, 10);
  ctx.stroke();
  ctx.restore();
  const labelColor = opts.primary ? '#2a1a05' : '#eaf0ff';
  const size = opts.size || 24;
  if (opts.icon) {
    ctx.font = `800 ${size}px ${FONT}`;
    const labelW = ctx.measureText(label).width;
    const iconX = x + w / 2 - labelW / 2 - size * 0.72;
    drawIcon(ctx, opts.icon, iconX, y + h / 2, size * 0.52,
      opts.iconColor || labelColor, opts.primary ? '#fff3d6' : '#0d1420');
    text(ctx, label, x + w / 2 + size * 0.42, y + h / 2 + 1, size, labelColor, 'center', '800');
  } else {
    text(ctx, label, x + w / 2, y + h / 2 + 1, size, labelColor, 'center', '800');
  }
  ctx.restore();
  view.buttons.push({ id, x, y, w, h });
}

// Backdrop: layered sky, stars, moon, two silhouette ridges with world
// landmarks, and drifting motes — no screen sits on a flat void.
function backdrop(ctx, palette, worldId, clock = 0) {
  const pal = palette || WORLDS[0].palette;
  const g = ctx.createLinearGradient(0, 0, 0, VIEW_H);
  g.addColorStop(0, pal.bg);
  g.addColorStop(0.55, '#0a101d');
  g.addColorStop(1, '#04060b');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, VIEW_W, VIEW_H);
  ctx.save();
  // Stars and a crescent moon.
  for (let i = 0; i < 110; i++) {
    const x = tileHash(i, worldId || 0, 41) * VIEW_W;
    const y = tileHash(i, worldId || 0, 43) * 430;
    ctx.globalAlpha = 0.12 + tileHash(i, 3, 47) * 0.5;
    ctx.fillStyle = i % 7 === 0 ? pal.accent : '#dbe7ff';
    ctx.beginPath();
    ctx.arc(x, y, i % 11 === 0 ? 2 : 1.2, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.globalAlpha = 0.9;
  const moonGlow = ctx.createRadialGradient(1152, 86, 4, 1152, 86, 92);
  moonGlow.addColorStop(0, 'rgba(230,240,255,0.34)');
  moonGlow.addColorStop(1, 'rgba(230,240,255,0)');
  ctx.fillStyle = moonGlow;
  ctx.beginPath(); ctx.arc(1152, 86, 92, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = '#e8efff';
  ctx.beginPath(); ctx.arc(1152, 86, 34, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = pal.bg;
  ctx.beginPath(); ctx.arc(1170, 76, 30, 0, Math.PI * 2); ctx.fill();
  // Far and near ridges.
  const seedBase = (worldId || 0) * 37;
  for (const layer of [
    { alpha: 0.24, base: 54, peak: worldId === 4 || worldId === 7 ? 210 : 145, salt: 5 },
    { alpha: 0.46, base: 24, peak: worldId === 4 || worldId === 7 ? 150 : 96, salt: 7 },
  ]) {
    ctx.globalAlpha = 1;
    ctx.fillStyle = `rgba(0,0,0,${layer.alpha})`;
    ctx.beginPath();
    ctx.moveTo(0, VIEW_H);
    for (let x = 0; x <= VIEW_W; x += 32) {
      const h1 = tileHash(x / 32, seedBase, layer.salt);
      ctx.lineTo(x, VIEW_H - layer.base - h1 * layer.peak);
      ctx.lineTo(x + 16, VIEW_H - layer.base * 0.7
        - tileHash(x / 32, seedBase, layer.salt + 2) * layer.peak * 0.45);
    }
    ctx.lineTo(VIEW_W, VIEW_H);
    ctx.closePath();
    ctx.fill();
  }
  // World landmarks along the ridge: pines, spires, gears, chimneys.
  ctx.fillStyle = 'rgba(0,0,0,0.55)';
  ctx.strokeStyle = 'rgba(0,0,0,0.55)';
  for (let i = 0; i < 14; i++) {
    const x = 36 + i * 92 + tileHash(i, seedBase, 53) * 34;
    const ground = VIEW_H - 34 - tileHash(i, seedBase, 59) * 58;
    const h = 44 + tileHash(i, seedBase, 61) * 58;
    if (worldId === 0 || worldId === 4) {
      ctx.beginPath();
      ctx.moveTo(x, ground - h);
      ctx.lineTo(x + 17, ground);
      ctx.lineTo(x - 17, ground);
      ctx.closePath(); ctx.fill();
      ctx.fillRect(x - 3, ground - 8, 6, 14);
    } else if (worldId === 3) {
      ctx.lineWidth = 5;
      ctx.beginPath(); ctx.arc(x, ground - h * 0.45, h * 0.34, 0, Math.PI * 2); ctx.stroke();
      ctx.fillRect(x - 4, ground - h * 0.45, 8, h * 0.45);
    } else if (worldId === 6) {
      ctx.fillRect(x - 9, ground - h, 18, h);
      ctx.fillRect(x - 13, ground - h - 8, 26, 9);
    } else {
      ctx.beginPath();
      ctx.moveTo(x - 15, ground);
      ctx.lineTo(x, ground - h);
      ctx.lineTo(x + 15, ground);
      ctx.closePath(); ctx.fill();
    }
  }
  // Drifting ember motes (still under reduced motion).
  const driftClock = REDUCED_MOTION ? 0 : clock;
  for (let i = 0; i < 52; i++) {
    const drift = (driftClock * (4 + (i % 5))) % (VIEW_H + 40);
    const x = (i * 173.3 + Math.sin(driftClock * 0.4 + i * 1.7) * 14) % VIEW_W;
    const y = VIEW_H + 20 - ((i * 97.7 + drift) % (VIEW_H + 40));
    ctx.globalAlpha = 0.08 + (i % 5) * 0.028;
    ctx.fillStyle = pal.accent;
    ctx.beginPath();
    ctx.arc(x, y, 1.5 + (i % 3), 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
}

// Cached decorative maze grids (title backdrop + world-card previews).
// Feature-free specs generate fast; the shape is a real carved maze.
const previewCache = new Map();
function previewGrid(world) {
  if (!previewCache.has(world)) {
    const spec = {
      ...levelSpec(world, 0),
      doors: 0, portals: 0, currents: 0, sentries: 0, movingWalls: 0,
      switches: 0, spikes: 0, oneways: 0, icePatches: 0, crumbling: 0,
      warden: 0, seed: `lantern-maze-preview-w${world + 1}`,
    };
    previewCache.set(world, generateLevel(spec));
  }
  return previewCache.get(world);
}

function drawMiniMaze(ctx, level, palette, x, y, w, h, alpha = 1) {
  const cell = Math.min(w / level.w, h / level.h);
  const ox = x + (w - cell * level.w) / 2;
  const oy = y + (h - cell * level.h) / 2;
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.fillStyle = palette.floor;
  ctx.fillRect(ox, oy, cell * level.w, cell * level.h);
  for (let ty = 0; ty < level.h; ty++) {
    for (let tx = 0; tx < level.w; tx++) {
      if (level.grid[ty][tx] === 1) {
        ctx.fillStyle = (tx + ty) % 2 ? palette.wallTop : palette.wall;
        ctx.fillRect(ox + tx * cell, oy + ty * cell, Math.ceil(cell), Math.ceil(cell));
        ctx.fillStyle = palette.wallEdge;
        ctx.fillRect(ox + tx * cell, oy + ty * cell, Math.ceil(cell), Math.max(1, cell * 0.16));
      }
    }
  }
  if (level.solution) {
    ctx.fillStyle = 'rgba(255,215,110,0.55)';
    for (const p of level.solution) {
      ctx.beginPath();
      ctx.arc(ox + (p.x + 0.5) * cell, oy + (p.y + 0.5) * cell,
        Math.max(1.1, cell * 0.14), 0, Math.PI * 2);
      ctx.fill();
    }
  }
  // Start and exit dots.
  ctx.fillStyle = '#ffd76e';
  ctx.beginPath();
  ctx.arc(ox + (level.start.x + 0.5) * cell, oy + (level.start.y + 0.5) * cell, Math.max(2.4, cell * 0.42), 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#7dff9a';
  ctx.beginPath();
  ctx.arc(ox + (level.exit.x + 0.5) * cell, oy + (level.exit.y + 0.5) * cell, Math.max(2.4, cell * 0.42), 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

export function drawLoading(ctx, view) {
  backdrop(ctx, WORLDS[7].palette, 7, view.clock);
  view.buttons = [];
  drawMiniMaze(ctx, previewGrid(7), WORLDS[7].palette, 390, 150, 500, 300, 0.35);
  drawIcon(ctx, 'lantern', 640, 286, 44, '#ffb347', '#fff3d6');
  text(ctx, 'LIGHTING THE LANTERN…', 640, 382, 38, '#ffd76e', 'center', '900');
  text(ctx, view.loadingName || 'Proving every route is fair',
    640, 424, 21, '#b9c6e2', 'center', '700');
  const dots = REDUCED_MOTION ? 3 : 1 + Math.floor(view.clock * 3) % 3;
  for (let i = 0; i < 3; i++) {
    ctx.save();
    if (i >= dots) ctx.globalAlpha = 0.25;
    drawIcon(ctx, 'ember', 604 + i * 36, 466, 13, '#ff8a2a', '#ffe9a8');
    ctx.restore();
  }
}

// ---- title -------------------------------------------------------------------

export function drawTitle(ctx, view) {
  backdrop(ctx, WORLDS[7].palette, 7, view.clock);
  // Giant dim maze behind the logo.
  drawMiniMaze(ctx, previewGrid(7), WORLDS[7].palette, 190, 24, 900, 400, 0.1);
  view.buttons = [];

  // Logo with lantern glow.
  const glow = ctx.createRadialGradient(640, 104, 10, 640, 104, 340);
  glow.addColorStop(0, 'rgba(255,183,71,0.30)');
  glow.addColorStop(1, 'rgba(255,183,71,0)');
  ctx.fillStyle = glow;
  ctx.fillRect(280, 0, 720, 230);
  drawIcon(ctx, 'lantern', 238, 100, 38, '#ffb347', '#fff3d6');
  drawIcon(ctx, 'lantern', 1042, 100, 38, '#ffb347', '#fff3d6');
  ctx.save();
  ctx.shadowColor = 'rgba(255,160,60,0.55)';
  ctx.shadowBlur = 26;
  text(ctx, 'LANTERN MAZE', 640, 100, 82, '#ffd76e', 'center', '900');
  ctx.restore();
  text(ctx, 'Reach the glowing EXIT. Your lantern only lights where you have been — the map fills in as you explore.',
    640, 158, 20.5, '#d7e1f5', 'center', '600');

  // Stat chips: the countable depth, up front.
  const chips = [
    `${TOTAL_MAZES} mazes`, '8 worlds', `${MECHANICS.length} mechanics`,
    '5 modes', `${TOTAL_EMBERS} embers`, `${ACHIEVEMENTS.length} achievements`,
  ];
  const chipW = 176, gap = 12, totalW = chips.length * chipW + (chips.length - 1) * gap;
  chips.forEach((label, i) => {
    const x = 640 - totalW / 2 + i * (chipW + gap);
    rr(ctx, x, 182, chipW, 40, 20);
    ctx.fillStyle = 'rgba(16,24,40,0.9)';
    ctx.fill();
    ctx.strokeStyle = '#ffb347';
    ctx.lineWidth = 1.6;
    ctx.stroke();
    text(ctx, label, x + chipW / 2, 203, 19, '#ffe1a8', 'center', '800');
  });

  const done = Object.keys(view.save.stars).length;
  const starTotal = Object.values(view.save.stars).reduce((a, b) => a + b, 0);
  const ach = achievementProgress(view.save);
  const dailyMods = MODIFIERS.filter((m) => view.save.modifiers[m.id]);
  button(ctx, view, 'campaign', 330, 240, 620, 60,
    `CAMPAIGN — ${TOTAL_MAZES} mazes  (${done} cleared · ${starTotal} stars)`,
    { primary: true, size: 26, icon: 'play' });
  button(ctx, view, 'daily', 330, 312, 302, 54,
    dailyMods.length ? `DAILY · ${dailyMods.map((m) => m.name).join(' + ')}` : 'DAILY MAZE (UTC)',
    { size: dailyMods.length ? 19 : 23, icon: 'sun', iconColor: '#ffd76e' });
  button(ctx, view, 'trial', 648, 312, 302, 54, 'TIME TRIAL GHOST',
    { size: 22, icon: 'ghost', iconColor: '#cfe8ff' });
  button(ctx, view, 'endless', 330, 378, 302, 54, 'ENDLESS DESCENT',
    { size: 22, icon: 'portal', iconColor: '#c9a6ff' });
  button(ctx, view, 'zen', 648, 378, 302, 54, 'ZEN EXPLORER',
    { size: 23, icon: 'moon', iconColor: '#9fe8ff' });
  button(ctx, view, 'achievements', 330, 444, 302, 50,
    `ACHIEVEMENTS ${ach.unlocked}/${ach.total}`,
    { size: 21, icon: 'trophy', iconColor: '#ffd76e' });
  button(ctx, view, 'stats', 648, 444, 302, 50, 'LIFETIME STATS',
    { size: 21, icon: 'map', iconColor: '#9fe8ff' });

  // How-to panel: all fourteen mechanics with icons, visible at once.
  panel(ctx, 110, 510, 1060, 168, 16, 'rgba(13,20,36,0.94)', '#3d4f73', 2);
  text(ctx, 'HOW TO PLAY — arrows / WASD / click explored ground · Tab + Enter menus · P pause · R restart · M mute',
    640, 534, 18, '#ffd76e', 'center', '800');
  const mechanicIcons = [
    ['lantern', 'Fog lantern maps as you go', '#ffb347'],
    ['key', 'Keys open matching doors', '#ffd23e'],
    ['portal', 'Portals teleport in pairs', '#4dd8ff'],
    ['current', 'Currents shove you along', '#7fd4f7'],
    ['eye', 'Sentries send you to start', '#ff8a94'],
    ['wall', 'Moving walls breathe shut', '#c9b8ff'],
    ['switch', 'Switches work the gates', '#b7a6ff'],
    ['spike', 'Spikes cost a flame', '#f2f6fc'],
    ['arrow', 'One-way gates pass one way', '#ffe08a'],
    ['ice', 'Ice floors slide you', '#aee9ff'],
    ['crumble', 'Crumbling floors collapse', '#ffb877'],
    ['brazier', 'Braziers light the map', '#ffb347'],
    ['chest', 'Chests hide in dead ends', '#ffd23e'],
    ['warden', 'The Warden hunts you', '#ff9ad9'],
  ];
  mechanicIcons.forEach(([icon, label, color], i) => {
    const col = i % 4, row = Math.floor(i / 4);
    const x = 142 + col * 262;
    const y = 566 + row * 27;
    drawIcon(ctx, icon, x + 11, y, 10, color, '#0d1420');
    text(ctx, label, x + 30, y + 0.5, 14.5, '#d7e1f5', 'left', '600');
  });
  if (view.save.stats.endlessBestDepth) {
    text(ctx, `Deepest descent: depth ${view.save.stats.endlessBestDepth} · best score ${view.save.stats.endlessBestScore}`,
      640, 700, 17, '#9fe8ff', 'center', '700');
  }
}

// ---- world select --------------------------------------------------------------

export function drawWorlds(ctx, view) {
  backdrop(ctx, WORLDS[1].palette, 1, view.clock);
  view.buttons = [];
  const modeName = view.mode === 'trial' ? 'TIME TRIAL — race the ghost'
    : view.mode === 'zen' ? 'ZEN EXPLORER — no hazards, no clock'
    : 'CAMPAIGN — 96 mazes, 8 worlds';
  drawIcon(ctx, 'lantern', 252, 36, 17, '#ffb347', '#fff3d6');
  text(ctx, modeName, 640, 36, 31, '#ffd76e', 'center', '900');
  button(ctx, view, 'back', 24, 14, 124, 46, 'MENU', { size: 19, icon: 'menu' });
  // Overall campaign progress, always visible.
  const clearedTotal = Object.keys(view.save.stars).length;
  const starsTotal = Object.values(view.save.stars).reduce((a, b) => a + b, 0);
  panel(ctx, 982, 14, 274, 46, 12, 'rgba(10,16,28,0.92)', '#3d4f73', 1.6);
  drawIcon(ctx, 'star', 1008, 37, 12, '#ffd76e');
  text(ctx, `${clearedTotal}/${TOTAL_MAZES} cleared · ${starsTotal}/${TOTAL_MAZES * 3} stars`,
    1128, 37, 17, '#ffe1a8', 'center', '800');

  // Modifier toggles (campaign / trial / daily): harder run, richer score.
  if (view.mode !== 'zen') {
    text(ctx, 'MODIFIERS — ×1.5 score each, stack all three for ×3.38:',
      640, 74, 16.5, '#9fe8ff', 'center', '800');
    const modifierIcons = { darkness: 'moon', fragile: 'flame', swift: 'clock' };
    MODIFIERS.forEach((def, i) => {
      const x = 640 - 330 + i * 224;
      const active = view.save.modifiers[def.id];
      button(ctx, view, `modifier:${def.id}`, x, 86, 212, 42,
        `${def.name}${active ? ' ON' : ''}`,
        { size: 18, active, icon: modifierIcons[def.id], iconColor: active ? '#ffd76e' : '#9fe8ff' });
    });
  } else {
    text(ctx, 'Every maze open. No sentries, no Warden, no clock — just the lantern and the map.',
      640, 96, 17, '#9fe8ff', 'center', '700');
  }

  const cardW = 294, cardH = 262, gapX = 16, gapY = 14, x0 = 28, y0 = 142;
  for (let w = 0; w < WORLDS.length; w++) {
    const cx = x0 + (w % 4) * (cardW + gapX);
    const cy = y0 + Math.floor(w / 4) * (cardH + gapY);
    const pal = WORLDS[w].palette;
    const world = WORLDS[w];
    ctx.save();
    ctx.shadowColor = 'rgba(0,0,0,0.5)';
    ctx.shadowBlur = 12;
    ctx.shadowOffsetY = 4;
    rr(ctx, cx, cy, cardW, cardH, 16);
    const grad = ctx.createLinearGradient(cx, cy, cx + cardW, cy + cardH);
    grad.addColorStop(0, pal.bg);
    grad.addColorStop(0.55, '#0a101d');
    grad.addColorStop(1, '#070b13');
    ctx.fillStyle = grad;
    ctx.fill();
    ctx.restore();
    rr(ctx, cx, cy, cardW, cardH, 16);
    ctx.strokeStyle = pal.wallTop;
    ctx.lineWidth = 2.6;
    ctx.stroke();
    ctx.save();
    rr(ctx, cx, cy, cardW, cardH, 16);
    ctx.clip();
    drawWorldMotif(ctx, world.motif, cx + cardW - 42, cy + cardH - 40, 54, pal.accent, 0.13);
    drawWorldMotif(ctx, world.motif, cx + 34, cy + cardH - 28, 34, pal.wallEdge, 0.1);
    ctx.restore();
    text(ctx, `${w + 1}. ${world.name}`, cx + 16, cy + 24,
      world.name.length > 13 ? 18.5 : 21, pal.accent, 'left', '900');
    // Mini maze preview of this world's first maze, clear of the name.
    panel(ctx, cx + 196, cy + 8, 88, 58, 8, 'rgba(0,0,0,0.5)', pal.wallEdge, 1.2);
    drawMiniMaze(ctx, previewGrid(w), pal, cx + 200, cy + 11, 80, 52, 0.95);
    // Full tagline, wrapped — never truncated.
    wrapText(ctx, world.tagline, 168, 13.5).slice(0, 2).forEach((line, i) => {
      text(ctx, line, cx + 16, cy + 49 + i * 17, 13.5, '#c4d0e8', 'left', '600');
    });
    // What this world teaches, as focus chips.
    let chipX = cx + 16;
    for (const focus of world.focus) {
      ctx.font = `700 12px ${FONT}`;
      const chipW = ctx.measureText(focus).width + 18;
      pill(ctx, chipX, cy + 78, chipW, 21, 'rgba(10,16,28,0.78)', pal.wallTop);
      text(ctx, focus, chipX + chipW / 2, cy + 89, 12, '#eaf0ff', 'center', '700');
      chipX += chipW + 7;
    }
    let cleared = 0, stars = 0;
    for (let i = 0; i < MAZES_PER_WORLD; i++) {
      const s = view.save.stars[`w${w + 1}m${i + 1}`] || 0;
      if (s) cleared++;
      stars += s;
    }
    drawIcon(ctx, 'star', cx + 25, cy + 114, 10, '#ffd76e');
    text(ctx, `${stars}/${MAZES_PER_WORLD * 3} · ${cleared}/${MAZES_PER_WORLD} cleared`,
      cx + 42, cy + 114, 15, '#ffd76e', 'left', '800');
    // World progress bar.
    rr(ctx, cx + 218, cy + 107, 60, 12, 6);
    ctx.fillStyle = 'rgba(255,255,255,0.12)';
    ctx.fill();
    if (cleared) {
      rr(ctx, cx + 218, cy + 107, 60 * cleared / MAZES_PER_WORLD, 12, 6);
      ctx.fillStyle = pal.accent;
      ctx.fill();
    }
    for (let i = 0; i < MAZES_PER_WORLD; i++) {
      const levelNumber = w * MAZES_PER_WORLD + i + 1;
      const id = `w${w + 1}m${i + 1}`;
      const nx = cx + 48 + (i % 4) * 66;
      const ny = cy + 142 + Math.floor(i / 4) * 48;
      const locked = view.mode === 'campaign' && levelNumber > view.save.unlocked;
      const nodeStars = view.save.stars[id] || 0;
      const focused = view.focusId === `level:${w}:${i}`;
      ctx.beginPath();
      ctx.arc(nx, ny, 21, 0, Math.PI * 2);
      const nodeGrad = ctx.createRadialGradient(nx - 7, ny - 8, 3, nx, ny, 23);
      if (locked) { nodeGrad.addColorStop(0, '#232f47'); nodeGrad.addColorStop(1, '#141c2c'); }
      else if (nodeStars) { nodeGrad.addColorStop(0, pal.wallEdge); nodeGrad.addColorStop(1, pal.wall); }
      else { nodeGrad.addColorStop(0, '#3a4f78'); nodeGrad.addColorStop(1, '#22314f'); }
      ctx.fillStyle = nodeGrad;
      ctx.fill();
      ctx.strokeStyle = focused ? '#ffffff' : locked ? '#33415e' : pal.accent;
      ctx.lineWidth = focused ? 3.4 : 2.2;
      ctx.stroke();
      if (locked) {
        drawIcon(ctx, 'lock', nx, ny - 3, 10, '#7183a6');
        text(ctx, String(i + 1), nx, ny + 13, 11, '#5a6c8f', 'center', '800');
      } else {
        text(ctx, String(i + 1), nx, ny - (nodeStars ? 6 : 0), 20, '#ffffff', 'center', '900');
        for (let sIdx = 0; sIdx < nodeStars; sIdx++) {
          drawIcon(ctx, 'star', nx + (sIdx - (nodeStars - 1) / 2) * 13, ny + 12, 6.5, '#ffd76e');
        }
        view.buttons.push({ id: `level:${w}:${i}`, x: nx - 25, y: ny - 25, w: 50, h: 50 });
      }
    }
  }
}

// ---- play ----------------------------------------------------------------------

export function mazeLayout(level) {
  const area = { x: 24, y: 88, w: 884, h: 608 };
  const cell = Math.floor(Math.min(area.w / level.w, area.h / level.h));
  const w = cell * level.w, h = cell * level.h;
  return { cell, ox: area.x + (area.w - w) / 2, oy: area.y + (area.h - h) / 2, w, h, area };
}

function drawWallTile(ctx, pal, px, py, cell, tx, ty, southIsFloor, eastIsFloor, world) {
  // Raised block: dark side, bright top face, brick courses, world motif
  // carved faintly into some blocks, rim light on exposed edges.
  ctx.fillStyle = pal.wall;
  ctx.fillRect(px, py, cell, cell);
  const inset = Math.max(1.5, cell * 0.07);
  const topH = cell * 0.72;
  const grad = ctx.createLinearGradient(px, py, px + cell * 0.4, py + topH);
  grad.addColorStop(0, pal.wallTop);
  grad.addColorStop(0.65, pal.wall);
  grad.addColorStop(1, pal.wall);
  ctx.fillStyle = grad;
  ctx.fillRect(px + inset, py + inset, cell - inset * 2, topH);
  // Brick courses.
  ctx.strokeStyle = 'rgba(0,0,0,0.22)';
  ctx.lineWidth = 1.2;
  for (const fy of [0.28, 0.52]) {
    ctx.beginPath();
    ctx.moveTo(px + inset, py + cell * fy);
    ctx.lineTo(px + cell - inset, py + cell * fy);
    ctx.stroke();
  }
  const jointX = px + cell * (0.3 + tileHash(tx, ty, 17) * 0.4);
  ctx.beginPath();
  ctx.moveTo(jointX, py + inset);
  ctx.lineTo(jointX, py + cell * 0.28);
  ctx.moveTo(px + cell - jointX + px, py + cell * 0.28);
  ctx.lineTo(px + cell - jointX + px, py + cell * 0.52);
  ctx.stroke();
  if (world && tileHash(tx, ty, 23) > 0.72) {
    drawWorldMotif(ctx, world.motif, px + cell / 2, py + cell * 0.38,
      cell * 0.3, pal.wallEdge, 0.34);
  }
  // Stone speckle texture, deterministic per tile.
  ctx.fillStyle = 'rgba(255,255,255,0.13)';
  for (let i = 0; i < 3; i++) {
    const sx = px + cell * (0.16 + tileHash(tx, ty, i) * 0.68);
    const sy = py + cell * (0.14 + tileHash(tx, ty, i + 9) * 0.5);
    ctx.fillRect(sx, sy, Math.max(1.6, cell * 0.07), Math.max(1.2, cell * 0.045));
  }
  ctx.fillStyle = 'rgba(0,0,0,0.18)';
  const crackX = px + cell * (0.2 + tileHash(tx, ty, 21) * 0.6);
  ctx.fillRect(crackX, py + cell * 0.2, 1.4, cell * 0.34);
  // Side face shading + rim light where the block meets open floor.
  ctx.fillStyle = 'rgba(0,0,0,0.28)';
  ctx.fillRect(px, py + inset + topH, cell, cell - inset - topH);
  ctx.fillStyle = pal.wallEdge;
  if (southIsFloor) ctx.fillRect(px + inset, py + inset + topH - 2.2, cell - inset * 2, 2.6);
  if (eastIsFloor) ctx.fillRect(px + cell - inset - 2.2, py + inset, 2.6, topH);
  ctx.fillStyle = 'rgba(255,255,255,0.28)';
  ctx.fillRect(px + inset, py + inset, cell - inset * 2, 2);
}

function drawFloorTile(ctx, run, pal, px, py, cell, tx, ty, world) {
  ctx.fillStyle = (tx + ty) % 2 ? pal.floor : pal.floorAlt;
  ctx.fillRect(px, py, cell, cell);
  // Inlaid inner tile + faint world motif + stone speckle.
  ctx.strokeStyle = 'rgba(255,255,255,0.07)';
  ctx.lineWidth = 1;
  ctx.strokeRect(px + cell * 0.14, py + cell * 0.14, cell * 0.72, cell * 0.72);
  if (world && tileHash(tx, ty, 29) > 0.78) {
    drawWorldMotif(ctx, world.motif, px + cell / 2, py + cell / 2,
      cell * 0.3, pal.accent, 0.16);
  }
  ctx.fillStyle = 'rgba(255,255,255,0.08)';
  for (let i = 0; i < 2; i++) {
    ctx.fillRect(px + cell * (0.18 + tileHash(tx, ty, i + 31) * 0.64),
      py + cell * (0.18 + tileHash(tx, ty, i + 37) * 0.64), 2, 1.6);
  }
  // Warm tint + breadcrumb dot where the player has walked.
  if (run.visited.has(tileKey(tx, ty))) {
    ctx.fillStyle = 'rgba(255,183,71,0.10)';
    ctx.fillRect(px, py, cell, cell);
    ctx.fillStyle = 'rgba(255,209,110,0.5)';
    ctx.beginPath();
    ctx.arc(px + cell / 2, py + cell / 2, Math.max(1.8, cell * 0.07), 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.strokeStyle = 'rgba(255,255,255,0.05)';
  ctx.lineWidth = 1;
  ctx.strokeRect(px + 0.5, py + 0.5, cell - 1, cell - 1);
}

// Unexplored fog: layered mist with drifting soft blobs and faint specks,
// so the unmapped region reads as mysterious depth, not an empty void.
function drawFogTile(ctx, pal, px, py, cell, tx, ty, clock, world) {
  ctx.fillStyle = (tx + ty) % 2 ? '#0e1526' : '#0a101e';
  ctx.fillRect(px, py, cell, cell);
  const h = tileHash(tx, ty, 31);
  const driftClock = REDUCED_MOTION ? 0 : clock;
  // Layered mist banks drifting at different depths.
  for (let layer = 0; layer < 2; layer++) {
    if (tileHash(tx, ty, 31 + layer * 7) < 0.42) continue;
    const drift = Math.sin(driftClock * (0.22 + layer * 0.17) + tx * 0.7 + ty * 1.1 + layer * 2)
      * cell * 0.2;
    const mist = ctx.createRadialGradient(
      px + cell / 2 + drift, py + cell * (0.38 + layer * 0.26), 1,
      px + cell / 2 + drift, py + cell * (0.38 + layer * 0.26), cell * 0.95);
    mist.addColorStop(0, layer ? 'rgba(120,150,205,0.15)' : 'rgba(90,120,180,0.11)');
    mist.addColorStop(1, 'rgba(120,150,205,0)');
    ctx.fillStyle = mist;
    ctx.fillRect(px - cell * 0.45, py - cell * 0.45, cell * 1.9, cell * 1.9);
  }
  if (world && h > 0.86) {
    drawWorldMotif(ctx, world.motif, px + cell / 2, py + cell / 2,
      cell * 0.34, pal.accent, 0.13);
  }
  if (h > 0.9) {
    ctx.fillStyle = 'rgba(255,209,110,0.4)';
    ctx.beginPath();
    ctx.arc(px + cell * (0.25 + h * 0.5), py + cell * (0.3 + tileHash(tx, ty, 33) * 0.4),
      1.5, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.strokeStyle = 'rgba(120,150,205,0.05)';
  ctx.lineWidth = 1;
  ctx.strokeRect(px + 0.5, py + 0.5, cell - 1, cell - 1);
}

// tx, ty are the tile coordinates (moving walls look themselves up by tile).
function drawFeature(ctx, run, f, px, py, cell, time, tx, ty) {
  const cx = px + cell / 2, cy = py + cell / 2;
  const s = cell / 30;
  ctx.save();
  if (f.type === 'ember') {
    const bob = Math.sin(time * 3.4 + px * 0.05) * 2.2 * s;
    const pulse = 1 + Math.sin(time * 5 + px) * 0.16;
    const halo = ctx.createRadialGradient(cx, cy + bob, 1, cx, cy + bob, 15 * s);
    halo.addColorStop(0, 'rgba(255,160,60,0.55)');
    halo.addColorStop(1, 'rgba(255,160,60,0)');
    ctx.fillStyle = halo;
    ctx.beginPath(); ctx.arc(cx, cy + bob, 15 * s, 0, Math.PI * 2); ctx.fill();
    // Flame teardrop.
    ctx.fillStyle = '#ff8a2a';
    ctx.beginPath();
    ctx.moveTo(cx, cy - 10 * s * pulse + bob);
    ctx.quadraticCurveTo(cx + 7 * s, cy - 1 * s + bob, cx + 5.4 * s, cy + 5 * s + bob);
    ctx.quadraticCurveTo(cx, cy + 10 * s + bob, cx - 5.4 * s, cy + 5 * s + bob);
    ctx.quadraticCurveTo(cx - 7 * s, cy - 1 * s + bob, cx, cy - 10 * s * pulse + bob);
    ctx.fill();
    ctx.fillStyle = '#ffe9a8';
    ctx.beginPath();
    ctx.ellipse(cx, cy + 3.4 * s + bob, 2.8 * s, 4.4 * s, 0, 0, Math.PI * 2);
    ctx.fill();
  } else if (f.type === 'key') {
    const bob = Math.sin(time * 2.8 + py * 0.06) * 2 * s;
    const halo = ctx.createRadialGradient(cx, cy + bob, 1, cx, cy + bob, 14 * s);
    halo.addColorStop(0, KEY_COLORS[f.id] + '66');
    halo.addColorStop(1, KEY_COLORS[f.id] + '00');
    ctx.fillStyle = halo;
    ctx.beginPath(); ctx.arc(cx, cy + bob, 14 * s, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = KEY_COLORS[f.id];
    ctx.lineWidth = 4 * s;
    ctx.lineCap = 'round';
    ctx.beginPath(); ctx.arc(cx - 5 * s, cy - 4 * s + bob, 6 * s, 0, Math.PI * 2); ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(cx - 1 * s, cy + bob); ctx.lineTo(cx + 10 * s, cy + 11 * s + bob);
    ctx.moveTo(cx + 5 * s, cy + 6 * s + bob); ctx.lineTo(cx + 11 * s, cy + 3 * s + bob);
    ctx.moveTo(cx + 8 * s, cy + 9 * s + bob); ctx.lineTo(cx + 13 * s, cy + 7 * s + bob);
    ctx.stroke();
    shapeGlyph(ctx, f.id, cx - 5 * s, cy - 4 * s + bob, 3.6 * s, '#ffffff');
  } else if (f.type === 'door') {
    const open = run.opened.has(f.id);
    // Stone frame + arched wooden door with iron bands.
    rr(ctx, px + 1, py + 1, cell - 2, cell - 2, 5);
    ctx.fillStyle = open ? 'rgba(70,52,30,0.30)' : '#4a3520';
    ctx.fill();
    ctx.strokeStyle = KEY_COLORS[f.id];
    ctx.lineWidth = 3;
    ctx.stroke();
    if (!open) {
      ctx.fillStyle = '#7a5327';
      ctx.beginPath();
      ctx.moveTo(px + cell * 0.24, py + cell - 3);
      ctx.lineTo(px + cell * 0.24, py + cell * 0.34);
      ctx.quadraticCurveTo(cx, py + cell * 0.08, px + cell * 0.76, py + cell * 0.34);
      ctx.lineTo(px + cell * 0.76, py + cell - 3);
      ctx.closePath();
      ctx.fill();
      ctx.strokeStyle = 'rgba(0,0,0,0.35)';
      ctx.lineWidth = 1.6;
      for (const fx of [0.4, 0.6]) {
        ctx.beginPath();
        ctx.moveTo(px + cell * fx, py + cell * 0.22);
        ctx.lineTo(px + cell * fx, py + cell - 3);
        ctx.stroke();
      }
      ctx.fillStyle = '#2c2f38';
      ctx.fillRect(px + cell * 0.24, py + cell * 0.42, cell * 0.52, 3.4 * s);
      ctx.fillRect(px + cell * 0.24, py + cell * 0.74, cell * 0.52, 3.4 * s);
      // Glowing keyhole plate in the key's color.
      const halo = ctx.createRadialGradient(cx, cy, 1, cx, cy, 12 * s);
      halo.addColorStop(0, KEY_COLORS[f.id] + '88');
      halo.addColorStop(1, KEY_COLORS[f.id] + '00');
      ctx.fillStyle = halo;
      ctx.beginPath(); ctx.arc(cx, cy, 12 * s, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = KEY_COLORS[f.id];
      ctx.beginPath(); ctx.arc(cx, cy - 2.4 * s, 4.2 * s, 0, Math.PI * 2); ctx.fill();
      ctx.fillRect(cx - 1.8 * s, cy, 3.6 * s, 7.6 * s);
      shapeGlyph(ctx, f.id, cx, py + cell * 0.2, 4.6 * s, KEY_COLORS[f.id]);
    } else {
      drawIcon(ctx, 'check', cx, cy, 9 * s, '#7dff9a');
    }
  } else if (f.type === 'gate') {
    const open = Boolean(run.switches[f.id]) === f.openWhen;
    // Portcullis: frame, vertical bars with pointed tips; raised when open.
    ctx.fillStyle = '#3a3160';
    ctx.fillRect(px + 2, py + 2, cell - 4, 5 * s);
    ctx.strokeStyle = open ? 'rgba(160,140,255,0.4)' : '#b7a6ff';
    ctx.lineWidth = 3.6 * s;
    ctx.lineCap = 'round';
    const drop = open ? 0.34 : 0.92;
    for (let i = -1; i <= 1; i++) {
      const bx = cx + i * 8.4 * s;
      ctx.beginPath();
      ctx.moveTo(bx, py + 4);
      ctx.lineTo(bx, py + cell * drop);
      ctx.stroke();
      if (!open) {
        ctx.fillStyle = '#d9ceff';
        ctx.beginPath();
        ctx.moveTo(bx - 3 * s, py + cell * drop);
        ctx.lineTo(bx + 3 * s, py + cell * drop);
        ctx.lineTo(bx, py + cell * drop + 5 * s);
        ctx.closePath();
        ctx.fill();
      }
    }
    ctx.beginPath(); ctx.moveTo(px + 3, py + cell * 0.5); ctx.lineTo(px + cell - 3, py + cell * 0.5); ctx.stroke();
    shapeGlyph(ctx, f.id, cx, py + cell * 0.2, 4.2 * s, '#e6ddff');
  } else if (f.type === 'switch') {
    const on = run.switches[f.id];
    rr(ctx, px + cell * 0.16, py + cell * 0.16, cell * 0.68, cell * 0.68, 6);
    ctx.fillStyle = on ? '#6a55c4' : '#2e2752';
    ctx.fill();
    ctx.strokeStyle = on ? '#d9ceff' : '#7a6fc0';
    ctx.lineWidth = 2.2;
    ctx.stroke();
    if (on) {
      const halo = ctx.createRadialGradient(cx, cy, 1, cx, cy, 15 * s);
      halo.addColorStop(0, 'rgba(160,140,255,0.5)');
      halo.addColorStop(1, 'rgba(160,140,255,0)');
      ctx.fillStyle = halo;
      ctx.beginPath(); ctx.arc(cx, cy, 15 * s, 0, Math.PI * 2); ctx.fill();
    }
    // Lever gem.
    ctx.fillStyle = on ? '#e6ddff' : '#8a7fd0';
    ctx.beginPath();
    ctx.moveTo(cx, cy - 8 * s);
    ctx.lineTo(cx + 5.6 * s, cy);
    ctx.lineTo(cx, cy + 8 * s);
    ctx.lineTo(cx - 5.6 * s, cy);
    ctx.closePath();
    ctx.fill();
    shapeGlyph(ctx, f.id, cx, cy, 3.2 * s, on ? '#6a55c4' : '#ffffff');
    text(ctx, on ? 'ON' : 'OFF', cx, py + cell - 5 * s, Math.max(9, 9.5 * s), '#ffffff', 'center', '900');
  } else if (f.type === 'portal') {
    const colors = ['#4dd8ff', '#ff6ec7'];
    const col = colors[f.pair % 2];
    const disc = ctx.createRadialGradient(cx, cy, 1, cx, cy, 13 * s);
    disc.addColorStop(0, '#ffffff');
    disc.addColorStop(0.35, col);
    disc.addColorStop(1, col + '00');
    ctx.fillStyle = disc;
    ctx.beginPath(); ctx.arc(cx, cy, 13 * s, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = col;
    for (let ring = 0; ring < 3; ring++) {
      ctx.lineWidth = 2.8 * s;
      ctx.beginPath();
      ctx.arc(cx, cy, (12.4 - ring * 3.6) * s, time * 2.6 + ring * 1.3,
        time * 2.6 + ring * 1.3 + Math.PI * 1.5);
      ctx.stroke();
    }
    for (let i = 0; i < 3; i++) {
      const a = time * 3.2 + i * 2.1;
      ctx.fillStyle = '#ffffff';
      ctx.beginPath();
      ctx.arc(cx + Math.cos(a) * 11 * s, cy + Math.sin(a) * 11 * s, 1.9 * s, 0, Math.PI * 2);
      ctx.fill();
    }
    // Pair shape: matching portals share a glyph, not just a color.
    shapeGlyph(ctx, f.pair, cx, cy, 4.4 * s, '#ffffff');
  } else if (f.type === 'current') {
    // Flowing chevrons in the push direction over a water tint.
    ctx.fillStyle = 'rgba(60,160,230,0.30)';
    ctx.fillRect(px + 1, py + 1, cell - 2, cell - 2);
    const d = DIRS[f.dir];
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(Math.atan2(d.y, d.x));
    ctx.strokeStyle = 'rgba(190,235,255,0.95)';
    ctx.lineWidth = 3.2 * s;
    ctx.lineCap = 'round';
    for (let i = 0; i < 2; i++) {
      const off = ((time * 26 + i * 13) % 26 - 13) * s;
      ctx.globalAlpha = 1 - Math.abs(off) / (15 * s);
      ctx.beginPath();
      ctx.moveTo(off - 4 * s, -7 * s);
      ctx.lineTo(off + 3 * s, 0);
      ctx.lineTo(off - 4 * s, 7 * s);
      ctx.stroke();
    }
    ctx.restore();
  } else if (f.type === 'spike') {
    ctx.fillStyle = '#241318';
    ctx.fillRect(px + 2, py + 2, cell - 4, cell - 4);
    ctx.fillStyle = 'rgba(255,80,60,0.9)';
    ctx.fillRect(px + 3, py + cell - 7, cell - 6, 3.4);
    for (let i = 0; i < 3; i++) {
      const bx = px + cell * (0.16 + i * 0.3);
      const grad = ctx.createLinearGradient(bx, py + cell, bx, py + cell * 0.24);
      grad.addColorStop(0, '#8a94a6');
      grad.addColorStop(1, '#f2f6fc');
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.moveTo(bx, py + cell - 5);
      ctx.lineTo(bx + cell * 0.12, py + cell * 0.24);
      ctx.lineTo(bx + cell * 0.24, py + cell - 5);
      ctx.closePath(); ctx.fill();
    }
  } else if (f.type === 'oneway') {
    const d = DIRS[f.dir];
    rr(ctx, px + 3, py + 3, cell - 6, cell - 6, 5);
    ctx.fillStyle = 'rgba(90,70,20,0.55)';
    ctx.fill();
    ctx.strokeStyle = '#ffe08a';
    ctx.lineWidth = 2;
    ctx.stroke();
    ctx.fillStyle = '#ffe08a';
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(Math.atan2(d.y, d.x));
    const flow = Math.sin(time * 4) * 1.6 * s;
    ctx.translate(flow, 0);
    ctx.beginPath();
    ctx.moveTo(11 * s, 0); ctx.lineTo(-1 * s, -9 * s); ctx.lineTo(-1 * s, -3.4 * s);
    ctx.lineTo(-11 * s, -3.4 * s); ctx.lineTo(-11 * s, 3.4 * s); ctx.lineTo(-1 * s, 3.4 * s);
    ctx.lineTo(-1 * s, 9 * s);
    ctx.closePath(); ctx.fill();
    ctx.restore();
  } else if (f.type === 'ice') {
    const grad = ctx.createLinearGradient(px, py, px + cell, py + cell);
    grad.addColorStop(0, 'rgba(170,230,255,0.75)');
    grad.addColorStop(1, 'rgba(110,190,240,0.55)');
    ctx.fillStyle = grad;
    ctx.fillRect(px + 1, py + 1, cell - 2, cell - 2);
    ctx.strokeStyle = 'rgba(255,255,255,0.85)';
    ctx.lineWidth = 1.7;
    ctx.beginPath();
    ctx.moveTo(px + cell * 0.18, py + cell * 0.78);
    ctx.lineTo(px + cell * 0.52, py + cell * 0.34);
    ctx.lineTo(px + cell * 0.7, py + cell * 0.52);
    ctx.moveTo(px + cell * 0.5, py + cell * 0.84);
    ctx.lineTo(px + cell * 0.82, py + cell * 0.44);
    ctx.stroke();
    ctx.fillStyle = 'rgba(255,255,255,0.5)';
    ctx.beginPath();
    ctx.ellipse(px + cell * 0.32, py + cell * 0.28, cell * 0.16, cell * 0.07, -0.6, 0, Math.PI * 2);
    ctx.fill();
  } else if (f.type === 'crumble') {
    const c = run.crumble.get(tileKey(tx, ty));
    const stage = c ? c.stage : 0;
    if (stage === 2) {
      // Collapsed pit with rubble; regrowth progress ring.
      ctx.fillStyle = '#0a0605';
      ctx.fillRect(px + 1, py + 1, cell - 2, cell - 2);
      ctx.fillStyle = '#4a3423';
      for (let i = 0; i < 4; i++) {
        const rx = px + cell * (0.2 + tileHash(tx, ty, i + 40) * 0.6);
        const ry = py + cell * (0.55 + tileHash(tx, ty, i + 50) * 0.3);
        ctx.beginPath();
        ctx.arc(rx, ry, cell * 0.09, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.strokeStyle = 'rgba(255,154,62,0.8)';
      ctx.lineWidth = 2.4;
      ctx.beginPath();
      ctx.arc(cx, cy, cell * 0.3, -Math.PI / 2,
        -Math.PI / 2 + (1 - Math.max(0, c.timer) / 6) * Math.PI * 2);
      ctx.stroke();
    } else {
      ctx.fillStyle = stage === 1 ? '#8a6a4a' : '#7a5c3e';
      ctx.fillRect(px + 1, py + 1, cell - 2, cell - 2);
      ctx.strokeStyle = stage === 1 ? '#2a1a0c' : 'rgba(42,26,12,0.75)';
      ctx.lineWidth = stage === 1 ? 2.4 : 1.7;
      ctx.beginPath();
      ctx.moveTo(px + cell * 0.15, py + cell * 0.3);
      ctx.lineTo(px + cell * 0.45, py + cell * 0.52);
      ctx.lineTo(px + cell * 0.38, py + cell * 0.85);
      ctx.moveTo(px + cell * 0.45, py + cell * 0.52);
      ctx.lineTo(px + cell * 0.82, py + cell * 0.4);
      if (stage === 1) {
        ctx.moveTo(px + cell * 0.45, py + cell * 0.52);
        ctx.lineTo(px + cell * 0.7, py + cell * 0.88);
        ctx.moveTo(px + cell * 0.2, py + cell * 0.75);
        ctx.lineTo(px + cell * 0.45, py + cell * 0.52);
      }
      ctx.stroke();
      if (stage === 1) {
        ctx.fillStyle = '#ffb347';
        ctx.beginPath();
        ctx.moveTo(cx, py + cell * 0.1);
        ctx.lineTo(cx + 7 * s, py + cell * 0.32);
        ctx.lineTo(cx - 7 * s, py + cell * 0.32);
        ctx.closePath(); ctx.fill();
        text(ctx, '!', cx, py + cell * 0.25, 10 * s, '#2a1a05', 'center', '900');
      }
    }
  } else if (f.type === 'brazier') {
    const lit = run.braziersOn.has(tileKey(tx, ty));
    // Stone pedestal and bowl.
    ctx.fillStyle = '#4c4438';
    ctx.fillRect(cx - 3.4 * s, cy + 2 * s, 6.8 * s, 10 * s);
    ctx.fillStyle = '#6a5f4c';
    ctx.beginPath();
    ctx.moveTo(cx - 11 * s, cy - 2 * s);
    ctx.lineTo(cx + 11 * s, cy - 2 * s);
    ctx.lineTo(cx + 6 * s, cy + 4 * s);
    ctx.lineTo(cx - 6 * s, cy + 4 * s);
    ctx.closePath();
    ctx.fill();
    if (lit) {
      const flicker = 1 + Math.sin(time * 9 + px) * 0.14;
      const halo = ctx.createRadialGradient(cx, cy - 6 * s, 1, cx, cy - 6 * s, 20 * s);
      halo.addColorStop(0, 'rgba(255,160,60,0.6)');
      halo.addColorStop(1, 'rgba(255,160,60,0)');
      ctx.fillStyle = halo;
      ctx.beginPath(); ctx.arc(cx, cy - 6 * s, 20 * s, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = '#ff8a2a';
      ctx.beginPath();
      ctx.moveTo(cx, cy - 17 * s * flicker);
      ctx.quadraticCurveTo(cx + 7.6 * s, cy - 7 * s, cx + 5.6 * s, cy - 2 * s);
      ctx.quadraticCurveTo(cx, cy + 1.6 * s, cx - 5.6 * s, cy - 2 * s);
      ctx.quadraticCurveTo(cx - 7.6 * s, cy - 7 * s, cx, cy - 17 * s * flicker);
      ctx.fill();
      ctx.fillStyle = '#ffe9a8';
      ctx.beginPath();
      ctx.ellipse(cx, cy - 4.6 * s, 3 * s, 5 * s, 0, 0, Math.PI * 2);
      ctx.fill();
    } else {
      ctx.fillStyle = '#2c2620';
      ctx.beginPath();
      ctx.ellipse(cx, cy - 2.6 * s, 8.6 * s, 3.2 * s, 0, 0, Math.PI * 2);
      ctx.fill();
      if (REDUCED_MOTION || Math.sin(time * 2.4 + px * 0.1) > 0.55) {
        starPath(ctx, cx, cy - 11 * s, 6.5 * s, 2.6 * s, 4);
        ctx.fillStyle = '#ffb347';
        ctx.fill();
      }
    }
  } else if (f.type === 'chest') {
    const bob = Math.sin(time * 2.6 + px * 0.07) * 1.4 * s;
    const halo = ctx.createRadialGradient(cx, cy + bob, 1, cx, cy + bob, 16 * s);
    halo.addColorStop(0, 'rgba(255,224,138,0.5)');
    halo.addColorStop(1, 'rgba(255,224,138,0)');
    ctx.fillStyle = halo;
    ctx.beginPath(); ctx.arc(cx, cy + bob, 16 * s, 0, Math.PI * 2); ctx.fill();
    // Chest body, domed lid, gold bands and lock.
    ctx.fillStyle = '#7a4a22';
    rr(ctx, cx - 11 * s, cy - 2 * s + bob, 22 * s, 12 * s, 2.4 * s);
    ctx.fill();
    ctx.fillStyle = '#96602e';
    ctx.beginPath();
    ctx.moveTo(cx - 11 * s, cy - 2 * s + bob);
    ctx.quadraticCurveTo(cx, cy - 14 * s + bob, cx + 11 * s, cy - 2 * s + bob);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = '#ffd23e';
    ctx.fillRect(cx - 11 * s, cy - 3.4 * s + bob, 22 * s, 2.8 * s);
    ctx.fillRect(cx - 2 * s, cy - 10 * s + bob, 4 * s, 20 * s);
    rr(ctx, cx - 3.6 * s, cy - 3 * s + bob, 7.2 * s, 8.4 * s, 1.8 * s);
    ctx.fillStyle = '#ffe08a';
    ctx.fill();
    ctx.fillStyle = '#7a4a22';
    ctx.beginPath(); ctx.arc(cx, cy + 0.4 * s + bob, 1.9 * s, 0, Math.PI * 2); ctx.fill();
    ctx.fillRect(cx - 0.9 * s, cy + 0.8 * s + bob, 1.8 * s, 3.4 * s);
  } else if (f.type === 'movingWall') {
    const wall = run.level.movingWalls.find((w) => w.x === tx && w.y === ty) || null;
    const open = wall ? movingWallOpen(wall, run.time) : true;
    const closing = wall ? movingWallClosingSoon(wall, run.time) : false;
    if (open) {
      ctx.strokeStyle = closing && Math.floor(time * 6) % 2 ? '#ff6b5e' : '#a08cff';
      ctx.setLineDash([5, 4]);
      ctx.lineWidth = 2.6;
      rr(ctx, px + 3, py + 3, cell - 6, cell - 6, 4);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.strokeStyle = closing ? '#ff8a7a' : '#c9b8ff';
      ctx.lineWidth = 2.6 * s;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(cx, cy - 9 * s); ctx.lineTo(cx, cy + 9 * s);
      ctx.moveTo(cx - 5 * s, cy - 4 * s); ctx.lineTo(cx, cy - 10 * s); ctx.lineTo(cx + 5 * s, cy - 4 * s);
      ctx.moveTo(cx - 5 * s, cy + 4 * s); ctx.lineTo(cx, cy + 10 * s); ctx.lineTo(cx + 5 * s, cy + 4 * s);
      ctx.stroke();
    } else {
      const grad = ctx.createLinearGradient(px, py, px, py + cell);
      grad.addColorStop(0, '#8a6fd6');
      grad.addColorStop(1, '#4b3a75');
      rr(ctx, px + 1, py + 1, cell - 2, cell - 2, 4);
      ctx.fillStyle = grad;
      ctx.fill();
      ctx.strokeStyle = '#c9b8ff';
      ctx.lineWidth = 2.4;
      ctx.stroke();
      ctx.strokeStyle = 'rgba(230,221,255,0.75)';
      ctx.lineWidth = 1.8;
      ctx.beginPath();
      ctx.moveTo(px + cell * 0.28, py + cell * 0.3);
      ctx.lineTo(px + cell * 0.72, py + cell * 0.7);
      ctx.moveTo(px + cell * 0.72, py + cell * 0.3);
      ctx.lineTo(px + cell * 0.28, py + cell * 0.7);
      ctx.stroke();
    }
  }
  ctx.restore();
}

// The lantern-bearer: hooded cloak, face, held lantern with real glow.
function drawPlayer(ctx, run, pxp, pyp, cell, time) {
  const s = cell / 30;
  const moving = Math.hypot(run.player.x - run.drawPos.x, run.player.y - run.drawPos.y) > 0.04;
  const bob = moving ? Math.abs(Math.sin(time * 13)) * 2.4 * s : Math.sin(time * 2.6) * 1.1 * s;
  const fd = DIRS[run.facing];
  ctx.save();
  // Shadow.
  ctx.fillStyle = 'rgba(0,0,0,0.4)';
  ctx.beginPath();
  ctx.ellipse(pxp, pyp + cell * 0.4, cell * 0.3, cell * 0.11, 0, 0, Math.PI * 2);
  ctx.fill();
  const blink = run.time < run.invulnUntil && Math.floor(time * 10) % 2 === 0;
  if (blink) ctx.globalAlpha = 0.45;
  const top = pyp - cell * 0.52 - bob;
  // Cloak body.
  const cloak = ctx.createLinearGradient(pxp, top, pxp, pyp + cell * 0.42);
  cloak.addColorStop(0, '#2e8a8f');
  cloak.addColorStop(1, '#17555e');
  ctx.fillStyle = cloak;
  ctx.beginPath();
  ctx.moveTo(pxp, top);
  ctx.quadraticCurveTo(pxp + cell * 0.34, top + cell * 0.3, pxp + cell * 0.36, pyp + cell * 0.4);
  ctx.quadraticCurveTo(pxp, pyp + cell * 0.3, pxp - cell * 0.36, pyp + cell * 0.4);
  ctx.quadraticCurveTo(pxp - cell * 0.34, top + cell * 0.3, pxp, top);
  ctx.fill();
  ctx.strokeStyle = '#ffd76e';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(pxp - cell * 0.36, pyp + cell * 0.4);
  ctx.quadraticCurveTo(pxp, pyp + cell * 0.3, pxp + cell * 0.36, pyp + cell * 0.4);
  ctx.stroke();
  // Scarf, belt and boots.
  ctx.fillStyle = '#ffb347';
  ctx.beginPath();
  ctx.ellipse(pxp, top + cell * 0.48, cell * 0.24, cell * 0.09, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillRect(pxp + cell * 0.12, top + cell * 0.5, cell * 0.13, cell * 0.24);
  ctx.fillStyle = '#5a3a16';
  ctx.fillRect(pxp - cell * 0.27, pyp + cell * 0.12, cell * 0.54, cell * 0.09);
  ctx.fillStyle = '#ffd76e';
  ctx.fillRect(pxp - cell * 0.06, pyp + cell * 0.12, cell * 0.12, cell * 0.09);
  ctx.fillStyle = '#2a1a05';
  ctx.beginPath(); ctx.ellipse(pxp - cell * 0.16, pyp + cell * 0.44, cell * 0.13, cell * 0.06, 0, 0, Math.PI * 2); ctx.fill();
  ctx.beginPath(); ctx.ellipse(pxp + cell * 0.16, pyp + cell * 0.44, cell * 0.13, cell * 0.06, 0, 0, Math.PI * 2); ctx.fill();
  // Hood + face.
  ctx.fillStyle = '#1d6a72';
  ctx.beginPath();
  ctx.arc(pxp, top + cell * 0.2, cell * 0.27, Math.PI, 0);
  ctx.quadraticCurveTo(pxp + cell * 0.27, top + cell * 0.42, pxp, top + cell * 0.46);
  ctx.quadraticCurveTo(pxp - cell * 0.27, top + cell * 0.42, pxp - cell * 0.27, top + cell * 0.2);
  ctx.fill();
  ctx.fillStyle = '#ffd9b0';
  ctx.beginPath();
  ctx.arc(pxp + fd.x * 2.4 * s, top + cell * 0.26 + fd.y * 1.6 * s, cell * 0.185, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#2a1a05';
  ctx.beginPath(); ctx.arc(pxp - cell * 0.07 + fd.x * 3.4 * s, top + cell * 0.24 + fd.y * 2 * s, cell * 0.032, 0, Math.PI * 2); ctx.fill();
  ctx.beginPath(); ctx.arc(pxp + cell * 0.07 + fd.x * 3.4 * s, top + cell * 0.24 + fd.y * 2 * s, cell * 0.032, 0, Math.PI * 2); ctx.fill();
  ctx.strokeStyle = '#2a1a05';
  ctx.lineWidth = 1.6 * s;
  ctx.beginPath();
  ctx.arc(pxp + fd.x * 3.4 * s, top + cell * 0.31 + fd.y * 2 * s, cell * 0.06, 0.15 * Math.PI, 0.85 * Math.PI);
  ctx.stroke();
  // Held lantern, swinging slightly.
  const swing = Math.sin(time * (moving ? 9 : 2.6)) * 0.16;
  const lx = pxp + cell * 0.42 + Math.sin(swing) * 6 * s;
  const ly = pyp + cell * 0.08 - bob + Math.cos(swing) * 2 * s;
  ctx.strokeStyle = '#8a5a12';
  ctx.lineWidth = 2.2 * s;
  ctx.beginPath();
  ctx.moveTo(pxp + cell * 0.24, pyp - cell * 0.08 - bob);
  ctx.lineTo(lx, ly - 8 * s);
  ctx.stroke();
  const lglow = ctx.createRadialGradient(lx, ly, 1, lx, ly, 17 * s);
  lglow.addColorStop(0, 'rgba(255,196,92,0.75)');
  lglow.addColorStop(1, 'rgba(255,196,92,0)');
  ctx.fillStyle = lglow;
  ctx.beginPath(); ctx.arc(lx, ly, 17 * s, 0, Math.PI * 2); ctx.fill();
  rr(ctx, lx - 5.4 * s, ly - 7.4 * s, 10.8 * s, 14.8 * s, 2.6 * s);
  ctx.fillStyle = '#3a2a12';
  ctx.fill();
  ctx.strokeStyle = '#ffb347';
  ctx.lineWidth = 1.8 * s;
  ctx.stroke();
  ctx.fillStyle = '#ffd76e';
  ctx.beginPath();
  ctx.ellipse(lx, ly + 0.6 * s, 3.2 * s, 4.8 * s, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

function drawSentry(ctx, s, sx, sy, cell, time) {
  const sc = cell / 30;
  const hover = Math.sin(time * 3.2 + s.phase * 9) * 2 * sc;
  ctx.save();
  ctx.fillStyle = 'rgba(0,0,0,0.4)';
  ctx.beginPath();
  ctx.ellipse(sx, sy + cell * 0.38, cell * 0.26, cell * 0.09, 0, 0, Math.PI * 2);
  ctx.fill();
  // Patrol sweep glow in facing direction (catch is by contact).
  const axisX = Math.sign(s.b.x - s.a.x) * s.dirSign;
  const axisY = Math.sign(s.b.y - s.a.y) * s.dirSign;
  if (axisX || axisY) {
    const ang = Math.atan2(axisY, axisX);
    const cone = ctx.createRadialGradient(sx, sy + hover, 2, sx, sy + hover, cell * 1.7);
    cone.addColorStop(0, 'rgba(255,77,94,0.20)');
    cone.addColorStop(1, 'rgba(255,77,94,0)');
    ctx.fillStyle = cone;
    ctx.beginPath();
    ctx.moveTo(sx, sy + hover);
    ctx.arc(sx, sy + hover, cell * 1.7, ang - 0.42, ang + 0.42);
    ctx.closePath();
    ctx.fill();
  }
  // Tattered wraith cloak.
  const grad = ctx.createLinearGradient(sx, sy - cell * 0.5, sx, sy + cell * 0.42);
  grad.addColorStop(0, '#3d1420');
  grad.addColorStop(1, '#160a10');
  ctx.fillStyle = grad;
  ctx.beginPath();
  ctx.moveTo(sx, sy - cell * 0.52 + hover);
  ctx.quadraticCurveTo(sx + cell * 0.34, sy - cell * 0.2 + hover, sx + cell * 0.3, sy + cell * 0.3 + hover);
  for (let i = 0; i < 4; i++) {
    const fx = sx + cell * (0.3 - i * 0.2);
    ctx.lineTo(fx - cell * 0.1, sy + cell * (0.42 + (i % 2) * 0.08) + hover);
    ctx.lineTo(fx - cell * 0.2, sy + cell * 0.3 + hover);
  }
  ctx.quadraticCurveTo(sx - cell * 0.34, sy - cell * 0.2 + hover, sx, sy - cell * 0.52 + hover);
  ctx.fill();
  ctx.strokeStyle = 'rgba(255,77,94,0.65)';
  ctx.lineWidth = 2;
  ctx.stroke();
  // Glowing eyes.
  const lookX = axisX * 3 * sc;
  ctx.fillStyle = '#ff4d5e';
  ctx.shadowColor = '#ff4d5e';
  ctx.shadowBlur = 8;
  ctx.beginPath(); ctx.arc(sx - cell * 0.12 + lookX, sy - cell * 0.18 + hover, cell * 0.055, 0, Math.PI * 2); ctx.fill();
  ctx.beginPath(); ctx.arc(sx + cell * 0.12 + lookX, sy - cell * 0.18 + hover, cell * 0.055, 0, Math.PI * 2); ctx.fill();
  ctx.shadowBlur = 0;
  labelPill(ctx, s.alert > 0.25 ? '! SENTRY' : 'SENTRY',
    sx, sy - cell * 0.72 + hover, 11, '#ffb3ba', 'rgba(42,8,16,0.88)');
  ctx.restore();
}

function drawWarden(ctx, run, wx, wy, cell, time) {
  const sc = cell / 30;
  const hover = Math.sin(time * 2.4) * 2.6 * sc;
  ctx.save();
  // Aura ring.
  ctx.strokeStyle = `rgba(255,110,199,${0.35 + Math.sin(time * 5) * 0.15})`;
  ctx.lineWidth = 2.6;
  ctx.beginPath();
  ctx.arc(wx, wy + hover, cell * 0.62, 0, Math.PI * 2);
  ctx.stroke();
  ctx.fillStyle = 'rgba(0,0,0,0.45)';
  ctx.beginPath();
  ctx.ellipse(wx, wy + cell * 0.44, cell * 0.34, cell * 0.11, 0, 0, Math.PI * 2);
  ctx.fill();
  const grad = ctx.createLinearGradient(wx, wy - cell * 0.72, wx, wy + cell * 0.46);
  grad.addColorStop(0, '#2c1547');
  grad.addColorStop(1, '#0d0618');
  ctx.fillStyle = grad;
  ctx.beginPath();
  ctx.moveTo(wx, wy - cell * 0.72 + hover);
  ctx.quadraticCurveTo(wx + cell * 0.46, wy - cell * 0.3 + hover, wx + cell * 0.4, wy + cell * 0.36 + hover);
  for (let i = 0; i < 5; i++) {
    const fx = wx + cell * (0.4 - i * 0.2);
    ctx.lineTo(fx - cell * 0.1, wy + cell * (0.5 + (i % 2) * 0.1) + hover);
    ctx.lineTo(fx - cell * 0.2, wy + cell * 0.36 + hover);
  }
  ctx.quadraticCurveTo(wx - cell * 0.46, wy - cell * 0.3 + hover, wx, wy - cell * 0.72 + hover);
  ctx.fill();
  ctx.strokeStyle = '#ff6ec7';
  ctx.lineWidth = 2.4;
  ctx.stroke();
  // Crown spikes.
  ctx.fillStyle = '#ff6ec7';
  for (let i = -1; i <= 1; i++) {
    ctx.beginPath();
    ctx.moveTo(wx + i * cell * 0.2 - cell * 0.07, wy - cell * 0.62 + hover);
    ctx.lineTo(wx + i * cell * 0.2, wy - cell * (0.86 + (i === 0 ? 0.1 : 0)) + hover);
    ctx.lineTo(wx + i * cell * 0.2 + cell * 0.07, wy - cell * 0.62 + hover);
    ctx.closePath();
    ctx.fill();
  }
  // Magenta eyes.
  ctx.fillStyle = '#ff6ec7';
  ctx.shadowColor = '#ff6ec7';
  ctx.shadowBlur = 10;
  ctx.beginPath(); ctx.arc(wx - cell * 0.15, wy - cell * 0.34 + hover, cell * 0.07, 0, Math.PI * 2); ctx.fill();
  ctx.beginPath(); ctx.arc(wx + cell * 0.15, wy - cell * 0.34 + hover, cell * 0.07, 0, Math.PI * 2); ctx.fill();
  ctx.shadowBlur = 0;
  labelPill(ctx, 'WARDEN', wx, wy - cell * 1.08 + hover, 12, '#ffc2e8', 'rgba(36,6,28,0.9)');
  ctx.restore();
}

export function drawPlay(ctx, view) {
  const run = view.run;
  const level = run.level;
  const pal = run.palette;
  backdrop(ctx, pal, run.spec.world, view.clock);
  view.buttons = [];
  const layout = mazeLayout(level);
  run.layout = layout;
  const { cell, ox, oy } = layout;
  const time = view.clock;

  // Top HUD bar — segmented stat panels, timed and counted, always on
  // screen and legible at thumbnail size.
  panel(ctx, 16, 12, 1248, 64, 14, 'rgba(10,16,28,0.95)', '#3d4f73', 2);
  const timeLeft = run.timeLimit ? run.timeLimit - run.time : null;
  const timeColor = timeLeft !== null && timeLeft < 15 ? '#ff6b5e' : '#ffffff';
  const hudSegment = (x, w, icon, label, value, color) => {
    panel(ctx, x, 20, w, 48, 10, 'rgba(255,255,255,0.045)', 'rgba(120,150,205,0.28)', 1.2);
    drawIcon(ctx, icon, x + 27, 44, 15, color, '#0d1420');
    text(ctx, label, x + 52, 35, 12.5, '#8fa2c4', 'left', '900');
    text(ctx, value, x + 52, 56, 22, color, 'left', '900');
  };
  hudSegment(28, 252, 'clock', run.timeLimit ? 'TIME LEFT / LIMIT' : 'TIME',
    run.timeLimit
      ? `${formatTime(Math.max(0, timeLeft))} / ${formatTime(run.timeLimit)}`
      : formatTime(run.time), timeColor);
  hudSegment(292, 176, 'steps', 'MOVES', String(run.moves), '#eaf0ff');
  hudSegment(480, 226, 'star', run.combo > 1 ? `SCORE · COMBO ×${run.combo}` : 'SCORE',
    String(run.score), '#ffd76e');
  if (run.combo > 1) {
    const frac = Math.min(1, Math.max(0, (run.comboUntil - run.time) / 4));
    rr(ctx, 596, 63, 86, 4, 2);
    ctx.fillStyle = 'rgba(255,255,255,0.16)';
    ctx.fill();
    if (frac > 0) {
      rr(ctx, 596, 63, 86 * frac, 4, 2);
      ctx.fillStyle = '#ff9a3e';
      ctx.fill();
    }
  }
  // Flames as drawn flame icons, empty slots dimmed.
  panel(ctx, 718, 20, 154, 48, 10, 'rgba(255,255,255,0.045)', 'rgba(120,150,205,0.28)', 1.2);
  text(ctx, 'FLAMES', 734, 35, 12.5, '#8fa2c4', 'left', '900');
  if (run.zen) {
    text(ctx, 'ZEN ∞', 734, 56, 22, '#ffb347', 'left', '900');
  } else {
    for (let i = 0; i < run.maxFlames; i++) {
      ctx.save();
      if (i >= run.flames) ctx.globalAlpha = 0.22;
      drawIcon(ctx, 'flame', 752 + i * 38, 54, 15, '#ff8a2a', '#ffe9a8');
      ctx.restore();
    }
  }
  hudSegment(884, 196, 'ember', 'EMBERS', `${run.embersGot} / ${level.emberTotal}`, '#ffb347');
  hudSegment(1092, 160, 'map', 'MAP FILLED', `${run.exploredPercent()}%`, '#9fe8ff');

  // Maze frame.
  rr(ctx, ox - 8, oy - 8, layout.w + 16, layout.h + 16, 14);
  ctx.fillStyle = 'rgba(6,10,16,0.92)';
  ctx.fill();
  ctx.strokeStyle = pal.wallTop;
  ctx.lineWidth = 3;
  ctx.stroke();
  ctx.save();
  rr(ctx, ox, oy, layout.w, layout.h, 8);
  ctx.clip();

  const radius = run.lanternRadius();
  for (let y = 0; y < level.h; y++) {
    for (let x = 0; x < level.w; x++) {
      const px = ox + x * cell, py = oy + y * cell;
      const explored = run.explored.has(tileKey(x, y));
      const distP = Math.hypot(x - run.drawPos.x, y - run.drawPos.y);
      const lit = distP <= radius;
      if (!explored && !lit) {
        drawFogTile(ctx, pal, px, py, cell, x, y, time, WORLDS[run.spec.world]);
        continue;
      }
      if (level.grid[y][x] === 1) {
        const southFloor = y + 1 < level.h && level.grid[y + 1][x] === 0;
        const eastFloor = x + 1 < level.w && level.grid[y][x + 1] === 0;
        drawWallTile(ctx, pal, px, py, cell, x, y, southFloor, eastFloor, WORLDS[run.spec.world]);
      } else {
        drawFloorTile(ctx, run, pal, px, py, cell, x, y, WORLDS[run.spec.world]);
        const f = featureAt(level, x, y);
        const alreadyTaken = f && ((f.type === 'ember' && run.embersTaken.has(tileKey(x, y)))
          || (f.type === 'key' && run.collected.has(f.id))
          || (f.type === 'chest' && run.chestsTaken.has(tileKey(x, y))));
        if (f && !alreadyTaken) {
          drawFeature(ctx, run, f, px, py, cell, time, x, y);
        }
      }
      // Remembered corridors stay readable under a cool shade; the lantern
      // pool is warm and bright. Fog identity without a black void.
      const shade = lit ? Math.max(0, (distP / radius - 0.62)) * 0.42 : 0.17;
      if (shade > 0.01) {
        ctx.fillStyle = lit ? `rgba(4,6,14,${shade.toFixed(3)})` : `rgba(16,26,54,${shade.toFixed(3)})`;
        ctx.fillRect(px, py, cell, cell);
      }
    }
  }

  // Start flag.
  const stx = ox + level.start.x * cell + cell / 2;
  const sty = oy + level.start.y * cell + cell / 2;
  ctx.strokeStyle = '#ffd76e';
  ctx.lineWidth = 2.4;
  ctx.beginPath();
  ctx.moveTo(stx - cell * 0.18, sty + cell * 0.34);
  ctx.lineTo(stx - cell * 0.18, sty - cell * 0.4);
  ctx.stroke();
  ctx.fillStyle = '#ffd76e';
  ctx.beginPath();
  ctx.moveTo(stx - cell * 0.18, sty - cell * 0.4);
  ctx.lineTo(stx + cell * 0.3, sty - cell * 0.28);
  ctx.lineTo(stx - cell * 0.18, sty - cell * 0.14);
  ctx.closePath();
  ctx.fill();
  labelPill(ctx, 'START', stx, sty + cell * 0.58, 10.5, '#ffe1a8', 'rgba(42,26,5,0.86)');

  // Exit archway — its beacon pierces the fog, always marked.
  const ex = ox + level.exit.x * cell + cell / 2;
  const ey = oy + level.exit.y * cell + cell / 2;
  const exitPulse = pulse(time, 4, 0.1);
  const beam = ctx.createRadialGradient(ex, ey, 2, ex, ey, cell * 2.1 * exitPulse);
  beam.addColorStop(0, 'rgba(125,255,154,0.5)');
  beam.addColorStop(1, 'rgba(125,255,154,0)');
  ctx.fillStyle = beam;
  ctx.beginPath(); ctx.arc(ex, ey, cell * 2.1 * exitPulse, 0, Math.PI * 2); ctx.fill();
  // Light spill column.
  const spill = ctx.createLinearGradient(ex, ey - cell * 2.4, ex, ey);
  spill.addColorStop(0, 'rgba(125,255,154,0)');
  spill.addColorStop(1, 'rgba(125,255,154,0.20)');
  ctx.fillStyle = spill;
  ctx.fillRect(ex - cell * 0.4, ey - cell * 2.4, cell * 0.8, cell * 2.4);
  // Stone arch with glowing portal inside.
  ctx.fillStyle = '#2c4a38';
  ctx.beginPath();
  ctx.moveTo(ex - cell * 0.46, ey + cell * 0.5);
  ctx.lineTo(ex - cell * 0.46, ey - cell * 0.18);
  ctx.quadraticCurveTo(ex, ey - cell * 0.78, ex + cell * 0.46, ey - cell * 0.18);
  ctx.lineTo(ex + cell * 0.46, ey + cell * 0.5);
  ctx.closePath();
  ctx.fill();
  ctx.strokeStyle = '#7dff9a';
  ctx.lineWidth = 2.6;
  ctx.stroke();
  const portalGrad = ctx.createRadialGradient(ex, ey, 1, ex, ey, cell * 0.44);
  portalGrad.addColorStop(0, '#eafff0');
  portalGrad.addColorStop(0.45, '#4dd97a');
  portalGrad.addColorStop(1, '#14532a');
  ctx.fillStyle = portalGrad;
  ctx.beginPath();
  ctx.moveTo(ex - cell * 0.32, ey + cell * 0.5);
  ctx.lineTo(ex - cell * 0.32, ey - cell * 0.14);
  ctx.quadraticCurveTo(ex, ey - cell * 0.6, ex + cell * 0.32, ey - cell * 0.14);
  ctx.lineTo(ex + cell * 0.32, ey + cell * 0.5);
  ctx.closePath();
  ctx.fill();
  // Rising sparkles.
  for (let i = 0; i < 5; i++) {
    const rise = ((time * 0.5 + i * 0.23) % 1);
    ctx.globalAlpha = 1 - rise;
    ctx.fillStyle = '#b6ffc9';
    ctx.beginPath();
    ctx.arc(ex + Math.sin(i * 7.3 + time * 2) * cell * 0.3,
      ey + cell * 0.4 - rise * cell * 1.5, 2.2, 0, Math.PI * 2);
    ctx.fill();
    ctx.globalAlpha = 1;
  }
  const labelY = ey - cell * 1.15 < oy + 18 ? ey + cell * 1.2 : ey - cell * 1.15;
  labelPill(ctx, 'EXIT →', ex, labelY, 21, '#7dff9a', 'rgba(13,61,30,0.94)');

  // Ghost (time trial).
  const ghost = run.ghostPosAt(run.time);
  if (ghost) {
    const gx = ox + ghost.x * cell + cell / 2;
    const gy = oy + ghost.y * cell + cell / 2;
    ctx.save();
    ctx.globalAlpha = 0.6;
    ctx.fillStyle = '#cfe8ff';
    ctx.beginPath();
    ctx.arc(gx, gy - cell * 0.1, cell * 0.3, Math.PI, 0);
    ctx.lineTo(gx + cell * 0.3, gy + cell * 0.34);
    for (let i = 0; i < 3; i++) {
      ctx.lineTo(gx + cell * (0.2 - i * 0.2), gy + cell * 0.22);
      ctx.lineTo(gx + cell * (0.1 - i * 0.2), gy + cell * 0.34);
    }
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = '#1a2a44';
    ctx.beginPath(); ctx.arc(gx - cell * 0.11, gy - cell * 0.12, cell * 0.05, 0, Math.PI * 2); ctx.fill();
    ctx.beginPath(); ctx.arc(gx + cell * 0.11, gy - cell * 0.12, cell * 0.05, 0, Math.PI * 2); ctx.fill();
    ctx.restore();
  }

  // Sentries — only where the map has been explored.
  for (const s of run.sentries) {
    const tile = { x: Math.round(s.pos.x), y: Math.round(s.pos.y) };
    if (!run.explored.has(tileKey(tile.x, tile.y))) continue;
    drawSentry(ctx, s, ox + s.pos.x * cell + cell / 2, oy + s.pos.y * cell + cell / 2, cell, time);
  }

  // The Warden — visible on explored ground; an edge arrow betrays its
  // direction through the fog so the hunt is always readable.
  if (run.warden && run.warden.state === 'hunting') {
    const w = run.warden;
    const wTile = { x: Math.round(w.pos.x), y: Math.round(w.pos.y) };
    const wx = ox + w.drawPos.x * cell + cell / 2;
    const wy = oy + w.drawPos.y * cell + cell / 2;
    if (run.explored.has(tileKey(wTile.x, wTile.y))) {
      drawWarden(ctx, run, wx, wy, cell, time);
    } else {
      const pxp0 = ox + run.drawPos.x * cell + cell / 2;
      const pyp0 = oy + run.drawPos.y * cell + cell / 2;
      const ang = Math.atan2(wy - pyp0, wx - pxp0);
      const ax = pxp0 + Math.cos(ang) * cell * 2.6;
      const ay = pyp0 + Math.sin(ang) * cell * 2.6;
      ctx.save();
      ctx.translate(ax, ay);
      ctx.rotate(ang);
      ctx.fillStyle = `rgba(255,110,199,${0.55 + Math.sin(time * 6) * 0.3})`;
      ctx.beginPath();
      ctx.moveTo(13, 0); ctx.lineTo(-8, -9); ctx.lineTo(-8, 9);
      ctx.closePath();
      ctx.fill();
      ctx.restore();
      drawIcon(ctx, 'eye', ax, ay - 22, 11, '#ff9ad9');
    }
  }

  // Player with lantern light pool.
  const pxp = ox + run.drawPos.x * cell + cell / 2;
  const pyp = oy + run.drawPos.y * cell + cell / 2;
  const glow = ctx.createRadialGradient(pxp, pyp, 4, pxp, pyp, cell * radius * 1.02);
  glow.addColorStop(0, 'rgba(255,196,92,0.36)');
  glow.addColorStop(0.6, 'rgba(255,170,70,0.14)');
  glow.addColorStop(1, 'rgba(255,170,70,0)');
  ctx.fillStyle = glow;
  ctx.beginPath(); ctx.arc(pxp, pyp, cell * radius * 1.02, 0, Math.PI * 2); ctx.fill();
  drawPlayer(ctx, run, pxp, pyp, cell, time);

  // Particles and score popups.
  for (const p of run.particles) {
    ctx.save();
    ctx.globalAlpha = Math.max(0, 1 - p.age / p.life);
    ctx.fillStyle = p.color;
    ctx.beginPath();
    ctx.arc(ox + p.x * cell + cell / 2, oy + p.y * cell + cell / 2, 3.4, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }
  for (const p of run.popups) {
    ctx.save();
    ctx.globalAlpha = Math.max(0, 1 - p.age / 1.4);
    const txp = ox + p.x * cell + cell / 2;
    const typ = oy + p.y * cell - (REDUCED_MOTION ? 0 : p.age * 36);
    labelPill(ctx, p.text, txp, typ, 19, p.color, 'rgba(5,8,14,0.86)');
    ctx.restore();
  }
  ctx.restore(); // unclip maze

  // Warden proximity vignette.
  const wDist = run.wardenDistance();
  if (wDist <= 7) {
    const strength = (1 - wDist / 7)
      * (REDUCED_MOTION ? 0.16 : 0.16 + Math.sin(time * 6) * 0.05);
    const vig = ctx.createRadialGradient(640, 360, 300, 640, 360, 760);
    vig.addColorStop(0, 'rgba(255,40,120,0)');
    vig.addColorStop(1, `rgba(255,40,120,${strength.toFixed(3)})`);
    ctx.fillStyle = vig;
    ctx.fillRect(0, 0, VIEW_W, VIEW_H);
  }

  drawSidePanel(ctx, view);
  if (view.paused) {
    ctx.fillStyle = 'rgba(4,6,12,0.74)';
    ctx.fillRect(0, 0, VIEW_W, VIEW_H);
    drawIcon(ctx, 'pause', 640, 224, 30, '#ffd76e');
    text(ctx, 'PAUSED', 640, 292, 64, '#ffd76e', 'center', '900');
    text(ctx, 'The lantern waits. Sentries, the Warden and the clock are frozen.',
      640, 326, 17, '#b9c6e2', 'center', '600');
    button(ctx, view, 'resume', 490, 352, 300, 58, 'RESUME (P)', { primary: true, icon: 'play' });
    button(ctx, view, 'restart', 490, 426, 300, 58, 'RESTART (R)', { icon: 'restart' });
    button(ctx, view, 'menu', 490, 500, 300, 58, 'QUIT TO MENU', { icon: 'menu' });
  }
}

function drawSidePanel(ctx, view) {
  const run = view.run;
  const level = run.level;
  const x = 932, w = 332;
  const world = WORLDS[run.spec.world];
  ctx.save();
  ctx.shadowColor = 'rgba(0,0,0,0.5)';
  ctx.shadowBlur = 14;
  ctx.shadowOffsetY = 4;
  rr(ctx, x, 88, w, 608, 16);
  const grad = ctx.createLinearGradient(x, 88, x + w, 696);
  grad.addColorStop(0, 'rgba(16,25,44,0.97)');
  grad.addColorStop(1, 'rgba(8,12,22,0.97)');
  ctx.fillStyle = grad;
  ctx.fill();
  ctx.restore();
  rr(ctx, x, 88, w, 608, 16);
  ctx.strokeStyle = '#3d4f73';
  ctx.lineWidth = 2;
  ctx.stroke();
  ctx.save();
  rr(ctx, x, 88, w, 608, 16);
  ctx.clip();
  drawWorldMotif(ctx, world.motif, x + w - 44, 132, 46, world.palette.accent, 0.16);
  ctx.restore();
  const modeLabel = run.mode === 'daily' ? 'DAILY MAZE'
    : run.mode === 'trial' ? 'TIME TRIAL'
    : run.mode === 'endless' ? `ENDLESS DESCENT · DEPTH ${run.depth}`
    : run.mode === 'zen' ? 'ZEN EXPLORER' : 'CAMPAIGN';
  text(ctx, modeLabel, x + 22, 116, 17, '#9fe8ff', 'left', '900');
  text(ctx, run.spec.name, x + 22, 146, 29, '#ffffff', 'left', '900');
  panel(ctx, x + 22, 162, w - 44, 42, 10, 'rgba(13,61,30,0.55)', 'rgba(125,255,154,0.55)', 1.4);
  drawIcon(ctx, 'arrow', x + 44, 183, 13, '#7dff9a');
  text(ctx, 'OBJECTIVE: reach the EXIT', x + 68, 183, 17.5, '#b6ffc9', 'left', '900');
  const best = view.save.best[run.spec.id];
  text(ctx, `Par ${formatTime(level.parTime)} · ${level.parMoves} moves`,
    x + 22, 224, 16, '#b9c6e2', 'left', '700');
  text(ctx, best ? `Best ${formatTime(best.time)}` : 'No best yet',
    x + w - 22, 224, 16, '#b9c6e2', 'right', '700');
  let yy = 248;
  const statusLines = [];
  if (run.ghost) statusLines.push(['ghost', `Racing: ${run.ghost.label}`, '#cfe8ff']);
  const activeMods = MODIFIERS.filter((m) => run.modifiers[m.id]);
  if (activeMods.length) {
    statusLines.push(['star',
      `${activeMods.map((m) => m.name).join(' + ')} · score ×${run.scoreMult.toFixed(2)}`, '#ff9ad9']);
  }
  if (run.warden && run.warden.state === 'hunting') {
    statusLines.push(['warden', `WARDEN ${Math.round(run.wardenDistance())} tiles away!`, '#ff9ad9']);
  } else if (run.warden && run.warden.state === 'banished') {
    statusLines.push(['warden',
      `Warden banished · returns in ${Math.max(0, Math.ceil(run.warden.banishUntil - run.time))}s`, '#c9a6ff']);
  } else if (run.warden && run.warden.state !== 'hunting') {
    statusLines.push(['warden',
      `Warden wakes in ${Math.max(0, Math.ceil(run.warden.wakeAt - run.time))}s — floats over hazards`, '#c9a6ff']);
  }
  for (const [icon, line, color] of statusLines.slice(0, 3)) {
    drawIcon(ctx, icon, x + 34, yy, 11, color, '#0d1420');
    text(ctx, line, x + 54, yy, 16, color, 'left', '800');
    yy += 24;
  }
  yy = Math.max(yy, 272);

  // Map progress bar.
  drawIcon(ctx, 'map', x + 34, yy + 6, 11, '#9fe8ff');
  text(ctx, 'MAP', x + 54, yy + 6, 16, '#9fe8ff', 'left', '900');
  rr(ctx, x + 104, yy - 3, 168, 16, 8);
  ctx.fillStyle = 'rgba(255,255,255,0.12)';
  ctx.fill();
  if (run.exploredPercent() > 0) {
    rr(ctx, x + 104, yy - 3, 168 * run.exploredPercent() / 100, 16, 8);
    ctx.fillStyle = '#4dd8ff';
    ctx.fill();
  }
  text(ctx, `${run.exploredPercent()}%`, x + 282, yy + 6, 16, '#9fe8ff', 'left', '900');
  yy += 36;

  text(ctx, 'FLAMES', x + 22, yy, 16, '#ffb347', 'left', '900');
  if (run.zen) text(ctx, 'ZEN ∞', x + 104, yy, 18, '#ffb347', 'left', '900');
  else {
    for (let i = 0; i < run.maxFlames; i++) {
      ctx.save();
      if (i >= run.flames) ctx.globalAlpha = 0.22;
      drawIcon(ctx, 'flame', x + 112 + i * 34, yy, 13, '#ff8a2a', '#ffe9a8');
      ctx.restore();
    }
  }
  text(ctx, 'KEYS', x + 228, yy, 16, '#ffd23e', 'left', '900');
  const held = run.keysHeld();
  if (!level.keyCount) text(ctx, 'none', x + 282, yy, 15, '#8fa2c4', 'left', '600');
  held.forEach((id, i) => {
    drawIcon(ctx, 'key', x + 286 + i * 30, yy, 12, KEY_COLORS[id]);
    shapeGlyph(ctx, id, x + 286 + i * 30 - 5, yy - 5, 4, '#ffffff');
  });
  if (level.keyCount && !held.length) {
    text(ctx, run.opened.size >= level.keyCount ? 'open' : 'find one',
      x + 282, yy, 15, '#8fa2c4', 'left', '600');
  }
  yy += 34;

  text(ctx, 'IN THIS MAZE — EVERY MECHANIC', x + 22, yy, 16.5, '#ffd76e', 'left', '900');
  yy += 26;
  const legend = [['lantern', 'fog lantern', '#ffb347']];
  if (level.keyCount) legend.push(['key', `${level.keyCount} keys+doors`, '#ffd23e']);
  if (level.portals.length) legend.push(['portal', `${level.portals.length} portal pairs`, '#4dd8ff']);
  if (level.currents.length) legend.push(['current', `${level.currents.length} currents`, '#7fd4f7']);
  if (run.sentries.length) legend.push(['eye', `${run.sentries.length} sentries`, '#ff8a94']);
  if (level.movingWalls.length) legend.push(['wall', `${level.movingWalls.length} moving walls`, '#c9b8ff']);
  if (level.switchCount) legend.push(['switch', `${level.switchCount} switch+gate`, '#b7a6ff']);
  if (level.spikes.length) legend.push(['spike', `${level.spikes.length} spikes`, '#f2f6fc']);
  if (level.oneways.length) legend.push(['arrow', `${level.oneways.length} one-ways`, '#ffe08a']);
  if (level.iceTiles) legend.push(['ice', `${level.iceTiles} ice tiles`, '#aee9ff']);
  if (level.crumbling.length) legend.push(['crumble', `${level.crumbling.length} crumbling`, '#ffb877']);
  if (level.braziers.length) legend.push(['brazier', `${level.braziers.length} braziers ${run.braziersLit} lit`, '#ffb347']);
  if (level.chests.length) legend.push(['chest', run.chestsGot ? 'chest opened' : 'treasure chest', '#ffd23e']);
  if (run.warden) legend.push(['warden', 'the Warden', '#ff9ad9']);
  if (run.timeLimit) legend.push(['clock', `timed ${formatTime(run.timeLimit)}`, '#ffffff']);
  legend.forEach(([icon, label, color], i) => {
    const col = i % 2, row = Math.floor(i / 2);
    const lx = x + 22 + col * 156;
    const ly = yy + row * 27;
    drawIcon(ctx, icon, lx + 11, ly, 10, color, '#0d1420');
    text(ctx, label, lx + 30, ly + 0.5, 14.5, '#d7e1f5', 'left', '600');
  });
  yy += Math.ceil(legend.length / 2) * 27 + 8;
  text(ctx, 'Arrows/WASD/drag · click explored',
    x + 22, Math.min(yy, 568), 14.5, '#8fa2c4', 'left', '600');
  text(ctx, 'P pause · R restart · M mute',
    x + 22, Math.min(yy + 22, 588), 14.5, '#8fa2c4', 'left', '600');

  button(ctx, view, 'pause', x + 22, 600, 138, 42, 'PAUSE', { size: 17, icon: 'pause' });
  button(ctx, view, 'restart', x + 172, 600, 138, 42, 'RESTART', { size: 17, icon: 'restart' });
  button(ctx, view, 'menu', x + 22, 650, 138, 42, 'MENU', { size: 17, icon: 'menu' });
  button(ctx, view, 'mute', x + 172, 650, 138, 42, view.save.muted ? 'MUTED' : 'SOUND',
    { size: 17, icon: view.save.muted ? 'muted' : 'sound' });
}

// ---- end screens ---------------------------------------------------------------

function statRow(ctx, label, value, x, y, w, icon = null, color = '#ffd76e') {
  if (icon) {
    drawIcon(ctx, icon, x + 13, y, 12, color, '#0d1420');
    text(ctx, label, x + 36, y, 20, '#b9c6e2', 'left', '700');
  } else {
    text(ctx, label, x, y, 20, '#b9c6e2', 'left', '700');
  }
  text(ctx, value, x + w, y, 22, '#ffffff', 'right', '900');
}

export function drawEnd(ctx, view) {
  const run = view.run;
  const level = run.level;
  drawPlay(ctx, view);
  view.buttons = [];
  ctx.fillStyle = 'rgba(4,6,12,0.78)';
  ctx.fillRect(0, 0, VIEW_W, VIEW_H);
  const won = run.status === 'won';
  // Confetti rain on a win.
  if (won) {
    const colors = ['#ffd76e', '#7dff9a', '#4dd8ff', '#ff6ec7', '#ffb347'];
    const confettiClock = REDUCED_MOTION ? 2.5 : view.clock;
    for (let i = 0; i < 90; i++) {
      const fx = (i * 149.7) % VIEW_W;
      const fall = ((confettiClock * (60 + (i % 5) * 22) + i * 83) % (VIEW_H + 30)) - 15;
      ctx.save();
      ctx.translate(fx + Math.sin(confettiClock * 3 + i) * 12, fall);
      ctx.rotate(confettiClock * 2 + i);
      ctx.fillStyle = colors[i % colors.length];
      ctx.globalAlpha = 0.85;
      ctx.fillRect(-4, -2.4, 8, 4.8);
      ctx.restore();
    }
  }
  ctx.save();
  ctx.shadowColor = 'rgba(0,0,0,0.6)';
  ctx.shadowBlur = 28;
  ctx.shadowOffsetY = 8;
  rr(ctx, 330, 44, 620, 632, 20);
  const grad = ctx.createLinearGradient(330, 44, 950, 676);
  grad.addColorStop(0, 'rgba(19,29,52,0.98)');
  grad.addColorStop(1, 'rgba(10,15,28,0.98)');
  ctx.fillStyle = grad;
  ctx.fill();
  ctx.restore();
  rr(ctx, 330, 44, 620, 632, 20);
  ctx.strokeStyle = won ? '#7dff9a' : '#ff6b5e';
  ctx.lineWidth = 3;
  ctx.stroke();
  drawWorldMotif(ctx, WORLDS[run.spec.world].motif, 408, 116, 42,
    WORLDS[run.spec.world].palette.accent, 0.2);
  drawWorldMotif(ctx, WORLDS[run.spec.world].motif, 872, 116, 42,
    WORLDS[run.spec.world].palette.accent, 0.2);
  const endlessOver = run.mode === 'endless' && !won;
  drawIcon(ctx, won ? 'trophy' : 'lantern', 640, 82, 19, won ? '#ffd76e' : '#ff8a7a', '#fff3d6');
  text(ctx, won ? (run.mode === 'endless' ? `DEPTH ${run.depth} CLEARED!` : 'EXIT REACHED!')
    : endlessOver ? `THE DESCENT ENDS AT DEPTH ${run.depth}` : 'THE LIGHT WENT OUT',
  640, 122, endlessOver ? 34 : 42, won ? '#7dff9a' : '#ff8a7a', 'center', '900');
  text(ctx, run.spec.name, 640, 154, 21, '#b9c6e2', 'center', '700');
  if (won) {
    for (let i = 0; i < 3; i++) {
      ctx.save();
      if (i >= run.stars()) ctx.globalAlpha = 0.2;
      drawIcon(ctx, 'star', 640 + (i - 1) * 62, 194, 25, '#ffd76e');
      ctx.restore();
    }
    labelPill(ctx, run.rank(), 640, 234, 24, '#ffd76e', 'rgba(58,44,14,0.92)');
    if (view.newBest) {
      pill(ctx, 548, 256, 184, 32, '#ffb347', '#ffe1a8');
      drawIcon(ctx, 'star', 578, 272, 10, '#2a1a05');
      text(ctx, 'NEW BEST', 652, 273, 17, '#2a1a05', 'center', '900');
    }
  } else {
    wrapText(ctx, run.loseReason, 500, 20, '700').slice(0, 2).forEach((line, i) => {
      text(ctx, line, 640, 190 + i * 26, 20, '#ffb3a8', 'center', '700');
    });
  }
  const x = 425, w = 430;
  let y = won ? (view.newBest ? 316 : 286) : 252;
  statRow(ctx, 'Time', `${formatTime(run.time)}  (par ${formatTime(level.parTime)})`, x, y, w, 'clock', '#ffffff'); y += 33;
  statRow(ctx, 'Moves', `${run.moves}  (par ${level.parMoves})`, x, y, w, 'steps', '#eaf0ff'); y += 33;
  statRow(ctx, 'Embers', `${run.embersGot} / ${level.emberTotal}`, x, y, w, 'ember', '#ffb347'); y += 33;
  statRow(ctx, 'Map explored', `${run.exploredPercent()}%`, x, y, w, 'map', '#9fe8ff'); y += 33;
  statRow(ctx, 'Score', String(run.score), x, y, w, 'star', '#ffd76e'); y += 33;
  if (run.mode === 'endless') {
    statRow(ctx, 'Depth reached', String(run.depth), x, y, w, 'portal', '#c9a6ff'); y += 33;
    statRow(ctx, 'Best descent', `depth ${view.save.stats.endlessBestDepth} · ${view.save.stats.endlessBestScore}`, x, y, w, 'trophy', '#ffd76e'); y += 33;
  } else {
    const best = view.save.best[run.spec.id];
    statRow(ctx, 'Best time', best ? formatTime(best.time) : '—', x, y, w, 'trophy', '#ffd76e'); y += 33;
  }
  // Run log in its own panel, always clear of the buttons below.
  const logY = Math.max(y + 8, 500);
  panel(ctx, x - 18, logY, w + 36, 82, 12, 'rgba(255,255,255,0.04)', 'rgba(120,150,205,0.3)', 1.2);
  text(ctx, won ? 'HOW THE RUN WENT' : 'WHY THE RUN ENDED', x, logY + 20, 16.5, '#ffd76e', 'left', '900');
  const clearedTotal = Object.keys(view.save.stars).length;
  text(ctx, run.mode === 'campaign' ? `Campaign ${clearedTotal}/${TOTAL_MAZES}` : '',
    x + w, logY + 20, 15, '#9fe8ff', 'right', '800');
  const log = run.events.slice(-2);
  if (!log.length) log.push('No embers, no keys — a clean, quiet run.');
  log.forEach((line, i) => {
    text(ctx, '· ' + line, x, logY + 46 + i * 22, 16, '#d7e1f5', 'left', '600');
  });

  const by = 596;
  if (won && run.mode === 'endless') {
    button(ctx, view, 'descend', 382, by, 240, 58, `DESCEND TO ${run.depth + 1}`,
      { primary: true, size: 21, icon: 'arrow' });
    button(ctx, view, 'menu', 642, by, 150, 58, 'MENU', { size: 21, icon: 'menu' });
    button(ctx, view, 'endless-again', 808, by, 150, 58, 'NEW RUN', { size: 20, icon: 'restart' });
  } else if (won && view.hasNext) {
    button(ctx, view, 'next', 392, by, 220, 58, 'NEXT MAZE',
      { primary: true, size: 22, icon: 'arrow' });
    button(ctx, view, 'worlds', 632, by, 150, 58, 'MAZES', { size: 21, icon: 'map' });
    button(ctx, view, 'menu', 798, by, 110, 58, 'MENU', { size: 20, icon: 'menu' });
  } else {
    button(ctx, view, 'retry', 392, by, 220, 58,
      endlessOver ? 'DESCEND AGAIN' : won ? 'PLAY AGAIN' : 'TRY AGAIN',
      { primary: true, size: 21, icon: 'restart' });
    button(ctx, view, 'worlds', 632, by, 150, 58, 'MAZES', { size: 21, icon: 'map' });
    button(ctx, view, 'menu', 798, by, 110, 58, 'MENU', { size: 20, icon: 'menu' });
  }
}

// ---- achievements & stats --------------------------------------------------------

function achievementIconKind(id) {
  if (id.includes('emberwood')) return 'lantern';
  if (id.includes('tidecaves')) return 'current';
  if (id.includes('ashen')) return 'eye';
  if (id.includes('clockwork')) return 'switch';
  if (id.includes('thornspire')) return 'spike';
  if (id.includes('frostveil')) return 'ice';
  if (id.includes('cinderworks')) return 'crumble';
  if (id.includes('voidspire') || id.includes('warden')) return 'warden';
  if (id.includes('ember')) return 'ember';
  if (id.includes('chest')) return 'chest';
  if (id.includes('brazier')) return 'brazier';
  if (id.includes('key')) return 'key';
  if (id.includes('portal')) return 'portal';
  if (id.includes('ghost')) return 'ghost';
  if (id.includes('daily')) return 'sun';
  if (id.includes('descent')) return 'moon';
  if (id.includes('darkness')) return 'moon';
  if (id.includes('fragile')) return 'flame';
  if (id.includes('swift')) return 'clock';
  if (id.includes('trinity')) return 'star';
  if (id.includes('s-rank')) return 'trophy';
  if (id.includes('star') || id.includes('perfect')) return 'star';
  if (id.includes('untouchable')) return 'check';
  return 'lantern';
}

export function drawAchievements(ctx, view) {
  backdrop(ctx, WORLDS[3].palette, 3, view.clock);
  view.buttons = [];
  const prog = achievementProgress(view.save);
  drawIcon(ctx, 'trophy', 372, 40, 20, '#ffd76e');
  text(ctx, `ACHIEVEMENTS — ${prog.unlocked}/${prog.total}`, 664, 40, 36, '#ffd76e', 'center', '900');
  button(ctx, view, 'back', 24, 16, 124, 46, 'MENU', { size: 19, icon: 'menu' });
  panel(ctx, 1010, 16, 246, 46, 12, 'rgba(10,16,28,0.92)', '#3d4f73', 1.6);
  rr(ctx, 1030, 34, 150, 12, 6);
  ctx.fillStyle = 'rgba(255,255,255,0.12)';
  ctx.fill();
  if (prog.unlocked) {
    rr(ctx, 1030, 34, 150 * prog.unlocked / prog.total, 12, 6);
    ctx.fillStyle = '#ffd76e';
    ctx.fill();
  }
  text(ctx, `${Math.round(prog.unlocked / prog.total * 100)}%`, 1212, 40, 17, '#ffe1a8', 'center', '900');
  // 32 badges in an 8×4 grid that fits the 720px canvas.
  const cols = 8, cardW = 146, cardH = 132, gap = 10;
  const x0 = (VIEW_W - (cols * cardW + (cols - 1) * gap)) / 2;
  ACHIEVEMENTS.forEach((def, i) => {
    const cx = x0 + (i % cols) * (cardW + gap);
    const cy = 78 + Math.floor(i / cols) * (cardH + gap);
    const unlocked = Boolean(view.save.achievements[def.id]);
    panel(ctx, cx, cy, cardW, cardH, 14,
      unlocked ? 'rgba(58,44,14,0.94)' : 'rgba(16,22,38,0.92)',
      unlocked ? '#ffd76e' : '#33415e', unlocked ? 2.4 : 1.5);
    ctx.save();
    if (!unlocked) ctx.globalAlpha = 0.42;
    const halo = ctx.createRadialGradient(cx + cardW / 2, cy + 34, 2, cx + cardW / 2, cy + 34, 34);
    halo.addColorStop(0, unlocked ? 'rgba(255,183,71,0.4)' : 'rgba(120,150,205,0.18)');
    halo.addColorStop(1, 'rgba(255,183,71,0)');
    ctx.fillStyle = halo;
    ctx.beginPath(); ctx.arc(cx + cardW / 2, cy + 34, 34, 0, Math.PI * 2); ctx.fill();
    drawIcon(ctx, achievementIconKind(def.id), cx + cardW / 2, cy + 34, 19,
      unlocked ? '#ffd76e' : '#8fa2c4', '#0d1420');
    ctx.restore();
    const nameLines = wrapText(ctx, def.name, cardW - 16, 15, '900').slice(0, 2);
    nameLines.forEach((line, li) => {
      text(ctx, line, cx + cardW / 2, cy + 62 + li * 16, 15,
        unlocked ? '#ffe1a8' : '#8fa2c4', 'center', '900');
    });
    const descY = cy + 62 + nameLines.length * 16 + 7;
    wrapText(ctx, def.desc, cardW - 14, 12).slice(0, 3).forEach((line, li) => {
      text(ctx, line, cx + cardW / 2, descY + li * 14, 12,
        unlocked ? '#d7e1f5' : '#66779c', 'center', '600');
    });
    if (unlocked) drawIcon(ctx, 'check', cx + cardW - 17, cy + 18, 10, '#7dff9a');
    else drawIcon(ctx, 'lock', cx + cardW - 17, cy + 18, 8, '#54678c');
  });
}

export function drawStats(ctx, view) {
  backdrop(ctx, WORLDS[1].palette, 1, view.clock);
  view.buttons = [];
  drawIcon(ctx, 'map', 402, 48, 20, '#9fe8ff');
  text(ctx, 'LIFETIME STATS', 664, 48, 38, '#ffd76e', 'center', '900');
  button(ctx, view, 'back', 24, 16, 124, 46, 'MENU', { size: 19, icon: 'menu' });
  const s = view.save.stats;
  const done = Object.keys(view.save.stars).length;
  const starTotal = Object.values(view.save.stars).reduce((a, b) => a + b, 0);
  const campaignId = /^w\d+m\d+$/;
  const uniqueEmbers = Object.entries(view.save.emberBest || {})
    .filter(([id]) => campaignId.test(id))
    .reduce((a, [, b]) => a + Math.min(5, b || 0), 0);
  const uniqueChests = Object.keys(view.save.chestGot || {})
    .filter((id) => campaignId.test(id)).length;
  const ach = achievementProgress(view.save);
  const rows = [
    ['map', '#9fe8ff', 'Mazes cleared', `${done} / ${TOTAL_MAZES}`],
    ['star', '#ffd76e', 'Stars earned', `${starTotal} / ${TOTAL_MAZES * 3}`],
    ['trophy', '#ffd76e', 'S ranks', String(s.sRanks || 0)],
    ['ember', '#ffb347', 'Embers collected', `${s.embers || 0} total · ${uniqueEmbers}/${TOTAL_EMBERS} unique`],
    ['chest', '#ffd23e', 'Treasure chests opened', `${s.chests || 0} total · ${uniqueChests}/${TOTAL_MAZES} unique`],
    ['brazier', '#ffb347', 'Braziers lit', String(s.braziers || 0)],
    ['key', '#ffd23e', 'Locked doors opened', String(s.doors || 0)],
    ['portal', '#4dd8ff', 'Portal trips', String(s.portals || 0)],
    ['steps', '#eaf0ff', 'Total moves', String(s.moves || 0)],
    ['clock', '#ffffff', 'Time in the mazes', formatTime(s.timePlayed || 0)],
    ['flame', '#ff8a2a', 'Flames lost', String(s.flamesLost || 0)],
    ['eye', '#ff8a94', 'Times caught by sentries', String(s.sentryCaught || 0)],
    ['sun', '#ffd76e', 'Daily streak', `${s.dailyStreak || 0} days (best ${s.dailyBestStreak || 0})`],
    ['moon', '#c9a6ff', 'Deepest descent', `depth ${s.endlessBestDepth || 0} · best score ${s.endlessBestScore || 0}`],
    ['trophy', '#ffd76e', 'Achievements', `${ach.unlocked} / ${ach.total}`],
  ];
  // Side summaries so the screen is balanced, not a lone table.
  for (const side of [0, 1]) {
    const sx = side ? 982 : 48;
    panel(ctx, sx, 150, 250, 420, 16, 'rgba(13,20,36,0.9)', '#33415e', 1.6);
    const worldIdx = side ? 7 : 0;
    drawMiniMaze(ctx, previewGrid(worldIdx), WORLDS[worldIdx].palette,
      sx + 24, 176, 202, 150, 0.9);
    text(ctx, side ? 'VOIDSPIRE' : 'EMBERWOOD', sx + 125, 352, 20,
      WORLDS[worldIdx].palette.accent, 'center', '900');
    wrapText(ctx, WORLDS[worldIdx].tagline, 204, 15).slice(0, 3).forEach((line, li) => {
      text(ctx, line, sx + 125, 382 + li * 20, 15, '#b9c6e2', 'center', '600');
    });
    drawWorldMotif(ctx, WORLDS[worldIdx].motif, sx + 125, 486, 42,
      WORLDS[worldIdx].palette.accent, 0.35);
    text(ctx, side ? `${TOTAL_MAZES} mazes · ${TOTAL_EMBERS} embers` : '8 worlds · 14 mechanics',
      sx + 125, 540, 15.5, '#ffe1a8', 'center', '800');
  }
  panel(ctx, 330, 88, 620, 568, 18, 'rgba(13,20,36,0.95)', '#3d4f73', 2);
  rows.forEach(([icon, color, label, value], i) => {
    const y = 122 + i * 36;
    if (i % 2 === 0) {
      ctx.fillStyle = 'rgba(255,255,255,0.04)';
      ctx.fillRect(346, y - 17, 588, 34);
    }
    statRow(ctx, label, value, 372, y, 536, icon, color);
  });
}

// Achievement toasts, drawn over any screen.
export function drawToasts(ctx, view) {
  view.toasts = (view.toasts || []).filter((t) => t.age < 4.2);
  view.toasts.forEach((toast, i) => {
    const slide = Math.min(1, toast.age * 3.2);
    const fade = toast.age > 3.6 ? Math.max(0, 1 - (toast.age - 3.6) / 0.6) : 1;
    const w = 430, h = 74;
    const x = 640 - w / 2;
    const y = 14 + i * (h + 10) - (1 - slide) * 90;
    ctx.save();
    ctx.globalAlpha = fade;
    rr(ctx, x, y, w, h, 14);
    ctx.fillStyle = 'rgba(43,32,10,0.96)';
    ctx.fill();
    ctx.strokeStyle = '#ffd76e';
    ctx.lineWidth = 2.4;
    ctx.stroke();
    drawIcon(ctx, achievementIconKind(toast.id || ''), x + 42, y + h / 2, 20, '#ffd76e', '#0d1420');
    text(ctx, 'ACHIEVEMENT UNLOCKED', x + 82, y + 24, 14, '#ffb347', 'left', '900');
    text(ctx, toast.name, x + 82, y + 50, 21, '#ffe1a8', 'left', '900');
    ctx.restore();
  });
}
