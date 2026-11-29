import { BACKUP_PREFERENCE_VALUES, DATA_LIMITS, DATA_SCHEMA_VERSION, LEGACY_EVENT_WRITE_LOCK_NAME, LEGACY_STORAGE_KEYS } from './config.mjs';
import { createEventId, eventsEqual, hashString, isQuotaExceededError, normalizeEventCollection, serializeEventCollection, utf8ByteLength } from './event-data.mjs';
import { readPreferenceStorageSnapshot } from './backup.mjs';
import { rollbackBackupRestoreJournal, writeStorageValue } from './restore-journal.mjs';

/* ── STORAGE REPOSITORY ── */
class EventRepository {
  constructor(installation, window = globalThis.window) {
    this.installation = installation;
    this.window = window;
    this.key = installation.keys.events;
  }

  getStorage() {
    return this.window.localStorage;
  }

  hasBackupRestoreJournal() {
    try {
      return this.getStorage().getItem(this.installation.keys.backupRestore) !== null;
    } catch (_) {
      return true;
    }
  }

  async readCompleteBackup() {
    const read = () => {
      const storage = this.getStorage();
      if (storage.getItem(this.installation.keys.backupRestore) !== null) return { ok: false, code: 'backup-restore-pending' };
      const raw = storage.getItem(this.key);
      const snapshot = raw === null ? { ok: true, events: [] } : this.parseStoredRaw(raw);
      if (!snapshot.ok) return { ok: false, code: 'unreadable-events' };
      if (snapshot.writeProtected) return { ok: false, code: 'partial-events' };
      const stored = readPreferenceStorageSnapshot(storage, this.installation.preferenceKey);
      if (storage.getItem(this.installation.keys.backupRestore) !== null) return { ok: false, code: 'backup-restore-pending' };
      if (raw !== storage.getItem(this.key) ||
          !eventsEqual(stored, readPreferenceStorageSnapshot(storage, this.installation.preferenceKey))) {
        return { ok: false, code: 'collection-conflict' };
      }
      const preferences = {};
      for (const [name, allowed] of Object.entries(BACKUP_PREFERENCE_VALUES)) {
        preferences[name] = allowed.includes(stored[name]) ? stored[name] : allowed[0];
      }
      return { ok: true, events: snapshot.events, preferences };
    };
    try {
      const locks = this.window.navigator?.locks;
      return typeof locks?.request === 'function'
        ? await locks.request(this.installation.lockName, { mode: 'shared' }, read)
        : read();
    } catch (error) {
      return { ok: false, code: 'storage-read', error };
    }
  }

  async withWriteLock(write, { legacy = false } = {}) {
    const locks = this.window.navigator?.locks;
    if (typeof locks?.request !== 'function') return { ok: false, code: 'lock-unavailable' };
    const options = { mode: 'exclusive' };
    const lockedWrite = () => locks.request(this.installation.lockName, options, () => {
      try {
        if (this.getStorage().getItem(this.installation.keys.backupRestore) !== null) {
          return { ok: false, code: 'backup-restore-pending' };
        }
      } catch (error) {
        return { ok: false, code: 'storage-unavailable', error };
      }
      return write();
    });
    try {
      return await (legacy ? locks.request(LEGACY_EVENT_WRITE_LOCK_NAME, options, lockedWrite) : lockedWrite());
    } catch (error) {
      return { ok: false, code: 'lock-failed', error };
    }
  }

  async loadWithRecovery() {
    const snapshot = this.loadCurrent();
    if (!snapshot.writeProtected || snapshot.errorCode === 'storage-read') return snapshot;
    const checked = await this.withWriteLock(() => ({ snapshot: this.loadCurrent({ quarantineOnError: true }) }));
    return checked.snapshot ?? snapshot;
  }

  loadCurrent({ quarantineOnError = false } = {}) {
    let raw;
    try {
      raw = this.getStorage().getItem(this.key);
    } catch (error) {
      return this.failureResult(null, error, 'storage-read', { quarantineOnError: false, writeProtected: true });
    }

    if (raw == null) {
      return {
        ok: true,
        events: [],
        revision: null,
        sourceId: null,
        warning: null,
        writeProtected: false
      };
    }
    return this.parseStoredRaw(raw, { quarantineOnError });
  }

  parseStoredRaw(raw, { quarantineOnError = false } = {}) {
    const rawRevision = `raw:${hashString(raw)}`;
    if (utf8ByteLength(raw) > DATA_LIMITS.maxEventDataBytes) {
      return this.failureResult(raw, new Error('Gespeicherter Datensatz überschreitet das Größenlimit.'), 'size-check', { quarantineOnError, revision: rawRevision });
    }

    let parsed;
    try {
      parsed = JSON.parse(raw);
    } catch (error) {
      return this.failureResult(raw, error, 'json-parse', { quarantineOnError, revision: rawRevision });
    }

    let payload;
    let revision;
    let sourceId = null;

    if (Array.isArray(parsed)) {
      payload = parsed;
      revision = `data:${hashString(raw)}`;
    } else if (parsed && typeof parsed === 'object' && !Array.isArray(parsed) &&
        [2, DATA_SCHEMA_VERSION].includes(parsed.schemaVersion) && Array.isArray(parsed.events) &&
        Object.keys(parsed).every(key => ['schemaVersion', 'events', 'revision', 'sourceId'].includes(key))) {
      payload = parsed.events;
      if (parsed.schemaVersion === 2 && payload.some(event => event?.recurrence != null && event.recurrence !== 'none')) {
        return this.failureResult(raw, new Error('Wiederholungen benötigen Datenschema 3.'), 'schema-migration', { quarantineOnError, revision: rawRevision });
      }
      revision = parsed.schemaVersion === 3 ? `data:${hashString(raw)}`
        : typeof parsed.revision === 'string' && parsed.revision ? parsed.revision : rawRevision;
      sourceId = typeof parsed.sourceId === 'string' ? parsed.sourceId : null;
    } else {
      return this.failureResult(raw, new Error('Unbekanntes oder nicht unterstütztes Datenschema.'), 'schema-migration', { quarantineOnError, revision: rawRevision });
    }

    let collection;
    try {
      collection = normalizeEventCollection(payload);
    } catch (error) {
      return this.failureResult(raw, error, 'schema-validation', { quarantineOnError, revision });
    }
    if (!collection.ok) {
      return this.failureResult(raw, new Error(`Datensatzvalidierung fehlgeschlagen: ${collection.code}`), 'schema-validation', { quarantineOnError, revision });
    }

    if (collection.invalidCount > 0) {
      const quarantine = quarantineOnError
        ? this.quarantine(raw, new Error(`${collection.invalidCount} ungültige Ereignisse`), 'partial-validation')
        : { stored: false, hasRawCopy: false };
      return {
        ok: true,
        events: collection.events,
        revision,
        sourceId,
        invalidCount: collection.invalidCount,
        warning: quarantine.hasRawCopy
          ? `${collection.invalidCount} ungültige Ereignisse wurden nur zur Ansicht ausgelassen. Der aktive Rohbestand und eine Rettungskopie bleiben erhalten; Änderungen erfordern eine bewusste Wiederherstellung.`
          : `${collection.invalidCount} ungültige Ereignisse wurden ausgelassen. Der Originalbestand blieb unverändert; Änderungen sind vorsorglich gesperrt.`,
        writeProtected: true
      };
    }

    return {
      ok: true,
      events: collection.events,
      revision,
      sourceId,
      warning: null,
      writeProtected: false
    };
  }

  failureResult(raw, error, stage, { quarantineOnError = true, revision = null, writeProtected = null } = {}) {
    console.warn(`EventRepository: ${stage} fehlgeschlagen. Originaldaten bleiben unverändert.`, error);
    const quarantine = raw != null && quarantineOnError
      ? this.quarantine(raw, error, stage)
      : { stored: false, hasRawCopy: false };
    const protectedState = writeProtected ?? true;
    return {
      ok: false,
      events: [],
      revision: revision ?? (raw == null ? null : `raw:${hashString(raw)}`),
      sourceId: null,
      warning: quarantine.hasRawCopy
        ? 'Gespeicherte Daten konnten nicht geladen werden. Der aktive Rohbestand blieb erhalten; eine Rettungskopie wurde gesichert. Änderungen sind gesperrt.'
        : 'Gespeicherte Daten konnten nicht geladen werden. Wenn der aktive Rohbestand lesbar ist, blieb er unverändert; Änderungen sind gesperrt.',
      writeProtected: protectedState,
      errorCode: stage
    };
  }

  quarantine(raw, error, stage) {
    const checksum = hashString(raw);
    const hasRawCopy = raw.length <= DATA_LIMITS.maxQuarantineRawChars;
    const entry = {
      id: createEventId(),
      checksum,
      quarantinedAt: new Date().toISOString(),
      sourceKey: this.key,
      stage,
      reason: String(error?.message || error || 'Unbekannter Fehler').slice(0, 500),
      originalLength: raw.length,
      preservedInSourceKey: true,
      hasRawCopy,
      ...(hasRawCopy ? { raw } : {})
    };

    try {
      const storage = this.getStorage();
      const existingRaw = storage.getItem(this.installation.keys.quarantine);
      let quarantineDocument = { schemaVersion: 1, entries: [] };
      if (existingRaw) {
        const parsed = JSON.parse(existingRaw);
        if (!parsed || parsed.schemaVersion !== 1 || !Array.isArray(parsed.entries)) throw new Error('Vorhandene Quarantäne ist nicht lesbar.');
        quarantineDocument = parsed;
      }

      const existing = quarantineDocument.entries.find(item => item?.checksum === checksum);
      if (existing) {
        const existingHasRawCopy = typeof existing.raw === 'string' && hashString(existing.raw) === checksum;
        return { stored: true, hasRawCopy: existingHasRawCopy, checksum };
      }
      if (quarantineDocument.entries.length >= DATA_LIMITS.maxQuarantineEntries) {
        this.recordQuarantineMetadata(entry);
        return { stored: false, hasRawCopy: false, checksum };
      }

      quarantineDocument.entries.push(entry);
      storage.setItem(this.installation.keys.quarantine, JSON.stringify(quarantineDocument));
      return { stored: true, hasRawCopy, checksum };
    } catch (quarantineError) {
      console.warn('Quarantäne konnte nicht vollständig geschrieben werden; der Originalschlüssel bleibt unangetastet.', quarantineError);
      this.recordQuarantineMetadata(entry);
      return { stored: false, hasRawCopy: false, checksum };
    }
  }

  recordQuarantineMetadata(entry) {
    const metadata = { ...entry };
    delete metadata.raw;
    metadata.hasRawCopy = false;
    try {
      const storage = this.getStorage();
      const currentRaw = storage.getItem(this.installation.keys.quarantineMeta);
      const current = currentRaw ? JSON.parse(currentRaw) : { schemaVersion: 1, entries: [] };
      if (!current || current.schemaVersion !== 1 || !Array.isArray(current.entries)) return false;
      if (!current.entries.some(item => item?.checksum === metadata.checksum)) current.entries.push(metadata);
      storage.setItem(this.installation.keys.quarantineMeta, JSON.stringify(current));
      return true;
    } catch (error) {
      console.warn('Quarantäne-Metadaten konnten nicht gespeichert werden.', error);
      return false;
    }
  }

  readRecoverySources() {
    const sources = [];
    let activeRaw = null;
    let activeReadError = false;
    let copiesReadError = false;
    let metadataCount = 0;
    let legacyReadError = false;
    let legacyCopiesReadError = false;
    let legacyMetadataCount = 0;
    try {
      activeRaw = this.getStorage().getItem(this.key);
      if (activeRaw !== null) {
        sources.push({ id: 'active', label: 'Aktiver Rohbestand (unverändert)', raw: activeRaw });
      }
    } catch (error) {
      activeReadError = true;
      console.warn('Aktiver Rohbestand kann nicht gelesen werden.', error);
    }
    try {
      const copiesRaw = this.getStorage().getItem(this.installation.keys.quarantine);
      if (copiesRaw) {
        const document = JSON.parse(copiesRaw);
        if (!document || document.schemaVersion !== 1 || !Array.isArray(document.entries)) throw new Error('Rettungskopien sind nicht lesbar.');
        document.entries.forEach((entry, index) => {
          if (typeof entry?.raw !== 'string' || entry.sourceKey !== this.key || hashString(entry.raw) !== entry.checksum) return;
          sources.push({
            id: `copy:${index}:${entry.checksum}`,
            label: `Rettungskopie ${index + 1} vom ${entry.quarantinedAt || 'unbekannten Zeitpunkt'}`,
            raw: entry.raw
          });
        });
      }
    } catch (error) {
      copiesReadError = true;
      console.warn('Rettungskopien können nicht gelesen werden.', error);
    }
    try {
      const metadataRaw = this.getStorage().getItem(this.installation.keys.quarantineMeta);
      if (metadataRaw) {
        const document = JSON.parse(metadataRaw);
        if (document?.schemaVersion === 1 && Array.isArray(document.entries)) metadataCount = document.entries.length;
      }
    } catch (_) {}
    // Alte originweite Bestände sind nicht einer Installation zuordenbar.
    // Sie werden nur als auswählbare Rohquelle angeboten und niemals automatisch verschoben.
    try {
      const raw = this.getStorage().getItem(LEGACY_STORAGE_KEYS.events);
      if (raw !== null) sources.push({ id: 'legacy-active', label: 'Alter gemeinsamer Rohbestand (Zuordnung ungeklärt)', raw });
    } catch (error) {
      legacyReadError = true;
      console.warn('Alter Rohbestand kann nicht gelesen werden.', error);
    }
    try {
      const raw = this.getStorage().getItem(LEGACY_STORAGE_KEYS.quarantine);
      if (raw) {
        const document = JSON.parse(raw);
        if (document?.schemaVersion !== 1 || !Array.isArray(document.entries)) throw new Error('Alte Rettungskopien sind nicht lesbar.');
        document.entries.forEach((entry, index) => {
          if (typeof entry?.raw !== 'string' || entry.sourceKey !== LEGACY_STORAGE_KEYS.events || hashString(entry.raw) !== entry.checksum) return;
          sources.push({
            id: `legacy-copy:${index}:${entry.checksum}`,
            label: `Alte gemeinsame Rettungskopie ${index + 1} (Zuordnung ungeklärt)`,
            raw: entry.raw
          });
        });
      }
    } catch (error) {
      legacyCopiesReadError = true;
      console.warn('Alte Rettungskopien können nicht gelesen werden.', error);
    }
    try {
      const raw = this.getStorage().getItem(LEGACY_STORAGE_KEYS.quarantineMeta);
      if (raw) {
        const document = JSON.parse(raw);
        if (document?.schemaVersion === 1 && Array.isArray(document.entries)) legacyMetadataCount = document.entries.length;
      }
    } catch (_) {}
    return { sources, activeRaw, activeReadError, copiesReadError, metadataCount, legacyReadError, legacyCopiesReadError, legacyMetadataCount };
  }

  async recover(expectedRaw, events, sourceId) {
    return this.withWriteLock(() => {
      let currentRaw;
      try {
        currentRaw = this.getStorage().getItem(this.key);
      } catch (error) {
        return { ok: false, code: 'storage-unavailable', error };
      }
      if (currentRaw !== expectedRaw) {
        return { ok: false, code: 'collection-conflict', latest: this.loadCurrent({ quarantineOnError: true }) };
      }
      return this.persist(events, currentRaw == null ? null : this.extractRevision(currentRaw), sourceId, currentRaw);
    });
  }

  async restoreFullBackup(expectedRaw, expectedPreferences, events, preferences, sourceId) {
    const locks = this.window.navigator?.locks;
    if (!locks || typeof locks.request !== 'function') return { ok: false, code: 'lock-unavailable' };
    try {
      return await locks.request(this.installation.lockName, { mode: 'exclusive' }, () => {
        const storage = this.getStorage();
        let currentRaw;
        let currentPreferences;
        try {
          currentRaw = storage.getItem(this.key);
          currentPreferences = readPreferenceStorageSnapshot(storage, this.installation.preferenceKey);
        } catch (error) {
          return { ok: false, code: 'storage-unavailable', error };
        }
        if (currentRaw !== expectedRaw ||
            JSON.stringify(currentPreferences) !== JSON.stringify(expectedPreferences)) {
          return { ok: false, code: 'collection-conflict' };
        }
        if (storage.getItem(this.installation.keys.backupRestore) !== null) {
          return { ok: false, code: 'backup-restore-pending' };
        }

        const collection = normalizeEventCollection(events);
        if (!collection.ok || collection.invalidCount) return { ok: false, code: 'validation' };
        const targetRaw = serializeEventCollection(collection.events);
        const journal = {
          schemaVersion: 1,
          state: 'staged',
          createdAt: new Date().toISOString(),
          before: {
            events: currentRaw,
            preferences: currentPreferences
          },
          target: {
            eventsChecksum: hashString(targetRaw),
            preferences
          }
        };
        const writeJournal = state => {
          const result = writeStorageValue(storage, this.installation.keys.backupRestore, JSON.stringify({ ...journal, state }));
          if (result.ok) journal.state = state;
          return result;
        };
        const staged = writeJournal('staged');
        if (!staged.ok) return { ok: false, code: 'staging-failed', cause: staged.code, error: staged.error };
        const committing = writeJournal('committing');
        if (!committing.ok) {
          const rollback = rollbackBackupRestoreJournal(storage, journal, this.installation);
          return rollback.ok
            ? { ok: false, code: 'journal-write-failed', rolledBack: true }
            : { ok: false, code: 'rollback-failed', cause: committing.code, rollback };
        }

        const persisted = this.persist(
          collection.events,
          currentRaw == null ? null : this.extractRevision(currentRaw),
          sourceId,
          currentRaw
        );
        if (!persisted.ok) {
          const rollback = rollbackBackupRestoreJournal(storage, journal, this.installation);
          return rollback.ok
            ? { ...persisted, rolledBack: true }
            : { ok: false, code: 'rollback-failed', cause: persisted.code, rollback };
        }

        let preferenceFailure = null;
        for (const name of Object.keys(BACKUP_PREFERENCE_VALUES)) {
          const result = writeStorageValue(storage, this.installation.preferenceKey(name), preferences[name]);
          if (!result.ok) {
            preferenceFailure = { name, ...result };
            break;
          }
        }
        if (preferenceFailure) {
          const rollback = rollbackBackupRestoreJournal(storage, journal, this.installation);
          return rollback.ok
            ? { ok: false, code: 'preference-write-failed', preference: preferenceFailure.name, cause: preferenceFailure.code, rolledBack: true }
            : { ok: false, code: 'rollback-failed', cause: preferenceFailure.code, rollback };
        }

        const committed = writeJournal('committed');
        if (!committed.ok) {
          const rollback = rollbackBackupRestoreJournal(storage, journal, this.installation);
          return rollback.ok
            ? { ok: false, code: 'commit-marker-failed', rolledBack: true }
            : { ok: false, code: 'rollback-failed', cause: committed.code, rollback };
        }
        const cleanup = writeStorageValue(storage, this.installation.keys.backupRestore, null);
        return {
          ok: true,
          ...persisted,
          cleanupPending: !cleanup.ok
        };
      });
    } catch (error) {
      return { ok: false, code: 'lock-failed', error };
    }
  }

  async migrateLegacy(sourceId, expectedSourceRaw, expectedTargetRaw, events, writerId) {
    if (expectedTargetRaw !== null) return { ok: false, code: 'target-not-empty' };
    return this.withWriteLock(() => {
      const inventory = this.readRecoverySources();
      const source = inventory.sources.find(item => item.id === sourceId);
      if (!source || source.raw !== expectedSourceRaw) return { ok: false, code: 'legacy-source-changed' };
      let currentTarget;
      try {
        currentTarget = this.getStorage().getItem(this.key);
      } catch (error) {
        return { ok: false, code: 'storage-unavailable', error };
      }
      if (currentTarget !== expectedTargetRaw) return { ok: false, code: 'collection-conflict' };
      const result = this.persist(events, null, writerId);
      if (!result.ok) return result;
      const after = this.readRecoverySources().sources.find(item => item.id === sourceId);
      if (!after || after.raw !== expectedSourceRaw) return { ok: false, code: 'legacy-source-raced-after-write', persisted: true };
      return result;
    }, { legacy: true });
  }

  async deleteRecoveryCopies(expectedCopiesRaw, expectedMetadataRaw) {
    return this.withWriteLock(() => {
      const removed = [];
      const failed = [];
      const targets = [
        [this.installation.keys.quarantine, expectedCopiesRaw],
        [this.installation.keys.quarantineMeta, expectedMetadataRaw]
      ];
      for (const [key, expected] of targets) {
        try {
          const storage = this.getStorage();
          if (storage.getItem(key) !== expected) {
            failed.push('Rettungskopien wurden zwischenzeitlich geändert.');
            break;
          }
          if (expected != null) {
            storage.removeItem(key);
            if (storage.getItem(key) !== null) throw new Error('Löschung nicht bestätigt.');
            removed.push(key);
          }
        } catch (error) {
          failed.push(`${key}: ${error.message || 'Speicherfehler'}`);
        }
      }
      const remaining = targets.map(([key]) => {
        try {
          return { key, present: this.getStorage().getItem(key) !== null };
        } catch (_) {
          return { key, present: null };
        }
      });
      return { ok: failed.length === 0, removed, failed, remaining };
    });
  }

  async save(mutate, sourceId) {
    return this.withWriteLock(() => {
      const latest = this.loadCurrent({ quarantineOnError: true });
      if (!latest.ok || latest.writeProtected) {
        return { ok: false, code: 'write-protected', latest };
      }

      let mutation;
      try {
        mutation = mutate([...latest.events], latest);
      } catch (error) {
        return { ok: false, code: 'mutation-failed', error, latest };
      }
      if (!mutation?.ok) return { ...mutation, ok: false, latest };
      return this.persist(mutation.events, latest.revision, sourceId);
    });
  }

  persist(events, expectedRevision, sourceId, expectedRaw) {
    let storage;
    let currentRaw;
    try {
      storage = this.getStorage();
      currentRaw = storage.getItem(this.key);
    } catch (error) {
      return { ok: false, code: 'storage-unavailable', error };
    }

    const currentRevision = currentRaw == null ? null : this.extractRevision(currentRaw);
    if (currentRevision !== expectedRevision || (expectedRaw !== undefined && currentRaw !== expectedRaw)) {
      const latest = currentRaw == null
        ? this.loadCurrent({ quarantineOnError: false })
        : this.parseStoredRaw(currentRaw);
      return { ok: false, code: 'write-raced', latest };
    }

    const collection = normalizeEventCollection(events);
    if (!collection.ok || collection.invalidCount > 0 || collection.events.length !== events.length) {
      return { ok: false, code: 'validation' };
    }

    let serialized;
    try {
      // Bestände mit Wiederholungen benötigen eine von alten Clients abgewiesene Hülle.
      serialized = serializeEventCollection(collection.events);
    } catch (error) {
      return { ok: false, code: 'serialization', error };
    }
    if (utf8ByteLength(serializeEventCollection(collection.events, true)) > DATA_LIMITS.maxEventDataBytes) {
      return { ok: false, code: 'too-large' };
    }

    const snapshot = {
      schemaVersion: DATA_SCHEMA_VERSION,
      revision: `data:${hashString(serialized)}`,
      sourceId,
      events: collection.events
    };

    try {
      storage.setItem(this.key, serialized);
      const persistedRaw = storage.getItem(this.key);
      if (persistedRaw !== serialized) {
        const latest = persistedRaw == null
          ? this.loadCurrent({ quarantineOnError: false })
          : this.parseStoredRaw(persistedRaw);
        return { ok: false, code: 'write-raced', latest };
      }
      return { ok: true, ...snapshot, events: collection.events, writeProtected: false };
    } catch (error) {
      return { ok: false, code: isQuotaExceededError(error) ? 'quota' : 'storage-unavailable', error };
    }
  }

  extractRevision(raw) {
    try {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) return `data:${hashString(raw)}`;
      if (parsed?.schemaVersion === 3) return `data:${hashString(raw)}`;
      if (parsed && parsed.schemaVersion === 2 && typeof parsed.revision === 'string' && parsed.revision) return parsed.revision;
    } catch (_) {}
    return `raw:${hashString(raw)}`;
  }
}

export { EventRepository };
