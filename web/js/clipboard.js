// SecretClip — "private" clipboard.
//
// When you copy or cut something from the app (note text, title, link…), after N seconds the clipboard
// is cleared.
// - Desktop app: the copy goes through the native side, which keeps it out of the Windows clipboard
//   history (Win+V) and the cloud clipboard; when time is up it clears the clipboard ONLY if it still holds
//   what you copied from SecretClip (a copy made later in another app is left alone).
// - Web/PWA: the browser lets the page write to the clipboard only while it is in the foreground.
//   When time is up, if SecretClip is in the foreground the clipboard is cleared; otherwise clearing
//   is skipped (clearing it on return would erase what you copied elsewhere in the meantime).
// The clipboard is also cleared when you lock the vault.


import { t as T } from './i18n.js';
import { portableHtml } from './paste.js';
export function initSecureClipboard({ root, isDesktop, invoke, getSeconds, toast }) {
  let last = null;   // text copied from SecretClip, only in RAM
  let timer = null;

  function selectionPayload(target) {
    // text fields (title, search, tags)
    if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA') && target.type !== 'password') {
      const { selectionStart: a, selectionEnd: b } = target;
      if (a == null || a === b) return null;
      return { text: target.value.slice(a, b), html: '', field: target, range: [a, b] };
    }
    const sel = getSelection();
    if (!sel.rangeCount || sel.isCollapsed) return null;
    const box = document.createElement('div');
    for (let i = 0; i < sel.rangeCount; i++) box.append(sel.getRangeAt(i).cloneContents());
    // remove the temporary interface states
    box.querySelectorAll('.blk-sel, .img-sel, .broken, .trashed').forEach(e => e.classList.remove('blk-sel', 'img-sel', 'broken', 'trashed'));
    // colours, highlights and code blocks as inline styles: they keep their look in Word, Outlook, Gmail…
    return { text: sel.toString(), html: portableHtml(box.innerHTML), field: null };
  }

  function arm(text) {
    last = text;
    clearTimeout(timer);
    const s = getSeconds();
    if (s > 0) {
      timer = setTimeout(() => clearNow(false), s * 1000);
      toast(T("📋 Copiato · gli appunti si svuotano tra {0} s", s), 2200);
    }
  }

  /** Clear the clipboard if it still holds the last copy made by SecretClip. */
  async function clearNow(force = true) {
    clearTimeout(timer); timer = null;
    const expected = last;
    if (expected == null) return false;
    last = null;
    try {
      if (isDesktop) return await invoke('clipboard_clear_if', { expected });
      if (!document.hasFocus() && !force) return false; // see the note at the top of the file
      await navigator.clipboard.writeText('');
      return true;
    } catch { return false; }
  }

  function onCopy(e, cut) {
    if (!root.contains(e.target) && e.target !== document.body) return;
    const p = selectionPayload(e.target.nodeType === 1 ? e.target : e.target.parentElement);
    if (!p || !p.text) return;
    if (isDesktop) {
      // content in the event too (immediate copy), then the version kept out of the history
      e.preventDefault();
      e.clipboardData.setData('text/plain', p.text);
      if (p.html) e.clipboardData.setData('text/html', p.html);
      invoke('clipboard_set', { text: p.text, html: p.html || null }).catch(() => {});
      if (cut) {
        if (p.field) {
          p.field.setRangeText('', p.range[0], p.range[1], 'start');
          p.field.dispatchEvent(new Event('input', { bubbles: true }));
        } else document.execCommand('delete');
      }
    }
    else if (p.html) {
      // web: our clipboard content (with the portable formatting) instead of the browser's
      e.preventDefault();
      e.clipboardData.setData('text/plain', p.text);
      e.clipboardData.setData('text/html', p.html);
      if (cut) document.execCommand('delete');
    }
    arm(p.text);
  }

  document.addEventListener('copy', e => onCopy(e, false), true);
  document.addEventListener('cut', e => onCopy(e, true), true);

  /** For copies made by code (e.g. "Copy link" in the menu). */
  async function copyText(text) {
    if (isDesktop) {
      try {
        await invoke('clipboard_set', { text, html: null });
        arm(text);
        if (!(getSeconds() > 0)) toast(T('📋 Copiato'), 1800);
        return;
      } catch { /* below */ }
    }
    try { await navigator.clipboard.writeText(text); }
    catch {
      const ta = Object.assign(document.createElement('textarea'), { value: text });
      document.body.append(ta); ta.select(); document.execCommand('copy'); ta.remove();
    }
    arm(text);
    if (!(getSeconds() > 0)) toast(T('📋 Copiato'), 1800);
  }

  return { clearNow, copyText };
}
