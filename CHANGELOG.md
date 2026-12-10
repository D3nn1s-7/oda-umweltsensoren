# Changelog – Umweltsensoren

Alle wichtigen Änderungen an dieser Open Data App werden in dieser Datei dokumentiert.

Das Format basiert auf [Keep a Changelog](https://keepachangelog.com/de/1.0.0/) und diese App folgt [Semantic Versioning](https://semver.org/lang/de/).

## 1.0.0 - 2026-12-10
- NEU: Erste Version auf Basis von `oda-generic` 1.16.7. Die App liest einen CKAN-Datensatz, in dem jeder Sensor eine eigene DataStore-Tabelle hat (Datenquelle `apiurls` → `datensatz`, Standard: Temperatursensoren Ettlingen auf opendata.readi.de, `proxyAktiv` standardmäßig „ja“).
- NEU: Vollbild-Live-Karte mit einem Punkt je Sensor, wenn der Datensatz eine Standort-Tabelle hat; sonst eine Liste. Panel mit Stadtmittel, Spanne, aktiven Sensoren, Rangliste und Messgrößen-Auswahl (Messgrößen, die mindestens die Hälfte der Sensoren liefert). Auf dem Handy als Blatt mit drei Höhen.
- NEU: Kennzeichnung stiller Sensoren (letzter Wert älter als das Dreifache des Messabstands, mindestens 2 Stunden) und auffälliger Temperatursensoren (Abweichung vom Median größer als 3 K bzw. 4 × MAD); beide zählen nicht für Stadtmittel, Spanne und Rangliste.
- NEU: Einordnung nach DWD (Frost, Sommertag, heißer Tag, Tropennacht), UBA-Luftqualitätsindex (Fassung 2025, Stundenwerte) und WHO-Richtwert 24 h für PM2,5 und PM10; neutrale Skala für andere Messgrößen.
- NEU: Detailkarte mit Verlauf über 24 Stunden, 7 oder 30 Tage, Vergleich von bis zu drei Sensoren und Klimatag-Karten mit Schwellenbalken.
- NEU: Zeitraffer der letzten 24 Stunden (25 Stundenbilder) mit Fortschritt, Abbrechen und Wiederverwendung für 10 Minuten.
- NEU: „Licht aus“ (dunkle Karte, gespeichert im `localStorage`), QR-Code „Aufs Handy“, Aktualisierung alle 10 Minuten bei sichtbarer Seite.
- NEU: Methodik-Box (`datenquelleHinweis`) und weiterführende Links (`weiterfuehrendeLinks`) im Panel.
- TEST: Node-Tests für Datenmuster, Regeln, Einordnung, Laden, Ansicht, Detail und Zeitraffer gegen Auszüge der Ettlinger Tabellen; lokaler CKAN-Nachbau `tests/ckan-mock-server.cjs` für Browsertests (nicht im ZIP).
