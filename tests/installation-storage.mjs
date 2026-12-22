import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';
import vm from 'node:vm';
import { createInstallation } from '../app/config.mjs';
import { EventRepository } from '../app/event-repository.mjs';
import { EventStore } from '../app/event-store.mjs';
import { EventSync } from '../app/event-sync.mjs';
import { syntheticEvent } from './helpers/synthetic-event.mjs';
import { loadUi } from './helpers/ui-context.mjs';

const root = resolve(import.meta.dirname, '..');
const theme = readFileSync(resolve(root, 'theme.js'), 'utf8');

class Storage {
  constructor() {
    this.data = new Map([['other-project', 'unverändert']]);
    this.failKey = null;
    this.readFailKey = null;
    this.afterWrite = null;
  }
  getItem(key) {
    if (key === this.readFailKey) throw new Error('synthetischer Lesefehler');
    return this.data.get(key) ?? null;
  }
  setItem(key, value) {
    if (key === this.failKey) throw new DOMException('synthetisch voll', 'QuotaExceededError');
    this.data.set(key, String(value));
    this.afterWrite?.(key);
  }
  removeItem(key) { this.data.delete(key); }
}

class Locks {
  constructor() { this.calls = []; }
  async request(name, options, callback) {
    this.calls.push({ name, mode: options.mode });
    return callback();
  }
}

function fixture(path, storage = new Storage(), locks = new Locks(), channels = null) {
  const script = 'https://example.test' + path + 'app.js';
  const installation = createInstallation(script);
  const window = {
    localStorage: storage, navigator: locks ? { locks } : {},
    matchMedia: () => ({ matches: false }),
    ...(channels ? { BroadcastChannel: channels } : {}),
    addEventListener() {}, removeEventListener() {}
  };
  const nodes = new Map();
  const node = id => { if (!nodes.has(id)) nodes.set(id, { textContent: '', focus() {} }); return nodes.get(id); };
  const document = { getElementById: node, querySelectorAll: () => [], querySelector: () => null };
  const repository = new EventRepository(installation, window);
  const store = new EventStore(repository, repository.loadCurrent());
  const context = vm.createContext({
    document, window, localStorage: storage, URL,
    repository, ...installation, prefKey: installation.preferenceKey
  });
  loadUi(context, script);
  vm.runInContext('eventRepository = repository; showSnackbar = () => {};', context);
  return { context, repository, store, storage, locks, window };
}

test('zwei Unterpfade trennen Ereignisse, Präferenzen, Lock und Channel', async () => {
  const storage = new Storage();
  const locks = new Locks();
  const a = fixture('/a/', storage, locks);
  const b = fixture('/b/', storage, locks);
  assert.notEqual(a.context.keys.events, b.context.keys.events);
  assert.notEqual(a.context.prefKey('theme'), b.context.prefKey('theme'));
  assert.notEqual(a.context.lockName, b.context.lockName);
  assert.notEqual(a.context.channelName, b.context.channelName);
  for (const context of [a.context, b.context]) {
    context.showSnackbar = () => {};
  }
  assert.equal((await a.context.persistPreference('theme', 'dark')).ok, true);
  assert.equal((await b.context.persistPreference('theme', 'light')).ok, true);
  assert.equal(storage.getItem(a.context.prefKey('theme')), 'dark');
  assert.equal(storage.getItem(b.context.prefKey('theme')), 'light');
  assert.equal((await a.store.upsert(syntheticEvent('a', 'A'))).ok, true);
  assert.equal((await b.store.upsert(syntheticEvent('b', 'B'))).ok, true);
  assert.deepEqual(JSON.parse(storage.getItem(a.context.keys.events)), [syntheticEvent('a', 'A')]);
  assert.deepEqual(JSON.parse(storage.getItem(b.context.keys.events)), [syntheticEvent('b', 'B')]);
  assert.deepEqual(locks.calls.map(call => call.name), [a.context.lockName, b.context.lockName, a.context.lockName, b.context.lockName]);
  assert.equal(storage.getItem('other-project'), 'unverändert');
});

test('Theme-Start verwendet denselben kanonischen Pfad bei Verzeichnis, index.html und Query', () => {
  const storage = new Storage();
  storage.setItem('tageszaehler:%2Fa%2F:theme', 'dark');
  storage.setItem('tageszaehler:%2Fa%2F:color', 'green');
  storage.setItem('theme', 'light');
  for (const page of ['/a/', '/a/index.html?x=1#y']) {
    const root = { dataset: {} };
    vm.runInNewContext(theme, {
      document: { documentElement: root, currentScript: { src: 'https://example.test/a/theme.js' } },
      localStorage: storage, URL
    });
    assert.equal(root.dataset.theme, 'dark', page);
    assert.equal(root.dataset.color, 'green', page);
    assert.equal(root.dataset.view, 'cards', page);
  }
});

test('alte gemeinsame Rohquelle wird nur ausdrücklich und einmalig unter beiden Locks übernommen', async () => {
  const storage = new Storage();
  const raw = JSON.stringify([syntheticEvent('alt', 'Alt')]);
  storage.setItem('events', raw);
  const a = fixture('/a/', storage);
  assert.deepEqual(Array.from(a.store.getEvents()), []);
  const sources = a.repository.readRecoverySources().sources;
  assert.equal(sources.find(source => source.id === 'legacy-active').raw, raw);
  const result = await a.store.migrateLegacy('legacy-active', raw, [syntheticEvent('alt', 'Alt')]);
  assert.equal(result.ok, true);
  assert.deepEqual(a.locks.calls.map(call => call.name), ['tageszaehler-events-v2-write', a.context.lockName]);
  assert.equal(storage.getItem('events'), raw);
  assert.equal((await a.store.migrateLegacy('legacy-active', raw, [syntheticEvent('alt', 'Alt')])).code, 'target-not-empty');
  assert.deepEqual(JSON.parse(storage.getItem(a.context.keys.events)), [syntheticEvent('alt', 'Alt')]);
  assert.equal(storage.getItem('other-project'), 'unverändert');
});

test('Migration bricht bei Quellenänderung, Quota, Ziellesefehler und fehlendem Lock ohne Zielschreiben ab', async () => {
  const raw = JSON.stringify([syntheticEvent('alt', 'Alt')]);
  for (const mode of ['changed', 'quota', 'read-error', 'no-lock']) {
    const storage = new Storage();
    storage.setItem('events', raw);
    const a = fixture('/a/', storage, mode === 'no-lock' ? null : new Locks());
    if (mode === 'changed') storage.setItem('events', '[]');
    if (mode === 'quota') storage.failKey = a.context.keys.events;
    if (mode === 'read-error') storage.readFailKey = a.context.keys.events;
    const result = await a.store.migrateLegacy('legacy-active', raw, [syntheticEvent('alt', 'Alt')]);
    assert.equal(result.ok, false, mode);
    storage.readFailKey = null;
    assert.equal(storage.getItem(a.context.keys.events), null, mode);
    assert.equal(storage.getItem('other-project'), 'unverändert');
  }
});

test('nach einem nicht kooperierenden Alt-Tab-Schreiben wird Teilpersistierung ausdrücklich erkannt', async () => {
  const storage = new Storage();
  const raw = JSON.stringify([syntheticEvent('alt', 'Alt')]);
  storage.setItem('events', raw);
  const a = fixture('/a/', storage);
  storage.afterWrite = key => {
    if (key === a.context.keys.events) storage.data.set('events', '[{"id":"neu","name":"Alt-Tab"}]');
  };
  const result = await a.store.migrateLegacy('legacy-active', raw, [syntheticEvent('alt', 'Alt')]);
  assert.equal(result.code, 'legacy-source-raced-after-write');
  assert.equal(result.persisted, true);
  assert.deepEqual(a.store.getEvents().map(item => item.id), ['alt']);
  assert.equal(storage.getItem('events').includes('neu'), true);
});

test('alter Kanal und alter Storage-Schlüssel sperren Schreiben, ohne fremde Installation zu laden', () => {
  const storage = new Storage();
  const channels = new Map();
  class Channel {
    constructor(name) { this.name = name; channels.set(name, this); }
    addEventListener(_type, callback) { this.callback = callback; }
    close() {}
    postMessage() {}
  }
  const a = fixture('/a/', storage, new Locks(), Channel);
  const sync = new EventSync(a.repository, 'tab-a');
  let legacy = 0, reload = 0;
  sync.start(() => { reload++; }, () => { legacy++; a.store.blockWritesForLegacyPeer(); });
  channels.get('tageszaehler-events-v2').callback({ data: { type: 'events-updated' } });
  assert.equal(legacy, 1);
  assert.equal(reload, 0);
  assert.equal(a.store.legacyPeerDetected, true);
  sync.onStorage({ key: 'events' });
  assert.equal(legacy, 2);
  assert.equal(reload, 0);
  sync.stop();
});

test('fehlgeschlagene Präferenzpersistierung gibt Status und dezenten Hinweis trotz sichtbarer Auswahl', async () => {
  const storage = new Storage();
  const a = fixture('/a/', storage);
  const messages = [];
  a.context.showSnackbar = message => messages.push(message);
  a.context.persist = name => a.context.persistPreference(name, 'dark');
  storage.failKey = a.context.prefKey('theme');
  const failed = await a.context.persist('theme');
  assert.equal(failed.ok, false);
  assert.equal(failed.code, 'quota');
  assert.match(messages[0], /nur in diesem Tab/);
  assert.equal(storage.getItem(a.context.prefKey('theme')), null);
  storage.failKey = null;
  assert.equal((await a.context.persist('theme')).ok, true);
  assert.equal(storage.getItem(a.context.prefKey('theme')), 'dark');
});

test('ausbleibendes Read-back einer Einstellung wird nicht als gespeichert bestätigt', async () => {
  const storage = new Storage();
  const a = fixture('/a/', storage);
  a.context.showSnackbar = () => {};
  storage.afterWrite = key => {
    if (key === a.context.prefKey('view')) storage.data.delete(key);
  };
  assert.equal((await a.context.persistPreference('view', 'compact')).code, 'read-back');
  assert.equal(storage.getItem(a.context.prefKey('view')), null);
});

test('offenes Journal eines anderen Tabs lässt eine Darstellungswahl nur im aktuellen Tab gelten', async () => {
  const storage = new Storage();
  const locks = new Locks();
  const a = fixture('/a/', storage, locks);
  const b = fixture('/a/', storage, locks);
  storage.setItem('view', 'compact');
  const messages = [];
  let confirm;
  b.context.showSnackbar = message => messages.push(message);
  b.context.captureConfirmation = (_message, action) => { confirm = action; };
  vm.runInContext('requestRecoveryConfirmation = captureConfirmation;', b.context);
  b.context.prepareLegacyPreferences();
  storage.setItem(a.context.keys.backupRestore, '{}');
  assert.equal((await b.context.persistPreference('theme', 'dark')).code, 'backup-restore-pending');
  assert.match(messages.at(-1), /nur in diesem Tab/);
  assert.equal((await confirm()).ok, false);
  assert.equal(storage.getItem(b.context.prefKey('view')), null);
  assert.equal(storage.getItem(b.context.prefKey('theme')), null);
  storage.removeItem(a.context.keys.backupRestore);
  assert.equal((await b.context.persistPreference('theme', 'dark')).ok, true);
});

test('alte Einstellungen brauchen Bestätigung, überspringen bestehende Werte und bleiben erhalten', async () => {
  const storage = new Storage();
  storage.setItem('theme', 'dark');
  storage.setItem('color', 'green');
  const a = fixture('/a/', storage);
  storage.setItem(a.context.prefKey('theme'), 'light');
  let action;
  a.context.captureConfirmation = (_message, callback) => { action = callback; };
  vm.runInContext('requestRecoveryConfirmation = captureConfirmation; applyPreferences = () => {};', a.context);
  a.context.showSnackbar = () => {};
  a.context.prepareLegacyPreferences();
  assert.equal(storage.getItem(a.context.prefKey('color')), null, 'vor Bestätigung keine Übernahme');
  const result = await action();
  assert.equal(result.ok, true);
  assert.equal(storage.getItem(a.context.prefKey('theme')), 'light');
  assert.equal(storage.getItem(a.context.prefKey('color')), 'green');
  assert.equal(storage.getItem('theme'), 'dark');
  assert.equal(storage.getItem('color'), 'green');
});
