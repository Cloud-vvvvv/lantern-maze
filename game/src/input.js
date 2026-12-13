// input.js — keyboard (arrows/WASD, held-key repeat), mouse (buttons and
// click-to-walk), and touch swipes. It talks to the app through callbacks
// so game rules stay in state.js and screen flow stays in main.js.

const KEY_DIRS = {
  ArrowUp: 0, KeyW: 0,
  ArrowRight: 1, KeyD: 1,
  ArrowDown: 2, KeyS: 2,
  ArrowLeft: 3, KeyA: 3,
};

export function attachInput(canvas, app) {
  // Held directions form a stack: the most recently pressed direction
  // wins, and releasing it falls back to any direction still held.
  const held = [];
  let repeatTimer = null;

  function startRepeat() {
    stopRepeat();
    if (!held.length) return;
    repeatTimer = setInterval(() => app.onStep(held[held.length - 1].dir), 150);
  }
  function stopRepeat() {
    if (repeatTimer) { clearInterval(repeatTimer); repeatTimer = null; }
  }

  window.addEventListener('keydown', (event) => {
    if (app.isMenu && app.isMenu()
      && ['Tab', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight',
        'Enter', 'Space', 'Home', 'End'].includes(event.code)) {
      event.preventDefault();
      if (!event.repeat) app.onMenuKey(event.code, event.shiftKey);
      return;
    }
    if (event.repeat) return;
    const dir = KEY_DIRS[event.code];
    if (dir !== undefined) {
      event.preventDefault();
      const existing = held.findIndex((h) => h.code === event.code);
      if (existing >= 0) held.splice(existing, 1);
      held.push({ code: event.code, dir });
      app.onStep(dir);
      startRepeat();
      return;
    }
    if (event.code === 'KeyP' || event.code === 'Escape') app.onAction('pause-toggle');
    else if (event.code === 'KeyR') app.onAction('restart');
    else if (event.code === 'KeyM') app.onAction('mute');
    else if (event.code === 'Enter' || event.code === 'Space') {
      event.preventDefault();
      app.onAction('confirm');
    }
  });
  window.addEventListener('keyup', (event) => {
    const existing = held.findIndex((h) => h.code === event.code);
    if (existing >= 0) held.splice(existing, 1);
    if (held.length) startRepeat();
    else stopRepeat();
  });
  window.addEventListener('blur', () => {
    held.length = 0;
    stopRepeat();
    if (app.onBlur) app.onBlur();
  });

  function canvasPos(event) {
    const rect = canvas.getBoundingClientRect();
    return {
      x: (event.clientX - rect.left) * (canvas.width / rect.width),
      y: (event.clientY - rect.top) * (canvas.height / rect.height),
    };
  }

  canvas.addEventListener('mousemove', (event) => {
    const pos = canvasPos(event);
    app.onHover(pos.x, pos.y);
  });
  canvas.addEventListener('click', (event) => {
    const pos = canvasPos(event);
    app.onClick(pos.x, pos.y);
  });

  let touchStart = null;
  let touchStepped = false;
  let lastTouchStep = 0;
  canvas.addEventListener('touchstart', (event) => {
    event.preventDefault();
    const t = event.changedTouches[0];
    touchStart = { x: t.clientX, y: t.clientY, time: Date.now() };
    touchStepped = false;
  }, { passive: false });
  // Hold-and-drag walking: each 26px of drag is one step, throttled to
  // the keyboard repeat rate, so touch players are not one-swipe-per-tile.
  canvas.addEventListener('touchmove', (event) => {
    event.preventDefault();
    if (!touchStart) return;
    const t = event.changedTouches[0];
    const dx = t.clientX - touchStart.x;
    const dy = t.clientY - touchStart.y;
    if (Math.hypot(dx, dy) > 26 && Date.now() - lastTouchStep >= 140) {
      const dir = Math.abs(dx) > Math.abs(dy) ? (dx > 0 ? 1 : 3) : (dy > 0 ? 2 : 0);
      app.onStep(dir);
      touchStepped = true;
      lastTouchStep = Date.now();
      touchStart = { x: t.clientX, y: t.clientY, time: Date.now() };
    }
  }, { passive: false });
  canvas.addEventListener('touchend', (event) => {
    event.preventDefault();
    if (!touchStart) return;
    const t = event.changedTouches[0];
    const dx = t.clientX - touchStart.x;
    const dy = t.clientY - touchStart.y;
    if (!touchStepped && Math.hypot(dx, dy) > 24) {
      const dir = Math.abs(dx) > Math.abs(dy) ? (dx > 0 ? 1 : 3) : (dy > 0 ? 2 : 0);
      app.onStep(dir);
    } else if (!touchStepped) {
      const pos = canvasPos(t);
      app.onClick(pos.x, pos.y);
    }
    touchStart = null;
  }, { passive: false });
}
