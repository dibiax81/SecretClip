// SecretClip — views and organisation:
//   • Home page (Evernote): recent and pinned notes, tasks due, reminders, a scratch pad.
//   • Sub-pages (OneNote): actions to nest a note under another one, breadcrumb.
//   • Graph of the links between notes (Joplin/Obsidian).
//   • Custom CSS (Joplin's userstyle.css).
//   • Location of a note (Joplin "geolocation").
//   • Raw Markdown editing of a note (Joplin's Markdown editor).
//   • Print / PDF of a whole notebook.

import { t as T, tp as Tp, locale } from './i18n.js';
import { icon } from './icons.js';
import { htmlToMarkdown, markdownToNoteHtml } from './importers.js';
import { bucketOf } from './tasks.js';

export function initViews(api) {
  const { el, state, $, toast, embeds } = api;
  const name = n => n.title || api.noteTexts(n).text.slice(0, 50) || T('Senza titolo');

  /* ================================================================================
   * Home page: shown in the editor area when no note is open
   * ================================================================================ */
  const home = el('div', { class: 'home', hidden: true });
  $('#editor-empty').after(home);
  let scratchTimer = null;
  const scratchItem = () => api.state.items.get(scratchId());
  const scratchId = () => [...state.items.values()].find(i => i.type === 'scratch')?.id || null;

  function card(title, ico, body, extra = null) {
    return el('section', { class: 'home-card' }, el('h3', {}, icon(ico, 16), el('span', {}, title), extra || ''), body);
  }
  function noteLink(n) {
    return el('button', { type: 'button', class: 'home-note', onclick: () => api.openNote(n.id) },
      icon(n.protected ? 'lock' : 'file-text', 14), el('span', { class: 'hn-t' }, name(n)), el('span', { class: 'hn-d' }, api.fmtDate(n.updatedAt)));
  }
  function renderHome() {
    const show = !!state.key && !state.currentId && homeOn();
    home.hidden = !show;
    $('#editor-empty').classList.toggle('with-home', show);
    if (!show) return;
    const hour = new Date().getHours();
    const greet = hour < 12 ? T('Buongiorno') : hour < 18 ? T('Buon pomeriggio') : T('Buonasera');
    const today = new Date().toLocaleDateString(locale, { weekday: 'long', day: 'numeric', month: 'long' });
    const recent = api.recentIds().map(id => state.items.get(id)).filter(Boolean).slice(0, 6);
    const recentList = recent.length ? recent : api.notes().slice(0, 6);
    const pinned = api.notes().filter(n => n.pinned).slice(0, 6);
    const { tasks } = ext().tasks.collect();
    const due = tasks.filter(t => !t.done && t.due != null && ['overdue', 'today', 'tomorrow', 'week'].includes(bucketOf(t.due))).sort((a, b) => a.due - b.due).slice(0, 8);
    const openCount = tasks.filter(t => !t.done).length;
    const rem = api.notes().filter(n => n.remindAt && !n.reminderDone).sort((a, b) => a.remindAt - b.remindAt).slice(0, 5);
    const scratch = el('textarea', { class: 'scratch', placeholder: T('Appunti veloci… (cifrati come tutto il resto)'), spellcheck: 'true' });
    scratch.value = scratchItem()?.text || '';
    scratch.addEventListener('input', () => {
      clearTimeout(scratchTimer);
      scratchTimer = setTimeout(async () => {
        const cur = scratchItem();
        await api.saveItem({ ...(cur || { id: api.C.randomId(), type: 'scratch' }), text: scratch.value });
      }, 700);
    });
    const toNote = el('button', { type: 'button', class: 'linkish small', onclick: async () => {
      if (!scratch.value.trim()) return;
      const html = scratch.value.split(/\n/).map(l => `<p>${api.escapeHTML(l) || '<br>'}</p>`).join('');
      await api.createNote({ title: T('Appunti del {0}', new Date().toLocaleDateString(locale)), html });
      scratch.value = '';
      const cur = scratchItem(); if (cur) await api.saveItem({ ...cur, text: '' });
    } }, T('Trasforma in nota'));
    const taskRows = due.length ? el('div', { class: 'home-list' }, ...due.map(t => el('div', { class: 'home-task ' + bucketOf(t.due) },
      el('button', { type: 'button', class: 'task-cb', title: T('Segna come fatta'), onclick: async e => {
        e.currentTarget.classList.add('on');
        await ext().tasks.toggle(t.note.id, t.index, true);
        setTimeout(() => { api.renderSidebar(); renderHome(); }, 300);
      } }, icon('check', 13)),
      el('button', { type: 'button', class: 'linkish ht-text', onclick: () => ext().tasks.openAt(t.note.id, t.index) }, t.text),
      el('span', { class: 'task-due ' + bucketOf(t.due) }, new Date(t.due).toLocaleDateString(locale, { day: 'numeric', month: 'short' })))))
      : el('p', { class: 'muted small-text' }, openCount ? Tp(openCount, 'Nessuna scadenza vicina · {0} attività da fare', 'Nessuna scadenza vicina · {0} attività da fare') : T('Nessuna attività in scadenza.'));
    home.replaceChildren(
      el('div', { class: 'home-head' },
        el('div', {}, el('h2', {}, greet), el('p', { class: 'muted' }, today.charAt(0).toUpperCase() + today.slice(1))),
        el('div', { class: 'home-actions' },
          el('button', { type: 'button', class: 'primary small', onclick: () => api.newNote() }, icon('plus', 15), el('span', {}, T('Nota'))),
          el('button', { type: 'button', class: 'soft small', onclick: () => ext().palette.open(), title: T('Vai a… (Ctrl+K)') }, icon('command', 15), el('span', {}, T('Vai a…'))),
          el('button', { type: 'button', class: 'soft small', onclick: openGraph }, icon('network', 15), el('span', {}, T('Grafo'))))),
      el('div', { class: 'home-grid' },
        card(T('Appunti veloci'), 'pencil', scratch, toNote),
        card(T('Attività in scadenza'), 'list-todo', taskRows, el('button', { type: 'button', class: 'linkish small', onclick: () => api.selectNb('__tasks') }, T('Tutte'))),
        card(T('Recenti'), 'history', recentList.length ? el('div', { class: 'home-list' }, ...recentList.map(noteLink)) : el('p', { class: 'muted small-text' }, T('Nessuna nota ancora.'))),
        pinned.length ? card(T('Fissate'), 'pin', el('div', { class: 'home-list' }, ...pinned.map(noteLink))) : '',
        rem.length ? card(T('Promemoria'), 'alarm', el('div', { class: 'home-list' }, ...rem.map(n => el('button', { type: 'button', class: 'home-note' + (n.remindAt <= Date.now() ? ' due' : ''), onclick: () => api.openNote(n.id) },
          icon('alarm', 14), el('span', { class: 'hn-t' }, name(n)), el('span', { class: 'hn-d' }, api.fmtDate(n.remindAt)))))) : ''));
  }
  const homeOn = () => { try { return localStorage.getItem('sc.home') !== '0'; } catch { return true; } };
  const ext = () => api.ext;
  // show/hide whenever the editor closes or opens
  new MutationObserver(() => renderHome()).observe($('#editor-wrap'), { attributes: true, attributeFilter: ['hidden'] });
  (api.ext.afterRender ||= []).push(() => { if (!home.hidden || (!state.currentId && homeOn())) renderHome(); });
  api.onLock(() => { home.hidden = true; home.replaceChildren(); clearTimeout(scratchTimer); });
  const homeBtn = el('button', { class: 'nav-item home-nav', onclick: () => { api.closeEditor(); $('#screen-app').classList.add('show-editor'); $('#screen-app').classList.remove('show-side'); renderHome(); } },
    el('span', {}, icon('house', 17), el('span', {}, T('Home'))));
  $('.sidebar [data-nb="__all"]').before(homeBtn);

  /* ================================================================================
   * Sub-pages
   * ================================================================================ */
  async function setParent(id, parentId) {
    await api.flushSave();
    const n = state.items.get(id);
    if (!n) return;
    // no loops: the new parent can't be the note itself or one of its descendants
    for (let p = parentId, g = 0; p && g < 20; p = state.items.get(p)?.parentId, g++) if (p === id) throw new Error(T('Una nota non può diventare sotto-pagina di una sua sotto-pagina'));
    const { parentId: _p, ...rest } = n;
    const parent = parentId ? state.items.get(parentId) : null;
    let saved = await api.saveItem(parentId ? { ...rest, parentId } : rest);
    // a sub-page lives in the notebook of its parent
    if (parent && (parent.notebookId || null) !== (n.notebookId || null)) {
      try { await api.moveNote(id, parent.notebookId || null, { quiet: true }); saved = state.items.get(id); } catch (ex) { toast(ex.message, 5000); }
    }
    api.renderAll();
    if (id === state.currentId) api.renderNoteBanners(saved);
  }
  async function newSubpage() {
    const parent = api.currentNote();
    if (!parent) return;
    await api.flushSave();
    const n = await api.createNote({ notebookId: parent.notebookId || null, extra: { parentId: parent.id } });
    if (n) $('#note-title').focus();
  }
  function chooseParent() {
    const n = api.currentNote();
    if (!n) return;
    const banned = new Set([n.id]);
    const walk = id => { for (const c of api.allNotes()) if (c.parentId === id && !banned.has(c.id)) { banned.add(c.id); walk(c.id); } };
    walk(n.id);
    const cands = api.notes().filter(o => !banned.has(o.id)).sort((a, b) => name(a).localeCompare(name(b), locale));
    const labels = [T('— Primo livello (nessuna) —'), ...cands.map(o => name(o) + (o.notebookId ? '  ·  ' + api.nbPath(o.notebookId) : ''))];
    const cur = cands.findIndex(o => o.id === n.parentId);
    embeds.openDialog({
      title: T('Sotto-pagina di…'),
      help: T('La nota compare rientrata sotto quella scelta, nello stesso quaderno. Le sotto-pagine si possono comprimere con la freccia accanto alla nota principale.'),
      fields: [{ name: 'p', label: T('Nota principale'), type: 'select', options: labels, value: labels[cur + 1] }],
      buttons: [{ label: T('Annulla') }, { label: T('Applica'), cls: 'primary', fn: async i => {
        const idx = labels.indexOf(i.p.value) - 1;
        await setParent(n.id, idx >= 0 ? cands[idx].id : null);
      } }],
    });
  }
  api.addBanner((n, box) => {
    const parent = n.parentId && state.items.get(n.parentId);
    const kids = api.notes().filter(c => c.parentId === n.id);
    if (!parent && !kids.length) return;
    const chain = [];
    for (let p = parent, g = 0; p && g < 8; p = state.items.get(p.parentId), g++) chain.unshift(p);
    box.append(el('div', { class: 'crumbs' }, icon('corner-down-right', 14),
      ...chain.flatMap(p => [el('button', { type: 'button', class: 'linkish', onclick: () => api.openNote(p.id) }, name(p)), el('span', { class: 'sep' }, '›')]),
      el('b', {}, name(n)),
      kids.length ? el('span', { class: 'crumb-kids' }, ' · ', Tp(kids.length, '{0} sotto-pagina', '{0} sotto-pagine'), ': ',
        ...kids.slice(0, 6).map(k => el('button', { type: 'button', class: 'linkish', onclick: () => api.openNote(k.id) }, name(k)))) : ''));
  });

  /* ================================================================================
   * Graph of the links between notes (canvas, simple force layout)
   * ================================================================================ */
  let graphDlg;
  function linksOf(n) {
    const out = new Set();
    for (const m of api.readableHtml(n).matchAll(/href="#note:([0-9a-f]{8,64})"/g)) if (m[1] !== n.id) out.add(m[1]);
    return out;
  }
  function openGraph() {
    const all = api.notes();
    const byId = new Map(all.map(n => [n.id, n]));
    const edges = [];
    for (const n of all) for (const t of linksOf(n)) if (byId.has(t)) edges.push([n.id, t]);
    for (const n of all) if (n.parentId && byId.has(n.parentId)) edges.push([n.parentId, n.id, 'sub']);
    graphDlg?.remove();
    const cv = el('canvas', { class: 'graph-cv' });
    const onlyLinked = el('input', { type: 'checkbox', checked: true });
    const info = el('span', { class: 'muted small-text' });
    graphDlg = el('dialog', { class: 'graph-dlg' },
      el('div', { class: 'graph-head' }, icon('network', 18), el('b', {}, T('Grafo dei collegamenti')),
        el('label', { class: 'inline-check' }, onlyLinked, T('Solo note collegate')), info,
        el('button', { type: 'button', class: 'icon', title: T('Chiudi'), onclick: () => graphDlg.close() }, icon('x', 18))),
      cv,
      el('div', { class: 'graph-foot muted small-text' }, T('Clic su un nodo: apre la nota · trascina i nodi · rotella: zoom · trascina lo sfondo: sposta')));
    document.body.append(graphDlg);
    graphDlg.addEventListener('close', () => { cancelAnimationFrame(raf); graphDlg.remove(); graphDlg = null; });
    graphDlg.showModal();

    const deg = new Map();
    for (const [a, b] of edges) { deg.set(a, (deg.get(a) || 0) + 1); deg.set(b, (deg.get(b) || 0) + 1); }
    let nodes = [], nodeMap = new Map();
    const build = () => {
      const keep = all.filter(n => !onlyLinked.checked || deg.get(n.id) || n.id === state.currentId);
      nodes = keep.map((n, i) => {
        const a = i * 2.4, r = 20 + 12 * Math.sqrt(i);
        return { id: n.id, n, x: Math.cos(a) * r, y: Math.sin(a) * r, vx: 0, vy: 0, d: deg.get(n.id) || 0 };
      });
      nodeMap = new Map(nodes.map(x => [x.id, x]));
      info.textContent = Tp(nodes.length, '{0} nota', '{0} note') + ' · ' + Tp(edges.filter(([a, b]) => nodeMap.has(a) && nodeMap.has(b)).length, '{0} collegamento', '{0} collegamenti');
      heat = 1;
    };
    onlyLinked.addEventListener('change', build);
    let heat = 1, raf = 0, zoom = 1, ox = 0, oy = 0, drag = null, hover = null, moved = false;
    const g = cv.getContext('2d');
    const css = getComputedStyle(document.documentElement);
    const col = v => css.getPropertyValue(v).trim() || '#888';
    function size() {
      const r = cv.getBoundingClientRect(), dpr = devicePixelRatio || 1;
      cv.width = r.width * dpr; cv.height = r.height * dpr;
      g.setTransform(dpr, 0, 0, dpr, 0, 0);
    }
    function step() {
      if (heat > 0.02) {
        const k = 60;
        for (let i = 0; i < nodes.length; i++) {
          const a = nodes[i];
          for (let j = i + 1; j < nodes.length; j++) {
            const b = nodes[j];
            let dx = a.x - b.x, dy = a.y - b.y, d2 = dx * dx + dy * dy + 0.01;
            if (d2 > 250000) continue;
            const f = (k * k) / d2;
            a.vx += dx * f * 0.02; a.vy += dy * f * 0.02; b.vx -= dx * f * 0.02; b.vy -= dy * f * 0.02;
          }
          a.vx -= a.x * 0.002; a.vy -= a.y * 0.002; // gentle pull to the centre
        }
        for (const [s, t] of edges) {
          const a = nodeMap.get(s), b = nodeMap.get(t);
          if (!a || !b) continue;
          const dx = b.x - a.x, dy = b.y - a.y, d = Math.hypot(dx, dy) || 1;
          const f = (d - k) * 0.01;
          a.vx += dx / d * f * d * 0.05; a.vy += dy / d * f * d * 0.05; b.vx -= dx / d * f * d * 0.05; b.vy -= dy / d * f * d * 0.05;
        }
        for (const a of nodes) {
          if (a === drag?.node) { a.vx = a.vy = 0; continue; }
          a.x += Math.max(-20, Math.min(20, a.vx * heat)); a.y += Math.max(-20, Math.min(20, a.vy * heat));
          a.vx *= 0.6; a.vy *= 0.6;
        }
        heat *= 0.992;
      }
      draw();
      raf = requestAnimationFrame(step);
    }
    const toScreen = (x, y) => { const r = cv.getBoundingClientRect(); return [r.width / 2 + (x + ox) * zoom, r.height / 2 + (y + oy) * zoom]; };
    const toWorld = (sx, sy) => { const r = cv.getBoundingClientRect(); return [(sx - r.width / 2) / zoom - ox, (sy - r.height / 2) / zoom - oy]; };
    const rad = a => 5 + Math.min(10, Math.sqrt(a.d) * 2.5);
    function draw() {
      const r = cv.getBoundingClientRect();
      g.clearRect(0, 0, r.width, r.height);
      g.lineWidth = 1;
      for (const [s, t, kind] of edges) {
        const a = nodeMap.get(s), b = nodeMap.get(t);
        if (!a || !b) continue;
        const [x1, y1] = toScreen(a.x, a.y), [x2, y2] = toScreen(b.x, b.y);
        g.strokeStyle = hover && (hover === a || hover === b) ? col('--accent') : col('--line-2');
        g.setLineDash(kind === 'sub' ? [4, 4] : []);
        g.beginPath(); g.moveTo(x1, y1); g.lineTo(x2, y2); g.stroke();
      }
      g.setLineDash([]);
      g.font = '12px Inter, system-ui, sans-serif';
      for (const a of nodes) {
        const [x, y] = toScreen(a.x, a.y);
        g.fillStyle = a.n.notebookId ? api.nbColor(a.n.notebookId) : col('--muted');
        g.beginPath(); g.arc(x, y, rad(a) * Math.sqrt(zoom), 0, 7); g.fill();
        if (a.id === state.currentId || a === hover) { g.strokeStyle = col('--accent'); g.lineWidth = 3; g.stroke(); g.lineWidth = 1; }
        if (zoom > 0.6 || a === hover || a.d > 3) {
          g.fillStyle = col('--fg');
          g.fillText(name(a.n).slice(0, 40), x + rad(a) + 4, y + 4);
        }
      }
    }
    const pick = (sx, sy) => {
      const [wx, wy] = toWorld(sx, sy);
      let best = null, bd = Infinity;
      for (const a of nodes) { const d = Math.hypot(a.x - wx, a.y - wy); if (d < rad(a) + 6 / zoom && d < bd) { bd = d; best = a; } }
      return best;
    };
    cv.addEventListener('pointerdown', e => {
      const r = cv.getBoundingClientRect();
      const node = pick(e.clientX - r.left, e.clientY - r.top);
      drag = { node, x: e.clientX, y: e.clientY, ox, oy };
      moved = false;
      cv.setPointerCapture(e.pointerId);
    });
    cv.addEventListener('pointermove', e => {
      const r = cv.getBoundingClientRect();
      if (!drag) { hover = pick(e.clientX - r.left, e.clientY - r.top); cv.style.cursor = hover ? 'pointer' : 'grab'; return; }
      if (Math.hypot(e.clientX - drag.x, e.clientY - drag.y) > 3) moved = true;
      if (drag.node) { const [wx, wy] = toWorld(e.clientX - r.left, e.clientY - r.top); drag.node.x = wx; drag.node.y = wy; heat = Math.max(heat, 0.3); }
      else { ox = drag.ox + (e.clientX - drag.x) / zoom; oy = drag.oy + (e.clientY - drag.y) / zoom; }
    });
    cv.addEventListener('pointerup', () => {
      if (drag?.node && !moved) { const id = drag.node.id; graphDlg.close(); api.openNote(id); }
      drag = null;
    });
    cv.addEventListener('wheel', e => { e.preventDefault(); zoom = Math.max(0.2, Math.min(4, zoom * (e.deltaY < 0 ? 1.12 : 0.89))); }, { passive: false });
    requestAnimationFrame(() => { size(); build(); step(); });
    new ResizeObserver(size).observe(cv);
  }

  /* ================================================================================
   * Custom CSS (this device only)
   * ================================================================================ */
  const userStyle = el('style', { id: 'user-css' });
  document.head.append(userStyle);
  const getCss = () => { try { return localStorage.getItem('sc.userCss') || ''; } catch { return ''; } };
  // remote resources are blocked by the page's security policy anyway; this also keeps imports out
  const cleanCss = c => c.replace(/@import[^;]*;?/gi, '');
  userStyle.textContent = cleanCss(getCss());
  const cssArea = el('textarea', { rows: 6, spellcheck: 'false', class: 'mono', placeholder: '.editor { font-size: 17px; }\n:root { --accent: #0EA5E9; }' });
  const looks = [...api.settingsBox().querySelectorAll('fieldset')].find(f => f.querySelector('#theme-select'));
  const homeSel = el('select', { onchange: e => { try { localStorage.setItem('sc.home', e.target.value); } catch { /* storage not available */ } renderHome(); } },
    el('option', { value: '1' }, T('Mostra la Home quando nessuna nota è aperta')), el('option', { value: '0' }, T('Area vuota')));
  homeSel.value = homeOn() ? '1' : '0';
  looks.append(
    el('label', {}, T('Pagina iniziale'), homeSel),
    el('details', { class: 'user-css' }, el('summary', {}, T('CSS personalizzato (avanzate)')),
      el('p', { class: 'muted small-text' }, T('Regole CSS applicate solo su questo dispositivo, sopra il tema. Per esempio: caratteri più grandi nell\'editor o un altro colore di accento.')),
      cssArea,
      el('div', { class: 'row' },
        el('button', { type: 'button', class: 'secondary', onclick: () => { try { localStorage.setItem('sc.userCss', cssArea.value); } catch { /* storage not available */ } userStyle.textContent = cleanCss(cssArea.value); api.smsg(T('CSS applicato.')); } }, T('Applica')),
        el('button', { type: 'button', class: 'secondary danger', onclick: () => { cssArea.value = ''; try { localStorage.removeItem('sc.userCss'); } catch { /* storage not available */ } userStyle.textContent = ''; api.smsg(T('CSS personalizzato rimosso.')); } }, T('Rimuovi')))));
  $('#btn-settings').addEventListener('click', () => { cssArea.value = getCss(); homeSel.value = homeOn() ? '1' : '0'; });

  /* ================================================================================
   * Location of a note
   * ================================================================================ */
  function addLocation() {
    const n = api.currentNote();
    if (!n) return;
    if (!navigator.geolocation) { toast(T('Posizione non disponibile su questo dispositivo')); return; }
    toast(T('📍 Rilevo la posizione…'), 8000);
    navigator.geolocation.getCurrentPosition(async pos => {
      await api.flushSave();
      const cur = state.items.get(n.id);
      const geo = { lat: +pos.coords.latitude.toFixed(6), lon: +pos.coords.longitude.toFixed(6), acc: Math.round(pos.coords.accuracy || 0), at: Date.now() };
      const saved = await api.saveItem({ ...cur, geo });
      if (n.id === state.currentId) api.renderNoteBanners(saved);
      toast(T('📍 Posizione salvata nella nota (cifrata)'));
    }, err => toast(T('Posizione non disponibile: {0}', err.message || err.code), 6000), { enableHighAccuracy: true, timeout: 20000, maximumAge: 60000 });
  }
  async function removeLocation(id) {
    await api.flushSave();
    const { geo: _g, ...rest } = state.items.get(id);
    const saved = await api.saveItem(rest);
    if (id === state.currentId) api.renderNoteBanners(saved);
  }
  api.addBanner((n, box) => {
    if (!n.geo) return;
    const { lat, lon, acc } = n.geo;
    box.append(el('div', { class: 'banner info geo' }, icon('map-pin', 16),
      el('span', {}, `${lat.toFixed(5)}, ${lon.toFixed(5)}` + (acc ? ` (±${acc} m)` : '')),
      el('button', { class: 'small', onclick: () => api.openExternal(`https://www.openstreetmap.org/?mlat=${lat}&mlon=${lon}#map=16/${lat}/${lon}`) }, T('Apri la mappa')),
      el('button', { class: 'small', onclick: () => removeLocation(n.id) }, T('Rimuovi'))));
  });

  /* ================================================================================
   * Raw Markdown editing of the open note
   * Special elements (images, PDFs, formulas, diagrams, 2FA codes, encrypted text, audio) become
   * placeholders ⟦1⟧ that are put back unchanged when going back to the normal editor.
   * ================================================================================ */
  const mdArea = el('textarea', { class: 'md-raw', spellcheck: 'true', hidden: true });
  const mdBar = el('div', { class: 'md-bar', hidden: true }, icon('file-code', 15), el('span', {}, T('Modifica in Markdown')),
    el('span', { class: 'muted small-text' }, T('⟦n⟧ = elemento speciale, lascialo dov\'è')),
    el('button', { type: 'button', class: 'primary small', onclick: () => leaveMarkdown(true) }, T('Fine')),
    el('button', { type: 'button', class: 'soft small', onclick: () => leaveMarkdown(false) }, T('Annulla')));
  $('#editor').before(mdBar);
  $('#editor').after(mdArea);
  const SPECIAL = 'img, .pdf-att, .audio-att, .totp, .secret, .math, .math-block, .mermaid-block';
  let mdKept = null, mdNote = null;
  async function enterMarkdown() {
    const n = api.currentNote();
    if (!n || !api.inNote() || n.trashedAt || !$('#note-locked').hidden) return;
    await api.flushSave();
    const doc = new DOMParser().parseFromString(api.editorHTML(), 'text/html');
    mdKept = [];
    for (const x of [...doc.body.querySelectorAll(SPECIAL)]) {
      if (x.parentElement?.closest(SPECIAL)) continue;
      mdKept.push(x.outerHTML);
      x.replaceWith(doc.createTextNode(`⟦${mdKept.length}⟧`));
    }
    mdArea.value = htmlToMarkdown(doc.body.innerHTML, { addImage: () => null, addPdf: () => null, linkTo: id => '#note:' + id, rawHtml: true }).trimEnd() + '\n';
    mdNote = n.id;
    $('#editor').hidden = true; $('#toolbar').classList.add('disabled');
    mdArea.hidden = false; mdBar.hidden = false;
    mdArea.focus();
  }
  async function leaveMarkdown(apply) {
    if (mdNote == null) return;
    const id = mdNote;
    mdNote = null;
    const stillOpen = state.currentId === id && !$('#editor-wrap').hidden;
    if (apply) {
      let html = await markdownToNoteHtml(mdArea.value);
      const doc = new DOMParser().parseFromString(html, 'text/html');
      const w = doc.createTreeWalker(doc.body, NodeFilter.SHOW_TEXT);
      const hits = [];
      while (w.nextNode()) if (/⟦\d+⟧/.test(w.currentNode.data)) hits.push(w.currentNode);
      for (const t of hits) {
        const parts = t.data.split(/(⟦\d+⟧)/);
        const frag = doc.createDocumentFragment();
        for (const p of parts) {
          const m = p.match(/^⟦(\d+)⟧$/);
          const keep = m && mdKept[+m[1] - 1];
          if (keep) { const tpl = doc.createElement('template'); tpl.innerHTML = keep; frag.append(tpl.content); }
          else if (p) frag.append(doc.createTextNode(p));
        }
        // a block element alone in its paragraph replaces the paragraph
        const p = t.parentElement;
        t.replaceWith(frag);
        if (p?.tagName === 'P' && p.childNodes.length === 1 && p.firstElementChild && /^(DIV)$/.test(p.firstElementChild.tagName)) p.replaceWith(p.firstElementChild);
      }
      html = api.sanitize(doc.body.innerHTML) || '<p><br></p>';
      if (stillOpen) {
        api.blocks.snapshot();
        api.editor.innerHTML = html;
        await api.showAttImages();
        api.blocks.normalize(); api.embeds.render(); api.vault.render(); api.renderExtras();
        api.scheduleSave();
      } else {
        try { await api.setNoteHtml(id, html); } catch (ex) { toast(ex.message, 5000); }
      }
    }
    mdArea.hidden = true; mdBar.hidden = true; mdArea.value = '';
    $('#editor').hidden = false; $('#toolbar').classList.remove('disabled');
    mdKept = null;
  }
  // switching note, closing the editor or locking: the Markdown is applied first (locking: discarded, the key is gone)
  (api.ext.beforeOpen ||= []).push(async () => { if (mdNote) await leaveMarkdown(true); });
  api.onLock(() => { if (mdNote) leaveMarkdown(false); });

  /* ================================================================================
   * Print / PDF of a whole notebook (with its sub-notebooks)
   * ================================================================================ */
  async function printNotebook(nbId) {
    const ids = api.nbSubtree(nbId);
    const list = api.notes().filter(n => ids.has(n.notebookId)).sort((a, b) => (api.nbPath(a.notebookId) + name(a)).localeCompare(api.nbPath(b.notebookId) + name(b), locale));
    if (!list.length) { toast(T('Il quaderno è vuoto')); return; }
    await api.flushSave();
    const box = $('#print-area');
    const nbName = api.nbPath(nbId);
    const parts = [el('h1', { class: 'print-title' }, nbName), el('div', { class: 'print-meta' }, Tp(list.length, '{0} nota', '{0} note') + ' · ' + new Date().toLocaleString(locale))];
    const toc = el('ol', { class: 'print-toc' });
    parts.push(toc);
    let skipped = 0;
    for (const n of list) {
      const html = api.readableHtml(n);
      if (n.protected && !html) { skipped++; continue; }
      toc.append(el('li', {}, name(n)));
      const body = el('div', { class: 'editor print-body' });
      body.innerHTML = await api.inlineAttImages(api.sanitize(html));
      body.querySelectorAll('.secret').forEach(x => { x.textContent = '🔏 ' + T('testo cifrato'); });
      // formulas and diagrams are drawn only in the editor: print their source
      body.querySelectorAll('.math, .math-block').forEach(x => { x.textContent = x.getAttribute('data-tex') || ''; x.classList.add('print-src'); });
      body.querySelectorAll('.mermaid-block').forEach(x => { const pre = document.createElement('pre'); pre.textContent = x.getAttribute('data-src') || ''; x.replaceWith(pre); });
      body.querySelectorAll('.totp').forEach(x => { x.textContent = '🛡 ' + (x.getAttribute('data-label') || T('Codice 2FA')); });
      parts.push(el('section', { class: 'print-note' }, el('h2', {}, name(n)),
        el('div', { class: 'print-meta' }, [api.nbPath(n.notebookId), ...(n.tags || []).map(t => '#' + t), api.fmtDate(n.updatedAt)].filter(Boolean).join(' · ')), body));
    }
    box.replaceChildren(...parts);
    document.body.classList.add('printing');
    const done = () => { document.body.classList.remove('printing'); box.replaceChildren(); window.removeEventListener('afterprint', done); };
    window.addEventListener('afterprint', done);
    const old = document.title;
    document.title = nbName;
    if (skipped) toast(Tp(skipped, '1 nota protetta bloccata non è stampata', '{0} note protette bloccate non sono stampate'), 5000);
    try { window.print(); } finally { document.title = old; setTimeout(() => { if (document.body.classList.contains('printing') && !matchMedia('print').matches) done(); }, 1500); }
  }

  /* ---------- menus and commands ---------- */
  api.addMoreItems(() => [
    '-',
    { label: T('↳  Nuova sotto-pagina'), fn: newSubpage },
    { label: T('↳  Sotto-pagina di…'), fn: chooseParent },
    { label: T('📍  Aggiungi la posizione'), fn: addLocation },
    { label: T('Ⓜ  Modifica in Markdown'), fn: enterMarkdown },
  ]);
  api.addCommands([
    { label: 'Home', icon: 'house', run: () => homeBtn.click(), alias: 'dashboard start' },
    { label: 'Grafo dei collegamenti', icon: 'network', run: openGraph, alias: 'graph map links' },
    { label: 'Nuova sotto-pagina', icon: 'corner-down-right', run: newSubpage, when: api.inNote, alias: 'subpage child' },
    { label: 'Sotto-pagina di…', icon: 'corner-down-right', run: chooseParent, when: api.inNote, alias: 'subpage parent' },
    { label: 'Aggiungi la posizione alla nota', icon: 'map-pin', run: addLocation, when: api.inNote, alias: 'location geo gps' },
    { label: 'Modifica in Markdown', icon: 'file-code', run: enterMarkdown, when: api.inNote, alias: 'markdown raw source' },
    { label: 'Stampa / PDF del quaderno', icon: 'printer', run: () => printNotebook(state.currentNb), when: () => !state.currentNb.startsWith('__'), alias: 'print notebook export pdf' },
  ]);

  return { renderHome, openGraph, printNotebook, setParent, enterMarkdown, leaveMarkdown, mdActive: () => mdNote != null };
}
