import { LEGACY_EVENT_CHANNEL_NAME, LEGACY_STORAGE_KEYS, WRITE_PROTOCOL_VERSION } from './config.mjs';

/* ── CROSS-TAB SYNCHRONIZATION ── */
class EventSync {
  constructor(repository, sourceId) {
    this.repository = repository;
    this.sourceId = sourceId;
    this.channel = null;
    this.legacyChannel = null;
    this.onSnapshot = null;
    this.onStorage = event => {
      if (event.key === this.repository.key || event.key === this.repository.installation.keys.backupRestore || event.key === null) this.reload('storage');
      if (event.key === LEGACY_STORAGE_KEYS.events) this.onLegacyPeer?.();
    };
  }

  start(onSnapshot, onLegacyPeer) {
    this.onSnapshot = onSnapshot;
    this.onLegacyPeer = onLegacyPeer;
    this.repository.window.addEventListener('storage', this.onStorage);
    if ('BroadcastChannel' in this.repository.window) {
      try {
        this.channel = new this.repository.window.BroadcastChannel(this.repository.installation.channelName);
        this.channel.addEventListener('message', event => {
          if (event.data?.type !== 'events-updated' || event.data.sourceId === this.sourceId) return;
          if (event.data.writeProtocolVersion !== WRITE_PROTOCOL_VERSION) onLegacyPeer?.();
          this.reload('broadcast');
        });
      } catch (error) {
        console.warn('BroadcastChannel ist nicht verfügbar; Synchronisation nutzt das storage-Event.', error);
      }
      try {
        this.legacyChannel = new this.repository.window.BroadcastChannel(LEGACY_EVENT_CHANNEL_NAME);
        this.legacyChannel.addEventListener('message', event => {
          if (event.data?.type === 'events-updated') onLegacyPeer?.();
        });
      } catch (error) {
        console.warn('Alter Kommunikationskanal konnte nicht beobachtet werden.', error);
      }
    }
  }

  async reload(origin) {
    const snapshot = await this.repository.loadWithRecovery();
    this.onSnapshot?.(snapshot, origin);
  }

  publish(revision) {
    try {
      this.channel?.postMessage({
        type: 'events-updated',
        sourceId: this.sourceId,
        revision,
        writeProtocolVersion: WRITE_PROTOCOL_VERSION
      });
    } catch (error) {
      console.warn('BroadcastChannel-Nachricht fehlgeschlagen; das storage-Event bleibt als Fallback aktiv.', error);
    }
  }

  stop() {
    this.repository.window.removeEventListener('storage', this.onStorage);
    this.channel?.close();
    this.legacyChannel?.close();
    this.channel = null;
    this.legacyChannel = null;
  }
}

export { EventSync };
