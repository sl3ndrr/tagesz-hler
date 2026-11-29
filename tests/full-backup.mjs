import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';
import vm from 'node:vm';
import { createInstallation } from '../app/config.mjs';
import { EventRepository } from '../app/event-repository.mjs';
import { EventStore } from '../app/event-store.mjs';
import { createFullBackupDocument, isBackupSizeAllowed, validateFullBackupDocument } from '../app/backup.mjs';
import { hashString, utf8ByteLength } from '../app/event-data.mjs';
import { recoverInterruptedBackupRestore } from '../app/restore-journal.mjs';
import { syntheticEvent } from './helpers/synthetic-event.mjs';
import { loadUi } from './helpers/ui-context.mjs';

const root = resolve(import.meta.dirname, '..');
const app = readFileSync(resolve(root, 'app/ui.mjs'), 'utf8');
const theme = readFileSync(resolve(root, 'theme.js'), 'utf8');
const entryUrl = 'https://example.test/test/app.js';
const installation = createInstallation(entryUrl);
const { keys, preferenceKey } = installation;

class Storage {
  constructor(entries = []) {
    this.data = new Map(entries);
    this.writes = new Map();
    this.failOnWrite = new Map();
    this.failRemove = null;
    this.failRead = null;
  }
  getItem(key) {
    if (this.failRead === key) throw new Error('synthetischer Lesefehler');
    return this.data.get(key) ?? null;
  }
  setItem(key, value) {
    const count = (this.writes.get(key) || 0) + 1;
    this.writes.set(key, count);
    if (this.failOnWrite.get(key) === count) {
      throw new DOMException('synthetisch voll', 'QuotaExceededError');
    }
    this.data.set(key, String(value));
  }
  removeItem(key) {
    if (this.failRemove === key) throw new Error('synthetischer Bereinigungsfehler');
    this.data.delete(key);
  }
}

class Locks {
  pending = new Map();

  request(name, _options, callback) {
    const result = (this.pending.get(name) ?? Promise.resolve()).then(callback);
    this.pending.set(name, result.catch(() => {}));
    return result;
  }
}

function fixture() {
  const storage = new Storage();
  const window = { localStorage: storage, navigator: { locks: new Locks() } };
  const repository = () => new EventRepository(installation, window);
  return { storage, repository, window };
}

test('ein schon geöffneter Tab schreibt erst nach bestätigter Journalbereinigung wieder', async () => {
  const { storage, repository } = fixture();
  const a = repository();
  const b = repository();
  const tabA = new EventStore(a, a.loadCurrent());
  const tabB = new EventStore(b, b.loadCurrent());
  const copies = '{"schemaVersion":1,"entries":[]}';
  storage.setItem(keys.quarantine, copies);
  storage.failRemove = keys.backupRestore;
  const restore = tabA.restoreFullBackup([event()], preferences(), null, { theme: null, color: null, view: null });
  const concurrentWrite = tabB.upsert(event('tab-b'));
  assert.equal((await restore).cleanupPending, true);
  assert.equal((await concurrentWrite).code, 'backup-restore-pending');
  const restoredRaw = storage.getItem(keys.events);
  tabB.applyExternal(b.loadCurrent());
  assert.equal((await tabB.remove('synthetic-event', tabB.getEvent('synthetic-event'))).code, 'backup-restore-pending');
  assert.equal((await tabB.replaceAll([])).code, 'backup-restore-pending');
  assert.equal((await tabB.recoverReplaceAll([], restoredRaw)).code, 'backup-restore-pending');
  assert.equal((await b.deleteRecoveryCopies(copies, null)).code, 'backup-restore-pending');
  assert.equal((await b.migrateLegacy('legacy-active', '[]', null, [], 'tab-b')).code, 'backup-restore-pending');
  assert.equal(storage.getItem(keys.events), restoredRaw);
  assert.equal(storage.getItem(keys.quarantine), copies);
  storage.failRemove = null;
  assert.equal((await recoverInterruptedBackupRestore(repository())).ok, true);
  assert.equal((await tabB.upsert(event('tab-b'))).ok, true);
  assert.equal((await b.deleteRecoveryCopies(copies, null)).ok, true);
});

test('Vollbackup-Einstieg lädt nur bestätigte Daten herunter und bietet bei Fehlern die Rohdatenrettung an', async () => {
  const { storage, repository, window } = fixture();
  const downloads = [];
  const nodes = new Map();
  const getNode = id => {
    if (!nodes.has(id)) nodes.set(id, { classList: { toggle() {}, contains() { return false; }, remove() {} }, querySelector: () => ({ style: {} }), setAttribute() {} });
    return nodes.get(id);
  };
  const document = {
    getElementById: getNode, querySelectorAll: () => [], querySelector: () => null, body: { appendChild() {} },
    createElement: () => ({ click() { downloads.at(-1).filename = this.download; }, remove() {} })
  };
  window.matchMedia = () => ({ matches: true });
  const context = vm.createContext({
    document, window, Blob,
    URL: Object.assign(class extends URL {}, { createObjectURL: blob => { downloads.push({ blob }); return 'blob:fixture'; }, revokeObjectURL() {} }),
    setTimeout() {}, console: { error() {} }
  });
  loadUi(context, entryUrl);
  context.repository = repository();
  vm.runInContext('eventRepository = repository; setMenuOpen = () => {};', context);
  const status = getNode('backup-status');
  const recovery = getNode('backup-recovery-btn');
  await context.exportFullBackup();
  assert.match(downloads[0].filename, /^tageszaehler_backup_v1_\d{4}-\d{2}-\d{2}\.json$/);
  assert.deepEqual(JSON.parse(await downloads[0].blob.text()).data.events, []);
  assert.equal(recovery.hidden, true);
  for (const [raw, readFailure, journal, message] of [
    [JSON.stringify([event(), { invalid: true }]), null, false, /teilweise gültig/],
    [null, keys.events, false, /aus dem lokalen Speicher gelesen/],
    ['{kaputt', null, false, /lesbares Ereignisformat/],
    [null, null, true, /wartet auf bestätigte Bereinigung/]
  ]) {
    if (raw === null) storage.removeItem(keys.events);
    else storage.setItem(keys.events, raw);
    storage.failRead = readFailure;
    if (journal) storage.setItem(keys.backupRestore, '{}');
    await context.exportFullBackup();
    assert.equal(downloads.length, 1);
    assert.equal(recovery.hidden, false);
    assert.match(status.textContent, message);
  }
});

function event(id = 'synthetic-event', overrides = {}) {
  return { ...syntheticEvent(id, 'Synthetisch 😀'), ...overrides };
}

function preferences(overrides = {}) {
  return { theme: 'dark', color: 'green', view: 'compact', ...overrides };
}

test('exportiert und validiert Ereignisse samt Theme, Farbe und Ansicht', () => {
  const backup = createFullBackupDocument([event()], preferences());
  const result = validateFullBackupDocument(backup);
  assert.equal(result.ok, true);
  assert.equal(result.backup.format, 'tageszaehler-backup');
  assert.equal(result.backup.version, 1);
  assert.deepEqual(
    JSON.parse(JSON.stringify(result.preferences)),
    preferences()
  );
  assert.match(result.serialized, /Synthetisch 😀/);
});

test('lehnt unbekannte Version, ungültiges Ereignis und falsche Präferenztypen vollständig ab', () => {
  const base = createFullBackupDocument([event()], preferences());
  assert.equal(validateFullBackupDocument({ ...base, version: 99 }).code, 'version');
  assert.equal(validateFullBackupDocument({
    ...base,
    data: { ...base.data, events: [{ id: 'broken', valid: false }] }
  }).ok, false);
  assert.equal(validateFullBackupDocument({
    ...base,
    data: { ...base.data, preferences: preferences({ view: 7 }) }
  }).code, 'preference-view');
});

test('Backup-Limit rechnet mit UTF-8 und erlaubt genau 10 MiB', () => {
  const unicode = '😀'.repeat(10 * 1024 * 1024 / 4);
  assert.equal(isBackupSizeAllowed(utf8ByteLength(unicode)), true);
  assert.equal(isBackupSizeAllowed(utf8ByteLength(unicode + 'ä')), false);
});

test('schreibt Journal, Ereignisse und Präferenzen und entfernt das Journal erst nach Commit', async () => {
  const { storage, repository } = fixture();
  const beforeRaw = JSON.stringify([event('before')]);
  storage.setItem(keys.events, beforeRaw);
  storage.setItem(preferenceKey('theme'), 'light');
  storage.setItem(preferenceKey('color'), 'blue');
  storage.setItem(preferenceKey('view'), 'cards');
  const storeRepository = repository();
  const result = await storeRepository.restoreFullBackup(
    beforeRaw,
    { theme: 'light', color: 'blue', view: 'cards' },
    [event('after')],
    preferences(),
    'writer'
  );
  assert.equal(result.ok, true);
  assert.equal(storage.getItem(keys.backupRestore), null);
  assert.deepEqual(JSON.parse(storage.getItem(keys.events)).map(item => item.id), ['after']);
  assert.equal(storage.getItem(preferenceKey('theme')), 'dark');
  assert.equal(storage.getItem(preferenceKey('color')), 'green');
  assert.equal(storage.getItem(preferenceKey('view')), 'compact');
});

test('Quota-Fehler beim Staging verändert keine produktiven Schlüssel', async () => {
  const { storage, repository } = fixture();
  const beforeRaw = JSON.stringify([event('before')]);
  storage.setItem(keys.events, beforeRaw);
  storage.failOnWrite.set(keys.backupRestore, 1);
  const storeRepository = repository();
  const result = await storeRepository.restoreFullBackup(
    beforeRaw,
    { theme: null, color: null, view: null },
    [event('after')],
    preferences(),
    'writer'
  );
  assert.equal(result.code, 'staging-failed');
  assert.equal(storage.getItem(keys.events), beforeRaw);
  assert.equal(storage.getItem(keys.backupRestore), null);
});

test('Schreibfehler bei einer Präferenz rollt Ereignisse und alle Präferenzen zurück', async () => {
  const { storage, repository } = fixture();
  const beforeRaw = JSON.stringify([event('before')]);
  storage.setItem(keys.events, beforeRaw);
  for (const [name, value] of Object.entries({ theme: 'light', color: 'blue', view: 'cards' })) {
    storage.setItem(preferenceKey(name), value);
  }
  storage.failOnWrite.set(preferenceKey('color'), 2);
  const storeRepository = repository();
  const result = await storeRepository.restoreFullBackup(
    beforeRaw,
    { theme: 'light', color: 'blue', view: 'cards' },
    [event('after')],
    preferences(),
    'writer'
  );
  assert.equal(result.code, 'preference-write-failed');
  assert.equal(result.rolledBack, true);
  assert.equal(storage.getItem(keys.events), beforeRaw);
  assert.equal(storage.getItem(preferenceKey('theme')), 'light');
  assert.equal(storage.getItem(preferenceKey('color')), 'blue');
  assert.equal(storage.getItem(preferenceKey('view')), 'cards');
  assert.equal(storage.getItem(keys.backupRestore), null);
});

test('Neustart rollt einen erkennbaren Mischzustand zurück und lässt Rettungsschlüssel stehen', async () => {
  const { storage, repository } = fixture();
  const beforeRaw = JSON.stringify([event('before')]);
  const targetRaw = JSON.stringify([event('after')]);
  const journal = {
    schemaVersion: 1,
    state: 'committing',
    createdAt: new Date().toISOString(),
    before: {
      events: beforeRaw,
      preferences: { theme: 'light', color: 'blue', view: 'cards' }
    },
    target: {
      eventsChecksum: hashString(targetRaw),
      preferences: preferences()
    }
  };
  storage.setItem(keys.backupRestore, JSON.stringify(journal));
  storage.setItem(keys.events, targetRaw);
  storage.setItem(preferenceKey('theme'), 'dark');
  storage.setItem(preferenceKey('color'), 'blue');
  storage.setItem(preferenceKey('view'), 'cards');
  storage.setItem(keys.quarantine, 'synthetische-rettung');
  const result = await recoverInterruptedBackupRestore(repository());
  assert.equal(result.ok, true);
  assert.equal(storage.getItem(keys.events), beforeRaw);
  assert.equal(storage.getItem(preferenceKey('theme')), 'light');
  assert.equal(storage.getItem(keys.backupRestore), null);
  assert.equal(storage.getItem(keys.quarantine), 'synthetische-rettung');
});

test('früher Theme-Start zeigt während Journalzuständen keinen unbemerkten Präferenzmix', () => {
  const namespace = 'tageszaehler:%2Ftest%2F:';
  const storage = new Storage([
    [`${namespace}theme`, 'dark'],
    [`${namespace}color`, 'green'],
    [`${namespace}view`, 'compact']
  ]);
  const before = { theme: 'light', color: null, view: 'cards' };
  const target = preferences();
  const journal = {
    schemaVersion: 1,
    state: 'committing',
    before: { events: null, preferences: before },
    target: { eventsChecksum: 'synthetic', preferences: target }
  };
  storage.setItem(`${namespace}backup-restore:v1`, JSON.stringify(journal));
  const firstRoot = { dataset: {} };
  vm.runInNewContext(theme, {
    document: {
      documentElement: firstRoot,
      currentScript: { src: 'https://example.test/test/theme.js' }
    },
    localStorage: storage,
    JSON,
    URL
  });
  assert.deepEqual(firstRoot.dataset, { theme: 'light', color: 'purple', view: 'cards' });

  journal.state = 'committed';
  storage.setItem(`${namespace}backup-restore:v1`, JSON.stringify(journal));
  const committedRoot = { dataset: {} };
  vm.runInNewContext(theme, {
    document: {
      documentElement: committedRoot,
      currentScript: { src: 'https://example.test/test/theme.js' }
    },
    localStorage: storage,
    JSON,
    URL
  });
  assert.deepEqual(committedRoot.dataset, target);
});

test('bestehende Ereignis-Array-Exporte bleiben als eigener Importpfad erhalten', () => {
  assert.match(app, /if \(Array\.isArray\(data\)\)[\s\S]*importLegacyEventArray\(data\)/);
  assert.match(app, /Darstellungseinstellungen bleiben unverändert/);
});
