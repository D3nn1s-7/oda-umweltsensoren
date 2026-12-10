Die App **Umweltsensoren** zeigt alle Sensoren eines offenen Sensordatensatzes – zum Beispiel die Temperatur-, Feinstaub- oder Wettersensoren einer Stadt – auf einer Live-Karte, mit Verlauf, Vergleich und einem Zeitraffer der letzten 24 Stunden.

Die App ist für die Verwendung im [Open Data App Store](https://open-data-app-store.de/) gemacht und entspricht der [Open Data App Spezifikation](https://open-data-apps.github.io/open-data-app-docs/open-data-app-spezifikation/).

Mehr zu Open Data Apps unter https://github.com/open-data-apps

---

## Funktionen

Die App ist eine Single Page Application (Webapp) mit Logo, Menü, Seiten für Impressum, Datenschutz, Beschreibung und Kontakt sowie dem Hauptinhalt. Die Konfiguration wird vom ODAS geladen. Der Hauptinhalt bietet:

- **Vollbild-Live-Karte:** Hat der Datensatz eine Standort-Tabelle, erscheint jeder Sensor als Punkt mit seinem aktuellen Wert (Leaflet, OpenStreetMap). Ohne Standort-Tabelle zeigt die App die Sensoren als Kachelliste; bei mehr als 30 Sensoren werden Werte erst auf Klick geladen.
- **Panel „Jetzt in …“:** Stadtmittel, Spanne, Stand und Zahl der aktiven Sensoren, ein Satz zur Lage („Der wärmste Sensor liegt 0,4 Grad über dem Stadtmittel“), Rangliste mit Abweichung vom Mittel und eine Liste der Sensoren ohne Standort. Auf dem Handy ist das Panel ein Blatt mit drei Höhen.
- **Messgrößen-Auswahl:** Chips für die Messgrößen, die mindestens die Hälfte der Sensoren liefert (z. B. PM2,5 · PM10 · Temperatur · Luftfeuchte), weitere im Menü „Weitere“. Sensoren ohne die gewählte Größe erscheinen grau mit „misst das nicht“.
- **Kennzeichnung:** stille Sensoren grau mit „zuletzt gemessen am …“, auffällige Temperatursensoren mit Hinweis; beide zählen nicht für Stadtmittel, Spanne und Rangliste.
- **Farben und Legende:** Temperatur auf einer Skala von blau bis rot mit den DWD-Begriffen (0, 25, 30, 35 °C), Feinstaub nach den Klassen des UBA-Luftqualitätsindex, andere Messgrößen neutral.
- **Detailkarte:** Verlauf über 24 Stunden, 7 oder 30 Tage (Chart.js), Vergleich von bis zu drei Sensoren, Klimatag-Karten (heute höchster Wert, letzte Nacht tiefster Wert, Frost) bzw. WHO-Richtwert und UBA-Klasse für Feinstaub.
- **Zeitraffer:** „Letzte 24 Stunden abspielen“ lädt die Verläufe aller Sensoren mit Standort (Fortschritt „37 von 101“, „Abbrechen“) und zeigt 25 Stundenbilder mit Schieberegler und Abspielknopf.
- **Licht aus und aufs Handy:** dunkle Kartenansicht (gespeichert im `localStorage`) und QR-Code der App-Adresse.
- **Methodik und Links:** einklappbare Box mit `datenquelleHinweis` und `weiterfuehrendeLinks` im Panel.
- **Aktualisierung:** alle 10 Minuten, solange die Seite sichtbar ist.

---

## Für wen ist diese App?

Die App richtet sich an Bürgerinnen und Bürger, die wissen möchten, wie warm es in ihrem Viertel ist oder wie es um die Luft steht, und an Verwaltung, Schulen und Presse, die die Messnetze der Stadt anschaulich zeigen möchten. Besonderes Datenwissen ist nicht nötig – wer eine Karte lesen kann, kann die App direkt nutzen.

---

## Datenformat

Die Datenquelle ist ein CKAN-Datensatz (`package_show`). Die App liest daraus:

- **Sensortabellen:** jede DataStore-Ressource des Datensatzes (außer der Standort-Tabelle). Abgerufen über `datastore_search` mit `sort` und `limit`.
- **Standort-Tabelle (optional):** eine DataStore-Ressource, deren Name `standort`, `location` oder `station` enthält und die Spalten `latitude`/`lat` und `longitude`/`lon` hat. Eine Zeile gehört zu dem Sensor, dessen Ressourcenname oder `/resource/<id>`-Link in einer Textspalte steht. Eine Messgrößen-Spalte (z. B. `aktuelle_temperatur`) liefert die aktuellen Werte für die Karte; fehlt sie, holt die App die Werte aus den Sensortabellen wie bei der Liste. Geprüft werden höchstens 8 Kandidaten, Namen mit `standort` oder `location` zuerst. Passt keine Zeile zu einem Sensor, zeigt die App die Liste.

Erkannte Spalten (Groß- und Kleinschreibung egal):

| Bedeutung | Spaltennamen |
| --- | --- |
| Zeit | `timestamp`, `zeit`, `datum`, `date`, `letzte_aktualisierung`, sonst die erste Spalte vom Typ `timestamp` |
| Temperatur | `temperature`, `temp_avg`, `weather_t`, `aktuelle_temperatur` |
| Luftfeuchte | `humidity`, `rel_hum_avg`, `weather_rh` |
| Feinstaub | `pm1`, `pm2_5`, `pm4`, `pm10` |
| Luftdruck | `rel_press_avg`, `abs_press_avg`, `weather_p` |
| Wind | `wnd_spd_avg`, `wnd_spd_max` |
| Niederschlag | `precip_diff` |

Andere Spalten (z. B. Gaswerte) zeigt die App nicht an.

Zahlen dürfen als Text vorliegen. Zeitstempel der Sensortabellen ohne Zeitzone gelten als UTC, die `letzte_aktualisierung` der Standort-Tabelle als deutsche Ortszeit. `assets/schema.json` beschreibt eine Sensortabelle der Temperatursensoren (`timestamp`, `temperature`, `humidity`).

## Kompatible Datensätze

Erprobt mit Auszügen aus den Datensätzen der Stadt Ettlingen auf [opendata.readi.de](https://opendata.readi.de/):

| Datensatz | Sensoren | Darstellung |
| --- | --- | --- |
| `temperatursensoren` | Temperatur und Luftfeuchte, mit Standort-Tabelle | Karte |
| `feinstaubsensoren-ettlingen` | PM1 bis PM10, Temperatur, Luftfeuchte, Luftdruck (Gaswerte zeigt die App nicht) | Liste |
| `wetterstationen-ettlingen` | Temperatur, Luftfeuchte, Luftdruck, Wind | Liste |

---

## Systemvoraussetzungen

- Docker / Docker Compose
- Make

### Starten

```bash
make build up
```

Die App ist anschließend lokal unter Port 8090 erreichbar: http://localhost:8090

### Lokale Entwicklung mit VS Code Live Server

Die App kann mit VS Code Live Server aus der Projektwurzel gestartet werden: `http://127.0.0.1:5500/app/`. Sie erkennt Localhost und lädt `../odas-config/config.json`; `app/app-base.js` bleibt unverändert.

Lokal gibt es den ODAS-Proxy `/odp-data` nicht. Mit der Standardeinstellung (`proxyAktiv: ja`) zeigt die App unter Live Server deshalb einen Proxy-Fehler.

### Lokal testen mit CKAN-Nachbau

Für Browsertests ohne Proxy liegt ein kleiner Nachbau der CKAN-Antworten bei (Auszüge der Ettlinger Tabellen, Zeitstempel auf „jetzt“ verschoben):

```bash
node tests/ckan-mock-server.cjs 5526
```

Dann `http://127.0.0.1:5526/app/` öffnen. Der Nachbau beantwortet `POST /odp-data` wie der ODAS-Proxy. Welcher Datensatz geliefert wird, schaltet ein Aufruf von `/__mock/portal/<name>` um:

| Schalter | Fall |
| --- | --- |
| `/__mock/portal/temperatur` | Karte mit Standort-Tabelle (Standard) |
| `/__mock/portal/feinstaub` | Liste ohne Standort-Tabelle |
| `/__mock/portal/wetter` | Liste mit Wetterstationen |
| `/__mock/portal/leer` | keine Datenquelle konfiguriert |
| `/__mock/portal/fehler` | Proxy-Fehler (HTTP 502) |

### Wichtige Dateien

| Datei | Beschreibung |
| --- | --- |
| `app/app.js` | gesamte App-Logik: Datenmuster, Regeln, Einordnung, Laden, Karte, Detailkarte, Zeitraffer |
| `app/app.css` | Gestaltung (Vollbild, Panel, Blatt, Marker, Detailkarte, Zeitraffer, „Licht aus“) |
| `app-package.json` | App-Metadaten und Instanz-Konfigurationsfelder für den ODAS |
| `assets/schema.json` | Frictionless Table Schema einer Sensortabelle |
| `assets/odas-app-icon.svg` | App-Icon |
| `odas-config/config.json` | lokale Konfiguration für die Entwicklung |
| `tests/` | Node-Tests und CKAN-Nachbau (nicht im ZIP) |

---

## Tests

```bash
node --test tests/*.test.cjs
```

Die Tests laden die ausgelieferte `app/app.js` in einem Node-Kontext und prüfen Spaltenerkennung, Standort-Zuordnung, Zahlen und Zeiten, Messabstand und `limit`, still und auffällig, Stadtmittel, Klimatage, UBA-Klassen, Laden mit Abbruch und Teilfehlern, Ansicht, Detailkarte und Zeitraffer-Bilder. Sie stellen keine Anfragen an externe Server.

---

## Konfiguration (Instanz)

| Parameter | Beschreibung | Pflicht |
| --- | --- | --- |
| `apiurls` → `datensatz` | Datensatz-API (`package_show`) des Sensordatensatzes; Standard: Temperatursensoren Ettlingen | ja |
| `urlDaten` | Katalogseite des Datensatzes im Open-Data-Portal | ja |
| `proxyAktiv` | Abruf über den ODAS-Proxy (Standard „ja“, weil readi keinen Browserzugriff erlaubt) | ja |
| `datenquelleHinweis` | Methodik-Box im Panel (Markdown); leer = ausgeblendet | nein |
| `weiterfuehrendeLinks` | Weiterführende Links im Panel (Markdown); leer = ausgeblendet | nein |
| `titel`, `seitentitel`, `icon`, `kontakt`, `beschreibung`, `impressum`, `datenschutz`, `fusszeile`, `brandingCSS`, `brandingCSSFile` | Vorlage-Schlüssel von `oda-generic` | je nach Feld |

Schwellen, Farben, Zeitfenster und Zeitraffer sind feste App-Konstanten.

---

## Beim Aufruf kontaktierte Drittanbieter

Alle Bibliotheken (Bootstrap, Leaflet, Chart.js, qrcode) werden lokal aus `app/vendor/` ausgeliefert; den QR-Code erzeugt der Browser selbst. Die angezeigten Daten werden über den ODAS-Proxy geladen (`proxyAktiv: ja`, Standard): Die Anfrage an die Datenquelle stellt der ODAS-Server, der Browser kontaktiert nur die ODAS-Instanz. Mit `proxyAktiv: nein` ruft der Browser die Datenquelle direkt ab.

Folgende externe Server werden kontaktiert:

- **tile.openstreetmap.org** — Kartenkacheln (OpenStreetMap)

Kartenkacheln lädt die App nur im Kartenmodus. Der Link „OpenStreetMap“ in der Kartenattribution führt zu www.openstreetmap.org; der Kontakt entsteht erst beim Klick.

---

## Autor

© 2026, Ondics GmbH

## Lizenz

Der App-Code steht unter der [MIT-Lizenz](LICENSE), © 2026 Ondics GmbH. Mitgelieferte Bibliotheken unter `app/vendor/` behalten ihre eigenen Lizenzen; Versionen, Herkunft und vollständige Lizenztexte stehen in [`app/vendor/THIRD-PARTY-NOTICES.md`](app/vendor/THIRD-PARTY-NOTICES.md). Daten und Bilder aus den angebundenen Quellen behalten die Rechte der jeweiligen Quelle; die MIT-Lizenz gilt nicht für sie.
