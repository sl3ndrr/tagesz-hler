# Strukturelle Migration

## Ausgangsbasis

Dieser Abschnitt und die ursprüngliche Dateizuordnung halten den Stand der
ersten Single-File-Migration fest.

- Quelle: `index(2)(1)(2)(2).html`
- Größe: 206.447 Byte
- SHA-256: `de65ac5ec4119121692a761d02f5fba53bd53c02f4690aea87115edea9668eb1`
- Ausgangszustand: eine funktionsfähige Single-File-Web-App mit zwei Inline-Skripten und einem Inline-Stylesheet

## Zuordnung

| Ausgangsblock | Zieldatei | Ladeposition |
| --- | --- | --- |
| erstes Inline-Skript | `theme.js` | synchron im `<head>` |
| Inline-Stylesheet | `styles.css` | im `<head>` |
| zweites Inline-Skript | `app.js` | am Ende des `<body>` |
| HTML-Struktur und Metadaten | `index.html` | Dokumentwurzel |

Die Inhalte der JavaScript- und CSS-Blöcke wurden bei der Extraktion nicht fachlich verändert. Insbesondere Datenmodell, `localStorage`-Schlüssel, Import-/Exportlogik, Bildbehandlung, Rendering, Zeitberechnung und Service-Worker-Registrierung bleiben bestehen.

## Laufzeitstand und Wartung

Die Anwendung bleibt eine statische Vanilla-PWA ohne Paketmanager, Build-Schritt
oder Backend. `theme.js` läuft synchron im `head`. `app.js` startet die
App als natives ES-Modul. Kalenderrechnung und Kalenderexport sind unter
`app/` direkt importierbar. Repository, Store, Synchronisation und
UI-Controller haben jeweils eigene Module. `styles.css` deklariert die
Cascade Layers und lädt die zugehörigen Komponenten in der ursprünglichen
Reihenfolge aus `css/`.

Die Hauptanwendung leitet den Installationspfad aus der Modul-URL und der
relativen Position von `app.js` ab. Damit verwenden Verzeichnisstart,
`index.html` und Direktstarts dieselben bisherigen Speicher-, Web-Lock- und
BroadcastChannel-Namen. Der synchrone Theme-Einstieg behält seine bisherige
Pfadableitung.

Die App-Shell enthält auch alle transitiven Modul- und CSS-Dateien, den
Manifest-Screenshot und die lokalen WOFF2-Dateien. `prepare-pages.mjs` packt
diese Liste sowie Service Worker, `.nojekyll` und Schriftlizenz. Pull Requests
und Pushes prüfen den so erzeugten Ordner; veröffentlicht wird er bei einem
Push auf `main`. Worker-Änderungen und Änderungen in der alten oder neuen
Shell-Dateiliste verlangen eine höhere numerische `CACHE_VERSION`.

### Reproduzierbare Prüfung

Im Repository-Stammverzeichnis:

```bash
node scripts/check-static-pwa.mjs
node --test "tests/*.mjs"
node scripts/prepare-pages.mjs
node scripts/check-static-pwa.mjs _site
python3 -m http.server 8080
```

Danach `http://localhost:8080/` mit einem aktuellen Browser öffnen. Vor
einem Merge ergänzend den Service-Worker-Cache, Offline-Neustart, die
CSP-Konsole und synthetische Import-/Rettungsdaten prüfen. Browserprüfungen
sind manuell und nicht durch die Node-Regressionen ersetzt.

## CSP-Anpassung

Die drei SHA-256-Freigaben der ehemaligen Inline-Blöcke wurden entfernt. `script-src 'self'` und `style-src-elem 'self'` erlauben die gleichursprünglichen externen Dateien. Roboto Flex wird ausschließlich aus lokalen relativen WOFF2-Dateien geladen; externe Google-Fonts-Hosts sind nicht freigegeben. `script-src-attr 'none'`, Trusted-Types-Vorgaben und die übrigen restriktiven Direktiven bleiben erhalten. `style-src-attr 'unsafe-inline'` bleibt erforderlich, weil die vorhandene UI dynamisch einzelne Style-Eigenschaften setzt.

## Freigegebener PWA-Kompatibilitätsfix

Der erste Live-Test zeigte, dass die bereits in der Ausgangsdatei kombinierte Policy `require-trusted-types-for 'script'; trusted-types 'none'` in Chromium die Übergabe des String-Pfads an `navigator.serviceWorker.register()` blockiert. Nach ausdrücklicher Freigabe wurde deshalb die einzelne Policy `tageszaehler-sw` zugelassen. Sie akzeptiert ausschließlich den fest codierten Pfad `./sw.js` und erzeugt dafür eine `TrustedScriptURL`. Die Trusted-Types-Erzwingung bleibt aktiv; die Änderung stellt die vorgesehene Service-Worker- und Offline-Funktion her. Gleichzeitig wurde die Cache-Version auf `v2` erhöht.

## Lokale Schriftarten und Offline-Paket

Roboto Flex liegt als Latin- und Latin-Extended-WOFF2-Teilmenge in `fonts/`.
Lizenz und Herkunft stehen in `fonts/RobotoFlex-OFL.txt` und
`fonts/RobotoFlex-SOURCE.md`. Beide WOFF2-Dateien sind in App-Shell und
Pages-Artefakt enthalten. Die Schriftlizenz liegt zusätzlich im Artefakt.
Die URLs in `css/fonts.css` werden relativ zu dieser CSS-Datei aufgelöst.

## Datenmigration und Rettung

Bestehende Ereignisse bleiben lokale Browserdaten. Import, aktiver Bestand und
formatierter Ereignisexport sind auf 8 MiB UTF-8 begrenzt. Der lokale Speicher
und die Rohquellen der Datenrettung unterstützen Legacy-Arrays, Speicherhülle
Schema 2 für Einzelereignisse und Schema 3 mit möglichen Jahresserien. Der
Ereignisdatei-Import akzeptiert Arrays und Schema-3-Ereignisexporte. Vollbackups
mit Ereignissen und Einstellungen tragen `tageszaehler-backup` und folgen
Version 1 für Einzelbestände oder Version 2 für Bestände mit Wiederholungen.
Das Vollbackuplimit beträgt 10 MiB UTF-8.

Ersatz-IDs für ältere Bestände sind beim Lesen reproduzierbar. Erst ein
bestätigter Schreibvorgang speichert die normalisierte Form. Ein persistiertes
Wiederherstellungsjournal sperrt reguläre Schreibvorgänge in allen Tabs unter
dem bisherigen Installations-Lock. Der Backup-Export liest den aktiven
Bestand frisch und bietet bei Teilvalidierung, Lesefehlern oder offenem Journal
den Weg zum Rohdatenexport.

Bei beschädigten oder
teilweise ungültigen Daten zuerst den unveränderten Rohbestand exportieren;
danach im Rettungsdialog eine validierte Quelle ausdrücklich auswählen und die
Wiederherstellung bestätigen. Ungültige Einträge werden nicht still in den
aktiven Bestand übernommen. Rettungskopien werden nach erfolgreicher
Wiederherstellung nicht automatisch gelöscht; der Rohdatenexport enthält keine
vollständigen Einstellungen. Alte installationsweite Daten werden nur nach
expliziter Auswahl übernommen und nie automatisch gelöscht.

## Ergänzte PWA-Dateien

Das Repository war vor der Migration leer. Deshalb wurden die bereits referenzierten Dateien `manifest.webmanifest`, `sw.js` und die Icon-Sätze neu angelegt. Alle Pfade sind relativ und damit sowohl lokal als auch unter `/tagesz-hler/` auf GitHub Pages verwendbar.

## Abgrenzung bei der ursprünglichen Single-File-Migration

- kein Build-Tool und keine `package.json`
- keine fachliche Aufteilung von `app.js` in ES-Module
- keine Änderung der gespeicherten Daten oder ihres Schemas
- keine neue Telemetrie, Cloud-Synchronisierung oder Backend-Komponente
- keine Android-/TWA-Projektdateien in Ziel 1

## Historische Verifikation der Single-File-Migration

- JavaScript-Syntaxprüfung für `theme.js`, `app.js` und `sw.js`
- JSON-Validierung des Web-App-Manifests
- Prüfung auf verbliebene Inline-Skript- und Inline-Stylesheet-Blöcke
- Vergleich der extrahierten CSS-/JavaScript-Inhalte mit den Ausgangsblöcken
- Prüfung aller lokalen HTML-, Manifest- und Service-Worker-Referenzen
- HTTP-Smoke-Test und Offline-Cache-Test
- Prüfung der generierten PNG-Abmessungen

Die Ergebnisse dieser Prüfungen werden vor dem Upload kontrolliert; der Commit-Verlauf trennt Migration, PWA-Ergänzungen, Dokumentation und Deployment-Konfiguration.
