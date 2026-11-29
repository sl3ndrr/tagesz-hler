import assert from 'node:assert/strict';
import test from 'node:test';
import { createInstallation } from '../app/config.mjs';
import { EventRepository } from '../app/event-repository.mjs';
import { EventStore } from '../app/event-store.mjs';
import { syntheticEvent } from './helpers/synthetic-event.mjs';

const installation = createInstallation('https://example.test/conflicts/app.js');
const eventsKey = installation.keys.events;

class MemoryStorage {
  constructor(initialEvents = []) {
    this.values = new Map([[eventsKey, JSON.stringify(initialEvents)]]);
    this.beforeNextWrite = null;
    this.failNextWrite = null;
    this.replaceNextWriteWith = null;
  }

  getItem(key) {
    return this.values.has(key) ? this.values.get(key) : null;
  }

  setItem(key, value) {
    if (this.failNextWrite) {
      const error = this.failNextWrite;
      this.failNextWrite = null;
      throw error;
    }
    if (this.beforeNextWrite) {
      const callback = this.beforeNextWrite;
      this.beforeNextWrite = null;
      callback();
    }
    if (this.replaceNextWriteWith != null) {
      const replacement = this.replaceNextWriteWith;
      this.replaceNextWriteWith = null;
      this.values.set(key, replacement);
      return;
    }
    this.values.set(key, String(value));
  }
}

class QueuedLockManager {
  constructor() {
    this.tail = Promise.resolve();
    this.calls = [];
    this.active = 0;
    this.maxActive = 0;
  }

  request(name, options, callback) {
    this.calls.push({ name, options });
    const execute = async () => {
      this.active++;
      this.maxActive = Math.max(this.maxActive, this.active);
      try {
        return await callback({ name, mode: options.mode });
      } finally {
        this.active--;
      }
    };
    const result = this.tail.then(execute, execute);
    this.tail = result.then(() => undefined, () => undefined);
    return result;
  }
}

function createArchitecture(storage, lockManager = new QueuedLockManager()) {
  const window = { localStorage: storage, navigator: lockManager ? { locks: lockManager } : {} };
  const repository = new EventRepository(installation, window);
  return { repository, store: new EventStore(repository, repository.loadCurrent()) };
}

function secondStore({ repository }) {
  const other = new EventRepository(installation, repository.window);
  return new EventStore(other, other.loadCurrent());
}

function storedEvents(storage) {
  return JSON.parse(storage.getItem(eventsKey));
}

test('serialisiert die ursprünglich verschachtelten Schreibvorgänge ohne verlorenes Anlegen', async () => {
  const storage = new MemoryStorage();
  const locks = new QueuedLockManager();
  const architecture = createArchitecture(storage, locks);
  const otherStore = secondStore(architecture);
  let nestedWrite;

  storage.beforeNextWrite = () => {
    nestedWrite = otherStore.upsert(syntheticEvent('b', 'Tab B'));
  };

  const first = await architecture.store.upsert(syntheticEvent('a', 'Tab A'));
  const second = await nestedWrite;

  assert.equal(first.ok, true);
  assert.equal(second.ok, true);
  assert.deepEqual(storedEvents(storage).map(event => event.id).sort(), ['a', 'b']);
  assert.equal(locks.maxActive, 1);
  assert.ok(locks.calls.every(call => call.name === installation.lockName && call.options.mode === 'exclusive'));
});

test('führt parallele Bearbeitungen verschiedener Ereignisse auf dem frischen Bestand zusammen', async () => {
  const initial = [syntheticEvent('a', 'A'), syntheticEvent('b', 'B')];
  const storage = new MemoryStorage(initial);
  const architecture = createArchitecture(storage);
  const otherStore = secondStore(architecture);

  const baseA = architecture.store.getEvent('a');
  const baseB = otherStore.getEvent('b');
  const [first, second] = await Promise.all([
    architecture.store.upsert(syntheticEvent('a', 'A geändert'), { requireExisting: true, baseEvent: baseA }),
    otherStore.upsert(syntheticEvent('b', 'B geändert'), { requireExisting: true, baseEvent: baseB })
  ]);

  assert.equal(first.ok, true);
  assert.equal(second.ok, true);
  assert.deepEqual(storedEvents(storage), [
    syntheticEvent('a', 'A geändert'),
    syntheticEvent('b', 'B geändert')
  ]);
});

test('weist die zweite Bearbeitung desselben Ereignisses als echten Konflikt zurück', async () => {
  const storage = new MemoryStorage([syntheticEvent('a', 'Ausgang')]);
  const architecture = createArchitecture(storage);
  const otherStore = secondStore(architecture);
  const baseA = architecture.store.getEvent('a');
  const baseB = otherStore.getEvent('a');

  const first = await architecture.store.upsert(
    syntheticEvent('a', 'Erster Entwurf'),
    { requireExisting: true, baseEvent: baseA }
  );
  const second = await otherStore.upsert(
    syntheticEvent('a', 'Zweiter Entwurf'),
    { requireExisting: true, baseEvent: baseB }
  );

  assert.equal(first.ok, true);
  assert.equal(second.ok, false);
  assert.equal(second.code, 'edit-conflict');
  assert.deepEqual(storedEvents(storage), [syntheticEvent('a', 'Erster Entwurf')]);
  assert.equal(baseB.name, 'Ausgang', 'Die Ausgangsversion des abgewiesenen Entwurfs bleibt erhalten.');
});

test('meldet Bearbeiten gegen Löschen und überschreibt die Löschung nicht', async () => {
  const storage = new MemoryStorage([syntheticEvent('a', 'Ausgang')]);
  const architecture = createArchitecture(storage);
  const otherStore = secondStore(architecture);
  const deleteBase = architecture.store.getEvent('a');
  const editBase = otherStore.getEvent('a');

  const deletion = await architecture.store.remove('a', deleteBase);
  const edit = await otherStore.upsert(
    syntheticEvent('a', 'Entwurf'),
    { requireExisting: true, baseEvent: editBase }
  );

  assert.equal(deletion.ok, true);
  assert.equal(edit.ok, false);
  assert.equal(edit.code, 'edit-deleted');
  assert.deepEqual(storedEvents(storage), []);
});

test('bricht Import gegen eine zwischenzeitliche Änderung ab', async () => {
  const storage = new MemoryStorage([syntheticEvent('a', 'Ausgang')]);
  const architecture = createArchitecture(storage);
  const importStore = secondStore(architecture);
  const base = architecture.store.getEvent('a');

  const change = architecture.store.upsert(
    syntheticEvent('a', 'Parallel geändert'),
    { requireExisting: true, baseEvent: base }
  );
  const imported = importStore.replaceAll([syntheticEvent('import', 'Import')]);
  const [changeResult, importResult] = await Promise.all([change, imported]);

  assert.equal(changeResult.ok, true);
  assert.equal(importResult.ok, false);
  assert.equal(importResult.code, 'collection-conflict');
  assert.deepEqual(storedEvents(storage), [syntheticEvent('a', 'Parallel geändert')]);
});

test('meldet Quota-Fehler ohne Zustand oder Speicher als erfolgreich zu ändern', async () => {
  const initial = [syntheticEvent('a', 'Ausgang')];
  const storage = new MemoryStorage(initial);
  const architecture = createArchitecture(storage);
  storage.failNextWrite = new DOMException('synthetisch voll', 'QuotaExceededError');

  const result = await architecture.store.upsert(syntheticEvent('b', 'Nicht gespeichert'));

  assert.equal(result.ok, false);
  assert.equal(result.code, 'quota');
  assert.deepEqual(storedEvents(storage), initial);
  assert.deepEqual(architecture.store.getEvents(), initial);
});

test('meldet allgemeine Schreibfehler ohne falsche Erfolgsmeldung', async () => {
  const initial = [syntheticEvent('a', 'Ausgang')];
  const storage = new MemoryStorage(initial);
  const architecture = createArchitecture(storage);
  storage.failNextWrite = new Error('synthetischer Schreibfehler');

  const result = await architecture.store.upsert(syntheticEvent('b', 'Nicht gespeichert'));

  assert.equal(result.ok, false);
  assert.equal(result.code, 'storage-unavailable');
  assert.deepEqual(storedEvents(storage), initial);
  assert.deepEqual(architecture.store.getEvents(), initial);
});

test('blockiert Schreibvorgänge ohne Web-Locks-Unterstützung', async () => {
  const initial = [syntheticEvent('a', 'Ausgang')];
  const storage = new MemoryStorage(initial);
  const architecture = createArchitecture(storage, null);

  const result = await architecture.store.upsert(syntheticEvent('b', 'Nicht gespeichert'));

  assert.equal(result.ok, false);
  assert.equal(result.code, 'lock-unavailable');
  assert.deepEqual(storedEvents(storage), initial);
});

test('bestätigt eine von einem nicht kooperierenden Schreiber ersetzte Persistierung nicht', async () => {
  const initial = [syntheticEvent('a', 'Ausgang')];
  const external = [syntheticEvent('x', 'Alter Tab')];
  const storage = new MemoryStorage(initial);
  const architecture = createArchitecture(storage);
  storage.replaceNextWriteWith = JSON.stringify(external);

  const result = await architecture.store.upsert(syntheticEvent('b', 'Neuer Tab'));

  assert.equal(result.ok, false);
  assert.equal(result.code, 'write-raced');
  assert.deepEqual(storedEvents(storage), external);
  assert.deepEqual(architecture.store.getEvents(), external);
});

test('blockiert weitere Schreibvorgänge nach Erkennung eines alten Broadcast-Protokolls', async () => {
  const initial = [syntheticEvent('a', 'Ausgang')];
  const storage = new MemoryStorage(initial);
  const architecture = createArchitecture(storage);

  assert.equal(architecture.store.blockWritesForLegacyPeer(), true);
  const result = await architecture.store.upsert(syntheticEvent('b', 'Nicht gespeichert'));

  assert.equal(result.ok, false);
  assert.equal(result.code, 'legacy-peer');
  assert.deepEqual(storedEvents(storage), initial);
});

test('zwei Tabs bearbeiten und löschen Legacy-Ereignisse über dieselben Ersatz-IDs', async () => {
  const storage = new MemoryStorage([
    syntheticEvent('', 'Ohne ID'),
    syntheticEvent('duplicate', 'Erste ID'),
    syntheticEvent('duplicate', 'Zweite ID')
  ]);
  const raw = storage.getItem(eventsKey);
  const { store: a, repository } = createArchitecture(storage);
  const b = secondStore({ repository });
  const [first, , duplicate] = a.getEvents();
  assert.equal(b.getEvents()[0].id, first.id);
  assert.equal(b.getEvents()[2].id, duplicate.id);
  assert.equal(storage.getItem(eventsKey), raw);

  const base = b.getEvent(first.id);
  const deleted = b.getEvent(duplicate.id);
  assert.equal((await a.upsert({ ...first, name: 'Bearbeitet' }, { requireExisting: true, baseEvent: first })).ok, true);
  assert.equal((await b.upsert(base, { requireExisting: true, baseEvent: base })).code, 'edit-conflict');
  assert.equal((await b.remove(duplicate.id, deleted)).ok, true);
  assert.deepEqual(storedEvents(storage).map(event => event.name), ['Bearbeitet', 'Erste ID']);
});

test('ein offenes Journal sperrt auch automatisches Anlegen einer Rettungskopie', async () => {
  const storage = new MemoryStorage();
  const { repository } = createArchitecture(storage);
  storage.setItem(eventsKey, '{defekt');
  storage.setItem(installation.keys.backupRestore, '{}');
  const other = secondStore({ repository });
  assert.equal((await other.repository.loadWithRecovery()).ok, false);
  assert.equal(storage.getItem(installation.keys.quarantine), null);
  assert.equal(storage.getItem(eventsKey), '{defekt');
});
