import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { DATA_LIMITS, createInstallation } from '../app/config.mjs';
import { normalizeEvent, normalizeEventCollection, serializeEventCollection, utf8ByteLength } from '../app/event-data.mjs';
import { EventRepository } from '../app/event-repository.mjs';

const source = readFileSync(new URL('../app/ui.mjs', import.meta.url), 'utf8');
const { keys, ...names } = createInstallation('https://example.test/data/app.js');

function fixture() {
  const values = new Map();
  const storage = { getItem: key => values.get(key) ?? null, setItem: (key, value) => values.set(key, value) };
  const locks = { request: async (_name, _options, read) => read() };
  const repository = () => new EventRepository({ keys, ...names }, { localStorage: storage, navigator: { locks } });
  return { values, repository };
}

function event(overrides = {}) {
  return {
    id: 'synthetic-id',
    name: 'Synthetisches Ereignis',
    kind: 'all-day',
    date: '2026-09-12',
    time: '',
    timeZone: '',
    disambiguation: '',
    refDate: '',
    desc: '',
    units: ['days'],
    img: '',
    ...overrides
  };
}

test('weist ungültige ID-Typen kontrolliert in den Quarantänepfad', async () => {
  const { values, repository } = fixture();
  values.set(keys.events, JSON.stringify([event({ id: { toString: null } })]));

  const snapshot = await repository().loadWithRecovery();

  assert.equal(snapshot.ok, true);
  assert.equal(snapshot.events.length, 0);
  assert.match(snapshot.warning, /ungültige Ereignisse/);
  assert.equal(JSON.parse(values.get(keys.quarantine)).entries[0].stage, 'partial-validation');
});

test('lehnt vorhandene optionale Werte mit falschem Typ ab, akzeptiert aber leere Altformate', () => {
  assert.equal(normalizeEventCollection([event({ time: 123 })]).invalidCount, 1);
  assert.equal(normalizeEventCollection([event({ refDate: 123 })]).invalidCount, 1);

  const legacy = normalizeEvent(event({ id: 17, time: null, refDate: null, kind: undefined }));
  assert.equal(legacy.id, '17');
  assert.equal(legacy.kind, 'all-day');
  assert.equal(legacy.time, '');
  assert.equal(legacy.refDate, '');
});

test('vergibt kollisionsfreie IDs für unveränderte Legacy-Rohdaten ohne Schreibzugriff', () => {
  const { values, repository } = fixture();
  const raw = JSON.stringify([undefined, '', 'x'.repeat(129), 'dup', 'dup', 17, 'legacy-0'].map(id => event({ id })));
  values.set(keys.events, raw);
  const a = repository();
  const b = repository();
  const identify = repository => Array.from(repository.loadCurrent().events, event => event.id);
  const ids = identify(a);
  assert.deepEqual(identify(a), ids);
  assert.deepEqual(identify(b), ids);
  assert.equal(new Set(ids).size, 7);
  assert.deepEqual([ids[3], ids[5], ids[6]], ['dup', '17', 'legacy-0']);
  assert.equal(values.get(keys.events), raw);
  assert.equal(values.size, 1);
});

test('misst Unicode am formatierten Exportformat in UTF-8-Bytes', () => {
  const input = Array.from({ length: DATA_LIMITS.maxEvents }, (_, index) => event({ id: String(index), desc: '界'.repeat(4000) }));
  const exported = serializeEventCollection(input, true);
  assert.equal(utf8ByteLength(exported), Buffer.byteLength(exported, 'utf8'));
  assert.ok(exported.length < DATA_LIMITS.maxEventDataBytes);
  assert.ok(utf8ByteLength(exported) > DATA_LIMITS.maxEventDataBytes);
  assert.equal(normalizeEventCollection(input).code, 'data-too-large');
  assert.equal(normalizeEventCollection(input.map(item => ({ ...item, desc: 'a'.repeat(4000) }))).ok, true);
});

test('enthält nur einen DST-Aktualisierungspfad und prüft native Teilschritte vor Leerwerten', () => {
  assert.doesNotMatch(source, /eventDateInput\.addEventListener\('input', updateDateTimeDisambiguation\)/);
  assert.doesNotMatch(source, /eventTimeInput\.addEventListener\('input', updateDateTimeDisambiguation\)/);
  assert.match(source, /eventDateInput\.validity\.badInput/);
  assert.match(source, /eventTimeInput\.validity\.badInput/);
  assert.match(source, /eventRefDateInput\.validity\.badInput/);
  assert.match(source, /field === eventDateInput \|\| field === eventTimeInput \|\| field === dstChoiceInput/);
});
