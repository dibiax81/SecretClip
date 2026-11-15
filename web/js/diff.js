// SecretClip — word-by-word comparison of two texts (for version history and conflicts).
import { t as T } from './i18n.js';

const tokenize = t => (t || '').match(/\s+|[\p{L}\p{N}_]+|[^\s\p{L}\p{N}_]/gu) || [];

/**
 * Differences between a and b. Returns [{ op: '=', '-', '+', text }].
 * LCS with dynamic programming; very long texts: line comparison (faster).
 */
export function diff(a, b) {
  let ta = tokenize(a), tb = tokenize(b);
  if (ta.length * tb.length > 4_000_000) { ta = (a || '').split(/(?<=\n)/); tb = (b || '').split(/(?<=\n)/); }
  // common prefix and suffix: they cut the work a lot
  let pre = 0;
  while (pre < ta.length && pre < tb.length && ta[pre] === tb[pre]) pre++;
  let suf = 0;
  while (suf < ta.length - pre && suf < tb.length - pre && ta[ta.length - 1 - suf] === tb[tb.length - 1 - suf]) suf++;
  const A = ta.slice(pre, ta.length - suf), B = tb.slice(pre, tb.length - suf);
  const out = [];
  const push = (op, text) => {
    const last = out[out.length - 1];
    if (last && last.op === op) last.text += text; else if (text) out.push({ op, text });
  };
  push('=', ta.slice(0, pre).join(''));
  if (A.length * B.length > 4_000_000) { // still too large: all removed / all added
    push('-', A.join('')); push('+', B.join(''));
  } else {
    const n = A.length, m = B.length;
    const dp = Array.from({ length: n + 1 }, () => new Uint32Array(m + 1));
    for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) {
      dp[i][j] = A[i] === B[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
    }
    let i = 0, j = 0;
    while (i < n && j < m) {
      if (A[i] === B[j]) { push('=', A[i]); i++; j++; }
      else if (dp[i + 1][j] >= dp[i][j + 1]) push('-', A[i++]);
      else push('+', B[j++]);
    }
    while (i < n) push('-', A[i++]);
    while (j < m) push('+', B[j++]);
  }
  push('=', ta.slice(ta.length - suf).join(''));
  return out;
}

const esc = t => t.replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));

/** HTML with the removed (<del>) and added (<ins>) parts. side: 'both' | 'old' | 'new'. */
export function diffHtml(parts, side = 'both') {
  return parts.map(p => {
    if (p.op === '=') return esc(p.text);
    if (p.op === '-') return side === 'new' ? '' : `<del>${esc(p.text)}</del>`;
    return side === 'old' ? '' : `<ins>${esc(p.text)}</ins>`;
  }).join('').replace(/\n/g, '<br>');
}

/** Summary: words added and removed. */
export function diffStats(parts) {
  const words = t => (t.match(/[\p{L}\p{N}_]+/gu) || []).length;
  let added = 0, removed = 0;
  for (const p of parts) { if (p.op === '+') added += words(p.text); if (p.op === '-') removed += words(p.text); }
  return { added, removed };
}

/** Readable text of a note's HTML (line breaks between blocks), for comparison. */
export function htmlToPlain(html) {
  const doc = new DOMParser().parseFromString(html || '', 'text/html');
  doc.querySelectorAll('img').forEach(i => i.replaceWith(T('[immagine]')));
  doc.querySelectorAll('.pdf-att').forEach(p => p.replaceWith(`[PDF: ${p.getAttribute('data-name') || ''}]`));
  doc.querySelectorAll('[data-tex]').forEach(m => m.replaceWith(`$${m.getAttribute('data-tex')}$`));
  doc.querySelectorAll('.mermaid-block').forEach(m => m.replaceWith(T('[diagramma]') + '\n' + (m.getAttribute('data-src') || '')));
  doc.querySelectorAll('.secret').forEach(m => m.replaceWith(T('[testo cifrato]')));
  doc.querySelectorAll('ul.checklist > li').forEach(li => li.prepend(li.classList.contains('checked') ? '☑ ' : '☐ '));
  doc.querySelectorAll('br').forEach(b => b.replaceWith('\n'));
  doc.querySelectorAll('p, div, li, h1, h2, h3, h4, pre, blockquote, tr').forEach(b => b.append('\n'));
  doc.querySelectorAll('td, th').forEach(c => c.append(' | '));
  return doc.body.textContent.replace(/\n{3,}/g, '\n\n').trim();
}
