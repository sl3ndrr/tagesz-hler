# Tageszähler 3.0.0

Persönliche Ereignisse zählen auf dem PC und unter Android. Die deutsche Oberfläche arbeitet lokal. Für den Gerätewechsel gibt es ein gemeinsames JSON-Format. Die Web-App braucht weder einen Serverprozess für ihre Logik noch einen Build.

## Direkt ausprobieren

- [Tageszähler im Browser öffnen](https://sl3ndrr.github.io/tagesz-hler/). Für einen lokalen Test das Projekt herunterladen und `web/index.html` öffnen. Der lokale Test und die Pages-Adresse haben separate Datenspeicher.
- Für Android steht die Debug-APK in den [Workflow-Artefakten](https://github.com/sl3ndrr/tagesz-hler/actions) bereit. Sie ist mit einem Entwicklungsschlüssel signiert. Vor einem Wechsel der Signatur eine Sicherung exportieren. Android kann Apps mit abweichenden Signaturen nicht übereinander installieren.
- Auf einem neuen Gerät erscheinen sieben Beispiele. **Beispielansicht beenden** startet mit einer leeren Liste. Beim ersten Speichern oder Import endet die Vorschau ebenfalls. Beispiele werden bei einer Sicherung ausgelassen.

## Alltag

1. **Neues Ereignis** oder **+** wählen. Für einen ganztägigen Zähler reichen Name und Datum. Bei Uhrzeiten sind Tage, Stunden, Minuten und Sekunden voreingestellt.
2. **Jährlich** für Geburtstage oder Jahrestage wählen. Die Fortschrittsanzeige bezieht sich dann automatisch auf zwei aufeinanderfolgende Termine. Bei Einzelereignissen lässt sie sich durch ein früheres Referenzdatum einschalten.
3. Über **Hintergrundbild** ein Motiv, eine Bilddatei oder eine öffentliche HTTPS-Adresse wählen. Auf Android eine eingegebene Adresse mit **Bild prüfen und verwenden** bestätigen.
4. Eine Karte öffnet die Details. Dort kann man ändern und nach Bestätigung löschen. Die Suche kombiniert Namen und Beschreibungen mit Zeitraum und Uhrzeit. Der nächste Termin steht in der Kartenansicht oben und zählt in der Trefferzahl nur einmal.
5. Beim Schließen des Editors bleibt ein Entwurf lokal erhalten. **Verwerfen** entfernt ihn. Der Rechner merkt sich beide Daten und die ausgewählten Einheiten. Suchtext, aktuelle Seite und offene Dialoge werden beim Neuladen zurückgesetzt.
6. Unter **Einstellungen** lassen sich Systemdesign, Hell/Dunkel, vier Akzentfarben und Karten- oder Kompaktansicht auswählen.

## Wechsel zwischen Web und Android

1. Auf dem bisherigen Gerät unter **Einstellungen → Vollständige Sicherung** die JSON-Datei speichern. Nur Ereignisse lassen sich separat exportieren. Die ICS-Datei ist für externe Kalender gedacht.
2. Die Datei persönlich übertragen, auf dem Zielgerät **Datei importieren** wählen und die Liste kontrollieren.
3. **Übernehmen** und die Ersetzung bestätigen. Eine Ereignisdatei behält die Darstellung des Zielgeräts bei. Eine vollständige Sicherung bringt die Darstellung mit. Ein Entwurf auf dem Zielgerät wird entfernt. Eine Sicherung enthält weder Rechnerdaten noch Rettungskopien.
4. Beide Geräte führen ab diesem Zeitpunkt getrennte Listen. Vor einem Wechsel mit Änderungen auf beiden Seiten zuerst beide Stände sichern. Es gibt keine automatische Zusammenführung.

### Vor dem Wechsel von der bisherigen Website

Wenn noch die bisherige Oberfläche erscheint, exportiere zuerst eine vollständige Sicherung. Schließe dann alle Fenster des Tageszählers und öffne ihn erneut, damit der Browser das Update aktiviert. Die neue App erkennt reine Ereignisarrays, Ereignisdokumente mit Schema 3 und frühere Vollsicherungen mit Version 1 oder 2. Die neue Version schreibt Ereignisschema 4 und Sicherungsversion 3. Ältere Clients können diese neuen Dateien möglicherweise nicht lesen.

Unter derselben Browser-Adresse und demselben Pfad prüft die Web-App beim ersten Start den bekannten pfadgebundenen lokalen Ereignisschlüssel. Sie übernimmt nur lesbare Datensätze automatisch. Alte Daten werden dabei nicht gelöscht. Beim Wechsel der Domain, des Browsers oder des Pfads ist eine Dateiübertragung nötig.

### Datenrettung und Grenzen

- Änderungen am Ereignisbestand erzeugen bis zu drei lokale Vorgängerkopien. Unter **Datenrettung** den Stand auswählen, Original sichern und prüfen. Soweit das JSON lesbar ist, können gültige Einträge einer teilweise defekten Liste übernommen werden. Eine nicht mehr lesbare JSON-Struktur lässt sich nicht zuverlässig rekonstruieren.
- Beim normalen Import wird eine fehlerhafte Datei vollständig abgewiesen. Sammellöschungen erfolgen erst nach Auswahl und Bestätigung, ohne neue Rettungskopie. Alte Speicher anderer Versionen und bereits exportierte Dateien bleiben separat.
- Maximal 1.000 Ereignisse und 24 MiB pro Bestand. Namen haben bis zu 200 Zeichen, Beschreibungen bis zu 4.000. Bilder werden für die Anzeige verkleinert. Große Bestände benötigen freien Gerätespeicher.
- JSON-Dateien enthalten lesbare persönliche Informationen und eingebettete Bilder. Verwahre sie entsprechend. Browserdaten löschen oder die App deinstallieren kann auch lokale Rettungskopien entfernen.
- Die Oberfläche, Illustrationen, Schrift und ausgewählte lokale Dateien funktionieren offline. Im Web zuerst einmal über HTTPS oder localhost laden und die Installation des Service Workers abwarten. Externe Bilder brauchen Netzwerkzugriff. Deren Anbieter erhält die Bildanfrage. Nur vertrauenswürdige Sicherungen einspielen.

## Entwicklung

| Bereich | Aufbau |
| --- | --- |
| [Web](web/) | Standard-HTML, CSS und JavaScript. Zeitlogik in `core.js`, IndexedDB und Migration in `storage.js`, Formulare und Bedienabläufe in `editor.js`, `app.js` und `actions.js`. |
| [Android](android/) | Kotlin mit nativen Compose-Komponenten, Material 3, Android-Fotoauswahl und Systemdateidialogen. `Calendar.kt` rechnet mit java.time. `Storage.kt` kapselt atomare lokale Dateien und Wiederherstellung. |
| [Tests](tests/) | Node-Kalendertests und Playwright im Browser. Android enthält JUnit, zwei Compose-Tests unter Robolectric sowie eine von der Web-App erzeugte Datei als Austauschtest. |

Die getrennten Oberflächen nutzen die jeweiligen Plattformfunktionen. Der verbindende Teil ist das Sicherungsformat. Änderungen an Datumsregeln erfordern deshalb Tests auf beiden Plattformen. [Entscheidungen und Prüfstand](PRUEFUNG.md) beschreibt Regeln und Grenzen.

### Web prüfen

Node.js 24 oder 26 LTS verwenden. Die Logiktests benötigen keine npm-Installation.

```sh
node --test tests/core.test.cjs
npm ci
npx playwright install chromium
npm run test:browser
```

Mit `BROWSER_PATH` lässt sich ein vorhandener Chromium-Browser auswählen. Der Test startet einen temporären Server auf der lokalen Loopback-Adresse und benutzt ein neues Profil. Beim Veröffentlichen geänderter Web-Dateien die Cache-Version in `web/sw.js` erhöhen und die Liste der Offline-Dateien anpassen.

### Android bauen

Den Ordner `android` in Android Studio öffnen. JDK 21, Android SDK Platform 37.2 und Build Tools 37.0.0 bereitstellen. Gradle Wrapper und Prüfsumme sind enthalten. Die Signierschlüssel gehören nicht ins Repository.

```powershell
Set-Location android
.\gradlew.bat :app:assembleDebug :app:testDebugUnitTest :app:lintDebug
```

Unter Linux und macOS stattdessen `bash gradlew :app:assembleDebug :app:testDebugUnitTest :app:lintDebug` im gleichen Ordner ausführen. Die APK liegt danach unter `app/build/outputs/apk/debug/app-debug.apk`. Der erste Lauf lädt die Abhängigkeiten und das Android-Testabbild.

### GitHub

Die [Workflows](.github/workflows/) prüfen Pull Requests und veröffentlichen die Web-App unter dem bisherigen Repository-Unterpfad.

- **Tests und Android** führt die Web- und Android-Tests aus und legt eine Debug-APK als Workflow-Artefakt ab.
- **GitHub Pages** ruft diese Prüfungen bei jeder Änderung auf `main` erneut auf und veröffentlicht nach Erfolg ausschließlich `web/`. Ein manueller Start auf `main` ist ebenfalls möglich.
- Für eine dauerhafte Android-Verteilung eine eigene eindeutige Anwendungs-ID festlegen, einen stabilen Release-Schlüssel verwahren und einen signierten Release-Build auf Geräten prüfen. Das Paket enthält keinen privaten Signierschlüssel.

Die eingebundenen Lizenzen für DM Sans, Lucide, Temporal und JSBI stehen unter [web/assets](web/assets/). Die sieben eigens erzeugten Illustrationen liegen im WebP-Format auf beiden Plattformen bei.
