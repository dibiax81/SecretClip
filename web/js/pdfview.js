// SecretClip — PDF attachments (pdf.js, all local).
// - analyze(): page count, thumbnail of the first page, text of each page
// - ocrPages(): pages without text (scans) are rendered and passed to the existing OCR
// - openViewer(): full-screen viewer with zoom and download


import { t as T, tp as Tp, translateDom } from './i18n.js';
let pdfjsP;
function loadPdfjs() {
  if (!pdfjsP) {
    pdfjsP = import('../vendor/pdfjs/pdf.min.mjs').then(m => {
      m.GlobalWorkerOptions.workerSrc = new URL('../vendor/pdfjs/pdf.worker.min.mjs', import.meta.url).href;
      return m;
    });
  }
  return pdfjsP;
}
const base = p => new URL('../vendor/pdfjs/' + p, import.meta.url).href;

export async function openPdf(bytes) {
  const pdfjs = await loadPdfjs();
  const task = pdfjs.getDocument({
    data: bytes.slice(0), // pdf.js transfers the buffer to the worker: work on a copy
    cMapUrl: base('cmaps/'), cMapPacked: true,
    standardFontDataUrl: base('standard_fonts/'),
    wasmUrl: base('wasm/'), iccUrl: base('iccs/'),
    isEvalSupported: false, enableXfa: false,
  });
  const doc = await task.promise;
  doc.close = () => task.destroy(); // in pdf.js v6 the document is closed through the "loading task"
  return doc;
}

async function renderPage(page, scale) {
  const vp = page.getViewport({ scale });
  const canvas = document.createElement('canvas');
  canvas.width = Math.ceil(vp.width); canvas.height = Math.ceil(vp.height);
  await page.render({ canvas, viewport: vp }).promise;
  return canvas;
}

/** Analyse the PDF: { pages, thumb (dataURL), texts: [text per page] }. */
export async function analyze(bytes, maxPages = 200) {
  const doc = await openPdf(bytes);
  try {
    const first = await doc.getPage(1);
    const w = first.getViewport({ scale: 1 }).width;
    const thumb = (await renderPage(first, 180 / w)).toDataURL('image/jpeg', 0.8);
    const texts = [];
    for (let i = 1; i <= Math.min(doc.numPages, maxPages); i++) {
      const page = i === 1 ? first : await doc.getPage(i);
      const tc = await page.getTextContent();
      texts.push(tc.items.map(it => it.str + (it.hasEOL ? '\n' : '')).join(' ').replace(/[ \t]+/g, ' ').trim());
    }
    return { pages: doc.numPages, thumb, texts };
  } finally { doc.close(); }
}

/** OCR of the given pages (numbers from 1). recognize = function of the existing OCR. */
export async function ocrPages(bytes, pageNums, recognize, onProgress = () => {}) {
  const doc = await openPdf(bytes);
  const out = {};
  try {
    for (const [k, n] of pageNums.entries()) {
      onProgress(k + 1, pageNums.length);
      const page = await doc.getPage(n);
      const w = page.getViewport({ scale: 1 }).width;
      const canvas = await renderPage(page, Math.min(3, 1800 / w));
      out[n] = (await recognize(canvas.toDataURL('image/png'))).text || '';
    }
  } finally { doc.close(); }
  return out;
}

/** Full-screen viewer. */
export async function openViewer(bytes, name, { onDownload } = {}) {
  const dlg = document.createElement('dialog');
  dlg.className = 'pdf-viewer';
  dlg.innerHTML = `<div class="pv-bar">
      <strong class="pv-name"></strong><span class="pv-info muted"></span>
      <span class="pv-spacer"></span>
      <button type="button" class="small" data-z="-1" title="Riduci">−</button>
      <button type="button" class="small" data-z="1" title="Ingrandisci">＋</button>
      <button type="button" class="small" data-act="dl">⬇ Scarica</button>
      <button type="button" class="small primary" data-act="close">Chiudi</button>
    </div><div class="pv-pages"></div>`;
  translateDom(dlg);
  document.body.append(dlg);
  dlg.querySelector('.pv-name').textContent = name;
  const pagesBox = dlg.querySelector('.pv-pages');
  let zoom = 1;
  let doc = null;
  let gen = 0;
  const close = () => { gen++; doc?.close(); dlg.close(); dlg.remove(); };
  dlg.addEventListener('cancel', e => { e.preventDefault(); close(); });
  dlg.querySelector('[data-act="close"]').onclick = close;
  dlg.querySelector('[data-act="dl"]').onclick = () => onDownload?.();
  dlg.querySelectorAll('[data-z]').forEach(b => { b.onclick = () => { zoom = Math.max(0.5, Math.min(3, zoom + Number(b.dataset.z) * 0.25)); draw(); }; });
  dlg.showModal();

  async function draw() {
    const my = ++gen;
    pagesBox.replaceChildren();
    const avail = Math.min(pagesBox.clientWidth - 32, 1000);
    for (let i = 1; i <= doc.numPages; i++) {
      if (my !== gen) return;
      const page = await doc.getPage(i);
      const w = page.getViewport({ scale: 1 }).width;
      const scale = (avail / w) * zoom * (window.devicePixelRatio || 1);
      const canvas = await renderPage(page, scale);
      if (my !== gen) return;
      canvas.style.width = `${canvas.width / (window.devicePixelRatio || 1)}px`;
      pagesBox.append(canvas);
    }
  }
  try {
    doc = await openPdf(bytes);
    dlg.querySelector('.pv-info').textContent = ' · ' + Tp(doc.numPages, '{0} pagina', '{0} pagine');
    await draw();
  } catch (ex) {
    pagesBox.textContent = T('Impossibile aprire il PDF: ') + ex.message;
  }
}
