import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';
import vm from 'node:vm';
import { createInstallation } from '../app/config.mjs';
import { EventRepository } from '../app/event-repository.mjs';
import { EventStore } from '../app/event-store.mjs';
import { createRecoveryFileSelection, prepareRecoveryDeletion } from '../app/recovery.mjs';
import { syntheticEvent } from './helpers/synthetic-event.mjs';
import { loadUi } from './helpers/ui-context.mjs';

const root = resolve(import.meta.dirname, '..');
const app = readFileSync(resolve(root, 'app/ui.mjs'), 'utf8');
const installation = createInstallation('https://example.test/recovery/app.js');
const { keys } = installation;

class Storage {
  constructor(raw) {
    this.values = new Map();
    if (raw !== null) this.values.set(keys.events, raw);
    this.readFailure = null;
    this.writeFailureKey = null;
    this.removeFailureKey = null;
  }
  getItem(key) {
    if (this.readFailure === key) throw new Error('synthetischer Lesefehler');
    return this.values.get(key) ?? null;
  }
  setItem(key, value) {
    if (this.writeFailureKey === key) throw new DOMException('synthetisch voll', 'QuotaExceededError');
    this.values.set(key, String(value));
  }
  removeItem(key) {
    if (this.removeFailureKey === key) throw new Error('synthetische Löschsperre');
    this.values.delete(key);
  }
}

async function fixture(raw, { locks = true } = {}) {
  const storage = new Storage(raw);
  const calls = [];
  const lockManager = { request: async (name, options, callback) => {
    calls.push({ name, mode: options.mode });
    return callback();
  } };
  const window = { localStorage: storage, navigator: locks ? { locks: lockManager } : {} };
  const repository = new EventRepository(installation, window);
  const snapshot = await repository.loadWithRecovery();
  const store = new EventStore(repository, snapshot);
  return { repository, store, snapshot, storage, calls };
}

for (const variant of ['active', 'both']) {
  test(`Löschbestätigung (${variant}) gilt für den angezeigten Stand trotz Tab-Synchronisation`, async () => {
    const { repository, store, storage } = await fixture(JSON.stringify([syntheticEvent('a', 'Tab A')]));
    const other = new EventRepository(installation, repository.window);
    const tabB = new EventStore(other, other.loadCurrent());
    const copies = '{"schemaVersion":1,"entries":[]}';
    storage.setItem(keys.quarantine, copies);
    let confirm;
    const prepare = () => prepareRecoveryDeletion(variant, {
      repository, store,
      requestRecoveryConfirmation: (_message, action) => { confirm = action; },
      setRecoveryMessage(message) { assert.fail(message); }
    });
    prepare();
    assert.equal((await tabB.upsert(syntheticEvent('b', 'Tab B'))).ok, true);
    store.applyExternal(repository.loadCurrent(), 'storage');
    const conflict = await confirm();
    assert.equal(conflict.ok, false);
    assert.match(conflict.message, /seit der Bestätigung geändert/);
    assert.equal(JSON.parse(storage.getItem(keys.events)).length, 2);
    assert.equal(storage.getItem(keys.quarantine), copies);

    prepare();
    assert.equal((await confirm()).ok, true);
    assert.equal(storage.getItem(keys.events), '[]');
    assert.equal(storage.getItem(keys.quarantine), variant === 'active' ? copies : null);
  });
}

test('unlesbares JSON bleibt aktiv und wird als unveränderte Rettungskopie exportierbar', async () => {
  const raw = '{kaputt';
  const { repository, snapshot, store, storage } = await fixture(raw);
  assert.equal(snapshot.ok, false);
  assert.equal(store.state.writeProtected, true);
  assert.equal(storage.getItem(keys.events), raw);
  const sources = repository.readRecoverySources().sources;
  assert.deepEqual(Array.from(sources, source => source.raw), [raw, raw]);
});

test('ein abgewiesenes Vollbackup bietet den unveränderten aktiven Rohdaten-Download an', async () => {
  const raw = JSON.stringify([syntheticEvent('a'), { invalid: true }], null, 2);
  const { repository } = await fixture(raw);
  const nodes = new Map();
  const node = id => {
    if (!nodes.has(id)) nodes.set(id, { classList: { toggle() {} } });
    return nodes.get(id);
  };
  const downloads = [];
  const document = {
    getElementById: node, querySelectorAll: () => [], querySelector: () => null,
    body: { appendChild() {} },
    createElement: () => ({ click() { downloads.at(-1).filename = this.download; }, remove() {} })
  };
  const ObjectUrl = class extends URL {
    static createObjectURL(blob) { downloads.push({ blob }); return 'blob:recovery-test'; }
    static revokeObjectURL() {}
  };
  const window = { matchMedia: () => ({ matches: false }) };
  const context = vm.createContext({ document, window, Blob, URL: ObjectUrl, repository, setTimeout() {}, console: { error() {} } });
  loadUi(context, 'https://example.test/recovery/app.js');
  vm.runInContext('eventRepository = repository; setMenuOpen = () => {};', context);
  await context.exportFullBackup();
  assert.match(node('backup-status').textContent, /teilweise gültig/);
  assert.equal(node('backup-recovery-btn').hidden, false);
  assert.equal(downloads.length, 0);

  node('recovery-source').value = 'active';
  vm.runInContext('recoverySources = eventRepository.readRecoverySources().sources; exportSelectedRecoveryRaw();', context);
  assert.equal(downloads.length, 1);
  assert.match(downloads[0].filename, /^tageszaehler_rohdaten_aktiv_/);
  assert.equal(await downloads[0].blob.text(), raw);
});

test('teilweise ungültige Ereignisse sperren stille Mutation; Rohkopie bleibt nach Wiederherstellung', async () => {
  const raw = JSON.stringify([syntheticEvent('a', 'Gültig'), { id: 'b', invalid: true }]);
  const { repository, snapshot, store, storage, calls } = await fixture(raw);
  assert.equal(snapshot.ok, true);
  assert.equal(snapshot.invalidCount, 1);
  assert.equal(store.state.loadState, 'partial');
  assert.equal((await store.upsert(syntheticEvent('c', 'Neu'))).code, 'write-protected');
  const result = await store.recoverReplaceAll(snapshot.events, raw);
  assert.equal(result.ok, true);
  assert.deepEqual(JSON.parse(storage.getItem(keys.events)), [syntheticEvent('a', 'Gültig')]);
  assert.equal(repository.readRecoverySources().sources.filter(source => source.id.startsWith('copy:')).length, 1);
  assert.ok(calls.every(call => call.mode === 'exclusive' && call.name === installation.lockName));
});

test('nicht schreibbare Quarantäne sperrt Mutation und lässt aktives Original exportierbar', async () => {
  const { repository, storage, store } = await fixture(JSON.stringify([{ invalid: true }]));
  storage.values.delete(keys.quarantine);
  storage.writeFailureKey = keys.quarantine;
  const snapshot = await repository.loadWithRecovery();
  assert.equal(snapshot.writeProtected, true);
  assert.equal(repository.readRecoverySources().sources.length, 1);
  assert.equal((await store.recoverReplaceAll([], storage.getItem(keys.events))).ok, true);
});

test('mehrfache identische Fehler erzeugen keine zusätzlichen Rohkopien', async () => {
  const { repository, storage } = await fixture('{defekt');
  await repository.loadWithRecovery();
  await repository.loadWithRecovery();
  assert.equal(JSON.parse(storage.getItem(keys.quarantine)).entries.length, 1);
});

test('gültige Daten mit gleicher Revision heben vorübergehenden Schreibschutz auf', async () => {
  const raw = JSON.stringify([syntheticEvent('a', 'Aktiv')]);
  const { repository, store, storage } = await fixture(raw);
  const revision = store.state.revision;
  storage.readFailure = keys.events;
  store.protectAfterExternalLoadFailure(repository.loadCurrent(), 'storage-error');
  assert.equal(store.state.revision, revision);
  assert.equal(store.state.loadState, 'read-error');
  storage.readFailure = null;
  const result = store.applyExternal(repository.loadCurrent(), 'storage');
  assert.equal(result.ok, true);
  assert.equal(store.state.revision, revision);
  assert.equal(store.state.writeProtected, false);
  assert.equal((await store.upsert(syntheticEvent('b', 'Wieder möglich'))).ok, true);
});

test('Wiederherstellung bricht bei geändertem aktivem Rohbestand und ohne Lock ab', async () => {
  const raw = '{defekt';
  const { store, storage } = await fixture(raw);
  storage.setItem(keys.events, JSON.stringify([syntheticEvent('x', 'Anderer Tab')]));
  assert.equal((await store.recoverReplaceAll([syntheticEvent('a', 'Rettung')], raw)).code, 'collection-conflict');
  assert.equal(JSON.parse(storage.getItem(keys.events))[0].id, 'x');
  const noLock = await fixture(raw, { locks: false });
  assert.equal((await noLock.store.recoverReplaceAll([], raw)).code, 'lock-unavailable');
  assert.equal(noLock.storage.getItem(keys.events), raw);
});

test('Quota-Fehler beim Rettungsschreiben bestätigt keinen Erfolg und bewahrt Quellen', async () => {
  const raw = '{defekt';
  const { store, storage } = await fixture(raw);
  const copies = storage.getItem(keys.quarantine);
  storage.writeFailureKey = keys.events;
  const result = await store.recoverReplaceAll([syntheticEvent('a', 'Rettung')], raw);
  assert.equal(result.ok, false);
  assert.equal(result.code, 'quota');
  assert.equal(storage.getItem(keys.events), raw);
  assert.equal(storage.getItem(keys.quarantine), copies);
});

test('gezielte Löschung lässt aktive Ereignisse und fremde Schlüssel unangetastet', async () => {
  const { repository, storage } = await fixture('{defekt');
  storage.setItem('theme', 'dark');
  const copies = storage.getItem(keys.quarantine);
  const metadata = storage.getItem(keys.quarantineMeta);
  const result = await repository.deleteRecoveryCopies(copies, metadata);
  assert.equal(result.ok, true);
  assert.equal(storage.getItem(keys.events), '{defekt');
  assert.equal(storage.getItem('theme'), 'dark');
  assert.equal(storage.getItem(keys.quarantine), null);
});

test('abgebrochene und fehlgeschlagene Löschvarianten melden verbliebene Kopien', async () => {
  const { repository, storage, store } = await fixture('{defekt');
  const copies = storage.getItem(keys.quarantine);
  storage.removeFailureKey = keys.quarantine;
  const failed = await repository.deleteRecoveryCopies(copies, null);
  assert.equal(failed.ok, false);
  assert.equal(failed.remaining[0].present, true);
  assert.equal(storage.getItem(keys.quarantine), copies);
  assert.equal(storage.getItem(keys.events), '{defekt');
  storage.removeFailureKey = null;
  storage.setItem(keys.quarantine, '{anderer-tab');
  const conflict = await repository.deleteRecoveryCopies(copies, null);
  assert.equal(conflict.ok, false);
  assert.equal(conflict.remaining[0].present, true);
  assert.equal(storage.getItem(keys.quarantine), '{anderer-tab');
  assert.equal((await store.recoverReplaceAll([], '{defekt')).ok, true);
  assert.equal(storage.getItem(keys.quarantine), '{anderer-tab', 'aktive Löschung löscht Kopien nicht still');
});

test('Rettungsdialog besitzt eindeutige Labels, Fokusziele und Abbrechen', () => {
  const html = readFileSync(resolve(root, 'index.html'), 'utf8');
  for (const id of ['recovery-heading', 'recovery-source', 'recovery-message', 'recovery-confirm-btn', 'recovery-cancel-btn', 'recovery-close-btn']) {
    assert.match(html, new RegExp(`id="${id}"`));
  }
  assert.match(html, /<dialog[^>]+aria-labelledby="recovery-heading"/);
  assert.match(app, /recoveryDialog\.showModal\(\)/);
  assert.match(app, /recoveryDialog\.addEventListener\('close'/);
  assert.match(app, /restoreModalFocus\(recoveryReturnFocus\)/);
  assert.match(app, /document\.getElementById\('recovery-cancel-btn'\)\.focus\(\)/);
  assert.match(app, /function handleGlobalKeydown\(event\) \{\s*if \(recoveryDialog\.open \|\| aboutDialog\.open\) return;/);
});

test('Rettungsdialog verwirft verspätete Bildprüfungen und Leser aus einer früheren Öffnung', async () => {
  let open = true;
  let confirmation;
  const checks = [];
  const messages = [];
  const readers = [];
  const replacements = [];
  class SyntheticReader {
    static LOADING = 1;
    readAsText(file) { this.result = file.raw; this.readyState = 1; readers.push(this); }
    finish() { this.readyState = 2; return this.onload(); }
    abort() { this.aborted = true; this.readyState = 2; }
  }
  const selection = createRecoveryFileSelection({
    getReader: () => SyntheticReader, isOpen: () => open,
    report: message => messages.push(message),
    requestRecoveryConfirmation: (message, action) => { confirmation = { message, action }; },
    validateImages: (events, signal) => new Promise((resolve, reject) => checks.push({ events, signal, resolve, reject })),
    replace: (events, expectedRaw) => { replacements.push({ events, expectedRaw }); return { ok: true }; }
  });
  const select = count => {
    const raw = JSON.stringify(Array.from({ length: count }, (_, index) => syntheticEvent(String(index))));
    selection.start({ size: Buffer.byteLength(raw), raw }, 'snapshot');
    return readers.at(-1);
  };
  const a = select(1).finish();
  const b = select(2).finish();
  assert.equal(checks[0].signal.aborted, true);
  checks[1].resolve();
  await b;
  assert.match(confirmation.message, /2 gültigen Ereignissen/);
  const message = messages.at(-1);
  checks[0].reject(new Error('verspätet'));
  await a;
  assert.equal(messages.at(-1), message);
  assert.equal((await confirmation.action()).ok, true);
  assert.equal(replacements[0].events.length, 2);
  assert.equal(replacements[0].expectedRaw, 'snapshot');
  confirmation = undefined;
  const beforeClose = select(3);
  open = false;
  selection.cancel();
  assert.equal(beforeClose.aborted, true);
  open = true;
  await beforeClose.finish();
  assert.equal(confirmation, undefined);
  assert.equal(checks.length, 2);
});
