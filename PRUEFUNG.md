# Entscheidungen und Prüfstand

Stand 21. Dezember 2026 · Tageszähler 3.0.0

## Produktentscheidungen

**Was passiert beim Gerätewechsel?** Termine bleiben auf dem Gerät. Für eine private Ereignisliste genügt zunächst die Übertragung einer Sicherung. Ein Kontodienst müsste zusätzlich Zugriffsrechte, Löschungen und Konflikte bei parallelen Änderungen regeln. Diese Entscheidung bleibt für eine spätere Synchronisierung offen.

**Welcher Tag zählt auf Reisen?** Ein ganztägiger Geburtstag folgt dem Kalender des Aufenthaltsorts. Ein Flug oder ein Konzert behält die beim Anlegen gespeicherte Zeitzone. Sie steht im Editor und in den Details. Für einen Termin in einer anderen Zone lässt sich derzeit keine eigene Zielzone auswählen.

**Was soll der erste Start zeigen?** Eine gekennzeichnete Vorschau veranschaulicht Zähler, Bilder und Fortschritt. Die Beispiele können sofort entfernt werden. Die App speichert eigene Ereignisse getrennt davon.

**Was unterscheidet die Plattformen?** Auf dem PC stehen Suche, Zeitraum und Ansichtswechsel nebeneinander. Die Android-App hat einen erreichbaren Plusknopf, eine untere Navigation und bei breiten Fenstern eine Seitenleiste. Die Eingabe beginnt mit Name und Datum. Beschreibung, Zeitaufteilung und Bild erscheinen bei Bedarf. Der Systemdialog für Bilder vermeidet eine Berechtigung für die gesamte Fotosammlung.

## Zeitmodell

- Der heutige Kalendertag bleibt bis zum Tageswechsel bei null. Zeitgenaue Einzelereignisse wechseln beim Erreichen in die Vergangenheit. Kommende Einträge stehen aufsteigend, vergangene absteigend.
- Die Rechnung zerlegt den Zeitraum von früh nach spät in der Reihenfolge Jahr, Monat, Woche, Tag, Stunde, Minute, Sekunde. Übersprungene Einheiten bleiben im Rest enthalten. Der Rechner kennzeichnet die ursprüngliche Richtung. Ganztägige Intervalle zählen 24 Stunden pro Tag. Bei Zeitpunkten kann ein Kalendertag durch die Zeitumstellung 23 oder 25 Stunden umfassen.
- Jahrestermine werden immer aus dem Ursprung gebildet. Aus dem 29. Februar wird im Nichtschaltjahr der 28. Februar und im nächsten Schaltjahr wieder der 29. Februar. Eine beim Anlegen fehlende Ortszeit wird abgelehnt. Eine doppelte Ortszeit bietet beide Vorkommen an. Liegt erst eine spätere Wiederholung in einer Zeitlücke, verschiebt sich der Zeitpunkt um die Dauer der Lücke nach vorn.
- Einzelne Fortschrittsanzeigen beginnen am Referenzdatum um Mitternacht. Bei jährlicher Wiederholung zählt der Zeitraum vom vorherigen zum nächsten Auftreten. Der Wert bleibt zwischen null und eins.
- Einmalige Uhrzeiten werden im Kalenderexport als UTC-Zeitpunkte geschrieben. Jährliche Termine benutzen die Ortszeit mit Zeitzonenkennung. Für den 29. Februar steht die Regel „letzter Februartag“ in der Datei. Kalenderprogramme können wiederkehrende Ortszeiten unterschiedlich behandeln. Ein Test durch Import in konkrete Kalenderprogramme steht noch aus.

## Versionen und Quellen

| Baustein | Verwendeter Stand und Prüfung |
| --- | --- |
| Android | [Android 17, Ziel-API 37](https://developer.android.com/about/versions/17/setup-sdk), Kompilierung mit SDK 37.2, Build Tools 37.0.0, minimum API 26. Die verwendeten Compose-Artefakte verlangen bei der Kompilierung mindestens 37.1. |
| Android-Build | [Android Gradle Plugin 9.5.3](https://dl.google.com/dl/android/maven2/com/android/tools/build/gradle/maven-metadata.xml), [Gradle 9.9.4](https://services.gradle.org/versions/current), JDK 21 LTS. Wrapper und Distribution anhand der Herstellerprüfsummen abgeglichen. |
| Native Oberfläche | [Compose BOM 2026.12.00](https://dl.google.com/dl/android/maven2/androidx/compose/compose-bom/maven-metadata.xml) und [Activity Compose 1.13.1](https://dl.google.com/dl/android/maven2/androidx/activity/activity-compose/maven-metadata.xml). [Kotlin 2.4.21](https://kotlinlang.org/docs/releases.html) ist ein unterstützter Patchstand. Version 2.5.0 war bereits verfügbar. Für dieses Projekt wurde der getestete Stand der 2.4-Reihe gewählt. |
| Web | [Node.js LTS](https://nodejs.org/en/about/previous-releases) lokal 24.19.0, im Workflow 26. Der Browser nutzt Temporal, bei Bedarf das mitgelieferte Polyfill 0.5.1. DM Sans 5.3.1 und Lucide Static 1.94.0 sind lokal eingebunden. |
| Prüfungen | Playwright 1.66.1, JUnit 4.13.2, [Robolectric 4.18.1](https://robolectric.org/compatibility_table/) und Compose UI Test. Die Veröffentlichung folgt der [GitHub-Pages-Dokumentation](https://docs.github.com/en/pages/getting-started-with-github-pages/using-custom-workflows-with-github-pages). |

## Lokal geprüfte Abläufe

| Test | Ergebnis |
| --- | --- |
| Acht Node-Tests | Bestanden. Eingabegrenzen, 1900 und 2200, heutiger Tag, Schaltjahr, Zeitumstellung, Reihenfolge, Wiederholungen, Referenzdatum, Rechner, Dateiformate und Kalenderzeilen. |
| Edge unter Windows | Bestanden. Seitenbreiten 320, 390, 768, 1024 und 1440 Pixel ohne horizontales Überlaufen. Der automatisierte Ablauf umfasst kombinierte Filter, Kompaktansicht, Entwurf nach Neuladen, doppelte Ortszeit, eigenes Bild, Editieren, Rechner, Darstellung, JSON-Export, fehlerhaften und gültigen Import, Datenrettung, Sammellöschung und automatischen Übergang in die Vergangenheit. |
| Offline | Bestanden. Die über eine lokale HTTP-Adresse mit Unterpfad geladene Web-App wurde mit abgeschaltetem Netzwerk im Testprofil neu geöffnet. Ereignis und Darstellung waren weiterhin verfügbar. |
| Vier Kotlin-Tests | Bestanden. Zeitregeln, Sonderfälle, Austauschformat und Kalenderregel. |
| Zwei Android-Oberflächentests | Bestanden. Robolectric mit API 37 und 390 × 844 dp. Start, Entwurf, Navigation, Rechner und Akzentfarbe. Eine im Web erzeugte JSON-Datei wurde eingelesen, nach Vorschau und Bestätigung übernommen, im Detail geöffnet und aus dem Gerätespeicher erneut gelesen. Eine Bildressource wurde dekodiert. |
| Build und Prüfung | Debug-APK gebaut. Android Lint ohne Befund. APK-Signatur mit apksigner und Paketdaten mit aapt2 geprüft. |

## Migration und weitere Prüfungen

Als Referenz dienten der Produktauftrag und der [vorherige Stand](https://github.com/sl3ndrr/tagesz-hler/tree/e07935c51ed8560d941d385dd71b3e1ef6c39561). Die Tests verwenden synthetische Dateien. Sie berücksichtigen auch die gespeicherten Nullwerte für Ereignisse ohne Hintergrundbild. Im Browser wird die automatische Übernahme einer älteren Liste einschließlich der Kompaktansicht geprüft.

Ausstehend sind ein Probelauf mit einer echten Altsicherung, ein physischer Android-17-Gerätetest einschließlich Foto- und Dateidialogen sowie der Test in weiteren Browsern. Eine Android-Veröffentlichung erfordert außerdem eine Entscheidung über die endgültige Android-Anwendungs-ID und einen eigenen Release-Schlüssel. Die aktuelle ID lautet `de.tageszaehler.momente`.
