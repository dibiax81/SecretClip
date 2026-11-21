// SecretClip — automatic merge of two versions of a note (sync conflicts).
//
// The note is split into its top-level blocks (paragraphs, headings, lists, images, tables…) and a
// three-way merge is done against a common "base" version (from the version history):
//   • a block changed only on one side → that change is taken;
//   • the same change on both sides → taken once;
//   • different changes to the same part → both versions are kept, one after the other (nothing is lost).
// Without a base, the blocks common to both versions act as the base: additions from both sides are kept.

/** Top-level blocks of an HTML fragment, as normalised strings. */
export function splitBlocks(html) {
  const doc = new DOMParser().parseFromString(`<body>${html || ''}</body>`, 'text/html');
  const out = [];
  let loose = '';
  const flush = () => { if (loose.trim()) out.push(`<p>${loose.trim()}</p>`); loose = ''; };
  for (const n of doc.body.childNodes) {
    if (n.nodeType === 3) { loose += n.data.replace(/</g, '&lt;'); continue; }
    if (n.nodeType !== 1) continue;
    if (/^(B|I|U|S|EM|STRONG|SPAN|A|MARK|CODE|SUB|SUP|BR)$/.test(n.tagName)) { loose += n.outerHTML; continue; }
    flush();
    out.push(n.outerHTML);
  }
  flush();
  return out;
}

/** Pairs [i, j] of a longest common subsequence of a and b (block strings). */
function lcsPairs(a, b) {
  const n = a.length, m = b.length;
  if (n * m > 4_000_000) { // huge notes: only the common prefix/suffix
    const pairs = [];
    let i = 0;
    while (i < n && i < m && a[i] === b[i]) { pairs.push([i, i]); i++; }
    let k = 0;
    const tail = [];
    while (k < n - i && k < m - i && a[n - 1 - k] === b[m - 1 - k]) { tail.unshift([n - 1 - k, m - 1 - k]); k++; }
    return pairs.concat(tail);
  }
  const dp = Array.from({ length: n + 1 }, () => new Uint32Array(m + 1));
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) dp[i][j] = a[i] === b[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
  const pairs = [];
  let i = 0, j = 0;
  while (i < n && j < m) {
    if (a[i] === b[j]) { pairs.push([i, j]); i++; j++; }
    else if (dp[i + 1][j] >= dp[i][j + 1]) i++; else j++;
  }
  return pairs;
}

const same = (x, y) => x.length === y.length && x.every((v, i) => v === y[i]);

/**
 * Three-way merge of block lists. Returns { blocks, conflicts } where conflicts is the number of
 * parts changed differently on both sides (kept twice: version A, then version B).
 */
export function merge3(base, a, b) {
  const ma = new Map(lcsPairs(base, a)), mb = new Map(lcsPairs(base, b));
  // stable points: base blocks unchanged on both sides
  const stable = [];
  for (let i = 0; i < base.length; i++) if (ma.has(i) && mb.has(i)) stable.push([i, ma.get(i), mb.get(i)]);
  stable.push([base.length, a.length, b.length]); // sentinel
  const out = [];
  let conflicts = 0;
  let pi = 0, pa = 0, pb = 0;
  for (const [si, sa, sb] of stable) {
    const segO = base.slice(pi, si), segA = a.slice(pa, sa), segB = b.slice(pb, sb);
    if (same(segA, segO)) out.push(...segB);
    else if (same(segB, segO)) out.push(...segA);
    else if (same(segA, segB)) out.push(...segA);
    else {
      // both changed: blocks of B not already in A are added after A's version
      const inA = new Set(segA);
      const extraB = segB.filter(x => !inA.has(x));
      out.push(...segA, ...extraB);
      if (extraB.length && segA.some(x => !segO.includes(x))) conflicts++;
    }
    if (si < base.length) out.push(base[si]);
    pi = si + 1; pa = sa + 1; pb = sb + 1;
  }
  return { blocks: out, conflicts };
}

/** Merge two versions of a note's HTML. base may be null (unknown). */
export function mergeHtml(baseHtml, aHtml, bHtml) {
  const A = splitBlocks(aHtml), B = splitBlocks(bHtml);
  const O = baseHtml != null ? splitBlocks(baseHtml) : lcsPairs(A, B).map(([i]) => A[i]);
  const r = merge3(O, A, B);
  return { html: r.blocks.join(''), conflicts: r.conflicts, identical: same(A, B) };
}

/** Three-way choice for a single value (title): the side that changed wins; both changed → a. */
export function pick3(base, a, b) {
  if (a === b) return a;
  if (base != null && a === base) return b;
  return a;
}
