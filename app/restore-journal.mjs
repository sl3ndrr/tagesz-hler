import { BACKUP_PREFERENCE_VALUES } from './config.mjs';
import { readPreferenceStorageSnapshot, validateBackupPreferences } from './backup.mjs';
import { hashString, isQuotaExceededError } from './event-data.mjs';

function readBackupRestoreJournal(storage, keys) {
  const raw = storage.getItem(keys.backupRestore);
  if (raw == null) return { ok: true, journal: null, raw: null };
  let journal;
  try {
    journal = JSON.parse(raw);
  } catch (error) {
    return { ok: false, code: 'journal-json', error, raw };
  }
  const validPreferences = value => value && typeof value === 'object' &&
    Object.keys(BACKUP_PREFERENCE_VALUES).every(name => value[name] === null || typeof value[name] === 'string');
  if (!journal || journal.schemaVersion !== 1 ||
      !['staged', 'committing', 'committed', 'rollback-error'].includes(journal.state) ||
      !journal.before || (journal.before.events !== null && typeof journal.before.events !== 'string') ||
      !validPreferences(journal.before.preferences) ||
      !journal.target || typeof journal.target.eventsChecksum !== 'string' ||
      !validateBackupPreferences(journal.target.preferences).ok) {
    return { ok: false, code: 'journal-schema', raw };
  }
  return { ok: true, journal, raw };
}

function writeStorageValue(storage, key, value) {
  try {
    if (value === null) storage.removeItem(key);
    else storage.setItem(key, value);
    return storage.getItem(key) === value
      ? { ok: true }
      : { ok: false, code: 'read-back' };
  } catch (error) {
    return { ok: false, code: isQuotaExceededError(error) ? 'quota' : 'storage-unavailable', error };
  }
}

function journalCurrentValueIsKnown(current, before, target) {
  return current === before || current === target;
}

function rollbackBackupRestoreJournal(storage, journal, { keys, preferenceKey }) {
  let currentEvents;
  let currentPreferences;
  try {
    currentEvents = storage.getItem(keys.events);
    currentPreferences = readPreferenceStorageSnapshot(storage, preferenceKey);
  } catch (error) {
    return { ok: false, code: 'storage-unavailable', error };
  }
  const eventsAreTarget = currentEvents !== null && hashString(currentEvents) === journal.target.eventsChecksum;
  const preferencesAreTarget = Object.keys(BACKUP_PREFERENCE_VALUES).every(
    name => currentPreferences[name] === journal.target.preferences[name]
  );
  if (journal.state === 'committed' && eventsAreTarget && preferencesAreTarget) {
    const cleanup = writeStorageValue(storage, keys.backupRestore, null);
    return cleanup.ok
      ? { ok: true, action: 'finalized' }
      : { ok: false, code: 'journal-cleanup', error: cleanup.error };
  }
  if (currentEvents !== journal.before.events && !eventsAreTarget) {
    return { ok: false, code: 'events-conflict' };
  }
  for (const name of Object.keys(BACKUP_PREFERENCE_VALUES)) {
    if (!journalCurrentValueIsKnown(
      currentPreferences[name],
      journal.before.preferences[name],
      journal.target.preferences[name]
    )) return { ok: false, code: `preference-conflict-${name}` };
  }
  const failures = [];
  for (const name of Object.keys(BACKUP_PREFERENCE_VALUES)) {
    const result = writeStorageValue(storage, preferenceKey(name), journal.before.preferences[name]);
    if (!result.ok) failures.push(`${name}:${result.code}`);
  }
  const eventsResult = writeStorageValue(storage, keys.events, journal.before.events);
  if (!eventsResult.ok) failures.push(`events:${eventsResult.code}`);
  if (failures.length) return { ok: false, code: 'rollback-failed', failures };
  const cleanup = writeStorageValue(storage, keys.backupRestore, null);
  return cleanup.ok
    ? { ok: true, action: 'rolled-back' }
    : { ok: false, code: 'journal-cleanup', error: cleanup.error };
}

async function recoverInterruptedBackupRestore(repository) {
  const { keys, lockName } = repository.installation;
  let storage;
  try {
    storage = repository.getStorage();
    if (storage.getItem(keys.backupRestore) === null) return { ok: true };
  } catch (error) {
    return { ok: false, code: 'storage-unavailable', error, message: 'Backup-Zustand ist nicht lesbar. Ereignisse und Einstellungen bleiben vorsorglich schreibgeschützt.' };
  }
  const locks = repository.window.navigator?.locks;
  if (!locks || typeof locks.request !== 'function') {
    return { ok: false, code: 'lock-unavailable', message: 'Eine unterbrochene Backup-Wiederherstellung wartet auf einen Browser mit sicherer Schreibsperre.' };
  }
  try {
    return await locks.request(lockName, { mode: 'exclusive' }, () => {
      const parsed = readBackupRestoreJournal(storage, keys);
      if (!parsed.ok) {
        return { ok: false, code: parsed.code, message: 'Das Wiederherstellungsjournal ist beschädigt. Aktive Daten wurden nicht automatisch überschrieben; Datenrettung und Rohkopien bleiben verfügbar.' };
      }
      if (!parsed.journal) return { ok: true };
      const result = rollbackBackupRestoreJournal(storage, parsed.journal, repository.installation);
      if (!result.ok) {
        return { ...result, message: 'Unterbrochene Backup-Wiederherstellung konnte nicht sicher bereinigt werden. Ereignisse und Einstellungen bleiben schreibgeschützt; Rohdaten und Rettungskopien wurden nicht gelöscht.' };
      }
      return {
        ok: true,
        message: result.action === 'finalized'
          ? 'Eine vollständig geschriebene Backup-Wiederherstellung wurde beim Start bestätigt.'
          : 'Eine unterbrochene Backup-Wiederherstellung wurde beim Start auf den vorherigen Stand zurückgerollt.'
      };
    });
  } catch (error) {
    return { ok: false, code: 'lock-failed', error, message: 'Backup-Bereinigung konnte die Schreibsperre nicht verwenden. Daten bleiben vorsorglich schreibgeschützt.' };
  }
}

export { readBackupRestoreJournal, recoverInterruptedBackupRestore, rollbackBackupRestoreJournal, writeStorageValue };
