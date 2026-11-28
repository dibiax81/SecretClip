// SecretClip — images, drawing and capture:
//   • Ink editor: annotate an image (pen, highlighter, arrow, box, text, blur, crop) or make a hand drawing
//     (OneNote ink) with pen/stylus pressure. A drawing keeps its strokes (data-ink) so it stays editable.
//   • Document scanner (Evernote): camera or photo → page edges found automatically (adjustable corners) →
//     perspective correction → filters → several pages → one PDF (then OCR'd like any scanned PDF).
//   • Screen clip (OneNote): capture a screen or window and crop the part to keep.
// Everything is processed on the device, in canvases; the results go into the note encrypted as usual.

import { t as T, tp as Tp } from './i18n.js';
import { icon } from './icons.js';

const COLORS = ['#E11D48', '#F59E0B', '#16A34A', '#2563EB', '#7C3AED', '#111827', '#FFFFFF'];
const SIZES = [2, 5, 10];

/* ================================================================================
 * Small helpers
 * ================================================================================ */
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const canvas = (w, h) => Object.assign(document.createElement('canvas'), { width: Math.max(1, Math.round(w)), height: Math.max(1, Math.round(h)) });
async function bitmapOf(src) {
  if (src instanceof Blob) return createImageBitmap(src);
  const r = await fetch(src);
  return createImageBitmap(await r.blob());
}
const toBlob = (cv, type = 'image/jpeg', q = 0.88) => new Promise(res => cv.toBlob(res, type, q));
function blobToDataUrl(b) { return new Promise(res => { const r = new FileReader(); r.onload = () => res(r.result); r.readAsDataURL(b); }); }

/* ================================================================================
 * Minimal PDF writer: one JPEG per page (DCTDecode), page size follows the image (A4 width).
 * ================================================================================ */
export async function jpegsToPdf(pages) {
  const enc = new TextEncoder();
  const chunks = [];
  let len = 0;
  const offsets = [];
  const push = d => { const b = typeof d === 'string' ? enc.encode(d) : d; chunks.push(b); len += b.length; };
  const obj = (n, body) => { offsets[n] = len; push(`${n} 0 obj\n`); body(); push('\nendobj\n'); };
  push('%PDF-1.4\n%\xE2\xE3\xCF\xD3\n');
  const n = pages.length;
  const pageIds = pages.map((_, i) => 3 + i * 3);
  obj(1, () => push('<< /Type /Catalog /Pages 2 0 R >>'));
  obj(2, () => push(`<< /Type /Pages /Kids [${pageIds.map(id => `${id} 0 R`).join(' ')}] /Count ${n} >>`));
  pages.forEach((p, i) => {
    const pid = pageIds[i], img = pid + 1, cont = pid + 2;
    const W = 595.28, H = +(W * p.height / p.width).toFixed(2);
    obj(pid, () => push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${W} ${H}] /Resources << /XObject << /Im0 ${img} 0 R >> >> /Contents ${cont} 0 R >>`));
    obj(img, () => {
      push(`<< /Type /XObject /Subtype /Image /Width ${p.width} /Height ${p.height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${p.jpeg.length} >>\nstream\n`);
      push(p.jpeg); push('\nendstream');
    });
    const cs = `q ${W} 0 0 ${H} 0 0 cm /Im0 Do Q`;
    obj(cont, () => push(`<< /Length ${cs.length} >>\nstream\n${cs}\nendstream`));
  });
  const xref = len;
  const total = 3 + n * 3;
  push(`xref\n0 ${total}\n0000000000 65535 f \n`);
  for (let i = 1; i < total; i++) push(String(offsets[i]).padStart(10, '0') + ' 00000 n \n');
  push(`trailer\n<< /Size ${total} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`);
  const out = new Uint8Array(len);
  let off = 0;
  for (const c of chunks) { out.set(c, off); off += c.length; }
  return out;
}

/* ================================================================================
 * Perspective: homography from 4 point pairs, and warp with bilinear sampling.
 * ================================================================================ */
function solve8(A, b) { // Gaussian elimination, 8x8
  const n = 8;
  for (let i = 0; i < n; i++) {
    let p = i;
    for (let r = i + 1; r < n; r++) if (Math.abs(A[r][i]) > Math.abs(A[p][i])) p = r;
    [A[i], A[p]] = [A[p], A[i]]; [b[i], b[p]] = [b[p], b[i]];
    for (let r = i + 1; r < n; r++) {
      const f = A[r][i] / A[i][i];
      for (let c = i; c < n; c++) A[r][c] -= f * A[i][c];
      b[r] -= f * b[i];
    }
  }
  const x = new Array(n).fill(0);
  for (let i = n - 1; i >= 0; i--) { let s = b[i]; for (let c = i + 1; c < n; c++) s -= A[i][c] * x[c]; x[i] = s / A[i][i]; }
  return x;
}
/** Matrix mapping each `from[i]` to `to[i]` (points [x, y]). */
export function homography(from, to) {
  const A = [], b = [];
  for (let i = 0; i < 4; i++) {
    const [x, y] = from[i], [u, v] = to[i];
    A.push([x, y, 1, 0, 0, 0, -u * x, -u * y]); b.push(u);
    A.push([0, 0, 0, x, y, 1, -v * x, -v * y]); b.push(v);
  }
  const h = solve8(A, b);
  return [...h, 1];
}
/** Straighten the quadrilateral `quad` (tl, tr, br, bl in source pixels) of the bitmap into a rectangle. */
export function warp(src, quad, maxSide = 2200) {
  const d = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
  let w = Math.max(d(quad[0], quad[1]), d(quad[3], quad[2]));
  let h = Math.max(d(quad[0], quad[3]), d(quad[1], quad[2]));
  const s = Math.min(1, maxSide / Math.max(w, h));
  w = Math.round(w * s); h = Math.round(h * s);
  const sc = canvas(src.width, src.height);
  const sg = sc.getContext('2d', { willReadFrequently: true });
  sg.drawImage(src, 0, 0);
  const S = sg.getImageData(0, 0, sc.width, sc.height), sd = S.data, SW = sc.width, SH = sc.height;
  const H = homography([[0, 0], [w, 0], [w, h], [0, h]], quad); // destination → source
  const out = canvas(w, h);
  const og = out.getContext('2d');
  const O = og.createImageData(w, h), od = O.data;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const z = H[6] * x + H[7] * y + 1;
      const sx = (H[0] * x + H[1] * y + H[2]) / z, sy = (H[3] * x + H[4] * y + H[5]) / z;
      const x0 = Math.floor(sx), y0 = Math.floor(sy);
      const o = (y * w + x) * 4;
      if (x0 < 0 || y0 < 0 || x0 >= SW - 1 || y0 >= SH - 1) { od[o] = od[o + 1] = od[o + 2] = 255; od[o + 3] = 255; continue; }
      const fx = sx - x0, fy = sy - y0;
      const i00 = (y0 * SW + x0) * 4, i10 = i00 + 4, i01 = i00 + SW * 4, i11 = i01 + 4;
      for (let c = 0; c < 3; c++) {
        od[o + c] = (sd[i00 + c] * (1 - fx) + sd[i10 + c] * fx) * (1 - fy) + (sd[i01 + c] * (1 - fx) + sd[i11 + c] * fx) * fy;
      }
      od[o + 3] = 255;
    }
  }
  og.putImageData(O, 0, 0);
  return out;
}

/** Guess the corners of a sheet of paper (brighter than the background) in a bitmap. */
export function detectPage(src) {
  const k = Math.min(1, 360 / Math.max(src.width, src.height));
  const w = Math.max(8, Math.round(src.width * k)), h = Math.max(8, Math.round(src.height * k));
  const c = canvas(w, h), g = c.getContext('2d', { willReadFrequently: true });
  g.filter = 'blur(2px)';
  g.drawImage(src, 0, 0, w, h);
  const d = g.getImageData(0, 0, w, h).data;
  const gray = new Uint8Array(w * h);
  const hist = new Array(256).fill(0);
  for (let i = 0; i < w * h; i++) { const v = (d[i * 4] * 299 + d[i * 4 + 1] * 587 + d[i * 4 + 2] * 114) / 1000 | 0; gray[i] = v; hist[v]++; }
  // Otsu threshold
  let sum = 0; for (let i = 0; i < 256; i++) sum += i * hist[i];
  let sB = 0, wB = 0, best = 0, th = 128;
  for (let t = 0; t < 256; t++) {
    wB += hist[t]; if (!wB) continue;
    const wF = w * h - wB; if (!wF) break;
    sB += t * hist[t];
    const mB = sB / wB, mF = (sum - sB) / wF, between = wB * wF * (mB - mF) ** 2;
    if (between > best) { best = between; th = t; }
  }
  // largest bright connected region
  const lab = new Int32Array(w * h).fill(-1);
  let bestN = 0, bestL = -1;
  const stack = [];
  for (let i = 0; i < w * h; i++) {
    if (gray[i] <= th || lab[i] >= 0) continue;
    let n = 0; stack.push(i); lab[i] = i;
    while (stack.length) {
      const p = stack.pop(); n++;
      const x = p % w, y = (p / w) | 0;
      for (const q of [x > 0 ? p - 1 : -1, x < w - 1 ? p + 1 : -1, y > 0 ? p - w : -1, y < h - 1 ? p + w : -1]) {
        if (q >= 0 && lab[q] < 0 && gray[q] > th) { lab[q] = i; stack.push(q); }
      }
    }
    if (n > bestN) { bestN = n; bestL = i; }
  }
  const inset = () => { const m = 0.06; return [[src.width * m, src.height * m], [src.width * (1 - m), src.height * m], [src.width * (1 - m), src.height * (1 - m)], [src.width * m, src.height * (1 - m)]]; };
  if (bestN < w * h * 0.12 || bestN > w * h * 0.97) return inset();
  // corners = extremes of x+y and x−y
  let tl = [0, 0, Infinity], br = [0, 0, -Infinity], tr = [0, 0, -Infinity], bl = [0, 0, Infinity];
  for (let i = 0; i < w * h; i++) {
    if (lab[i] !== bestL) continue;
    const x = i % w, y = (i / w) | 0;
    if (x + y < tl[2]) tl = [x, y, x + y];
    if (x + y > br[2]) br = [x, y, x + y];
    if (x - y > tr[2]) tr = [x, y, x - y];
    if (x - y < bl[2]) bl = [x, y, x - y];
  }
  return [tl, tr, br, bl].map(([x, y]) => [x / k, y / k]);
}

/** Scan filters: original, enhanced colours, greyscale, black & white document (local threshold). */
export function applyFilter(cv, kind) {
  if (kind === 'color') return cv;
  const g = cv.getContext('2d', { willReadFrequently: true });
  const img = g.getImageData(0, 0, cv.width, cv.height), d = img.data, W = cv.width, Hh = cv.height;
  if (kind === 'enhance') {
    // stretch the levels (1st–99th percentile) per image
    const hist = new Array(256).fill(0);
    for (let i = 0; i < d.length; i += 4) hist[(d[i] + d[i + 1] + d[i + 2]) / 3 | 0]++;
    const tot = W * Hh; let acc = 0, lo = 0, hi = 255;
    for (let i = 0; i < 256; i++) { acc += hist[i]; if (acc > tot * 0.01) { lo = i; break; } }
    acc = 0; for (let i = 255; i >= 0; i--) { acc += hist[i]; if (acc > tot * 0.04) { hi = i; break; } }
    const f = 255 / Math.max(1, hi - lo);
    for (let i = 0; i < d.length; i += 4) for (let c = 0; c < 3; c++) d[i + c] = clamp((d[i + c] - lo) * f, 0, 255);
  } else {
    const gray = new Float32Array(W * Hh);
    for (let i = 0, p = 0; i < d.length; i += 4, p++) gray[p] = d[i] * 0.299 + d[i + 1] * 0.587 + d[i + 2] * 0.114;
    if (kind === 'gray') { for (let i = 0, p = 0; i < d.length; i += 4, p++) d[i] = d[i + 1] = d[i + 2] = gray[p]; }
    else {
      // Bradley adaptive threshold with an integral image
      const I = new Float64Array((W + 1) * (Hh + 1));
      for (let y = 1; y <= Hh; y++) { let row = 0; for (let x = 1; x <= W; x++) { row += gray[(y - 1) * W + x - 1]; I[y * (W + 1) + x] = I[(y - 1) * (W + 1) + x] + row; } }
      const r = Math.max(8, Math.round(Math.max(W, Hh) / 32));
      for (let y = 0; y < Hh; y++) for (let x = 0; x < W; x++) {
        const x1 = Math.max(0, x - r), x2 = Math.min(W, x + r + 1), y1 = Math.max(0, y - r), y2 = Math.min(Hh, y + r + 1);
        const area = (x2 - x1) * (y2 - y1);
        const s = I[y2 * (W + 1) + x2] - I[y1 * (W + 1) + x2] - I[y2 * (W + 1) + x1] + I[y1 * (W + 1) + x1];
        const v = gray[y * W + x] * area < s * 0.88 ? 0 : 255;
        const o = (y * W + x) * 4; d[o] = d[o + 1] = d[o + 2] = v;
      }
    }
  }
  g.putImageData(img, 0, 0);
  return cv;
}

export function initMedia(api) {
  const { el, state, toast, embeds, $ } = api;

  /* ================================================================================
   * Ink editor (annotate / draw)
   * ================================================================================ */
  /**
   * Open the editor. bg: ImageBitmap (annotation) or null (new drawing, white page).
   * ops: earlier strokes of a drawing. Resolves to { blob, ops, w, h } or null (cancelled).
   */
  function inkEditor({ bg = null, ops = [], w = 1400, h = 900, title = T('Disegno') } = {}) {
    return new Promise(resolve => {
      if (bg) { w = bg.width; h = bg.height; }
      const cv = canvas(w, h);
      cv.className = 'ink-cv';
      const g = cv.getContext('2d');
      let tool = bg ? 'arrow' : 'pen', color = bg ? COLORS[0] : COLORS[5], size = 1;
      let cur = null, redo = [], crop = null;
      const history = ops.map(o => ({ ...o }));
      const bar = el('div', { class: 'ink-bar' });
      const tools = [['pen', 'pencil', 'Penna'], ['hl', 'highlighter', 'Evidenziatore'], ['arrow', 'move-up-right', 'Freccia'], ['rect', 'square', 'Riquadro'],
        ['text', 'type', 'Testo'], ...(bg ? [['blur', 'droplets', 'Sfoca (nascondi dati sensibili)'], ['crop', 'crop', 'Ritaglia']] : []), ['erase', 'eraser', 'Gomma (cancella un tratto)']];
      const tbtn = {};
      for (const [k, ic, label] of tools) tbtn[k] = el('button', { type: 'button', class: 'icon', title: T(label), onclick: () => { tool = k; paintBar(); } }, icon(ic, 18));
      const cbtn = COLORS.map(c => { const b = el('button', { type: 'button', class: 'ink-col', title: c, onclick: () => { color = c; paintBar(); } }); b.style.setProperty('--c', c); return b; });
      const sbtn = SIZES.map((s, i) => el('button', { type: 'button', class: 'ink-size', title: T('Spessore'), onclick: () => { size = i; paintBar(); } }, el('span', { style: `width:${4 + i * 4}px;height:${4 + i * 4}px` })));
      const undoB = el('button', { type: 'button', class: 'icon', title: T('Annulla (Ctrl+Z)'), onclick: () => undo() }, icon('undo-2', 18));
      const redoB = el('button', { type: 'button', class: 'icon', title: T('Ripeti (Ctrl+Y)'), onclick: () => redoOp() }, icon('redo-2', 18));
      bar.append(el('b', { class: 'ink-title' }, title), ...Object.values(tbtn), el('span', { class: 'ink-sep' }), ...cbtn, el('span', { class: 'ink-sep' }), ...sbtn,
        el('span', { class: 'ink-sep' }), undoB, redoB, el('span', { class: 'ink-sp' }),
        el('button', { type: 'button', class: 'soft small', onclick: () => finish(false) }, T('Annulla')),
        el('button', { type: 'button', class: 'primary small', onclick: () => finish(true) }, T('Salva')));
      function paintBar() {
        for (const [k, b] of Object.entries(tbtn)) b.classList.toggle('on', k === tool);
        cbtn.forEach((b, i) => b.classList.toggle('on', COLORS[i] === color));
        sbtn.forEach((b, i) => b.classList.toggle('on', i === size));
        undoB.disabled = !history.length; redoB.disabled = !redo.length;
        cv.style.cursor = tool === 'text' ? 'text' : 'crosshair';
      }
      const wrap = el('div', { class: 'ink-wrap' }, cv);
      const dlg = el('dialog', { class: 'ink-dlg' }, bar, wrap);
      document.body.append(dlg);
      dlg.addEventListener('cancel', e => { e.preventDefault(); finish(false); });

      function drawOp(o, ctx = g) {
        ctx.save();
        ctx.lineCap = ctx.lineJoin = 'round';
        if (o.t === 'pen' || o.t === 'hl') {
          ctx.strokeStyle = o.c;
          if (o.t === 'hl') { ctx.globalAlpha = 0.35; ctx.globalCompositeOperation = 'multiply'; }
          const base = o.t === 'hl' ? o.s * 4 : o.s;
          const p = o.p;
          if (p.length === 1) { ctx.fillStyle = o.c; ctx.beginPath(); ctx.arc(p[0][0], p[0][1], base * (p[0][2] || 0.5), 0, 7); ctx.fill(); }
          for (let i = 1; i < p.length; i++) {
            ctx.lineWidth = o.t === 'hl' ? base : Math.max(1, base * (0.4 + (p[i][2] ?? 0.5) * 1.2));
            ctx.beginPath(); ctx.moveTo(p[i - 1][0], p[i - 1][1]); ctx.lineTo(p[i][0], p[i][1]); ctx.stroke();
          }
        } else if (o.t === 'arrow') {
          const [x1, y1, x2, y2] = o.r, a = Math.atan2(y2 - y1, x2 - x1), L = Math.max(12, o.s * 4);
          ctx.strokeStyle = ctx.fillStyle = o.c; ctx.lineWidth = o.s;
          ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2 - Math.cos(a) * L * 0.6, y2 - Math.sin(a) * L * 0.6); ctx.stroke();
          ctx.beginPath(); ctx.moveTo(x2, y2);
          ctx.lineTo(x2 - L * Math.cos(a - 0.45), y2 - L * Math.sin(a - 0.45)); ctx.lineTo(x2 - L * Math.cos(a + 0.45), y2 - L * Math.sin(a + 0.45)); ctx.closePath(); ctx.fill();
        } else if (o.t === 'rect') {
          const [x1, y1, x2, y2] = o.r;
          ctx.strokeStyle = o.c; ctx.lineWidth = o.s; ctx.strokeRect(Math.min(x1, x2), Math.min(y1, y2), Math.abs(x2 - x1), Math.abs(y2 - y1));
        } else if (o.t === 'text') {
          ctx.fillStyle = o.c; ctx.font = `600 ${o.s}px Inter, system-ui, sans-serif`; ctx.textBaseline = 'top';
          o.txt.split('\n').forEach((l, i) => ctx.fillText(l, o.r[0], o.r[1] + i * o.s * 1.25));
        } else if (o.t === 'blur' && bg) {
          const [x1, y1, x2, y2] = o.r, x = Math.min(x1, x2), y = Math.min(y1, y2), bw = Math.abs(x2 - x1), bh = Math.abs(y2 - y1);
          if (bw > 2 && bh > 2) {
            const px = Math.max(6, Math.round(Math.max(w, h) / 90));
            const small = canvas(Math.max(1, bw / px), Math.max(1, bh / px));
            small.getContext('2d').drawImage(bg, x, y, bw, bh, 0, 0, small.width, small.height);
            ctx.imageSmoothingEnabled = false;
            ctx.drawImage(small, 0, 0, small.width, small.height, x, y, bw, bh);
          }
        }
        ctx.restore();
      }
      function render() {
        g.clearRect(0, 0, w, h);
        if (bg) g.drawImage(bg, 0, 0); else { g.fillStyle = '#fff'; g.fillRect(0, 0, w, h); }
        // blur first (it must cover the picture, not the strokes drawn over it)
        for (const o of history) if (o.t === 'blur') drawOp(o);
        for (const o of history) if (o.t !== 'blur') drawOp(o);
        if (cur) drawOp(cur);
        if (crop) {
          const [x1, y1, x2, y2] = crop;
          g.save(); g.fillStyle = 'rgba(0,0,0,.45)';
          g.beginPath(); g.rect(0, 0, w, h); g.rect(Math.min(x1, x2), Math.min(y1, y2), Math.abs(x2 - x1), Math.abs(y2 - y1)); g.fill('evenodd');
          g.strokeStyle = '#fff'; g.setLineDash([8, 6]); g.lineWidth = Math.max(2, w / 600); g.strokeRect(Math.min(x1, x2), Math.min(y1, y2), Math.abs(x2 - x1), Math.abs(y2 - y1));
          g.restore();
        }
      }
      const pt = e => { const r = cv.getBoundingClientRect(); return [(e.clientX - r.left) * w / r.width, (e.clientY - r.top) * h / r.height, e.pressure || 0.5]; };
      const scale = () => Math.max(1, Math.max(w, h) / 900);
      cv.addEventListener('pointerdown', e => {
        e.preventDefault();
        cv.setPointerCapture(e.pointerId);
        const p = pt(e);
        const s = SIZES[size] * scale();
        if (tool === 'text') { addText(p, e); return; }
        if (tool === 'erase') { eraseAt(p); cur = { t: 'erase' }; return; }
        if (tool === 'crop') { crop = [p[0], p[1], p[0], p[1]]; cur = { t: 'crop' }; render(); return; }
        cur = tool === 'pen' || tool === 'hl' ? { t: tool, c: color, s, p: [p] } : { t: tool, c: color, s, r: [p[0], p[1], p[0], p[1]] };
        if (e.pointerType !== 'pen' && cur.p) cur.p[0][2] = 0.5;
        redo = [];
        render();
      });
      cv.addEventListener('pointermove', e => {
        if (!cur) return;
        const evs = e.getCoalescedEvents ? e.getCoalescedEvents() : [e];
        if (cur.t === 'erase') { eraseAt(pt(e)); return; }
        if (cur.t === 'crop') { const p = pt(e); crop[2] = clamp(p[0], 0, w); crop[3] = clamp(p[1], 0, h); render(); return; }
        if (cur.p) for (const ev of evs) { const p = pt(ev); if (ev.pointerType !== 'pen') p[2] = 0.5; cur.p.push(p); }
        else { const p = pt(e); cur.r[2] = p[0]; cur.r[3] = p[1]; }
        render();
      });
      const up = () => {
        if (!cur) return;
        if (cur.t !== 'erase' && cur.t !== 'crop') {
          const tiny = cur.r && Math.hypot(cur.r[2] - cur.r[0], cur.r[3] - cur.r[1]) < 4;
          if (!tiny) history.push(cur);
        }
        if (cur.t === 'crop' && crop && (Math.abs(crop[2] - crop[0]) < 10 || Math.abs(crop[3] - crop[1]) < 10)) crop = null;
        cur = null; render(); paintBar();
      };
      cv.addEventListener('pointerup', up);
      cv.addEventListener('pointercancel', up);
      function eraseAt([x, y]) {
        const r = 12 * scale();
        for (let i = history.length - 1; i >= 0; i--) {
          const o = history[i];
          const hit = o.p ? o.p.some(q => Math.hypot(q[0] - x, q[1] - y) < r + o.s)
            : o.r && x >= Math.min(o.r[0], o.r[2]) - r && x <= Math.max(o.r[0], o.r[2]) + r && y >= Math.min(o.r[1], o.r[3]) - r && y <= Math.max(o.r[1], o.r[3]) + r;
          if (hit) { redo.push(history.splice(i, 1)[0]); render(); paintBar(); return; }
        }
      }
      function addText(p, e) {
        const box = el('textarea', { class: 'ink-text', rows: 1 });
        const r = wrap.getBoundingClientRect();
        box.style.left = `${e.clientX - r.left + wrap.scrollLeft}px`; box.style.top = `${e.clientY - r.top + wrap.scrollTop}px`;
        box.style.color = color;
        const fs = SIZES[size] * 4 * scale() + 14;
        box.style.fontSize = `${fs * cv.getBoundingClientRect().width / w}px`;
        wrap.append(box);
        setTimeout(() => box.focus(), 0);
        const done = () => {
          const txt = box.value.trim();
          box.remove();
          if (txt) { history.push({ t: 'text', c: color, s: fs, r: [p[0], p[1]], txt }); redo = []; render(); paintBar(); }
        };
        box.addEventListener('blur', done, { once: true });
        box.addEventListener('keydown', ev => { if (ev.key === 'Escape') { box.value = ''; box.blur(); } else if (ev.key === 'Enter' && !ev.shiftKey) { ev.preventDefault(); box.blur(); } });
      }
      function undo() { if (crop) { crop = null; render(); return; } if (history.length) { redo.push(history.pop()); render(); paintBar(); } }
      function redoOp() { if (redo.length) { history.push(redo.pop()); render(); paintBar(); } }
      dlg.addEventListener('keydown', e => {
        if (e.target.tagName === 'TEXTAREA') return;
        const mod = e.ctrlKey || e.metaKey;
        if (mod && e.key.toLowerCase() === 'z' && !e.shiftKey) { e.preventDefault(); undo(); }
        else if (mod && (e.key.toLowerCase() === 'y' || (e.shiftKey && e.key.toLowerCase() === 'z'))) { e.preventDefault(); redoOp(); }
      });
      async function finish(ok) {
        if (!ok) { if (history.length && !confirm(T('Scartare le modifiche al disegno?'))) return; dlg.close(); dlg.remove(); resolve(null); return; }
        const keepCrop = crop; crop = null; render();
        let outCv = cv;
        if (keepCrop) {
          const [x1, y1, x2, y2] = keepCrop, x = Math.round(Math.min(x1, x2)), y = Math.round(Math.min(y1, y2));
          outCv = canvas(Math.abs(x2 - x1), Math.abs(y2 - y1));
          outCv.getContext('2d').drawImage(cv, x, y, outCv.width, outCv.height, 0, 0, outCv.width, outCv.height);
        }
        const photo = bg && !keepCrop ? true : !!bg;
        const blob = await toBlob(outCv, photo ? 'image/jpeg' : 'image/png', 0.9);
        dlg.close(); dlg.remove();
        resolve({ blob, ops: history, w, h, cropped: !!keepCrop });
      }
      paintBar(); render();
      dlg.showModal();
    });
  }

  /** Annotate an image of the note in place. */
  async function annotate(img) {
    if (!img || !api.editor.contains(img)) { toast(T('Seleziona prima un\'immagine della nota')); return; }
    const noteId = state.currentId;
    const ink = img.getAttribute('data-ink');
    let res;
    if (ink) { // a drawing: its strokes stay editable
      let d; try { d = JSON.parse(ink); } catch { d = null; }
      res = await inkEditor({ ops: d?.ops || [], w: d?.w || 1400, h: d?.h || 900, title: T('Disegno') });
    } else {
      let bmp;
      try { bmp = await bitmapOf(img.currentSrc || img.src); } catch { toast(T('Immagine non ancora disponibile (allegato da scaricare?)')); return; }
      res = await inkEditor({ bg: bmp, title: T('Annota l\'immagine') });
      bmp.close?.();
    }
    if (!res || state.currentId !== noteId || !api.editor.contains(img)) return;
    api.blocks.snapshot();
    img.src = await blobToDataUrl(res.blob);
    img.removeAttribute('data-att');
    img.removeAttribute('data-ocr');
    if (ink) img.setAttribute('data-ink', JSON.stringify({ w: res.w, h: res.h, ops: res.ops }));
    api.scheduleSave();
    api.indexImages(noteId, [img]);
  }
  /** New hand drawing at the caret. */
  async function newDrawing() {
    if (!api.inNote()) return;
    const noteId = state.currentId;
    const sel = getSelection();
    const range = sel.rangeCount && api.editor.contains(sel.anchorNode) ? sel.getRangeAt(0).cloneRange() : null;
    const res = await inkEditor({ title: T('Nuovo disegno') });
    if (!res || state.currentId !== noteId || !res.ops.length) return;
    const img = document.createElement('img');
    img.alt = T('Disegno');
    img.src = await blobToDataUrl(res.blob);
    img.setAttribute('data-ink', JSON.stringify({ w: res.w, h: res.h, ops: res.ops }));
    if (range) { sel.removeAllRanges(); sel.addRange(range); }
    embeds.insertNode(img, true);
    api.scheduleSave();
  }

  // right-click on an image of the note: annotate / edit the drawing
  api.editor.addEventListener('contextmenu', e => {
    const img = e.target.closest?.('img');
    if (!img || !api.editor.contains(img) || img.closest('.pdf-att') || !api.editor.isContentEditable) return;
    e.preventDefault();
    embeds.showMenu(e.clientX, e.clientY, [
      { title: T('Immagine') },
      { label: img.hasAttribute('data-ink') ? T('✏  Modifica il disegno') : T('✏  Annota / ritaglia / sfoca'), fn: () => annotate(img) },
      { label: T('🔍  Apri a schermo intero'), fn: () => img.dispatchEvent(new MouseEvent('dblclick', { bubbles: true })) },
    ]);
  });
  api.editor.addEventListener('dblclick', e => {
    const img = e.target.closest?.('img[data-ink]');
    if (img && api.editor.contains(img) && api.editor.isContentEditable) { e.preventDefault(); e.stopImmediatePropagation(); annotate(img); }
  }, true);

  /* ================================================================================
   * Document scanner
   * ================================================================================ */
  function scanner() {
    if (!api.inNote()) { toast(T('Apri una nota in cui inserire la scansione')); return; }
    const noteId = state.currentId;
    const pages = []; // { cv (straightened, filtered), raw (straightened) }
    let filter = 'enhance';
    let stream = null;
    const video = el('video', { class: 'scan-video', autoplay: true, playsinline: true, muted: true });
    const stage = el('div', { class: 'scan-stage' });
    const thumbs = el('div', { class: 'scan-thumbs' });
    const status = el('span', { class: 'muted small-text' });
    const filters = [['color', 'Originale'], ['enhance', 'Migliorata'], ['gray', 'Grigi'], ['bw', 'Documento B/N']];
    const fsel = el('select', { onchange: e => { filter = e.target.value; refilter(); } }, ...filters.map(([k, l]) => el('option', { value: k }, T(l))));
    fsel.value = filter;
    const fileIn = el('input', { type: 'file', accept: 'image/*', capture: 'environment', multiple: true, hidden: true });
    const snapBtn = el('button', { type: 'button', class: 'primary', onclick: () => snap() }, icon('scan', 17), el('span', {}, T('Scatta')));
    const dlg = el('dialog', { class: 'scan-dlg' },
      el('div', { class: 'scan-head' }, icon('scan', 18), el('b', {}, T('Scansiona documento')), status,
        el('button', { type: 'button', class: 'icon', title: T('Chiudi'), onclick: () => close() }, icon('x', 18))),
      stage,
      el('div', { class: 'scan-foot' },
        el('div', { class: 'scan-src' }, snapBtn,
          el('button', { type: 'button', class: 'soft', onclick: () => fileIn.click() }, icon('image', 17), el('span', {}, T('Da foto…'))), fileIn),
        thumbs,
        el('label', { class: 'inline-check' }, T('Filtro'), fsel),
        el('button', { type: 'button', class: 'soft', onclick: () => finish('images') }, T('Inserisci come immagini')),
        el('button', { type: 'button', class: 'primary', onclick: () => finish('pdf') }, icon('file-down', 16), el('span', {}, T('Inserisci come PDF')))));
    document.body.append(dlg);
    dlg.addEventListener('close', () => { stream?.getTracks().forEach(t => t.stop()); dlg.remove(); });
    fileIn.addEventListener('change', async () => {
      for (const f of fileIn.files) { try { await adjust(await createImageBitmap(f)); } catch (ex) { toast(ex.message, 4000); } }
      fileIn.value = '';
    });
    dlg.showModal();
    function close() { if (pages.length && !confirm(T('Chiudere senza inserire le pagine scansionate?'))) return; dlg.close(); }
    async function startCamera() {
      stage.replaceChildren(video);
      if (!navigator.mediaDevices?.getUserMedia) { status.textContent = T('Fotocamera non disponibile: usa “Da foto…”'); snapBtn.disabled = true; return; }
      try {
        stream ||= await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' }, width: { ideal: 3840 }, height: { ideal: 2160 } }, audio: false });
        video.srcObject = stream; await video.play().catch(() => {});
        status.textContent = T('Inquadra il foglio e premi Scatta');
        snapBtn.disabled = false;
      } catch { status.textContent = T('Fotocamera non disponibile: usa “Da foto…”'); snapBtn.disabled = true; }
    }
    async function snap() {
      if (!video.videoWidth) return;
      const c = canvas(video.videoWidth, video.videoHeight);
      c.getContext('2d').drawImage(video, 0, 0);
      await adjust(await createImageBitmap(c));
    }
    /** Corner adjustment of one photo, then straightening. */
    function adjust(bmp) {
      return new Promise(res => {
        const quad = detectPage(bmp);
        const view = el('div', { class: 'scan-adjust' });
        const cv = canvas(bmp.width, bmp.height);
        cv.getContext('2d').drawImage(bmp, 0, 0);
        const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
        svg.setAttribute('viewBox', `0 0 ${bmp.width} ${bmp.height}`); svg.setAttribute('class', 'scan-svg');
        const poly = document.createElementNS(svg.namespaceURI, 'polygon');
        svg.append(poly);
        const handles = quad.map((p, i) => {
          const c = document.createElementNS(svg.namespaceURI, 'circle');
          c.setAttribute('r', String(Math.max(bmp.width, bmp.height) / 45)); c.setAttribute('class', 'scan-h'); c.dataset.i = i;
          svg.append(c); return c;
        });
        const paint = () => {
          poly.setAttribute('points', quad.map(p => p.join(',')).join(' '));
          handles.forEach((c, i) => { c.setAttribute('cx', quad[i][0]); c.setAttribute('cy', quad[i][1]); });
        };
        let dragI = -1;
        svg.addEventListener('pointerdown', e => {
          const r = svg.getBoundingClientRect(), x = (e.clientX - r.left) * bmp.width / r.width, y = (e.clientY - r.top) * bmp.height / r.height;
          let best = -1, bd = Infinity;
          quad.forEach((p, i) => { const d = Math.hypot(p[0] - x, p[1] - y); if (d < bd) { bd = d; best = i; } });
          if (bd < Math.max(bmp.width, bmp.height) / 8) { dragI = best; svg.setPointerCapture(e.pointerId); }
        });
        svg.addEventListener('pointermove', e => {
          if (dragI < 0) return;
          const r = svg.getBoundingClientRect();
          quad[dragI] = [clamp((e.clientX - r.left) * bmp.width / r.width, 0, bmp.width), clamp((e.clientY - r.top) * bmp.height / r.height, 0, bmp.height)];
          paint();
        });
        svg.addEventListener('pointerup', () => { dragI = -1; });
        paint();
        const box = el('div', { class: 'scan-imgbox' }, cv, svg);
        view.append(box, el('div', { class: 'scan-adjust-bar' },
          el('span', { class: 'muted small-text' }, T('Trascina gli angoli sui bordi del foglio')),
          el('button', { type: 'button', class: 'soft small', onclick: () => { quad.splice(0, 4, [0, 0], [bmp.width, 0], [bmp.width, bmp.height], [0, bmp.height]); paint(); } }, T('Tutta l\'immagine')),
          el('button', { type: 'button', class: 'soft small', onclick: () => { startCamera(); res(); } }, T('Scarta')),
          el('button', { type: 'button', class: 'primary small', onclick: () => {
            const raw = warp(bmp, quad);
            const page = { raw, cv: applyFilter(copy(raw), filter) };
            pages.push(page);
            renderThumbs();
            bmp.close?.();
            startCamera();
            res();
          } }, T('Usa questa pagina'))));
        stage.replaceChildren(view);
        status.textContent = '';
      });
    }
    const copy = c => { const d = canvas(c.width, c.height); d.getContext('2d').drawImage(c, 0, 0); return d; };
    function refilter() { for (const p of pages) p.cv = applyFilter(copy(p.raw), filter); renderThumbs(); }
    function renderThumbs() {
      thumbs.replaceChildren(...pages.map((p, i) => {
        const t = canvas(80, 80 * p.cv.height / p.cv.width);
        t.getContext('2d').drawImage(p.cv, 0, 0, t.width, t.height);
        return el('div', { class: 'scan-thumb', title: T('Pagina {0}', i + 1) }, t, el('span', {}, String(i + 1)),
          el('button', { type: 'button', class: 'icon mini', title: T('Togli la pagina'), onclick: () => { pages.splice(i, 1); renderThumbs(); } }, icon('x', 12)));
      }));
      status.textContent = pages.length ? Tp(pages.length, '{0} pagina', '{0} pagine') : '';
    }
    async function finish(kind) {
      if (!pages.length) { toast(T('Nessuna pagina: scatta o scegli una foto')); return; }
      if (state.currentId !== noteId) { toast(T('La nota è cambiata: riapri lo scanner')); return; }
      dlg.close();
      const stamp = new Date().toISOString().slice(0, 16).replace('T', ' ').replace(':', '.');
      if (kind === 'pdf') {
        const jp = [];
        for (const p of pages) {
          const b = await toBlob(p.cv, 'image/jpeg', filter === 'bw' ? 0.7 : 0.82);
          jp.push({ jpeg: new Uint8Array(await b.arrayBuffer()), width: p.cv.width, height: p.cv.height });
        }
        const pdf = await jpegsToPdf(jp);
        const file = new File([pdf], T('Scansione {0}.pdf', stamp), { type: 'application/pdf' });
        await api.insertPdfs([file]);
      } else {
        const files = [];
        for (const [i, p] of pages.entries()) files.push(new File([await toBlob(p.cv, 'image/jpeg', 0.85)], `scan-${i + 1}.jpg`, { type: 'image/jpeg' }));
        await api.insertImages(files);
      }
      toast(Tp(pages.length, 'Scansione inserita (1 pagina): il testo viene riconosciuto in background', 'Scansione inserita ({0} pagine): il testo viene riconosciuto in background'), 5000);
    }
    startCamera();
  }

  /* ================================================================================
   * Screen clip: capture a screen/window, then select the area to keep
   * ================================================================================ */
  /** Desktop (Windows/macOS): native capture of the monitor under the mouse, with SecretClip hidden. */
  async function nativeCapture() {
    if (!api.isDesktop) return null;
    try {
      const b64 = await api.invoke('capture_screen');
      const bmp = await createImageBitmap(new Blob([api.C.fromB64(b64)], { type: 'image/png' }));
      const c = canvas(bmp.width, bmp.height);
      c.getContext('2d').drawImage(bmp, 0, 0);
      bmp.close?.();
      return c;
    } catch (ex) {
      if (String(ex?.message || ex) !== 'UNSUPPORTED') toast(T('Cattura non riuscita: {0}', ex?.message || ex), 5000);
      return null;
    }
  }
  async function screenClip({ fromShortcut = false } = {}) {
    if (!state.key) { toast(T('Sblocca SecretClip per fare un ritaglio dello schermo')); return; }
    let full = await nativeCapture();
    if (!full) {
      if (!navigator.mediaDevices?.getDisplayMedia) { toast(T('Cattura dello schermo non disponibile su questo dispositivo'), 5000); return; }
      if (fromShortcut) { toast(T('Qui la cattura parte dal menu Inserisci → Ritaglio dello schermo (il sistema chiede quale schermo o finestra condividere)'), 6000); return; }
      let stream;
      try { stream = await navigator.mediaDevices.getDisplayMedia({ video: { cursor: 'never' }, audio: false, preferCurrentTab: false, selfBrowserSurface: 'exclude' }); }
      catch { return; } // cancelled
      const v = el('video', { muted: true, playsinline: true });
      v.srcObject = stream;
      await v.play().catch(() => {});
      await new Promise(r => setTimeout(r, 250)); // first frames can be black
      full = canvas(v.videoWidth, v.videoHeight);
      full.getContext('2d').drawImage(v, 0, 0);
      stream.getTracks().forEach(t => t.stop());
    }
    const area = await selectArea(full);
    if (!area) return;
    const out = canvas(area[2], area[3]);
    out.getContext('2d').drawImage(full, area[0], area[1], area[2], area[3], 0, 0, area[2], area[3]);
    const file = new File([await toBlob(out, 'image/png')], 'screenshot.png', { type: 'image/png' });
    if (!api.inNote()) await api.createNote({ title: T('Ritaglio dello schermo {0}', new Date().toLocaleString()) });
    await api.insertImages([file]);
    toast(T('Ritaglio inserito: il testo viene riconosciuto in background'));
  }
  function selectArea(full) {
    return new Promise(res => {
      const view = canvas(full.width, full.height);
      view.className = 'clip-cv';
      const g = view.getContext('2d');
      let sel = null, start = null;
      const draw = () => {
        g.drawImage(full, 0, 0);
        g.fillStyle = 'rgba(0,0,0,.45)';
        g.beginPath(); g.rect(0, 0, full.width, full.height);
        if (sel) g.rect(sel[0], sel[1], sel[2], sel[3]);
        g.fill('evenodd');
        if (sel) { g.strokeStyle = '#fff'; g.lineWidth = Math.max(2, full.width / 800); g.setLineDash([10, 6]); g.strokeRect(sel[0], sel[1], sel[2], sel[3]); g.setLineDash([]); }
      };
      const p = e => { const r = view.getBoundingClientRect(); return [clamp((e.clientX - r.left) * full.width / r.width, 0, full.width), clamp((e.clientY - r.top) * full.height / r.height, 0, full.height)]; };
      view.addEventListener('pointerdown', e => { start = p(e); sel = null; view.setPointerCapture(e.pointerId); });
      view.addEventListener('pointermove', e => {
        if (!start) return;
        const q = p(e);
        sel = [Math.min(start[0], q[0]), Math.min(start[1], q[1]), Math.abs(q[0] - start[0]), Math.abs(q[1] - start[1])].map(Math.round);
        draw();
      });
      view.addEventListener('pointerup', () => { start = null; if (sel && (sel[2] < 8 || sel[3] < 8)) { sel = null; draw(); } okBtn.disabled = !sel; });
      const okBtn = el('button', { type: 'button', class: 'primary small', disabled: true, onclick: () => done(sel) }, T('Inserisci il ritaglio'));
      const dlg = el('dialog', { class: 'clip-dlg' },
        el('div', { class: 'clip-bar' }, icon('scissors', 16), el('span', {}, T('Trascina per scegliere la parte da tenere')),
          el('button', { type: 'button', class: 'soft small', onclick: () => done([0, 0, full.width, full.height]) }, T('Tutto lo schermo')),
          el('button', { type: 'button', class: 'soft small', onclick: () => done(null) }, T('Annulla')), okBtn),
        el('div', { class: 'clip-wrap' }, view));
      document.body.append(dlg);
      const done = v => { dlg.close(); dlg.remove(); res(v); };
      dlg.addEventListener('cancel', e => { e.preventDefault(); done(null); });
      draw();
      dlg.showModal();
    });
  }

  /* ---------- menus, commands, desktop shortcut ---------- */
  api.addInsertItems(() => [
    '-',
    { label: T('✏  Disegno a mano'), fn: newDrawing },
    { label: T('📷  Scansiona documento…'), fn: scanner },
    { label: T('✂  Ritaglio dello schermo…'), fn: screenClip },
  ]);
  api.addCommands([
    { label: 'Nuovo disegno a mano', icon: 'pen-tool', run: newDrawing, when: api.inNote, alias: 'draw ink sketch' },
    { label: 'Annota l\'immagine selezionata', icon: 'pencil', run: () => annotate(api.selectedImage()), when: () => api.inNote() && !!api.selectedImage(), alias: 'annotate image' },
    { label: 'Scansiona documento', icon: 'scan', run: scanner, when: api.inNote, alias: 'scan scanner camera' },
    { label: 'Ritaglio dello schermo', icon: 'scissors', run: screenClip, alias: 'screenshot screen clip' },
  ]);
  if (api.isDesktop) {
    window.__TAURI__?.event?.listen('screen-clip', () => screenClip({ fromShortcut: true })).catch(() => {});
    // global shortcut, next to the quick-note one in the settings
    const key = () => { const v = localStorage.getItem('sc.clipKey'); return v == null ? 'CommandOrControl+Alt+S' : v; };
    const inp = el('input', { type: 'text', placeholder: 'Ctrl+Alt+S', autocomplete: 'off', value: key().replace('CommandOrControl', api.IS_MAC ? 'Cmd' : 'Ctrl') });
    $('#quick-key').closest('label').after(el('label', {}, T('Ritaglio dello schermo (scorciatoia globale; vuoto = disattivata)'), inp));
    const reg = v => api.invoke('set_clip_shortcut', { accel: v }).catch(ex => toast(String(ex?.message || ex), 5000));
    reg(key());
    inp.addEventListener('change', () => {
      const v = inp.value.trim().replace(/^(Ctrl|Cmd|⌘)\+/i, 'CommandOrControl+');
      localStorage.setItem('sc.clipKey', v);
      reg(v);
    });
  }

  return { annotate, newDrawing, scanner, screenClip, inkEditor };
}
