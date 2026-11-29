/* Neue Veröffentlichung: Eintrag vorne ergänzen und CACHE_VERSION in sw.js erhöhen. */
const APP_RELEASES = [
  {
    version: '1.1',
    date: '2026-11-29',
    summary: 'Zuverlässigere Datensicherung und mehr Kontrolle beim Kalenderexport.',
    changes: [
      { kind: 'verbessert', text: 'Der Kalenderexport zeigt den Fortschritt und lässt sich abbrechen. Jahresserien werden weiterhin vollständig exportiert.' },
      { kind: 'verbessert', text: 'Vollbackups prüfen den gespeicherten Stand und führen bei Problemen zur Datenrettung.' },
      { kind: 'verbessert', text: 'Die Offline-Installation lädt alle App-Dateien. Scheitert ein Update, bleibt die bisherige Version offline nutzbar.' },
      { kind: 'behoben', text: 'Eine offene Backup-Wiederherstellung schützt lokale Daten auch in anderen Tabs. Bei einer zwischenzeitlichen Bestandsänderung bricht die Sammellöschung ab.' },
      { kind: 'behoben', text: 'Ältere Ereignisse lassen sich auch bei mehreren offenen Tabs zuverlässig bearbeiten und löschen.' },
      { kind: 'behoben', text: 'Die Suche behandelt „GROẞE“, „Große“ und „grosse“ gleich. Trefferzahlen und Listen aktualisieren sich gemeinsam, wenn ein Termin erreicht ist.' },
      { kind: 'behoben', text: 'Der Tastaturfokus kehrt nach dem Schließen des Versionsdialogs zum Einstellungsbutton zurück.' },
      { kind: 'behoben', text: 'Die Datenrettung zeigt nach einem Dateiwechsel die Bestätigung für die aktuelle Auswahl.' }
    ]
  },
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
