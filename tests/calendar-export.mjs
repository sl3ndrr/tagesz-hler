import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import vm from 'node:vm';
import { serializeICalendar as serialize, escapeICalendarText } from '../app/icalendar.mjs';
import { createInstallation } from '../app/config.mjs';
import { loadUi } from './helpers/ui-context.mjs';

const { namespace } = createInstallation('https://example.test/tageszaehler/app.js');
const serializeICalendar = (events, stamp, options) => serialize(events, stamp, { namespace, ...options });

function allDay(patch = {}) {
  return {
    id: 'all-day', name: 'Ganztag', kind: 'all-day', date: '2026-06-15',
    time: '', timeZone: '', disambiguation: '', refDate: '', desc: '',
    units: ['days'], img: null, ...patch
  };
}

function timed(patch = {}) {
  return {
    ...allDay(), id: 'timed', name: 'Uhrzeit', kind: 'timed', date: '2026-06-15',
    time: '12:00', timeZone: 'Europe/Berlin', disambiguation: 'earlier', ...patch
  };
}

test('P17: UTF-8, Textmaskierung, CRLF und 75-Oktett-Faltung', async () => {
  assert.equal(escapeICalendarText('A\\B, C; D\r\nZeile 2'), 'A\\\\B\\, C\\; D\\nZeile 2');
  const calendar = await serializeICalendar([allDay({
    name: `Langer Titel ${'😀'.repeat(30)}`,
    desc: 'Erste Zeile\nZweite Zeile mit Umlauten: äöü, Semikolon; und \\.'
  })], Date.parse('2026-01-02T03:04:05Z'));
  assert.ok(calendar.endsWith('\r\n'));
  assert.doesNotMatch(calendar.replaceAll('\r\n', ''), /\n|\r/);
  calendar.split('\r\n').filter(Boolean).forEach(line => {
    assert.ok(new TextEncoder().encode(line).byteLength <= 75, line);
  });
  assert.match(calendar, /DTSTAMP:20260102T030405Z/);
  assert.match(calendar.replace(/\r\n /g, ''), /DESCRIPTION:Erste Zeile\\nZweite Zeile mit Umlauten: äöü\\, Semikolon\\; und \\\\\./);
});

test('P17: Ganztag und einzelne Uhrzeiten einschließlich beider Fold-Instanzen', async () => {
  const calendar = await serializeICalendar([
    allDay(),
    timed({ id: 'fold-early', date: '2026-10-25', time: '02:30' }),
    timed({ id: 'fold-late', date: '2026-10-25', time: '02:30', disambiguation: 'later' }),
    timed({ id: 'new-york', date: '2026-07-04', time: '09:15', timeZone: 'America/New_York' })
  ], 0);
  assert.match(calendar, /DTSTART;VALUE=DATE:20260615/);
  assert.match(calendar, /DTSTART:20261025T003000Z/);
  assert.match(calendar, /DTSTART:20261025T013000Z/);
  assert.match(calendar, /DTSTART:20260704T131500Z/);
  const uids = [...calendar.matchAll(/UID:([^\r]+)/g)].map(match => match[1]);
  assert.equal(new Set(uids).size, 4);
});

test('P17: jährlicher Schaltag verwendet die P16-Klemmregel', async () => {
  const calendar = await serializeICalendar([allDay({ date: '2000-02-29', recurrence: 'yearly' })], 0);
  assert.match(calendar, /DTSTART;VALUE=DATE:20000229/);
  assert.match(calendar, /RRULE:FREQ=YEARLY;BYMONTH=2;BYMONTHDAY=28,29;BYSETPOS=-1/);
});

test('P17: jährliche Lücken und spätere Fold-Instanzen erhalten UTC-Korrekturen', async () => {
  const calendar = (await serializeICalendar([
    timed({ id: 'gap', date: '2026-03-29', time: '02:30', recurrence: 'yearly' }),
    timed({ id: 'later', date: '2025-10-25', time: '02:30', disambiguation: 'later', recurrence: 'yearly' })
  ], 0)).replace(/\r\n /g, '');
  assert.match(calendar, /DTSTART;TZID=Europe\/Berlin:20260329T023000/);
  assert.match(calendar, /EXDATE;TZID=Europe\/Berlin:[^\r]*20260329T023000/);
  assert.match(calendar, /RDATE:[^\r]*20260329T013000Z/);
  assert.match(calendar, /EXDATE;TZID=Europe\/Berlin:[^\r]*20261025T023000/);
  assert.match(calendar, /RDATE:[^\r]*20261025T013000Z/);
});

test('ICS bleibt bis zum Horizont bytegenau und gibt dem Ereignisloop Zeit zum Abbrechen', async () => {
  const events = [
    allDay({ date: '2000-02-29', recurrence: 'yearly', name: 'Große Reise 😀'.repeat(10), desc: 'Erste Zeile\nZweite; Zeile' }),
    timed({ id: 'later', date: '2025-10-25', time: '02:30', disambiguation: 'later', recurrence: 'yearly' }),
    timed({ id: 'lord-howe', date: '2026-10-04', time: '02:15', timeZone: 'Australia/Lord_Howe', recurrence: 'yearly' })
  ];
  const stamp = Date.parse('2026-01-02T03:04:05Z');
  const controller = new AbortController();
  const reported = [];
  const timer = setTimeout(() => controller.abort(), 0);
  try {
    await assert.rejects(serializeICalendar(events, stamp, { signal: controller.signal, onProgress: value => reported.push(value) }), { name: 'AbortError' });
    assert.ok(reported.some(value => value > 0 && value < 1));
  } finally {
    clearTimeout(timer);
  }
  const calendar = await serializeICalendar(events, stamp);
  const unfolded = calendar.replace(/\r\n /g, '');
  assert.match(unfolded, /EXDATE;TZID=Australia\/Lord_Howe:20261004T021500/);
  assert.match(unfolded, /RDATE:20261003T154500Z[^\r]*99981003T154500Z/);
  assert.match(unfolded, /RDATE:20261025T013000Z[^\r]*99981025T013000Z/);
  // Referenzdatei: Serializer aus aad0933, identischer Zeitstempel und Installationspfad.
  assert.equal(createHash('sha256').update(calendar).digest('hex'), 'c208f9eb4335ac651f2114caaad2ebbf2edda1d6f64086a9fa5b3144e942e334');
});

test('abgebrochener Export löst keinen Download aus und ein neuer Export funktioniert', async () => {
  const nodes = new Map();
  const node = id => {
    if (!nodes.has(id)) nodes.set(id, { focus() {} });
    return nodes.get(id);
  };
  const downloads = [];
  const messages = [];
  const events = [timed({ date: '2025-10-25', time: '02:30', disambiguation: 'later', recurrence: 'yearly' })];
  const original = structuredClone(events);
  const document = {
    getElementById: node, querySelectorAll: () => [], querySelector: () => null,
    body: { appendChild() {} },
    createElement: () => ({ click() { downloads.at(-1).filename = this.download; }, remove() {} })
  };
  const ObjectUrl = class extends URL {
    static createObjectURL(blob) { downloads.push({ blob }); return 'blob:calendar-test'; }
    static revokeObjectURL() {}
  };
  const window = { matchMedia: () => ({ matches: false }) };
  const context = vm.createContext({ document, window, AbortController, Blob, URL: ObjectUrl, events, messages, setTimeout() {} });
  loadUi(context, 'https://example.test/tageszaehler/app.js');
  vm.runInContext('eventStore = { getEvents: () => events }; setMenuOpen = () => {}; showSnackbar = message => messages.push(message);', context);
  const first = context.exportCalendar();
  await new Promise(resolve => setTimeout(resolve, 0));
  vm.runInContext('calendarExportController.abort();', context);
  await first;
  assert.match(messages.at(-1), /abgebrochen/);
  assert.equal(downloads.length, 0);
  assert.equal(node('calendar-export-status').hidden, true);
  assert.deepEqual(events, original);

  context.events = [allDay()];
  await context.exportCalendar();
  assert.equal(downloads.length, 1);
  assert.match(downloads[0].filename, /\.ics$/);
  assert.match(await downloads[0].blob.text(), /DTSTART;VALUE=DATE:20260615/);
});
