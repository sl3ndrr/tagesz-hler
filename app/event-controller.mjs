/* ── UI CONTROLLER ── */
class EventUIController {
  constructor(store, sync, ui) {
    this.store = store;
    this.sync = sync;
    this.ui = ui;
    this.unsubscribe = null;
  }

  connect() {
    this.unsubscribe = this.store.subscribe(change => this.handleStoreChange(change));
    this.sync.start((snapshot, origin) => {
      if (!snapshot.ok) {
        this.store.protectAfterExternalLoadFailure(snapshot, `${origin}-error`);
        this.ui.notify('Externe Datenänderung konnte nicht sicher geladen werden; lokaler Stand bleibt erhalten und Schreibzugriffe sind gesperrt.');
        return;
      }
      const before = this.store.state.loadState;
      const applied = this.store.applyExternal(snapshot, origin);
      if (applied.ok && before === 'read-error' && !snapshot.writeProtected) {
        this.ui.notify('Aktive Daten sind wieder lesbar; der vorübergehende Schreibschutz ist aufgehoben.');
      }
    }, () => {
      if (!this.store.blockWritesForLegacyPeer()) return;
      this.ui.notify('Älterer Tab erkannt. Schreibzugriffe bleiben bis zum Neuladen gesperrt; bitte alle Tabs aktualisieren.');
    });
  }

  handleStoreChange(change) {
    this.ui.refresh(change, this.store);
    if (change.origin === 'local') this.sync.publish(change.revision);
    if ((change.origin === 'storage' || change.origin === 'broadcast') && change.action === 'replace' && change.state.loadState === 'ok') this.ui.notify('Daten aus einem anderen Tab wurden übernommen.');
  }

  async upsert(event, wasEdit) {
    const result = await this.store.upsert(event, {
      requireExisting: wasEdit,
      baseEvent: wasEdit ? this.ui.getEditBaseEvent() : null
    });
    if (!result.ok) return this.handleFailure(result);
    this.ui.closeAfterSave();
    this.ui.notify(wasEdit ? 'Geändert.' : 'Erstellt.');
    return true;
  }

  async deleteById(id) {
    const baseEvent = this.store.getEvent(id);
    const result = await this.store.remove(id, baseEvent);
    if (!result.ok) return this.handleFailure(result);
    this.ui.notify('Gelöscht.');
    return true;
  }

  async clearAll() {
    this.ui.openRecovery();
    return true;
  }

  async importEvents(importedEvents) {
    const result = await this.store.replaceAll(importedEvents);
    if (!result.ok) return this.handleFailure(result);
    this.ui.notify(`${importedEvents.length} Ereignis${importedEvents.length === 1 ? '' : 'se'} importiert.`);
    return true;
  }

  handleFailure(result) {
    const messages = {
      'write-protected': 'Änderung blockiert: Aktive Daten sind beschädigt oder vorübergehend nicht lesbar. Öffne die Datenrettung; Rettungskopien werden nicht still gelöscht.',
      'edit-conflict': 'Dieses Ereignis wurde in einem anderen Tab geändert. Dein Entwurf bleibt geöffnet.',
      'edit-deleted': 'Dieses Ereignis wurde in einem anderen Tab gelöscht. Dein Entwurf bleibt geöffnet.',
      'delete-conflict': 'Das Ereignis wurde in einem anderen Tab geändert. Löschen wurde abgebrochen.',
      'collection-conflict': 'Der Datenbestand wurde in einem anderen Tab geändert. Der Vorgang wurde abgebrochen.',
      'create-conflict': 'Die Ereignis-ID ist bereits vorhanden. Das neue Ereignis wurde nicht gespeichert.',
      'not-found': 'Ereignis wurde nicht gefunden.',
      quota: 'Speicher voll – Änderung wurde nicht übernommen. Nutze kleinere Bilder oder Bild-URLs.',
      'too-large': 'Der Datensatz ist für den lokalen Speicher zu groß.',
      validation: 'Datenvalidierung fehlgeschlagen; Änderung wurde nicht gespeichert.',
      serialization: 'Daten konnten nicht serialisiert werden.',
      'storage-unavailable': 'Lokaler Speicher ist momentan nicht verfügbar.',
      'lock-unavailable': 'Sicheres Speichern wird von diesem Browser nicht unterstützt. Die Änderung wurde nicht gespeichert.',
      'lock-failed': 'Die Schreibsperre konnte nicht verwendet werden. Die Änderung wurde nicht gespeichert.',
      'write-raced': 'Ein nicht kooperierender Tab hat gleichzeitig geschrieben. Die Änderung wurde nicht als gespeichert bestätigt.',
      'mutation-failed': 'Die Änderung konnte nicht sicher vorbereitet werden.',
      'legacy-peer': 'Ein älterer Tab ist noch geöffnet. Bitte alle Tabs aktualisieren; die Änderung wurde nicht gespeichert.',
      'backup-restore-pending': 'Eine Backup-Wiederherstellung ist noch nicht bestätigt oder zurückgerollt. Schreibzugriffe bleiben gesperrt; lade die App zur erneuten Bereinigung neu.'
    };
    console.warn('Store-Änderung fehlgeschlagen:', result);
    const message = messages[result.code] || 'Änderung konnte nicht sicher gespeichert werden.';
    this.ui.reportFailure(message);
    return false;
  }
}

export { EventUIController };
