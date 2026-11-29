const ALLOWED_UNITS = ['years', 'months', 'weeks', 'days', 'hours', 'minutes', 'seconds'];
const DEFAULT_UNITS = ['years', 'months', 'weeks', 'days', 'seconds'];
const DATA_SCHEMA_VERSION = 3;
const LEGACY_EVENT_WRITE_LOCK_NAME = 'tageszaehler-events-v2-write';
const LEGACY_EVENT_CHANNEL_NAME = 'tageszaehler-events-v2';
const WRITE_PROTOCOL_VERSION = 3;
const BACKUP_FORMAT = 'tageszaehler-backup';
const BACKUP_VERSION = 2;
const BACKUP_PREFERENCE_VALUES = Object.freeze({
  theme: ['system', 'light', 'dark'],
  color: ['purple', 'blue', 'green', 'orange'],
  view: ['cards', 'compact']
});
const LEGACY_STORAGE_KEYS = Object.freeze({
  events: 'events',
  quarantine: 'tageszaehler:events:quarantine:v1',
  quarantineMeta: 'tageszaehler:events:quarantine-meta:v1'
});
const DATA_LIMITS = Object.freeze({
  maxEvents: 1000,
  // Alle Datenwege verwenden die UTF-8-Größe des formatierten Exportformats.
  maxEventDataBytes: 8 * 1024 * 1024,
  maxBackupBytes: 10 * 1024 * 1024,
  maxNameChars: 200,
  maxDescriptionChars: 4000,
  maxIdChars: 128,
  maxImageSourceChars: 1_500_000,
  maxTotalImageChars: 4_000_000,
  maxUrlChars: 4096,
  maxQuarantineEntries: 5,
  maxQuarantineRawChars: 1_500_000
});

// Dieselbe Pfadableitung verwenden theme.js und der Scope des Service Workers.
function createInstallation(entryUrl) {
  const namespace = 'tageszaehler:' + encodeURIComponent(new URL('./', entryUrl).pathname) + ':';
  return {
    namespace,
    lockName: namespace + 'events-v2-write',
    channelName: namespace + 'events-v2',
    preferenceKey: name => namespace + name,
    keys: Object.freeze({
      events: namespace + 'events',
      quarantine: namespace + 'events:quarantine:v1',
      quarantineMeta: namespace + 'events:quarantine-meta:v1',
      backupRestore: namespace + 'backup-restore:v1'
    })
  };
}

export { ALLOWED_UNITS, DEFAULT_UNITS, DATA_SCHEMA_VERSION, LEGACY_EVENT_WRITE_LOCK_NAME, LEGACY_EVENT_CHANNEL_NAME, WRITE_PROTOCOL_VERSION, BACKUP_FORMAT, BACKUP_VERSION, BACKUP_PREFERENCE_VALUES, LEGACY_STORAGE_KEYS, DATA_LIMITS, createInstallation };
