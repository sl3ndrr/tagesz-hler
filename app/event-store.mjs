import { createEventId, eventsEqual, freezeEvents } from './event-data.mjs';

/* ── EVENT STORE ── */
class EventStore {
  constructor(repository, initialSnapshot) {
    this.repository = repository;
    this.sourceId = createEventId();
    this.listeners = new Set();
    this.legacyPeerDetected = false;
    this.state = {
      events: freezeEvents(initialSnapshot.events || []),
      revision: initialSnapshot.revision ?? null,
      writeProtected: Boolean(initialSnapshot.writeProtected),
      loadState: !initialSnapshot.ok ? 'read-error' : initialSnapshot.writeProtected ? 'partial' : 'ok'
    };
  }

  getEvents() {
    return this.state.events;
  }

  getEvent(id) {
    return this.state.events.find(event => event.id === id) || null;
  }

  getRevision() {
    return this.state.revision;
  }

  subscribe(listener) {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  emit(change) {
    this.listeners.forEach(listener => {
      try {
        listener({ ...change, state: this.state });
      } catch (error) {
        console.error('EventStore-Listener fehlgeschlagen:', error);
      }
    });
  }

  upsert(event, { requireExisting = false, baseEvent = null } = {}) {
    return this.commit(requireExisting ? 'update' : 'create', currentEvents => {
      const index = currentEvents.findIndex(item => item.id === event.id);
      if (requireExisting) {
        if (index < 0) return { ok: false, code: 'edit-deleted' };
        if (!eventsEqual(currentEvents[index], baseEvent)) return { ok: false, code: 'edit-conflict' };
      } else if (index >= 0) {
        return { ok: false, code: 'create-conflict' };
      }

      const next = [...currentEvents];
      if (index >= 0) next[index] = event;
      else next.push(event);
      return { ok: true, events: next };
    });
  }

  remove(id, baseEvent) {
    return this.commit('delete', currentEvents => {
      const current = currentEvents.find(event => event.id === id);
      if (!current) return { ok: false, code: 'not-found' };
      if (!eventsEqual(current, baseEvent)) return { ok: false, code: 'delete-conflict' };
      return { ok: true, events: currentEvents.filter(event => event.id !== id) };
    });
  }

  replaceAll(events) {
    const baseRevision = this.state.revision;
    return this.commit('import', (currentEvents, latest) => {
      if (latest.revision !== baseRevision) return { ok: false, code: 'collection-conflict' };
      return { ok: true, events };
    });
  }

  async recoverReplaceAll(events, expectedRaw, action = 'recovery') {
    if (this.legacyPeerDetected) return { ok: false, code: 'legacy-peer' };
    const result = await this.repository.recover(expectedRaw, events, this.sourceId);
    if (!result.ok) {
      if (result.latest?.ok) this.applyExternal(result.latest, 'conflict');
      return result;
    }
    this.state = {
      events: freezeEvents(result.events),
      revision: result.revision,
      writeProtected: false,
      loadState: 'ok'
    };
    this.emit({ origin: 'local', action, revision: result.revision });
    return { ok: true, action, revision: result.revision };
  }

  async restoreFullBackup(events, preferences, expectedRaw, expectedPreferences) {
    if (this.legacyPeerDetected) return { ok: false, code: 'legacy-peer' };
    const result = await this.repository.restoreFullBackup(
      expectedRaw,
      expectedPreferences,
      events,
      preferences,
      this.sourceId
    );
    if (!result.ok) {
      if (result.code === 'rollback-failed') {
        this.protectAfterExternalLoadFailure({ ok: false }, 'backup-rollback-error');
      } else if (result.latest?.ok) {
        this.applyExternal(result.latest, 'backup-conflict');
      }
      return result;
    }
    this.state = {
      events: freezeEvents(result.events),
      revision: result.revision,
      writeProtected: false,
      loadState: 'ok'
    };
    this.emit({ origin: 'local', action: 'backup-restore', revision: result.revision });
    return { ok: true, action: 'backup-restore', revision: result.revision, cleanupPending: result.cleanupPending };
  }

  async migrateLegacy(sourceId, expectedSourceRaw, events) {
    if (this.legacyPeerDetected) return { ok: false, code: 'legacy-peer' };
    const inventory = this.repository.readRecoverySources();
    if (inventory.activeReadError) return { ok: false, code: 'storage-unavailable' };
    const expectedTargetRaw = inventory.activeRaw;
    const result = await this.repository.migrateLegacy(sourceId, expectedSourceRaw, expectedTargetRaw, events, this.sourceId);
    if (!result.ok) {
      if (result.persisted) this.applyExternal(this.repository.loadCurrent(), 'migration-race');
      return result;
    }
    this.state = {
      events: freezeEvents(result.events),
      revision: result.revision,
      writeProtected: false,
      loadState: 'ok'
    };
    this.emit({ origin: 'local', action: 'migration', revision: result.revision });
    return { ok: true, action: 'migration', revision: result.revision };
  }

  async commit(action, mutate) {
    if (this.state.writeProtected) return { ok: false, code: 'write-protected' };
    if (this.legacyPeerDetected) return { ok: false, code: 'legacy-peer' };
    const result = await this.repository.save(mutate, this.sourceId);
    if (!result.ok) {
      if (result.latest?.ok) this.applyExternal(result.latest, 'conflict');
      return result;
    }

    this.state = {
      events: freezeEvents(result.events),
      revision: result.revision,
      writeProtected: false,
      loadState: 'ok'
    };
    this.emit({ origin: 'local', action, revision: result.revision });
    return { ok: true, action, revision: result.revision };
  }

  blockWritesForLegacyPeer() {
    if (this.legacyPeerDetected) return false;
    this.legacyPeerDetected = true;
    return true;
  }

  applyExternal(snapshot, origin = 'external') {
    if (!snapshot?.ok) return { ok: false, code: 'invalid' };
    const nextLoadState = snapshot.writeProtected ? 'partial' : 'ok';
    if (snapshot.revision === this.state.revision &&
        Boolean(snapshot.writeProtected) === this.state.writeProtected &&
        nextLoadState === this.state.loadState &&
        eventsEqual(snapshot.events || [], this.state.events)) return { ok: false, code: 'unchanged' };
    this.state = {
      events: freezeEvents(snapshot.events || []),
      revision: snapshot.revision ?? null,
      writeProtected: Boolean(snapshot.writeProtected),
      loadState: nextLoadState
    };
    this.emit({ origin, action: 'replace', revision: this.state.revision });
    return { ok: true };
  }

  protectAfterExternalLoadFailure(snapshot, origin = 'external-error') {
    if (this.state.loadState === 'read-error' && this.state.writeProtected) return { ok: false, code: 'unchanged' };
    this.state = {
      ...this.state,
      writeProtected: true,
      loadState: 'read-error'
    };
    this.emit({ origin, action: 'write-protect', revision: this.state.revision });
    return { ok: true };
  }
}

export { EventStore };
