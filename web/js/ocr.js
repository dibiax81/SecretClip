// SecretClip — local OCR with Tesseract.js (WebAssembly).
// Everything runs in the browser: images are NOT sent to any external service.
// Engine and models (Italian + English) live in vendor/tesseract and are loaded
// only on first use (~6 MB downloaded from your own server, then cached).


import { t as T } from './i18n.js';
const BASE = new URL('../vendor/tesseract/', import.meta.url);
let workerPromise = null;
let progressCb = null;

function loadScript(src) {
  if (window.Tesseract) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = src;
    s.onload = resolve;
    s.onerror = () => reject(new Error(T('Impossibile caricare il motore OCR')));
    document.head.appendChild(s);
  });
}

const STATUS_IT = {
  'loading tesseract core': T('caricamento motore'),
  'initializing tesseract': T('avvio motore'),
  'loading language traineddata': T('caricamento modelli lingua'),
  'loading language traineddata (from cache)': T('caricamento modelli lingua'),
  'initializing api': 'inizializzazione',
  'recognizing text': T('riconoscimento testo'),
};

function getWorker() {
  if (!workerPromise) {
    workerPromise = (async () => {
      await loadScript(new URL('tesseract.min.js', BASE).href);
      return window.Tesseract.createWorker(['ita', 'eng'], 1 /* LSTM */, {
        workerPath: new URL('worker.min.js', BASE).href,
        corePath: new URL('core', BASE).href,
        langPath: new URL('lang', BASE).href,
        workerBlobURL: false,           // CSP-compatible (no blob:)
        logger: m => progressCb?.({
          status: STATUS_IT[m.status] || m.status,
          progress: Math.round((m.progress || 0) * 100),
        }),
      });
    })().catch(err => { workerPromise = null; throw err; });
  }
  return workerPromise;
}

let queue = Promise.resolve();

/**
 * Recognise the text in an image (data URL, Blob or <img> element).
 * Requests are queued: one recognition at a time.
 */
export function recognize(image, onProgress) {
  const job = queue.then(async () => {
    progressCb = onProgress;
    try {
      const worker = await getWorker();
      const { data } = await worker.recognize(image);
      return { text: (data.text || '').replace(/[ \t]+\n/g, '\n').trim(), confidence: Math.round(data.confidence || 0) };
    } finally { progressCb = null; }
  });
  queue = job.catch(() => {});
  return job;
}

/** Release the worker (and the images in memory), e.g. when the vault is locked. */
export async function terminate() {
  const p = workerPromise;
  workerPromise = null;
  if (p) { try { (await p).terminate(); } catch { /* ignore */ } }
}
