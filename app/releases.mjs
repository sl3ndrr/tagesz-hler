/* Neue Veröffentlichung: Eintrag vorne ergänzen und CACHE_VERSION in sw.js erhöhen. */
const APP_RELEASES = [
  {
    version: '1.0',
    date: '2026-09-19',
    summary: 'Erste öffentliche Version.',
    changes: [
      { kind: 'neu', text: 'Sekundengenaue Zähler für kommende und vergangene Ereignisse' },
      { kind: 'neu', text: 'Jährliche Geburtstage und Jahrestage mit automatisch nächstem Termin' },
      { kind: 'neu', text: 'Datumsrechner für den kalendergenauen Abstand zweier Daten' },
      { kind: 'neu', text: 'Suche und Filter über Name, Beschreibung, Zeitlage und Art' },
      { kind: 'neu', text: 'Kartenansicht und Kompaktansicht, System-, Hell- und Dunkelmodus mit vier Akzentfarben' },
      { kind: 'neu', text: 'Vollständiges Backup, Ereignisimport und Kalenderexport als ICS-Datei' },
      { kind: 'neu', text: 'Datenrettung mit Rettungskopien und prüfbaren Rohdatenquellen' },
      { kind: 'neu', text: 'Installierbare App mit Offline-Betrieb' },
      { kind: 'neu', text: 'Alle Ereignisdaten bleiben lokal auf dem Gerät' }
    ]
  }
];
const APP_VERSION = APP_RELEASES[0].version;
const CHANGE_KINDS = Object.freeze({ neu: 'Neu', verbessert: 'Verbessert', behoben: 'Behoben' });

export { APP_RELEASES, APP_VERSION, CHANGE_KINDS };
