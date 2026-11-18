// SecretClip — "combination dial" of the gate screens (unlock / first run).
// Outer ring = the 8 notebook colours, then a 60-tick scale, an inner thinner ring and the hub with the lock.
// States (class on the container): busy (slow spin while the key is derived), error (red + shake),
// ok (green + quick turn, shackle opens). Animations are skipped with prefers-reduced-motion.

import { icon } from './icons.js';

const NS = 'http://www.w3.org/2000/svg';
// segment colours come from the theme (--nb0 … --nb7 in styles.css: the notebook palette, light or dark)
const COLORS = [0, 1, 2, 3, 4, 5, 6, 7].map(i => `var(--nb${i})`);
const SIZE = 260, C = SIZE / 2;

function svgEl(tag, attrs) {
  const e = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
  return e;
}

/** Ring of 8 coloured segments with a gap of gapDeg degrees between them. */
function segments(r, width, gapDeg, cls) {
  const g = svgEl('g', { class: cls, fill: 'none', 'stroke-width': width, 'stroke-linecap': 'round' });
  const circ = 2 * Math.PI * r, len = circ / 8 - circ * gapDeg / 360;
  COLORS.forEach((c, i) => {
    const s = svgEl('circle', {
      cx: C, cy: C, r, 'stroke-dasharray': `${len.toFixed(1)} ${(circ - len).toFixed(1)}`,
      transform: `rotate(${-90 + i * 45 + gapDeg / 2} ${C} ${C})`, class: 'dial-seg',
    });
    s.style.setProperty('--c', c);
    s.style.transitionDelay = `${i * 25}ms`; // the colour change runs around the ring
    g.append(s);
  });
  return g;
}

function ticks(r1, r2, n) {
  const g = svgEl('g', { class: 'dial-ticks', 'stroke-linecap': 'round' });
  for (let i = 0; i < n; i++) {
    const a = 2 * Math.PI * i / n, major = i % 5 === 0, rr = r1 - (major ? 5 : 0);
    g.append(svgEl('path', {
      d: `M${(C + rr * Math.sin(a)).toFixed(1)} ${(C - rr * Math.cos(a)).toFixed(1)}L${(C + r2 * Math.sin(a)).toFixed(1)} ${(C - r2 * Math.cos(a)).toFixed(1)}`,
      'stroke-width': major ? 2 : 1.2,
    }));
  }
  return g;
}

/** Small dial for the sidebar brand: 8 coloured segments around the lock. */
export function buildMiniDial(el, size = 34) {
  const svg = svgEl('svg', { viewBox: `0 0 ${SIZE} ${SIZE}`, width: size, height: size, 'aria-hidden': 'true', class: 'dial-svg' });
  svg.append(segments(112, 22, 12, 'dial-outer'));
  const hub = document.createElement('span');
  hub.className = 'dial-lock';
  hub.append(icon('lock', Math.round(size * .44)));
  el.replaceChildren(svg, hub);
  el.classList.add('mini-dial');
  return el;
}

/** Lock-state ring of a note in the list: red segments = locked, green = no password or unlocked. */
export function statusRing(locked) {
  const wrap = document.createElement('span');
  wrap.className = 'note-ring ' + (locked ? 'locked' : 'open');
  const svg = svgEl('svg', { viewBox: `0 0 ${SIZE} ${SIZE}`, 'aria-hidden': 'true', class: 'dial-svg' });
  svg.append(segments(108, 30, 14, 'dial-outer'));
  wrap.append(svg, icon(locked ? 'lock' : 'lock-open', 10));
  return wrap;
}

/** Restart a one-shot animation class (shake / turn) on an element. */
export function pulse(el, cls) {
  if (!el) return;
  el.classList.remove(cls);
  void el.getBoundingClientRect();
  el.classList.add(cls);
  el.addEventListener('animationend', () => el.classList.remove(cls), { once: true });
}

/** Build the dial inside el (an empty element). Returns el. */
export function buildDial(el, { lockSize = 40 } = {}) {
  const svg = svgEl('svg', { viewBox: `0 0 ${SIZE} ${SIZE}`, 'aria-hidden': 'true', class: 'dial-svg' });
  svg.append(
    svgEl('circle', { cx: C, cy: C, r: 126, fill: 'none', class: 'dial-rim' }),
    segments(112, 10, 9, 'dial-outer'),
    ticks(96, 90, 60),
    svgEl('circle', { cx: C, cy: C, r: 80, fill: 'none', class: 'dial-rim' }),
    segments(72, 3, 16, 'dial-inner'),
    svgEl('circle', { cx: C, cy: C, r: 58, class: 'dial-hub' }),
    svgEl('path', { d: `M${C} 4l6 10h-12z`, class: 'dial-pointer' }),
  );
  const hub = document.createElement('span');
  hub.className = 'dial-lock';
  hub.append(icon('lock', lockSize), icon('lock-open', lockSize));
  el.replaceChildren(svg, hub);
  return el;
}

const timers = new WeakMap();
const sleep = ms => new Promise(r => setTimeout(r, ms));
const reduced = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

/** Set the dial state: '' | 'busy' | 'error' | 'ok'. 'error' goes back to neutral by itself. */
export function setDial(el, st) {
  if (!el) return;
  clearTimeout(timers.get(el));
  el.classList.remove('busy', 'error', 'ok');
  void el.offsetWidth; // restart the animation when the same state repeats (wrong password twice)
  if (st) el.classList.add(st);
  if (st === 'error') timers.set(el, setTimeout(() => el.classList.remove('error'), 1100));
}

/** Green turn before entering the app; resolves when it is worth showing the app. */
export async function dialSuccess(el) {
  setDial(el, 'ok');
  await sleep(reduced() ? 150 : 560);
}
