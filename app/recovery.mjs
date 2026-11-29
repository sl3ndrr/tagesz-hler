import { DATA_LIMITS } from './config.mjs';
import { normalizeEventDocument, utf8ByteLength } from './event-data.mjs';

export function createRecoveryFileSelection({ getReader, isOpen, report, requestRecoveryConfirmation, validateImages, replace }) {
  let current = null;

  function cancel() {
    const operation = current;
    current = null;
    if (!operation) return;
    operation.controller.abort();
    if (operation.reader.readyState === getReader().LOADING) operation.reader.abort();
  }

  function start(file, expectedRaw) {
    cancel();
    if (!file || !isOpen()) return;
    if (file.size > DATA_LIMITS.maxEventDataBytes) {
      report('Ersetzung abgebrochen: Importdatei überschreitet 8 MiB. Aktive Rohdaten und Rettungskopien bleiben erhalten.');
      return;
    }
    const reader = new (getReader())();
    const operation = { reader, controller: new AbortController() };
    const { signal } = operation.controller;
    const isCurrent = () => isOpen() && current === operation && !signal.aborted;
    current = operation;
    report('Importdatei wird geprüft.');
    reader.onload = async () => {
      if (!isCurrent()) return;
      try {
        const raw = String(reader.result || '');
        if (utf8ByteLength(raw) > DATA_LIMITS.maxEventDataBytes) throw new Error('Datei überschreitet 8 MiB.');
        const data = JSON.parse(raw);
        const collection = normalizeEventDocument(data, { regenerateIds: true });
        if (!collection.ok || collection.invalidCount) throw new Error('Datei enthält kein vollständig unterstütztes Ereignisschema. Bitte eine passende App-Version verwenden.');
        await validateImages(collection.events, signal);
        if (!isCurrent()) return;
        current = null;
        report('Importdatei geprüft. Wähle, ob der aktive Bestand ersetzt werden soll.');
        requestRecoveryConfirmation(
          `Beschädigte aktive Daten mit ${collection.events.length} gültigen Ereignissen aus der Datei ersetzen? Der aktive Rohbestand wird überschrieben; vorhandene Rettungskopien bleiben erhalten. Exportiere aktive Rohdaten vorher, falls sie noch benötigt werden.`,
          async () => {
            const result = await replace(collection.events, expectedRaw);
            if (!result.ok) return { ok: false, message: `Ersetzung nicht bestätigt: ${result.code}. Aktiver Rohbestand und Rettungskopien bleiben unverändert, soweit kein anderer Tab schrieb.` };
            return { ok: true, message: `${collection.events.length} Ereignisse aus Datei sicher übernommen. Rettungskopien bleiben erhalten.` };
          }
        );
      } catch (error) {
        if (isCurrent()) report(`Ersetzung abgebrochen: ${error.message || 'Datei nicht lesbar'}. Bestehende Daten bleiben erhalten.`);
      } finally {
        if (current === operation) current = null;
      }
    };
    reader.onerror = () => {
      if (!isCurrent()) return;
      current = null;
      report('Importdatei konnte nicht gelesen werden; bestehende Daten bleiben erhalten.');
    };
    try {
      reader.readAsText(file);
    } catch (_) {
      reader.onerror();
    }
  }

  return { start, cancel };
}

export function prepareRecoveryDeletion(variant, { repository, store, setRecoveryMessage, requestRecoveryConfirmation }) {
  const keys = repository.installation.keys;
  if (repository.hasBackupRestoreJournal()) {
    setRecoveryMessage('Löschung ist gesperrt, bis die Backup-Wiederherstellung bestätigt abgeschlossen oder zurückgerollt wurde.');
    return;
  }
  let expectedCopiesRaw;
  let expectedMetadataRaw;
  try {
    const storage = repository.getStorage();
    expectedCopiesRaw = storage.getItem(keys.quarantine);
    expectedMetadataRaw = storage.getItem(keys.quarantineMeta);
  } catch (_) {
    setRecoveryMessage('Rettungsschlüssel sind nicht lesbar; Löschung ist gesperrt.');
    return;
  }
  const inventory = repository.readRecoverySources();
  if ((variant === 'active' || variant === 'both') && inventory.activeReadError) {
    setRecoveryMessage('Aktiver Speicher ist nicht lesbar; aktive Daten werden nicht gelöscht.');
    return;
  }
  const expectedActiveRaw = inventory.activeRaw;
  requestRecoveryConfirmation(
    variant === 'active'
      ? 'Nur aktive Ereignisse löschen? Ein beschädigter aktiver Rohbestand wird bewusst durch ein leeres Array ersetzt. Rettungskopien und deren Metadaten bleiben erhalten.'
      : variant === 'copies'
        ? 'Nur Rettungskopien und deren Metadaten gezielt löschen? Aktive Ereignisse bleiben erhalten. Exportiere benötigte Rohkopien zuerst.'
        : 'Aktive Ereignisse und anschließend Rettungskopien sowie deren Metadaten löschen? Wenn einer der Schritte fehlschlägt, werden verbliebene Daten ausdrücklich gemeldet.',
    async () => {
      let activeCleared = false;
      if (variant !== 'copies') {
        const result = await store.recoverReplaceAll([], expectedActiveRaw, 'clear');
        if (result.code === 'collection-conflict') {
          return { ok: false, message: 'Der aktive Bestand hat sich seit der Bestätigung geändert. Die Löschung wurde abgebrochen. Aktive Daten und Rettungskopien bleiben erhalten.' };
        }
        if (!result.ok) return { ok: false, message: `Aktive Daten nicht gelöscht (${result.code}). Rettungskopien bleiben erhalten.` };
        activeCleared = true;
      }
      if (variant === 'active') {
        return { ok: true, message: 'Aktive Ereignisse gelöscht. Rettungskopien und deren Metadaten bleiben erhalten.' };
      }
      const result = await repository.deleteRecoveryCopies(expectedCopiesRaw, expectedMetadataRaw);
      if (!result.ok) {
        const remaining = result.remaining
          ? result.remaining.map(item => `${item.key === keys.quarantine ? 'Rohkopien' : 'Metadaten'}: ${item.present === null ? 'nicht prüfbar' : item.present ? 'verblieben' : 'nicht mehr vorhanden'}`).join(', ')
          : 'Rohkopien und Metadaten derzeit nicht sicher prüfbar';
        return {
          ok: false,
          message: `${activeCleared ? 'Aktive Ereignisse gelöscht. ' : 'Aktive Ereignisse bleiben erhalten. '}Rettungsschlüssel nicht vollständig gelöscht (${result.failed?.join('; ') || result.code}). ${remaining}.`
        };
      }
      return {
        ok: true,
        message: activeCleared
          ? 'Aktive Ereignisse und zugehörige Rettungskopien samt Metadaten gezielt gelöscht.'
          : 'Rettungskopien samt Metadaten gelöscht. Aktive Ereignisse bleiben erhalten.'
      };
    }
  );
}
