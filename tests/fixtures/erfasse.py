#!/usr/bin/env python3
"""Erfasst einmalig echte Auszüge aus opendata.readi.de (Ettlingen) für die Tests.

Ohne Schlüssel, nur Standardbibliothek. Ausgabe: tests/fixtures/echt/*.json.
Aufruf: python3 tests/fixtures/erfasse.py
"""
import json
import urllib.parse
import urllib.request
from datetime import datetime, timezone
from pathlib import Path

BASIS = "https://opendata.readi.de/api/3/action/"
ZIEL = Path(__file__).parent / "echt"


def abruf(aktion, **params):
    url = BASIS + aktion + "?" + urllib.parse.urlencode(params)
    with urllib.request.urlopen(url, timeout=60) as antwort:
        daten = json.load(antwort)
    if not daten.get("success"):
        raise SystemExit(f"Abruf fehlgeschlagen: {url}")
    return daten["result"]


def kurz(paket):
    """Nur die Felder, die die App liest – keine Kontaktangaben im Repo."""
    return {
        "id": paket["id"], "name": paket["name"], "title": paket["title"],
        "license_id": paket.get("license_id"), "license_title": paket.get("license_title"),
        "organization": {"name": paket["organization"]["name"], "title": paket["organization"]["title"]},
        "resources": [{k: r.get(k) for k in ("id", "name", "format", "datastore_active", "url")} for r in paket["resources"]],
    }


def schreibe(name, inhalt):
    inhalt["erfasst"] = datetime.now(timezone.utc).isoformat(timespec="seconds")
    (ZIEL / name).write_text(json.dumps(inhalt, ensure_ascii=False, indent=1) + "\n", encoding="utf8")
    print("geschrieben:", name)


def main():
    ZIEL.mkdir(exist_ok=True)
    temperatur = abruf("package_show", id="temperatursensoren")
    schreibe("temperatur-paket.json", kurz(temperatur))
    standort = next(r for r in temperatur["resources"] if r["name"] == "Sensor Standorte")
    schreibe("temperatur-standorte.json", abruf("datastore_search", resource_id=standort["id"], limit=5000))
    feinstaub = abruf("package_show", id="feinstaubsensoren-ettlingen")
    schreibe("feinstaub-paket.json", kurz(feinstaub))
    schreibe("wetter-paket.json", kurz(abruf("package_show", id="wetterstationen-ettlingen")))
    seehof = next(r for r in feinstaub["resources"] if r["name"] == "Seehof")
    schreibe("seehof.json", abruf("datastore_search", resource_id=seehof["id"], limit=6, sort="_id desc"))


if __name__ == "__main__":
    main()
