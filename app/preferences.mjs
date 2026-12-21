import { BACKUP_PREFERENCE_VALUES } from './config.mjs';
import { writeStorageValue } from './restore-journal.mjs';

export function savePreference(repository, name, value) {
  return repository.withWriteLock(() =>
    writeStorageValue(repository.getStorage(), repository.installation.preferenceKey(name), value)
  );
}

export function readLegacyPreferences(storage) {
  const values = {};
  try {
    for (const [name, allowed] of Object.entries(BACKUP_PREFERENCE_VALUES)) {
      const value = storage.getItem(name);
      if (allowed.includes(value)) values[name] = value;
    }
    return { ok: true, values };
  } catch (error) {
    return { ok: false, values, error };
  }
}

export function adoptLegacyPreferences(repository, snapshot) {
  return repository.withWriteLock(() => {
    const storage = repository.getStorage();
    const fresh = readLegacyPreferences(storage);
    if (!fresh.ok || JSON.stringify(fresh.values) !== JSON.stringify(snapshot.values)) {
      return { ok: false, message: 'Alte Einstellungen haben sich geändert; nichts übernommen.' };
    }
    let saved = 0;
    let skipped = 0;
    let failed = 0;
    for (const [name, value] of Object.entries(snapshot.values)) {
      const key = repository.installation.preferenceKey(name);
      let existing;
      try { existing = storage.getItem(key); }
      catch (_) { failed++; continue; }
      if (existing !== null) { skipped++; continue; }
      if (writeStorageValue(storage, key, value).ok) saved++;
      else failed++;
    }
    return {
      ok: failed === 0,
      saved,
      message: `Alte Einstellungen: ${saved} bestätigt, ${skipped} vorhandene übersprungen, ${failed} nicht dauerhaft gespeichert. Alte Schlüssel bleiben erhalten.`
    };
  }, { legacy: true });
}
