import { BACKUP_FORMAT, BACKUP_PREFERENCE_VALUES, BACKUP_VERSION, DATA_LIMITS } from './config.mjs';
import { hasOnlyKeys, normalizeEventCollection, utf8ByteLength } from './event-data.mjs';

/* ── VERSIONED FULL BACKUP & RESTORE JOURNAL ── */
function readPreferenceStorageSnapshot(storage, preferenceKey) {
  const preferences = {};
  for (const name of Object.keys(BACKUP_PREFERENCE_VALUES)) {
    preferences[name] = storage.getItem(preferenceKey(name));
  }
  return preferences;
}

function validateBackupPreferences(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ok: false, code: 'preferences-type' };
  }
  if (!hasOnlyKeys(raw, Object.keys(BACKUP_PREFERENCE_VALUES))) return { ok: false, code: 'preferences-type' };
  const preferences = {};
  for (const [name, allowed] of Object.entries(BACKUP_PREFERENCE_VALUES)) {
    if (typeof raw[name] !== 'string' || !allowed.includes(raw[name])) {
      return { ok: false, code: `preference-${name}` };
    }
    preferences[name] = raw[name];
  }
  return { ok: true, preferences };
}

function createFullBackupDocument(events, preferences) {
  return {
    format: BACKUP_FORMAT,
    version: events.some(event => event.recurrence === 'yearly') ? BACKUP_VERSION : 1,
    createdAt: new Date().toISOString(),
    data: {
      events,
      preferences
    }
  };
}

function validateFullBackupDocument(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ok: false, code: 'document-type' };
  }
  if (raw.format !== BACKUP_FORMAT) return { ok: false, code: 'format' };
  if (![1, BACKUP_VERSION].includes(raw.version)) return { ok: false, code: 'version' };
  if (!hasOnlyKeys(raw, ['format', 'version', 'createdAt', 'data'])) return { ok: false, code: 'version' };
  if (typeof raw.createdAt !== 'string' || !/^\d{4}-\d{2}-\d{2}T/.test(raw.createdAt) ||
      !Number.isFinite(Date.parse(raw.createdAt))) {
    return { ok: false, code: 'created-at' };
  }
  if (!raw.data || typeof raw.data !== 'object' || Array.isArray(raw.data) || !Array.isArray(raw.data.events)) {
    return { ok: false, code: 'data' };
  }
  if (!hasOnlyKeys(raw.data, ['events', 'preferences']) ||
      (raw.version === 1 && raw.data.events.some(event => event?.recurrence != null && event.recurrence !== 'none'))) {
    return { ok: false, code: 'version' };
  }
  const rawIds = raw.data.events.map(event => event?.id);
  if (rawIds.some(id => typeof id !== 'string') || new Set(rawIds).size !== rawIds.length) {
    return { ok: false, code: 'event-ids' };
  }
  const collection = normalizeEventCollection(raw.data.events);
  if (!collection.ok || collection.invalidCount || collection.events.length !== raw.data.events.length) {
    return { ok: false, code: collection.code || 'events' };
  }
  const preferenceResult = validateBackupPreferences(raw.data.preferences);
  if (!preferenceResult.ok) return preferenceResult;
  const normalized = createFullBackupDocument(collection.events, preferenceResult.preferences);
  normalized.createdAt = raw.createdAt;
  const serialized = JSON.stringify(normalized, null, 2);
  if (!isBackupSizeAllowed(utf8ByteLength(serialized))) {
    return { ok: false, code: 'backup-too-large' };
  }
  return {
    ok: true,
    backup: normalized,
    events: collection.events,
    preferences: preferenceResult.preferences,
    serialized
  };
}

export { readPreferenceStorageSnapshot, validateBackupPreferences, createFullBackupDocument, validateFullBackupDocument };

export function isBackupSizeAllowed(bytes) {
  return bytes <= DATA_LIMITS.maxBackupBytes;
}

export async function exportCompleteBackup({ repository, report, download, dateKey }) {
  try {
    const snapshot = await repository.readCompleteBackup();
    if (!snapshot.ok) {
      const messages = {
        'backup-restore-pending': 'Eine Backup-Wiederherstellung wartet auf bestätigte Bereinigung.',
        'partial-events': 'Der aktive Bestand ist nur teilweise gültig.',
        'unreadable-events': 'Der aktive Rohbestand enthält kein vollständig lesbares Ereignisformat.',
        'storage-read': 'Ereignisse oder Einstellungen konnten nicht aus dem lokalen Speicher gelesen werden.',
        'collection-conflict': 'Der Speicherstand hat sich beim Lesen geändert.'
      };
      throw new Error(messages[snapshot.code] || 'Der vollständige Speicherstand konnte nicht bestätigt werden.');
    }
    const document = createFullBackupDocument(snapshot.events, snapshot.preferences);
    const validated = validateFullBackupDocument(document);
    if (!validated.ok) throw new Error(`Backup kann nicht erstellt werden (${validated.code}).`);
    download(validated.serialized, `tageszaehler_backup_v${validated.backup.version}_${dateKey()}.json`);
    report(`Vollständiges Backup mit ${validated.events.length} Ereignis${validated.events.length === 1 ? '' : 'sen'} und Darstellungseinstellungen exportiert.`);
  } catch (error) {
    console.error('Vollbackup-Export fehlgeschlagen:', error);
    report(`Vollständiges Backup konnte nicht exportiert werden. ${error.message || 'Unbekannter Fehler.'} Öffne die Datenrettung für verfügbare Rohdaten.`, true, true);
  }
}
