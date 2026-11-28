// SecretClip — speech-to-text worker (Whisper via Transformers.js / ONNX Runtime, on the device).
//
// The audio never leaves the device: it arrives here already decoded (16 kHz mono samples).
// What is downloaded, once and then kept in the browser cache:
//   • the ONNX Runtime engine (.wasm) from jsDelivr — checked against a pinned SHA-256 before use;
//   • the Whisper model weights from Hugging Face (onnx-community/whisper-*), plain data, not code.
// The JavaScript (Transformers.js and the ONNX loader) is part of SecretClip (vendor/transformers).

import { pipeline, env } from '../vendor/transformers/transformers.min.js';

const ORT_VERSION = '1.31.0-dev.20260914-8d85527a0';
const WASM_URL = `https://cdn.jsdelivr.net/npm/onnxruntime-web@${ORT_VERSION}/dist/ort-wasm-simd-threaded.jsep.wasm`;
const WASM_SHA256 = '62ff86b2f2fa3a79eb87a7e4720e8ea9051942bf975f314181bf7dcef2feac06';
const CACHE = 'secretclip-asr';
export const MODELS = { tiny: 'onnx-community/whisper-tiny', base: 'onnx-community/whisper-base', small: 'onnx-community/whisper-small' };

env.allowLocalModels = false;
env.useBrowserCache = true;

const hex = buf => [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, '0')).join('');
let wasmReady = null;
function prepareWasm() {
  return (wasmReady ||= (async () => {
    const cache = await caches.open(CACHE);
    let res = await cache.match(WASM_URL);
    let fresh = false;
    if (!res) {
      post({ type: 'progress', status: 'engine', loaded: 0, total: 0 });
      res = await fetch(WASM_URL, { cache: 'no-store', credentials: 'omit' });
      if (!res.ok) throw new Error(`engine download ${res.status}`);
      fresh = true;
    }
    const buf = await res.arrayBuffer();
    if (hex(await crypto.subtle.digest('SHA-256', buf)) !== WASM_SHA256) {
      await cache.delete(WASM_URL);
      throw new Error('INTEGRITY');
    }
    if (fresh) await cache.put(WASM_URL, new Response(buf, { headers: { 'Content-Type': 'application/wasm' } }));
    const url = URL.createObjectURL(new Blob([buf], { type: 'application/wasm' }));
    env.backends.onnx.wasm.wasmPaths = { mjs: new URL('../vendor/transformers/ort-wasm-simd-threaded.jsep.mjs', import.meta.url).href, wasm: url };
    env.backends.onnx.wasm.numThreads = self.crossOriginIsolated ? Math.min(4, navigator.hardwareConcurrency || 2) : 1;
  })().catch(ex => { wasmReady = null; throw ex; }));
}

const pipes = new Map();
async function getPipe(model) {
  if (!pipes.has(model)) {
    pipes.set(model, (async () => {
      await prepareWasm();
      return pipeline('automatic-speech-recognition', MODELS[model] || MODELS.base, {
        dtype: 'q8', device: 'wasm',
        progress_callback: p => { if (p.status === 'progress') post({ type: 'progress', status: 'model', file: p.file, loaded: p.loaded, total: p.total }); },
      });
    })().catch(ex => { pipes.delete(model); throw ex; }));
  }
  return pipes.get(model);
}

function post(m) { self.postMessage(m); }

self.onmessage = async e => {
  const { id, audio, model, language } = e.data;
  try {
    const asr = await getPipe(model);
    post({ type: 'progress', status: 'transcribing' });
    const out = await asr(audio, {
      task: 'transcribe', language: language || null,
      chunk_length_s: 30, stride_length_s: 5, return_timestamps: true,
    });
    post({ type: 'done', id, text: out.text || '', chunks: (out.chunks || []).map(c => ({ t: c.timestamp?.[0] ?? 0, text: c.text })) });
  } catch (ex) {
    post({ type: 'error', id, message: String(ex?.message || ex) });
  }
};
