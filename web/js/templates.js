// SecretClip — note templates.
// Built-in templates (below, one set per interface language) + personal templates, saved as encrypted
// items of type "template" and synced like notes. Titles and text can contain (Italian or English names):
//   {{data}} / {{date}}          15/11/2026
//   {{data-iso}} / {{date-iso}}  2026-11-15
//   {{ora}} / {{time}}           08:30
//   {{giorno}} / {{day}}         Sunday (in the interface language)
//   {{mese}} / {{month}}         November 2026

import { lang, locale } from './i18n.js';

const BUILTIN_IT = [
  {
    id: 'builtin:meeting', name: '📋 Verbale di riunione', title: 'Riunione {{data}}', tags: ['riunione'],
    html: '<p><b>Data:</b> {{giorno}} {{data}}, {{ora}}</p><p><b>Partecipanti:</b> </p><p><b>Luogo / link:</b> </p>' +
      '<h2>Ordine del giorno</h2><ol><li><br></li></ol>' +
      '<h2>Note</h2><p><br></p>' +
      '<h2>Decisioni</h2><ul><li><br></li></ul>' +
      '<h2>Azioni</h2><ul class="checklist"><li>Chi – cosa – entro quando</li></ul>',
  },
  {
    id: 'builtin:diary', name: '📔 Diario', title: 'Diario {{data-iso}}', tags: ['diario'],
    html: '<p><i>{{giorno}} {{data}}</i></p><h2>Com\'è andata oggi</h2><p><br></p>' +
      '<h2>Tre cose positive</h2><ol><li><br></li><li><br></li><li><br></li></ol>' +
      '<h2>Da ricordare</h2><p><br></p><h2>Domani</h2><ul class="checklist"><li><br></li></ul>',
  },
  {
    id: 'builtin:checklist', name: '☑ Lista di controllo', title: '', tags: [],
    html: '<ul class="checklist"><li><br></li></ul>',
  },
  {
    id: 'builtin:project', name: '🚀 Progetto', title: 'Progetto: ', tags: ['progetto'],
    html: '<h2>Obiettivo</h2><p><br></p><h2>Scadenza</h2><p><br></p><h2>Persone e contatti</h2><ul><li><br></li></ul>' +
      '<h2>Attività</h2><ul class="checklist"><li><br></li></ul><h2>Risorse e link</h2><ul><li><br></li></ul>' +
      '<h2>Registro</h2><p>{{data}} – progetto avviato</p>',
  },
  {
    id: 'builtin:account', name: '🔐 Credenziali / account', title: 'Account: ', tags: ['account'],
    html: '<p><b>Sito / servizio:</b> </p><p><b>Utente:</b> </p><p><b>Password:</b> </p>' +
      '<p><b>Codici di recupero:</b> </p><p><b>Note:</b> </p><p><i>Creato il {{data}}</i></p>',
  },
];

const BUILTIN_EN = [
  {
    id: 'builtin:meeting', name: '📋 Meeting minutes', title: 'Meeting {{date}}', tags: ['meeting'],
    html: '<p><b>Date:</b> {{day}} {{date}}, {{time}}</p><p><b>Attendees:</b> </p><p><b>Place / link:</b> </p>' +
      '<h2>Agenda</h2><ol><li><br></li></ol>' +
      '<h2>Notes</h2><p><br></p>' +
      '<h2>Decisions</h2><ul><li><br></li></ul>' +
      '<h2>Action items</h2><ul class="checklist"><li>Who – what – by when</li></ul>',
  },
  {
    id: 'builtin:diary', name: '📔 Journal', title: 'Journal {{date-iso}}', tags: ['journal'],
    html: '<p><i>{{day}} {{date}}</i></p><h2>How today went</h2><p><br></p>' +
      '<h2>Three good things</h2><ol><li><br></li><li><br></li><li><br></li></ol>' +
      '<h2>To remember</h2><p><br></p><h2>Tomorrow</h2><ul class="checklist"><li><br></li></ul>',
  },
  {
    id: 'builtin:checklist', name: '☑ Checklist', title: '', tags: [],
    html: '<ul class="checklist"><li><br></li></ul>',
  },
  {
    id: 'builtin:project', name: '🚀 Project', title: 'Project: ', tags: ['project'],
    html: '<h2>Goal</h2><p><br></p><h2>Deadline</h2><p><br></p><h2>People and contacts</h2><ul><li><br></li></ul>' +
      '<h2>Tasks</h2><ul class="checklist"><li><br></li></ul><h2>Resources and links</h2><ul><li><br></li></ul>' +
      '<h2>Log</h2><p>{{date}} – project started</p>',
  },
  {
    id: 'builtin:account', name: '🔐 Credentials / account', title: 'Account: ', tags: ['account'],
    html: '<p><b>Site / service:</b> </p><p><b>Username:</b> </p><p><b>Password:</b> </p>' +
      '<p><b>Recovery codes:</b> </p><p><b>Notes:</b> </p><p><i>Created on {{date}}</i></p>',
  },
];

export const BUILTIN = lang === 'it' ? BUILTIN_IT : BUILTIN_EN;

const pad = n => String(n).padStart(2, '0');

/** Replace the placeholders with the current date and time. */
export function fill(str, now = new Date()) {
  const date = `${pad(now.getDate())}/${pad(now.getMonth() + 1)}/${now.getFullYear()}`;
  const iso = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
  const time = `${pad(now.getHours())}:${pad(now.getMinutes())}`;
  const day = now.toLocaleDateString(locale, { weekday: 'long' });
  const month = now.toLocaleDateString(locale, { month: 'long', year: 'numeric' });
  const vars = {
    'data': date, 'date': date, 'data-iso': iso, 'date-iso': iso, 'ora': time, 'time': time,
    'giorno': day, 'day': day, 'mese': month, 'month': month,
  };
  return (str || '').replace(/\{\{\s*([\w-]+)\s*\}\}/g, (m, k) => vars[k.toLowerCase()] ?? m);
}
