// SecretClip — resizable columns (sidebar | note list | editor).
//
// Two drag handles sit in the gaps between the panels. Widths are stored in the CSS variables
// --w-side and --w-list on .app and saved in localStorage ("sc.wSide", "sc.wList").
// Double-click a handle to restore the default width; with keyboard focus, ←/→ resize (Shift = bigger steps).
// On narrow screens (mobile layout, one column at a time) the handles are hidden by CSS.

const DEF = { side: 252, list: 340 };
const MIN = { side: 210, list: 240 };
const MAX = { side: 440, list: 680 };
const EDITOR_MIN = 360;   // the editor never gets narrower than this
const KEYS = { side: 'sc.wSide', list: 'sc.wList' };

const load = k => { try { const v = Number(localStorage.getItem(KEYS[k])); return v > 0 ? v : DEF[k]; } catch { return DEF[k]; } };
const save = (k, v) => { try { localStorage.setItem(KEYS[k], String(Math.round(v))); } catch { /* storage not available */ } };

export function initPanes(app) {
  if (!app) return;
  const w = { side: load('side'), list: load('list') };

  const gap = () => parseFloat(getComputedStyle(app).columnGap) || 12;

  /** Clamp a width to its limits and to the room left for the editor. */
  const clamp = (k, v) => {
    const other = k === 'side' ? w.list : w.side;
    const room = app.clientWidth - gap() * 4 - other - EDITOR_MIN;
    return Math.round(Math.max(MIN[k], Math.min(MAX[k], room, v)));
  };

  const apply = () => {
    app.style.setProperty('--w-side', w.side + 'px');
    app.style.setProperty('--w-list', w.list + 'px');
    for (const h of handles) h.setAttribute('aria-valuenow', String(w[h.dataset.pane]));
  };

  const set = (k, v, persist = true) => {
    w[k] = clamp(k, v);
    apply();
    if (persist) save(k, w[k]);
  };

  const handles = [...app.querySelectorAll('.pane-resizer')];
  for (const h of handles) {
    const k = h.dataset.pane;
    h.setAttribute('aria-valuemin', String(MIN[k]));
    h.setAttribute('aria-valuemax', String(MAX[k]));

    h.addEventListener('pointerdown', e => {
      if (e.button !== 0) return;
      e.preventDefault();
      const startX = e.clientX, startW = w[k];
      h.setPointerCapture(e.pointerId);
      h.classList.add('dragging');
      document.body.classList.add('col-resizing');
      const move = ev => set(k, startW + (ev.clientX - startX), false);
      const end = () => {
        h.removeEventListener('pointermove', move);
        h.removeEventListener('pointerup', end);
        h.removeEventListener('pointercancel', end);
        h.classList.remove('dragging');
        document.body.classList.remove('col-resizing');
        save(k, w[k]);
      };
      h.addEventListener('pointermove', move);
      h.addEventListener('pointerup', end);
      h.addEventListener('pointercancel', end);
    });

    h.addEventListener('dblclick', () => set(k, DEF[k]));

    h.addEventListener('keydown', e => {
      const step = e.shiftKey ? 48 : 16;
      if (e.key === 'ArrowLeft') set(k, w[k] - step);
      else if (e.key === 'ArrowRight') set(k, w[k] + step);
      else if (e.key === 'Home') set(k, MIN[k]);
      else if (e.key === 'End') set(k, MAX[k]);
      else return;
      e.preventDefault();
    });
  }

  // Keep the saved widths, but shrink them if the window gets too small for the editor.
  const fit = () => {
    if (!app.clientWidth) return;
    w.list = clamp('list', load('list'));
    w.side = clamp('side', load('side'));
    apply();
  };
  window.addEventListener('resize', fit);
  new ResizeObserver(fit).observe(app);   // also catches the app screen going from hidden to visible
  apply();
}
