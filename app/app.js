/*
 * Umweltsensoren – App-Logik
 *
 * Zeigt alle Sensoren eines CKAN-Datensatzes (eine DataStore-Tabelle je Sensor)
 * auf einer Vollbildkarte oder in einer Liste, mit Verlauf, Vergleich,
 * Klimatag-Karten und 24-Stunden-Zeitraffer.
 * Entwurf: docs/superpowers/specs/2026-12-10-umweltsensoren-design.md (odas-apps)
 *
 * Alle Abrufe laufen über fetchOdasJson(); mit proxyAktiv "ja" über /odp-data.
 */

// ===========================================================================
// Datenmuster: CKAN-URLs, Spalten, Standorte, Zahlen und Zeiten
// ===========================================================================

// Bekannte Messspalten. Reihenfolge = Reihenfolge der Chips; innerhalb eines
// Eintrags gewinnt die erste vorhandene Spalte. Unbekannte Spalten (auch Gase,
// indexes_aqi, Zählerstände wie precip_abs) zeigt die App nicht an.
const US_SPALTEN = [
  { key: "pm2_5", label: "PM2,5", einheit: "µg/m³", art: "feinstaub", spalten: ["pm2_5"] },
  { key: "pm10", label: "PM10", einheit: "µg/m³", art: "feinstaub", spalten: ["pm10"] },
  { key: "temperatur", label: "Temperatur", einheit: "°C", art: "temperatur", spalten: ["temperature", "temp_avg", "weather_t", "aktuelle_temperatur"] },
  { key: "feuchte", label: "Luftfeuchte", einheit: "%", art: "feuchte", spalten: ["humidity", "rel_hum_avg", "weather_rh"] },
  { key: "pm1", label: "PM1", einheit: "µg/m³", art: "feinstaub", spalten: ["pm1"] },
  { key: "pm4", label: "PM4", einheit: "µg/m³", art: "feinstaub", spalten: ["pm4"] },
  { key: "luftdruck", label: "Luftdruck", einheit: "hPa", art: "sonstige", spalten: ["rel_press_avg", "abs_press_avg", "weather_p"] },
  { key: "wind", label: "Wind", einheit: "m/s", art: "sonstige", spalten: ["wnd_spd_avg", "wnd_spd_max"] },
  { key: "niederschlag", label: "Niederschlag", einheit: "mm", art: "sonstige", spalten: ["precip_diff"] },
];

const US_BERLIN_TEILE = new Intl.DateTimeFormat("en-US", {
  timeZone: "Europe/Berlin", hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit",
  hour: "2-digit", minute: "2-digit", second: "2-digit",
});

function usCkanBasis(paketUrl) {
  const treffer = String(paketUrl || "").trim().match(/^(https?:\/\/.*\/api\/3\/action\/)package_show(?:[?#]|$)/i);
  return treffer ? treffer[1] : "";
}

function usDatastoreUrl(basis, { resource_id, limit, sort } = {}) {
  const q = new URLSearchParams();
  q.set("resource_id", resource_id);
  if (limit != null) q.set("limit", String(limit));
  if (sort) q.set("sort", sort);
  return `${basis}datastore_search?${q.toString()}`;
}

function usDatastoreRessourcen(paket) {
  const liste = paket && Array.isArray(paket.resources) ? paket.resources : [];
  return liste
    .filter((r) => r && r.datastore_active === true && r.id)
    .map((r) => ({ id: String(r.id), name: String(r.name || r.id) }));
}

function usIstStandortKandidat(name) {
  return /standort|location|station/i.test(String(name || ""));
}

function usSpaltenInfo(feldId) {
  const id = String(feldId || "").toLowerCase();
  const eintrag = US_SPALTEN.find((e) => e.spalten.includes(id));
  return eintrag ? { key: eintrag.key, label: eintrag.label, einheit: eintrag.einheit, art: eintrag.art } : null;
}

function usMessgroessen(felder) {
  const vorhanden = new Map((felder || []).map((f) => [String(f.id || "").toLowerCase(), String(f.id || "")]));
  const ergebnis = [];
  for (const e of US_SPALTEN) {
    const spalte = e.spalten.find((s) => vorhanden.has(s));
    if (spalte) ergebnis.push({ key: e.key, label: e.label, einheit: e.einheit, art: e.art, spalte: vorhanden.get(spalte) });
  }
  return ergebnis;
}

function usZeitspalte(felder) {
  const liste = felder || [];
  const benannt = liste.find((f) => /^(timestamp|zeit|datum|date|letzte_aktualisierung)$/i.test(String(f.id || "")));
  if (benannt) return benannt.id;
  const typ = liste.find((f) => String(f.type || "").toLowerCase().startsWith("timestamp"));
  return typ ? typ.id : null;
}

function usStandortSpalten(felder) {
  const ids = new Map((felder || []).map((f) => [String(f.id || "").toLowerCase(), String(f.id || "")]));
  const lat = ids.get("latitude") || ids.get("lat");
  const lon = ids.get("longitude") || ids.get("lon");
  if (!lat || !lon) return null;
  const wert = (felder || []).find((f) => usSpaltenInfo(f.id));
  return { lat, lon, wertSpalte: wert ? wert.id : null, zeitSpalte: usZeitspalte(felder) };
}

function usOrdneStandorteZu(records, spalten, ressourcen) {
  const zuordnung = new Map();
  for (const zeile of records || []) {
    const lat = usZahl(zeile[spalten.lat]);
    const lon = usZahl(zeile[spalten.lon]);
    if (lat == null || lon == null || Math.abs(lat) > 90 || Math.abs(lon) > 180) continue;
    const texte = Object.values(zeile).filter((v) => typeof v === "string");
    const ressource = ressourcen.find((r) => !zuordnung.has(r.id)
      && texte.some((t) => t === r.name || t.includes(`/resource/${r.id}`)));
    if (!ressource) continue;
    zuordnung.set(ressource.id, {
      lat, lon,
      wert: spalten.wertSpalte ? usZahl(zeile[spalten.wertSpalte]) : null,
      zeit: spalten.zeitSpalte ? zeile[spalten.zeitSpalte] ?? null : null,
    });
  }
  return { zuordnung, ohneStandort: ressourcen.filter((r) => !zuordnung.has(r.id)).map((r) => r.id) };
}

function usZahl(wert) {
  if (typeof wert === "number") return Number.isFinite(wert) ? wert : null;
  if (typeof wert !== "string") return null;
  const text = wert.trim().replace(",", ".");
  if (!/^[-+]?(\d+\.?\d*|\.\d+)(e[-+]?\d+)?$/i.test(text)) return null;
  const zahl = Number(text);
  return Number.isFinite(zahl) ? zahl : null;
}

// Zerlegt einen ISO-Zeitstempel. wand = Wanduhrzeit als UTC-Millisekunden,
// versatzMin = Zonenversatz in Minuten oder null, wenn keine Zone angegeben ist.
function usZeitTeile(wert) {
  const t = String(wert == null ? "" : wert).trim().match(
    /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2})(\.\d+)?)?\s*(Z|[+-]\d{2}:?\d{2})?$/i);
  if (!t) return null;
  const wand = Date.UTC(+t[1], +t[2] - 1, +t[3], +t[4], +t[5], +(t[6] || 0), Math.round(Number(t[7] || 0) * 1000));
  if (!t[8]) return { wand, versatzMin: null };
  if (/^z$/i.test(t[8])) return { wand, versatzMin: 0 };
  const z = t[8].replace(":", "");
  const versatzMin = (z[0] === "-" ? -1 : 1) * (Number(z.slice(1, 3)) * 60 + Number(z.slice(3, 5)));
  return { wand, versatzMin };
}

function usZeitUtc(wert) {
  const teile = usZeitTeile(wert);
  if (!teile) return null;
  return new Date(teile.wand - (teile.versatzMin || 0) * 60000);
}

function usBerlinVersatzMin(ms) {
  const teile = {};
  for (const p of US_BERLIN_TEILE.formatToParts(new Date(ms))) teile[p.type] = p.value;
  const wand = Date.UTC(+teile.year, +teile.month - 1, +teile.day, +teile.hour, +teile.minute, +teile.second);
  return Math.round((wand - Math.floor(ms / 1000) * 1000) / 60000);
}

function usZeitBerlin(wert) {
  const teile = usZeitTeile(wert);
  if (!teile) return null;
  if (teile.versatzMin != null) return new Date(teile.wand - teile.versatzMin * 60000);
  const erste = teile.wand - usBerlinVersatzMin(teile.wand) * 60000;
  return new Date(teile.wand - usBerlinVersatzMin(erste) * 60000);
}

function usFormatUhrzeit(datum) {
  return new Intl.DateTimeFormat("de-DE", { timeZone: "Europe/Berlin", hour: "2-digit", minute: "2-digit" }).format(datum);
}

function usFormatDatum(datum) {
  return new Intl.DateTimeFormat("de-DE", { timeZone: "Europe/Berlin", day: "2-digit", month: "2-digit", year: "numeric" }).format(datum);
}

function usFormatZahl(zahl, stellen = 1) {
  return new Intl.NumberFormat("de-DE", { minimumFractionDigits: stellen, maximumFractionDigits: stellen }).format(zahl);
}

// ===========================================================================
// Regeln: Messabstand, Zeitfenster, still, auffällig, Stadtwerte, Namen
// ===========================================================================

function usMedian(zahlen) {
  const sortiert = zahlen.slice().sort((a, b) => a - b);
  if (!sortiert.length) return null;
  const mitte = Math.floor(sortiert.length / 2);
  return sortiert.length % 2 ? sortiert[mitte] : (sortiert[mitte - 1] + sortiert[mitte]) / 2;
}

function usMessabstandMin(zeiten) {
  const ms = (zeiten || []).filter(Boolean).map((d) => d.getTime()).sort((a, b) => b - a);
  const abstaende = [];
  for (let i = 1; i < ms.length; i++) {
    const minuten = (ms[i - 1] - ms[i]) / 60000;
    if (minuten > 0) abstaende.push(minuten);
  }
  if (!abstaende.length) return 10;
  return Math.max(1, Math.round(usMedian(abstaende)));
}

function usLimitFuer(stunden, abstandMin) {
  // Ganzzahlig gerechnet: stunden · 60 / abstand · 1,2 = stunden · 720 / (abstand · 10)
  return Math.min(5000, Math.ceil((stunden * 720) / (abstandMin * 10)));
}

function usSchneideFenster(punkte, stunden, jetzt) {
  const grenze = jetzt.getTime() - stunden * 3600000;
  return (punkte || []).filter((p) => p.t.getTime() > grenze);
}

function usIstStill(zeit, abstandMin, jetzt) {
  if (!zeit) return true;
  return jetzt.getTime() - zeit.getTime() > Math.max(3 * abstandMin, 120) * 60000;
}

function usAuffaellige(eintraege) {
  const ergebnis = new Set();
  if (!eintraege || eintraege.length < 3) return ergebnis;
  const median = usMedian(eintraege.map((e) => e.wert));
  const mad = usMedian(eintraege.map((e) => Math.abs(e.wert - median)));
  const grenze = Math.max(3, 4 * mad);
  for (const e of eintraege) if (Math.abs(e.wert - median) > grenze) ergebnis.add(e.id);
  return ergebnis;
}

function usMisstNicht(sensor, key) {
  return sensor.spalten != null && !Object.prototype.hasOwnProperty.call(sensor.spalten, key);
}

function usHatWert(sensor, key) {
  const wert = sensor.werte ? sensor.werte[key] : undefined;
  return typeof wert === "number" && Number.isFinite(wert);
}

function usMarkiere(sensoren, messgroesse, abstandMin, jetzt) {
  for (const sensor of sensoren) {
    sensor.still = usIstStill(sensor.zeit, sensor.abstandMin ?? abstandMin, jetzt);
    sensor.auffaellig = false;
  }
  if (!messgroesse || messgroesse.art !== "temperatur") return;
  const key = messgroesse.key;
  const kandidaten = sensoren
    .filter((s) => !s.still && !usMisstNicht(s, key) && usHatWert(s, key))
    .map((s) => ({ id: s.id, wert: s.werte[key] }));
  const auffaellig = usAuffaellige(kandidaten);
  for (const sensor of sensoren) sensor.auffaellig = auffaellig.has(sensor.id);
}

function usStadtwerte(sensoren, key) {
  const messen = sensoren.filter((s) => !usMisstNicht(s, key));
  const aktiv = messen.filter((s) => !s.still);
  const gueltig = aktiv.filter((s) => !s.auffaellig && usHatWert(s, key));
  const werte = gueltig.map((s) => s.werte[key]);
  return {
    median: usMedian(werte),
    min: werte.length ? Math.min(...werte) : null,
    max: werte.length ? Math.max(...werte) : null,
    aktiv: aktiv.length,
    gesamt: messen.length,
    hoch: gueltig.slice().sort((a, b) => b.werte[key] - a.werte[key]).slice(0, 5),
    tief: gueltig.slice().sort((a, b) => a.werte[key] - b.werte[key]).slice(0, 5),
  };
}

function usSensorName(name) {
  const text = String(name || "").trim();
  const treffer = text.match(/^\S*?(\d+)$/);
  return treffer ? `Sensor ${treffer[1]}` : text;
}

// Gleiche Kurznamen („ost-01“ und „west-01“ → „Sensor 01“) behalten ihren Originalnamen.
function usEindeutigeNamen(sensoren) {
  const anzahl = new Map();
  for (const s of sensoren) anzahl.set(s.anzeigename, (anzahl.get(s.anzeigename) || 0) + 1);
  for (const s of sensoren) if (anzahl.get(s.anzeigename) > 1) s.anzeigename = s.name;
  return sensoren;
}

// ===========================================================================
// Einordnung: Farben, UBA-Luftqualitätsindex, WHO, DWD-Klimatage, Texte
// ===========================================================================

// Temperaturskala kühl (blau) – neutral – warm (rot); Legende markiert 0/25/30/35 °C.
const US_TEMP_STOPS = [[-10, "#313695"], [0, "#74add1"], [10, "#e0f3f8"], [20, "#fee090"], [25, "#fdae61"], [30, "#d73027"], [35, "#a50026"]];
const US_NEUTRAL = ["#deebf7", "#08519c"];
// UBA-Luftqualitätsindex (Fassung 2025, Stundenmittel, µg/m³): inklusive Obergrenzen.
const US_UBA_GRENZEN = { pm2_5: [5, 15, 30, 50], pm10: [9, 27, 54, 90] };
const US_UBA_KLASSEN = [["sehr gut", "#50F0E6"], ["gut", "#50CCAA"], ["mäßig", "#F0E641"], ["schlecht", "#FF5050"], ["sehr schlecht", "#960032"]];
// WHO-Richtwerte 2021, 24-Stunden-Mittel in µg/m³.
const US_WHO = { pm2_5: 15, pm10: 45 };

function usMischeFarbe(von, bis, anteil) {
  const rgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
  const a = rgb(von);
  const b = rgb(bis);
  return "#" + a.map((wert, i) => Math.round(wert + (b[i] - wert) * anteil).toString(16).padStart(2, "0")).join("");
}

function usTemperaturFarbe(grad) {
  const stopps = US_TEMP_STOPS;
  if (!(grad > stopps[0][0])) return stopps[0][1];
  for (let i = 1; i < stopps.length; i++) {
    const [bisWert, bisFarbe] = stopps[i];
    const [vonWert, vonFarbe] = stopps[i - 1];
    if (grad <= bisWert) return usMischeFarbe(vonFarbe, bisFarbe, (grad - vonWert) / (bisWert - vonWert));
  }
  return stopps[stopps.length - 1][1];
}

function usNeutralFarbe(wert, min, max) {
  const anteil = max > min ? Math.min(1, Math.max(0, (wert - min) / (max - min))) : 0.5;
  return usMischeFarbe(US_NEUTRAL[0], US_NEUTRAL[1], anteil);
}

function usUbaKlasse(key, wert) {
  const grenzen = US_UBA_GRENZEN[key];
  if (!grenzen || typeof wert !== "number" || !Number.isFinite(wert)) return null;
  const gerundet = Math.round(wert);
  let stufe = grenzen.findIndex((g) => gerundet <= g);
  if (stufe < 0) stufe = grenzen.length;
  return { klasse: US_UBA_KLASSEN[stufe][0], farbe: US_UBA_KLASSEN[stufe][1] };
}

function usWhoRichtwert(key) {
  return US_WHO[key] ?? null;
}

function usWerteIn(punkte, key, von, bis) {
  return (punkte || [])
    .filter((p) => p.t.getTime() >= von && p.t.getTime() <= bis)
    .map((p) => (p.werte ? p.werte[key] : undefined))
    .filter((w) => typeof w === "number" && Number.isFinite(w));
}

function usTagesbeginnBerlin(jetzt) {
  const teile = {};
  for (const p of US_BERLIN_TEILE.formatToParts(jetzt)) teile[p.type] = p.value;
  return usZeitBerlin(`${teile.year}-${teile.month}-${teile.day}T00:00:00`);
}

function usKlimatage(punkte, key, jetzt) {
  const jetztMs = jetzt.getTime();
  const heute = usWerteIn(punkte, key, usTagesbeginnBerlin(jetzt).getTime(), jetztMs);
  let nachtEnde = Date.UTC(jetzt.getUTCFullYear(), jetzt.getUTCMonth(), jetzt.getUTCDate(), 6);
  if (nachtEnde > jetztMs) nachtEnde -= 24 * 3600000;
  const nacht = usWerteIn(punkte, key, nachtEnde - 12 * 3600000, nachtEnde);
  const heuteMax = heute.length ? Math.max(...heute) : null;
  const heuteMin = heute.length ? Math.min(...heute) : null;
  const nachtMin = nacht.length ? Math.min(...nacht) : null;
  return {
    heuteMax,
    nachtMin,
    sommertag: heuteMax != null && heuteMax >= 25,
    heisserTag: heuteMax != null && heuteMax >= 30,
    tropennacht: nachtMin != null && nachtMin >= 20,
    frost: heuteMin != null && heuteMin < 0,
  };
}

function usFeinstaubKennzahlen(punkte, key, abstandMin, jetzt) {
  const werte = usWerteIn(punkte, key, jetzt.getTime() - 24 * 3600000 + 1, jetzt.getTime());
  const mittel24h = werte.length ? werte.reduce((a, b) => a + b, 0) / werte.length : null;
  const who = usWhoRichtwert(key);
  const neueste = (punkte || []).filter((p) => p.werte && typeof p.werte[key] === "number" && Number.isFinite(p.werte[key]))
    .reduce((a, b) => (!a || b.t > a.t ? b : a), null);
  return {
    mittel24h,
    who,
    ueberWho: mittel24h != null && who != null && mittel24h > who,
    uba: abstandMin <= 60 && neueste && !usIstStill(neueste.t, abstandMin, jetzt) ? usUbaKlasse(key, neueste.werte[key]) : null,
  };
}

function usOrtAusPaket(paket) {
  const titel = paket && paket.organization ? String(paket.organization.title || "") : "";
  return titel.replace(/^(Stadt|Gemeinde)\s+/i, "").trim();
}

function usHeuteSatz(werte, messgroesse) {
  if (!werte || werte.median == null || werte.max == null) return "";
  const abstand = usFormatZahl(werte.max - werte.median);
  if (messgroesse.art === "temperatur") return `Der wärmste Sensor liegt ${abstand} Grad über dem Stadtmittel.`;
  return `Der höchste Wert liegt ${abstand} ${messgroesse.einheit} über dem Mittel.`;
}

// ===========================================================================
// Laden: Übersicht mit wenigen Abrufen, Aktualisieren, Nachladen
// ===========================================================================

const US_GLEICHZEITIG = 4;
const US_LISTE_MAX = 30;
const US_KANDIDATEN_MAX = 8;

// Standort-Kandidaten in Prüfreihenfolge: „standort“/„location“ zuerst, dann Namen ohne
// Ziffern (Listen wie „Messstationen“), dann nummerierte Tabellen; höchstens US_KANDIDATEN_MAX.
function usKandidaten(ressourcen) {
  const rang = (r) => (/standort|location/i.test(r.name) ? 0 : /\d/.test(r.name) ? 2 : 1);
  return ressourcen.filter((r) => usIstStandortKandidat(r.name))
    .sort((a, b) => rang(a) - rang(b))
    .slice(0, US_KANDIDATEN_MAX);
}

// Erste lesbare Sensor-Tabelle unter den ersten drei: ein kaputter Sensor legt die Instanz nicht lahm.
async function usErsteSonde(sensoren, sondiere) {
  let ersterFehler = null;
  for (const sensor of sensoren.slice(0, 3)) {
    try {
      return await sondiere(sensor);
    } catch (fehler) {
      if (fehler.name === "AbortError") throw fehler;
      ersterFehler = ersterFehler || fehler;
    }
  }
  throw ersterFehler;
}
const US_SONDE = { limit: 6, sort: "_id desc" };

function usPruefeAbbruch(signal) {
  if (signal && signal.aborted) {
    const fehler = new Error("Der Abruf wurde abgebrochen.");
    fehler.name = "AbortError";
    throw fehler;
  }
}

async function usAbruf(url, configdata, signal) {
  const json = await fetchOdasJson(url, configdata, { signal });
  if (!json || json.success === false) {
    throw new Error((json && json.error && json.error.message) || "CKAN-Fehler");
  }
  return json.result;
}

async function usMitLimit(eintraege, max, fn, { signal, onFortschritt } = {}) {
  const ergebnis = new Array(eintraege.length);
  let naechster = 0;
  let fertig = 0;
  async function arbeiter() {
    while (naechster < eintraege.length && !(signal && signal.aborted)) {
      const i = naechster++;
      try {
        ergebnis[i] = { ok: true, wert: await fn(eintraege[i], i) };
      } catch (fehler) {
        ergebnis[i] = { ok: false, fehler };
      }
      fertig++;
      if (onFortschritt) onFortschritt(fertig, eintraege.length);
    }
  }
  await Promise.all(Array.from({ length: Math.min(max, eintraege.length) }, arbeiter));
  return ergebnis;
}

// Wertet eine Sondierung (neueste Zeilen zuerst) einer Sensor-Tabelle aus.
function usAusSondierung(result) {
  const felder = (result && result.fields) || [];
  const zeilen = (result && result.records) || [];
  const zeitspalte = usZeitspalte(felder);
  const spalten = {};
  for (const m of usMessgroessen(felder)) spalten[m.key] = m.spalte;
  const neueste = zeilen[0] || null;
  const werte = {};
  if (neueste) {
    for (const [key, spalte] of Object.entries(spalten)) {
      const zahl = usZahl(neueste[spalte]);
      if (zahl != null) werte[key] = zahl;
    }
  }
  const zeiten = zeitspalte ? zeilen.map((z) => usZeitUtc(z[zeitspalte])).filter(Boolean) : [];
  return {
    felder, zeitspalte, spalten, werte,
    zeit: neueste && zeitspalte ? usZeitUtc(neueste[zeitspalte]) : null,
    abstandMin: usMessabstandMin(zeiten),
  };
}

function usUebernimmSondierung(sensor, sonde) {
  sensor.werte = sonde.werte;
  sensor.zeit = sonde.zeit;
  sensor.spalten = sonde.spalten;
  sensor.zeitspalte = sonde.zeitspalte;
  sensor.abstandMin = sonde.abstandMin;
  sensor.geladen = true;
}

function usNeuerSensor(ressource) {
  return {
    id: ressource.id, name: ressource.name, anzeigename: usSensorName(ressource.name),
    lat: null, lon: null, werte: {}, zeit: null, abstandMin: null, spalten: null, zeitspalte: null,
    still: false, auffaellig: false, geladen: false,
  };
}

// Übernimmt Werte, Zeiten und Koordinaten aus der Standort-Tabelle.
function usWendeStandorteAn(sensoren, standort, standortKey) {
  const ressourcen = sensoren.map((s) => ({ id: s.id, name: s.name }));
  const { zuordnung } = usOrdneStandorteZu(standort.records, standort.spalten, ressourcen);
  for (const sensor of sensoren) {
    const ort = zuordnung.get(sensor.id);
    if (!ort) continue;
    sensor.lat = ort.lat;
    sensor.lon = ort.lon;
    sensor.zeit = ort.zeit != null ? usZeitBerlin(ort.zeit) : null;
    if (standortKey) {
      sensor.werte = ort.wert != null ? { [standortKey]: ort.wert } : {};
      sensor.geladen = true;
    }
  }
}

function usJuengsteZeit(sensoren) {
  let stand = null;
  for (const s of sensoren) if (!s.still && s.zeit && (!stand || s.zeit > stand)) stand = s.zeit;
  return stand;
}

function usStartKey(messgroessen) {
  const keys = messgroessen.map((m) => m.key);
  if (keys.includes("pm2_5")) return "pm2_5";
  if (keys.includes("temperatur")) return "temperatur";
  return keys[0] || "";
}

async function usLadeUebersicht(paketUrl, configdata, { signal, jetzt = new Date() } = {}) {
  let abfragen = 0;
  const abruf = (url) => {
    usPruefeAbbruch(signal);
    abfragen++;
    return usAbruf(url, configdata, signal);
  };
  const basis = usCkanBasis(paketUrl);
  if (!basis) throw new Error("Die Datensatz-API muss eine CKAN-Adresse mit „package_show?id=“ sein.");

  const paket = await abruf(paketUrl);
  const ressourcen = usDatastoreRessourcen(paket);
  const sonden = new Map();
  let standort = null;

  // Sondierung der Standort-Kandidaten in Gruppen, bis eine Tabelle Koordinaten hat.
  const kandidaten = usKandidaten(ressourcen);
  let kandidatFehler = null;
  for (let i = 0; i < kandidaten.length && !standort; i += US_GLEICHZEITIG) {
    const gruppe = kandidaten.slice(i, i + US_GLEICHZEITIG);
    const ergebnisse = await usMitLimit(gruppe, US_GLEICHZEITIG,
      (r) => abruf(usDatastoreUrl(basis, { resource_id: r.id, ...US_SONDE })), { signal });
    usPruefeAbbruch(signal);
    gruppe.forEach((r, j) => {
      const e = ergebnisse[j];
      if (!e.ok) {
        if (/standort|location/i.test(r.name)) kandidatFehler = kandidatFehler || e.fehler;
        return;
      }
      const spalten = usStandortSpalten(e.wert.fields);
      if (spalten && !standort) standort = { ressource: r, spalten };
      else sonden.set(r.id, usAusSondierung(e.wert));
    });
  }
  // Lädt eine ausdrücklich benannte Standort-Tabelle nicht, wäre die Liste statt der Karte falsch.
  if (!standort && kandidatFehler) throw kandidatFehler;

  const sensoren = usEindeutigeNamen(ressourcen.filter((r) => !standort || r.id !== standort.ressource.id).map(usNeuerSensor));
  const datenstand = {
    paket: { titel: String(paket.title || paket.name || ""), ort: usOrtAusPaket(paket),
      lizenz: String(paket.license_title || paket.license_id || ""), id: String(paket.name || paket.id || "") },
    basis, modus: standort ? "karte" : "liste", standortKey: null, standortId: standort ? standort.ressource.id : null,
    messgroessen: [], startKey: "", sensoren, abstandMin: 10, zeitspalte: null, stand: null, abfragen: 0,
  };
  if (!sensoren.length) {
    datenstand.abfragen = abfragen;
    return datenstand;
  }

  const sondiere = async (sensor) => {
    const sonde = sonden.get(sensor.id)
      || usAusSondierung(await abruf(usDatastoreUrl(basis, { resource_id: sensor.id, ...US_SONDE })));
    sonden.set(sensor.id, sonde);
    return sonde;
  };

  if (standort) {
    const tabelle = await abruf(usDatastoreUrl(basis, { resource_id: standort.ressource.id, limit: 5000 }));
    standort.records = tabelle.records || [];
    const info = standort.spalten.wertSpalte ? usSpaltenInfo(standort.spalten.wertSpalte) : null;
    usWendeStandorteAn(sensoren, standort, info ? info.key : null);
    if (!sensoren.some((s) => s.lat != null)) {
      // Keine Zeile passt zu einem Sensor: Liste statt einer leeren Karte.
      datenstand.modus = "liste";
      datenstand.standortId = null;
    } else if (info) {
      datenstand.standortKey = info.key;
      const erste = await usErsteSonde(sensoren, sondiere);
      datenstand.zeitspalte = erste.zeitspalte;
      datenstand.abstandMin = erste.abstandMin;
      datenstand.messgroessen = usMessgroessen([{ id: standort.spalten.wertSpalte }]);
    }
  }
  if (!datenstand.standortKey) {
    // Werte aus den Sensor-Tabellen: bis 30 Sensoren alle, sonst nur die schon sondierten
    // (mindestens einer, damit Messgrößen und Messabstand bekannt sind).
    if (sensoren.length > US_LISTE_MAX) await usErsteSonde(sensoren, sondiere);
    const zuLaden = sensoren.length <= US_LISTE_MAX ? sensoren : sensoren.filter((s) => sonden.has(s.id));
    const ergebnisse = await usMitLimit(zuLaden, US_GLEICHZEITIG, sondiere, { signal });
    usPruefeAbbruch(signal);
    zuLaden.forEach((sensor, i) => {
      if (ergebnisse[i].ok) usUebernimmSondierung(sensor, ergebnisse[i].wert);
    });
    const geladen = sensoren.filter((s) => s.geladen);
    if (!geladen.length) throw ergebnisse[0].fehler;
    datenstand.zeitspalte = geladen[0].zeitspalte;
    datenstand.abstandMin = geladen[0].abstandMin;
    const anzahl = new Map();
    for (const s of geladen) for (const key of Object.keys(s.spalten)) anzahl.set(key, (anzahl.get(key) || 0) + 1);
    datenstand.messgroessen = US_SPALTEN
      .filter((e) => (anzahl.get(e.key) || 0) * 2 >= geladen.length && anzahl.has(e.key))
      .map((e) => {
        const traeger = geladen.find((s) => s.spalten[e.key]);
        return { key: e.key, label: e.label, einheit: e.einheit, art: e.art, spalte: traeger.spalten[e.key] };
      });
  }

  datenstand.startKey = datenstand.standortKey || usStartKey(datenstand.messgroessen);
  const start = datenstand.messgroessen.find((m) => m.key === datenstand.startKey);
  usMarkiere(sensoren, start, datenstand.abstandMin, jetzt);
  datenstand.stand = usJuengsteZeit(sensoren);
  datenstand.abfragen = abfragen;
  return datenstand;
}

async function usAktualisiere(datenstand, configdata, { signal, jetzt = new Date() } = {}) {
  let abfragen = 0;
  const abruf = (url) => {
    usPruefeAbbruch(signal);
    abfragen++;
    return usAbruf(url, configdata, signal);
  };
  const sensoren = datenstand.sensoren.map((s) => ({ ...s, werte: { ...s.werte } }));
  if (datenstand.modus === "karte") {
    const tabelle = await abruf(usDatastoreUrl(datenstand.basis, { resource_id: datenstand.standortId, limit: 5000 }));
    const spalten = usStandortSpalten(tabelle.fields);
    if (!spalten) throw new Error("Die Standort-Tabelle enthält keine Koordinaten mehr.");
    usWendeStandorteAn(sensoren, { records: tabelle.records || [], spalten }, datenstand.standortKey);
  }
  if (!datenstand.standortKey) {
    const geladen = sensoren.filter((s) => s.geladen);
    const ergebnisse = await usMitLimit(geladen, US_GLEICHZEITIG,
      (s) => abruf(usDatastoreUrl(datenstand.basis, { resource_id: s.id, ...US_SONDE })), { signal });
    usPruefeAbbruch(signal);
    const fehler = ergebnisse.find((e) => !e.ok);
    if (fehler) throw fehler.fehler;
    geladen.forEach((s, i) => usUebernimmSondierung(s, usAusSondierung(ergebnisse[i].wert)));
  }
  const start = datenstand.messgroessen.find((m) => m.key === datenstand.startKey);
  usMarkiere(sensoren, start, datenstand.abstandMin, jetzt);
  return { ...datenstand, sensoren, stand: usJuengsteZeit(sensoren), abfragen: datenstand.abfragen + abfragen };
}

async function usLadeSensorWert(datenstand, sensor, configdata, { signal, jetzt = new Date() } = {}) {
  usPruefeAbbruch(signal);
  const result = await usAbruf(usDatastoreUrl(datenstand.basis, { resource_id: sensor.id, ...US_SONDE }), configdata, signal);
  usUebernimmSondierung(sensor, usAusSondierung(result));
  sensor.still = usIstStill(sensor.zeit, sensor.abstandMin ?? datenstand.abstandMin, jetzt);
  datenstand.abfragen += 1;
  return sensor;
}

// ===========================================================================
// Ansicht: HTML-Bausteine
// ===========================================================================

const US_ICONS = {
  sensor: '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="2.5"/><path d="M7.8 16.2a6 6 0 0 1 0-8.4M16.2 7.8a6 6 0 0 1 0 8.4M4.9 19.1a10 10 0 0 1 0-14.2M19.1 4.9a10 10 0 0 1 0 14.2"/></svg>',
  mond: '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z"/></svg>',
  handy: '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="6" y="2" width="12" height="20" rx="2"/><line x1="12" y1="18" x2="12.01" y2="18"/></svg>',
  menue: '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><line x1="4" y1="7" x2="20" y2="7"/><line x1="4" y1="12" x2="20" y2="12"/><line x1="4" y1="17" x2="20" y2="17"/></svg>',
};

function usStellen(key) {
  return key === "feuchte" || key === "luftdruck" ? 0 : 1;
}

function usWertText(wert, messgroesse) {
  return `${usFormatZahl(wert, usStellen(messgroesse.key))} ${messgroesse.einheit}`;
}

function usZuletztText(sensor) {
  if (!sensor.zeit) return "noch keine Messung";
  return `zuletzt gemessen am ${usFormatDatum(sensor.zeit)} um ${usFormatUhrzeit(sensor.zeit)}`;
}

function usTextFarbe(hex) {
  let text = String(hex || "");
  if (/^#[0-9a-f]{3}$/i.test(text)) text = "#" + text.slice(1).split("").map((z) => z + z).join("");
  if (!/^#[0-9a-f]{6}$/i.test(text)) return "#111827";
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(text.slice(i, i + 2), 16) / 255);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.55 ? "#111827" : "#ffffff";
}

function usMarkerFarbe(messgroesse, wert, werte, abstandMin) {
  if (typeof wert !== "number" || !Number.isFinite(wert)) return "#9ca3af";
  if (messgroesse.art === "temperatur") return usTemperaturFarbe(wert);
  const uba = abstandMin <= 60 ? usUbaKlasse(messgroesse.key, wert) : null;
  if (uba) return uba.farbe;
  return usNeutralFarbe(wert, werte.min ?? wert, werte.max ?? wert);
}

// Sensoren, die für Stadtmittel, Spanne und Rangliste zählen können.
function usBewertbare(datenstand) {
  return datenstand.modus === "karte"
    ? datenstand.sensoren.filter((s) => s.lat != null)
    : datenstand.sensoren.filter((s) => s.geladen);
}

function usJetztHtml(werte, messgroesse, ort, stand, ueberschrift) {
  const titel = ueberschrift || (ort ? `Jetzt in ${escapeHtml(ort)}` : "Jetzt im Stadtmittel");
  const kopf = `<div class="us-jetzt-titel">${titel} <span class="us-jetzt-groesse">· ${escapeHtml(messgroesse.label)}</span></div>`;
  const aktiv = `${werte.aktiv} von ${werte.gesamt} Sensoren aktiv`;
  if (werte.median == null) {
    return `<div class="us-jetzt">${kopf}<div class="us-jetzt-leer">Keine aktuellen Messwerte</div><div class="us-jetzt-zeile">${aktiv}</div></div>`;
  }
  const teile = [`Spanne ${usFormatZahl(werte.min, usStellen(messgroesse.key))}–${usWertText(werte.max, messgroesse)}`];
  if (stand) teile.push(`Stand ${usFormatUhrzeit(stand)}`);
  teile.push(aktiv);
  return `<div class="us-jetzt">${kopf}<div class="us-jetzt-zahl" title="Stadtmittel (Median der aktiven Sensoren)">${usWertText(werte.median, messgroesse)}</div><div class="us-jetzt-zeile">${teile.join(" · ")}</div></div>`;
}

function usRanglisteHtml(werte, messgroesse, richtung, uid) {
  const labels = messgroesse.art === "temperatur" ? ["am wärmsten", "am kühlsten"] : ["höchste", "niedrigste"];
  const umschalter = `<div class="us-umschalter" role="group" aria-labelledby="us-${uid}-rang-titel">${["hoch", "tief"].map((r, i) =>
    `<button type="button" class="us-umschalter-knopf${r === richtung ? " is-aktiv" : ""}" data-us-richtung="${r}" aria-pressed="${r === richtung}">${labels[i]}</button>`).join("")}</div>`;
  const titel = `<h2 class="us-abschnitt" id="us-${uid}-rang-titel">Rangliste</h2>`;
  const liste = richtung === "tief" ? werte.tief : werte.hoch;
  if (!liste.length) return `<div class="us-rangliste">${titel}${umschalter}<p class="us-leise">Keine aktiven Sensoren mit Wert.</p></div>`;
  const key = messgroesse.key;
  const abweichungen = liste.map((s) => s.werte[key] - werte.median);
  const groesste = Math.max(0, ...abweichungen.map(Math.abs));
  const eintraege = liste.map((s, i) => {
    const d = abweichungen[i];
    const breite = groesste > 0 ? Math.round((Math.abs(d) / groesste) * 100) : 0;
    const vorzeichen = d > 0 ? "+" : d < 0 ? "−" : "±";
    return `<li><button type="button" class="us-rang" data-us-sensor="${escapeHtml(s.id)}">`
      + `<span class="us-rang-nr">${i + 1}</span>`
      + `<span class="us-rang-name">${escapeHtml(s.anzeigename)}</span>`
      + `<span class="us-rang-wert">${usWertText(s.werte[key], messgroesse)}</span>`
      + `<span class="us-rang-balken${d < 0 ? " is-unter" : ""}"><span style="width:${breite}%"></span></span>`
      + `<span class="us-rang-diff">${vorzeichen}${usFormatZahl(Math.abs(d), usStellen(key))}</span>`
      + `</button></li>`;
  });
  return `<div class="us-rangliste">${titel}${umschalter}<ol class="us-rang-liste">${eintraege.join("")}</ol><p class="us-leise">Balken: Abweichung vom Stadtmittel</p></div>`;
}

function usMarkerHtml(sensor, messgroesse, farbe) {
  const key = messgroesse.key;
  const name = escapeHtml(sensor.anzeigename);
  if (usMisstNicht(sensor, key)) return `<span class="us-marker us-marker--fehlt" title="${name}: misst das nicht">·</span>`;
  if (sensor.still) return `<span class="us-marker us-marker--still" title="${name}: ${usZuletztText(sensor)}">–</span>`;
  const wert = sensor.werte ? sensor.werte[key] : undefined;
  if (typeof wert !== "number" || !Number.isFinite(wert)) return `<span class="us-marker us-marker--still" title="${name}: ohne Wert">–</span>`;
  const text = usFormatZahl(wert, usStellen(key));
  const einheit = escapeHtml(messgroesse.einheit);
  if (sensor.auffaellig) {
    return `<span class="us-marker us-marker--auffaellig" title="${name}: ${text} ${einheit} – weicht stark von den übrigen Sensoren ab">${text}</span>`;
  }
  return `<span class="us-marker" style="background:${escapeHtml(farbe)};color:${usTextFarbe(farbe)}" title="${name}: ${text} ${einheit}">${text}</span>`;
}

function usListeHtml(sensoren, messgroesse, uid) {
  if (!sensoren.length) return "";
  const key = messgroesse.key;
  const werte = usStadtwerte(sensoren.filter((s) => s.geladen), key);
  const kacheln = sensoren.map((s) => {
    let marker;
    let info;
    if (!s.geladen) {
      marker = '<span class="us-marker us-marker--leer">?</span>';
      info = "Wert laden";
    } else {
      marker = usMarkerHtml(s, messgroesse, usMarkerFarbe(messgroesse, s.werte[key], werte, s.abstandMin ?? 60));
      if (usMisstNicht(s, key)) info = "misst das nicht";
      else if (s.still) info = usZuletztText(s);
      else if (s.auffaellig) info = "Wert weicht stark ab – bitte prüfen";
      else info = s.zeit ? `gemessen um ${usFormatUhrzeit(s.zeit)}` : "";
    }
    return `<li class="us-kachel"><button type="button" class="us-kachel-knopf" data-us-sensor="${escapeHtml(s.id)}">${marker}`
      + `<span class="us-kachel-text"><span class="us-kachel-name">${escapeHtml(s.anzeigename)}</span>`
      + `<span class="us-kachel-info">${escapeHtml(info)}</span></span></button></li>`;
  });
  return `<ul class="us-liste" aria-label="Sensoren">${kacheln.join("")}</ul>`;
}

function usChipsHtml(messgroessen, key, uid) {
  const chip = (m) => `<button type="button" class="us-chip${m.key === key ? " is-aktiv" : ""}" data-us-key="${m.key}" aria-pressed="${m.key === key}">${escapeHtml(m.label)}</button>`;
  const weitere = messgroessen.slice(4);
  let mehr = "";
  if (weitere.length) {
    const gewaehlt = weitere.find((m) => m.key === key);
    mehr = `<div class="dropdown"><button type="button" class="us-chip dropdown-toggle${gewaehlt ? " is-aktiv" : ""}" id="us-${uid}-weitere" data-bs-toggle="dropdown" aria-expanded="false">${gewaehlt ? escapeHtml(gewaehlt.label) : "Weitere"}</button>`
      + `<ul class="dropdown-menu" aria-labelledby="us-${uid}-weitere">${weitere.map((m) =>
        `<li><button type="button" class="dropdown-item" data-us-key="${m.key}">${escapeHtml(m.label)}</button></li>`).join("")}</ul></div>`;
  }
  return `<div class="us-chips" role="group" aria-label="Messgröße">${messgroessen.slice(0, 4).map(chip).join("")}${mehr}</div>`;
}

// Methodik-Box (datenquelleHinweis) und weiterführende Links: Markdown-Felder, die ODAS als HTML liefert.
function usInfoHtml(configdata) {
  const block = (titel, html) => (html ? `<details class="us-info"><summary>${titel}</summary><div class="us-info-inhalt">${html}</div></details>` : "");
  return block("Methodik und Grenzen", String(configdata.datenquelleHinweis || "").trim())
    + block("Weitere Informationen", String(configdata.weiterfuehrendeLinks || "").trim());
}

function usPanelHtml(datenstand, key, uid, richtung = "hoch", info = "") {
  const messgroesse = datenstand.messgroessen.find((m) => m.key === key) || datenstand.messgroessen[0];
  const kopf = `<div class="us-panel-kopf"><span class="us-panel-icon">${US_ICONS.sensor}</span><div>`
    + `<div class="us-panel-name">Umweltsensoren</div><div class="us-panel-datensatz">${escapeHtml(datenstand.paket.titel)}</div></div></div>`;
  const hinweis = '<p class="us-hinweis">Rohdaten, Orientierungswerte – keine amtliche Messung · <a href="#beschreibung">Über diese App</a></p>';
  if (!messgroesse) {
    return `<div class="us-panel">${kopf}<p class="us-leise">Der Datensatz enthält keine bekannten Messgrößen.</p>${info}${hinweis}</div>`;
  }
  const werte = usStadtwerte(usBewertbare(datenstand), messgroesse.key);
  const ort = datenstand.paket.ort;
  const satz = usHeuteSatz(werte, messgroesse);
  const heute = satz ? `<p class="us-heute"><strong>Heute${ort ? ` in ${escapeHtml(ort)}` : ""}:</strong> ${escapeHtml(satz)}</p>` : "";
  const ohne = datenstand.modus === "karte" ? datenstand.sensoren.filter((s) => s.lat == null) : [];
  const ohneHtml = ohne.length
    ? `<details class="us-ohne"><summary>Ohne Standort (${ohne.length})</summary>${usListeHtml(ohne, messgroesse, uid)}</details>`
    : "";
  return `<div class="us-panel">${kopf}${datenstand.messgroessen.length > 1 ? usChipsHtml(datenstand.messgroessen, messgroesse.key, uid) : ""}`
    + `${usJetztHtml(werte, messgroesse, ort, datenstand.stand)}${heute}${usRanglisteHtml(werte, messgroesse, richtung, uid)}${ohneHtml}${info}${hinweis}</div>`;
}

function usLegendeHtml(messgroesse, werte, abstandMin = 60) {
  const zustand = '<div class="us-legende-zustand"><span class="us-marker us-marker--still us-marker--mini">–</span> still'
    + '<span class="us-marker us-marker--auffaellig us-marker--mini">·</span> auffällig</div>';
  if (messgroesse.art === "temperatur") {
    const von = US_TEMP_STOPS[0][0];
    const spanne = US_TEMP_STOPS[US_TEMP_STOPS.length - 1][0] - von;
    const lage = (t) => (((t - von) / spanne) * 100).toFixed(1);
    const verlauf = US_TEMP_STOPS.map(([t, f]) => `${f} ${lage(t)}%`).join(", ");
    const marken = [0, 25, 30, 35].map((t) => `<span style="left:${lage(t)}%">${t}°</span>`).join("");
    return `<div class="us-legende-titel">Temperatur in °C</div><div class="us-skala" style="background:linear-gradient(to right, ${verlauf})"></div>`
      + `<div class="us-skala-marken" aria-hidden="true">${marken}</div><div class="us-leise">0° Frost · 25° Sommertag · 30° heiß · 35° extrem</div>${zustand}`;
  }
  if (US_UBA_GRENZEN[messgroesse.key] && abstandMin <= 60) {
    const grenzen = US_UBA_GRENZEN[messgroesse.key];
    const klassen = US_UBA_KLASSEN.map(([klasse, farbe], i) => {
      const bereich = i === 0 ? `0–${grenzen[0]}` : i < grenzen.length ? `${grenzen[i - 1] + 1}–${grenzen[i]}` : `> ${grenzen[grenzen.length - 1]}`;
      return `<li><span class="us-farbfeld" style="background:${farbe}"></span>${klasse} <span class="us-leise">${bereich}</span></li>`;
    }).join("");
    return `<div class="us-legende-titel">${escapeHtml(messgroesse.label)} in µg/m³ · Luftqualitätsindex (UBA)</div><ul class="us-uba-liste">${klassen}</ul>${zustand}`;
  }
  const bereich = werte && werte.min != null
    ? `${usFormatZahl(werte.min, usStellen(messgroesse.key))} – ${usWertText(werte.max, messgroesse)}`
    : "keine aktuellen Werte";
  return `<div class="us-legende-titel">${escapeHtml(messgroesse.label)}</div><div class="us-skala" style="background:linear-gradient(to right, ${US_NEUTRAL[0]}, ${US_NEUTRAL[1]})"></div>`
    + `<div class="us-leise">${bereich}</div>${zustand}`;
}

// ===========================================================================
// Detail: Verlauf, Vergleich, Klimatag-Karten
// ===========================================================================

const US_VERGLEICHSFARBEN = ["#0d6efd", "#d63384", "#fd7e14"];
const US_FENSTER = [[24, "24 h"], [168, "7 Tage"], [720, "30 Tage"]];
const US_AUFFAELLIG_TEXT = "Wert weicht stark von den übrigen Sensoren ab – möglicherweise in einem Gebäude oder in der Sonne. Bitte prüfen.";

async function usLadeReihe(datenstand, sensor, stunden, configdata, { signal, jetzt = new Date() } = {}) {
  const zeitspalte = sensor.zeitspalte ?? datenstand.zeitspalte;
  const abstand = sensor.abstandMin ?? datenstand.abstandMin;
  const result = await usAbruf(usDatastoreUrl(datenstand.basis, {
    resource_id: sensor.id,
    limit: usLimitFuer(Math.max(stunden, 48), abstand),
    sort: zeitspalte ? `"${zeitspalte}" desc` : "_id desc",
  }), configdata, signal);
  datenstand.abfragen += 1;
  const reihe = usReiheAus(result);
  sensor.spalten = reihe.spalten;
  sensor.zeitspalte = reihe.zeitspalte;
  return reihe.punkte;
}

// Wertet einen datastore_search-Abruf als Zeitreihe aus (aufsteigend, nur gültige Zeiten).
function usReiheAus(result) {
  const felder = (result && result.fields) || [];
  const spalten = {};
  for (const m of usMessgroessen(felder)) spalten[m.key] = m.spalte;
  const zeitspalte = usZeitspalte(felder);
  const punkte = [];
  if (zeitspalte) {
    for (const zeile of (result && result.records) || []) {
      const t = usZeitUtc(zeile[zeitspalte]);
      if (!t) continue;
      const werte = {};
      for (const [key, spalte] of Object.entries(spalten)) {
        const zahl = usZahl(zeile[spalte]);
        if (zahl != null) werte[key] = zahl;
      }
      punkte.push({ t, werte });
    }
  }
  return { spalten, zeitspalte, punkte: punkte.sort((a, b) => a.t - b.t) };
}

function usChartDaten(reihen, key, stunden, jetzt) {
  return {
    datasets: reihen.map(({ sensor, punkte }, i) => ({
      label: sensor.anzeigename,
      data: usSchneideFenster(punkte, stunden, jetzt)
        .filter((p) => typeof p.werte[key] === "number")
        .map((p) => ({ x: p.t.getTime(), y: p.werte[key] })),
      borderColor: US_VERGLEICHSFARBEN[i % US_VERGLEICHSFARBEN.length],
    })),
  };
}

function usMessgroesseZu(key) {
  const e = US_SPALTEN.find((x) => x.key === key);
  return e ? { key: e.key, label: e.label, einheit: e.einheit, art: e.art } : null;
}

// Kopf der Detailkarte: Messzeit, Werte und „still“ aus der geladenen Sensor-Tabelle (Spec §4).
function usDetailAnzeige(sensor, punkte, key, abstandMin, jetzt) {
  const letzter = [...(punkte || [])].reverse().find((p) => typeof p.werte[key] === "number");
  if (!letzter) return sensor;
  return { ...sensor, werte: { ...sensor.werte, ...letzter.werte }, zeit: letzter.t, still: usIstStill(letzter.t, abstandMin, jetzt) };
}

function usDetailKopfHtml(sensor, messgroesse, werte) {
  const jetzt = new Date();
  let zuletzt = "noch keine Messung";
  if (sensor.zeit) {
    zuletzt = usFormatDatum(sensor.zeit) === usFormatDatum(jetzt)
      ? `zuletzt gemessen ${usFormatUhrzeit(sensor.zeit)}`
      : `zuletzt gemessen am ${usFormatDatum(sensor.zeit)}, ${usFormatUhrzeit(sensor.zeit)}`;
  }
  const wert = sensor.werte ? sensor.werte[messgroesse.key] : undefined;
  const hatWert = typeof wert === "number" && Number.isFinite(wert);
  let abweichung = "";
  if (hatWert && !sensor.still && werte && werte.median != null) {
    const d = wert - werte.median;
    const zeichen = d > 0 ? "+" : d < 0 ? "−" : "±";
    abweichung = `<div class="us-detail-abweichung">${zeichen}${usWertText(Math.abs(d), messgroesse)} zum Stadtmittel</div>`;
  }
  let hinweis = "";
  if (sensor.still) hinweis = '<p class="us-detail-hinweis">liefert keine aktuellen Werte</p>';
  else if (sensor.auffaellig) hinweis = `<p class="us-detail-hinweis is-auffaellig">${US_AUFFAELLIG_TEXT}</p>`;
  return `<div class="us-detail-kopf"><h2 class="us-detail-name">${escapeHtml(sensor.anzeigename)}</h2>`
    + `<div class="us-detail-zeit">${zuletzt}</div>`
    + `<div class="us-detail-wert">${hatWert ? usWertText(wert, messgroesse) : "–"}</div>${abweichung}${hinweis}</div>`;
}

function usSchwellenbalken(wert, von, bis, schwellen, farbe) {
  const lage = (x) => Math.min(100, Math.max(0, ((x - von) / (bis - von)) * 100)).toFixed(1);
  const marken = schwellen.map((s) => `<span class="us-schwelle" style="left:${lage(s)}%"></span>`).join("");
  const fuellung = wert == null ? "" : `<span class="us-balken-fuellung" style="width:${lage(wert)}%;background:${farbe}"></span>`;
  return `<div class="us-balken" aria-hidden="true">${fuellung}${marken}</div>`;
}

function usKlimakarte(titel, wertText, balken, text, erreicht) {
  return `<div class="us-klimakarte${erreicht ? " is-erreicht" : ""}"><div class="us-klimakarte-titel">${titel}</div>`
    + `<div class="us-klimakarte-wert">${wertText}</div>${balken}<div class="us-klimakarte-text">${text}</div></div>`;
}

function usKlimakartenHtml(kennzahlen, messgroesse) {
  if (!kennzahlen) return "";
  const m = messgroesse;
  const text = (wert) => (wert == null ? "noch keine Daten" : usWertText(wert, m));
  if (m.art === "temperatur") {
    const k = kennzahlen;
    const tag = k.heisserTag ? "heißer Tag (ab 30 °C)" : k.sommertag ? "Sommertag (ab 25 °C)" : "kein Sommertag (ab 25 °C)";
    const karten = [
      usKlimakarte("Heute bisher höchster Wert", text(k.heuteMax),
        usSchwellenbalken(k.heuteMax, -10, 40, [25, 30], k.heuteMax == null ? "" : usTemperaturFarbe(k.heuteMax)),
        k.heuteMax == null ? "" : tag, k.sommertag),
      usKlimakarte("Letzte Nacht tiefster Wert", text(k.nachtMin),
        usSchwellenbalken(k.nachtMin, -10, 30, [20], k.nachtMin == null ? "" : usTemperaturFarbe(k.nachtMin)),
        k.nachtMin == null ? "18–06 Uhr UTC" : k.tropennacht ? "Tropennacht (ab 20 °C)" : "keine Tropennacht (ab 20 °C)", k.tropennacht),
    ];
    if (k.frost) karten.push(usKlimakarte("Frost heute", "unter 0 °C", "", "tiefster Wert heute unter 0 °C", true));
    return `<div class="us-klimakarten">${karten.join("")}</div>`;
  }
  if (m.art === "feinstaub") {
    const k = kennzahlen;
    const karten = [];
    if (k.who != null) {
      karten.push(usKlimakarte("Mittel der letzten 24 h", text(k.mittel24h),
        usSchwellenbalken(k.mittel24h, 0, k.who * 2, [k.who], k.ueberWho ? "#FF5050" : "#50CCAA"),
        `WHO-Richtwert ${usFormatZahl(k.who, 0)} ${m.einheit}: ${k.mittel24h == null ? "noch keine Daten" : k.ueberWho ? "überschritten" : "eingehalten"}`,
        k.ueberWho));
    } else {
      karten.push(usKlimakarte("Mittel der letzten 24 h", text(k.mittel24h), "", "", false));
    }
    if (k.uba) {
      karten.push(usKlimakarte("Jetzt", `<span class="us-farbfeld" style="background:${k.uba.farbe}"></span>${escapeHtml(k.uba.klasse)}`,
        "", "Luftqualitätsindex des Umweltbundesamts (Stundenwert)", false));
    }
    return `<div class="us-klimakarten">${karten.join("")}</div>`;
  }
  return "";
}

// Achsenstriche in Ortszeit: alle 6 Stunden (24 h), jede Mitternacht (7 Tage), jede fünfte (30 Tage).
function usZeitTicks(min, max, stunden) {
  const ticks = [];
  for (let t = Math.ceil(min / 3600000) * 3600000; t <= max; t += 3600000) {
    const stunde = Number(US_BERLIN_TEILE.formatToParts(new Date(t)).find((p) => p.type === "hour").value);
    if (stunden <= 24 ? stunde % 6 === 0 : stunde === 0) ticks.push(t);
  }
  return stunden > 168 ? ticks.filter((_, i) => i % 5 === 0) : ticks;
}

function usLadeChart() {
  return usLadeSkript("us-chartjs", "vendor/chartjs/chart.umd.min.js", () => typeof window.Chart !== "undefined");
}

async function usHoleReihe(state, sensor) {
  const schluessel = `${sensor.id}|${state.fenster}`;
  if (!state.reihen.has(schluessel)) {
    state.reihen.set(schluessel, usLadeReihe(state.daten, sensor, state.fenster, state.configdata, { signal: state.ac.signal }));
  }
  try {
    return await state.reihen.get(schluessel);
  } catch (fehler) {
    state.reihen.delete(schluessel);
    throw fehler;
  }
}

function usZeichneChart(state, reihen, m) {
  const canvas = document.getElementById(`us-${state.uid}-chart`);
  if (state.chart) state.chart.destroy();
  state.chart = null;
  if (!canvas || typeof window.Chart === "undefined") return;
  const jetzt = new Date();
  const stunden = state.fenster;
  const daten = usChartDaten(reihen, m.key, stunden, jetzt);
  for (const ds of daten.datasets) Object.assign(ds, { borderWidth: 2, pointRadius: 0, tension: 0.25, backgroundColor: ds.borderColor });
  const raster = "rgba(128, 128, 128, 0.18)";
  const schrift = "#8a96a3";
  state.chart = new window.Chart(canvas, {
    type: "line",
    data: daten,
    options: {
      animation: false,
      responsive: true,
      maintainAspectRatio: false,
      interaction: { mode: "nearest", axis: "x", intersect: false },
      scales: {
        x: {
          type: "linear", min: jetzt.getTime() - stunden * 3600000, max: jetzt.getTime(),
          afterBuildTicks: (achse) => { achse.ticks = usZeitTicks(achse.min, achse.max, stunden).map((value) => ({ value })); },
          grid: { color: raster }, ticks: { color: schrift,
            callback: (v) => (stunden <= 24 ? usFormatUhrzeit(new Date(v)) : usFormatDatum(new Date(v)).slice(0, 6)) },
        },
        y: { grid: { color: raster }, ticks: { color: schrift, callback: (v) => usFormatZahl(v, usStellen(m.key)) },
          title: { display: true, text: m.einheit, color: schrift } },
      },
      plugins: {
        legend: { display: daten.datasets.length > 1, labels: { color: schrift, boxWidth: 12 } },
        tooltip: { callbacks: {
          title: (items) => (items.length ? `${usFormatDatum(new Date(items[0].parsed.x))}, ${usFormatUhrzeit(new Date(items[0].parsed.x))}` : ""),
          label: (ctx) => `${ctx.dataset.label}: ${usWertText(ctx.parsed.y, m)}`,
        } },
      },
    },
  });
}

async function usZeigeDetail(state) {
  const { uid, daten } = state;
  const el = document.getElementById(`us-${uid}-detail`);
  const wurzel = document.getElementById(`us-${uid}`);
  if (!el) return;
  const sensoren = state.auswahl.map((id) => daten.sensoren.find((s) => s.id === id)).filter(Boolean);
  if (!sensoren.length) {
    if (state.chart) state.chart.destroy();
    state.chart = null;
    el.hidden = true;
    el.innerHTML = "";
    if (wurzel) wurzel.classList.remove("mit-detail");
    return;
  }
  const lauf = ++state.detailLauf;
  const fokus = usMerkeFokus([el]);
  const haupt = sensoren[0];
  const vorlaeufig = state.detailKey || state.key;
  el.hidden = false;
  if (wurzel) wurzel.classList.add("mit-detail");
  el.innerHTML = `<button type="button" class="btn-close us-detail-zu" data-us-aktion="detail-zu" aria-label="Details schließen"></button>`
    + usDetailKopfHtml(haupt, usMessgroesseZu(vorlaeufig) || usAktiveMessgroesse(state), usStadtwerte(usBewertbare(daten), vorlaeufig))
    + '<p class="us-leise">Verlauf wird geladen …</p>';
  let reihen;
  try {
    const ergebnisse = await Promise.all([usLadeChart(), ...sensoren.map((s) => usHoleReihe(state, s))]);
    reihen = sensoren.map((sensor, i) => ({ sensor, punkte: ergebnisse[i + 1] }));
  } catch (fehler) {
    if (fehler.name === "AbortError" || !usIstAktiv(state) || lauf !== state.detailLauf) return;
    el.querySelector(".us-leise").textContent = "Der Verlauf konnte nicht geladen werden.";
    return;
  }
  if (!usIstAktiv(state) || lauf !== state.detailLauf) return;

  const keys = US_SPALTEN.map((e) => e.key).filter((k) => haupt.spalten && haupt.spalten[k]);
  const key = [state.detailKey, state.key].find((k) => k && keys.includes(k)) || keys[0];
  if (!key) {
    el.querySelector(".us-leise").textContent = "Die Sensor-Tabelle enthält keine bekannten Messwerte.";
    return;
  }
  const m = usMessgroesseZu(key);
  const punkte = reihen[0].punkte;
  const jetzt = new Date();
  const anzeige = usDetailAnzeige(haupt, punkte, key, haupt.abstandMin ?? daten.abstandMin, jetzt);
  const kennzahlen = m.art === "temperatur"
    ? usKlimatage(punkte, key, jetzt)
    : m.art === "feinstaub" ? usFeinstaubKennzahlen(punkte, key, haupt.abstandMin ?? daten.abstandMin, jetzt) : null;
  const keyChips = keys.length > 1
    ? `<div class="us-chips us-chips--klein" role="group" aria-label="Messgröße im Diagramm">${keys.map((k) =>
      `<button type="button" class="us-chip${k === key ? " is-aktiv" : ""}" data-us-detailkey="${k}" aria-pressed="${k === key}">${escapeHtml(usMessgroesseZu(k).label)}</button>`).join("")}</div>`
    : "";
  const vergleich = sensoren.length > 1
    ? `<div class="us-vergleich-liste">${sensoren.map((s, i) => `<span class="us-vergleich-chip"><span class="us-farbpunkt" style="background:${US_VERGLEICHSFARBEN[i]}"></span>${escapeHtml(s.anzeigename)}`
      + (i > 0 ? `<button type="button" class="us-vergleich-weg" data-us-entfernen="${escapeHtml(s.id)}" aria-label="${escapeHtml(s.anzeigename)} entfernen">×</button>` : "") + "</span>").join("")}</div>`
    : "";
  const fenster = `<div class="us-umschalter" role="group" aria-label="Zeitraum">${US_FENSTER.map(([h, label]) =>
    `<button type="button" class="us-umschalter-knopf${h === state.fenster ? " is-aktiv" : ""}" data-us-fenster="${h}" aria-pressed="${h === state.fenster}">${label}</button>`).join("")}</div>`;
  const vergleichKnopf = `<button type="button" class="us-chip us-vergleich-knopf${state.vergleich ? " is-aktiv" : ""}" data-us-aktion="vergleich" aria-pressed="${state.vergleich}">Vergleichen</button>`;
  const vergleichHinweis = state.vergleich
    ? `<p class="us-leise">${sensoren.length < 3 ? "Weitere Sensoren auf der Karte oder in der Liste antippen (bis zu 3)." : "Es lassen sich höchstens 3 Sensoren vergleichen."}</p>`
    : "";
  el.innerHTML = `<button type="button" class="btn-close us-detail-zu" data-us-aktion="detail-zu" aria-label="Details schließen"></button>`
    + usDetailKopfHtml(anzeige, m, usStadtwerte(usBewertbare(daten), key))
    + keyChips
    + `<div class="us-detail-leiste">${fenster}${vergleichKnopf}</div>${vergleich}${vergleichHinweis}`
    + `<div class="us-chart-flaeche"><canvas id="us-${uid}-chart" aria-label="Verlauf ${escapeHtml(m.label)}" role="img"></canvas></div>`
    + (reihen.every((r) => !r.punkte.length) ? '<p class="us-leise">Für diesen Zeitraum liegen keine Messwerte vor.</p>' : "")
    + usKlimakartenHtml(kennzahlen, m);
  usZeichneChart(state, reihen, m);
  usStelleFokusHer(fokus);
}

// ===========================================================================
// Zeitraffer der letzten 24 Stunden (nur mit Standort-Tabelle)
// ===========================================================================

const US_STUNDE = 3600000;

async function usLadeZeitraffer(datenstand, configdata, { signal, jetzt = new Date(), onFortschritt } = {}) {
  const sensoren = datenstand.sensoren.filter((s) => s.lat != null);
  const ergebnisse = await usMitLimit(sensoren, US_GLEICHZEITIG, async (sensor) => {
    const zeitspalte = sensor.zeitspalte ?? datenstand.zeitspalte;
    const result = await usAbruf(usDatastoreUrl(datenstand.basis, {
      resource_id: sensor.id,
      limit: usLimitFuer(25, sensor.abstandMin ?? datenstand.abstandMin),
      sort: zeitspalte ? `"${zeitspalte}" desc` : "_id desc",
    }), configdata, signal);
    return usReiheAus(result).punkte;
  }, { signal, onFortschritt });
  usPruefeAbbruch(signal);
  datenstand.abfragen += ergebnisse.length;
  const reihen = new Map();
  sensoren.forEach((sensor, i) => {
    if (ergebnisse[i] && ergebnisse[i].ok) reihen.set(sensor.id, ergebnisse[i].wert);
  });
  return reihen;
}

function usZeitrafferBilder(reihen, key, ende) {
  const volle = Math.floor(ende.getTime() / US_STUNDE) * US_STUNDE;
  const bilder = [];
  for (let k = 0; k <= 24; k++) {
    const von = volle - (24 - k) * US_STUNDE;
    const werte = new Map();
    for (const [id, punkte] of reihen) {
      let wert = null;
      for (const p of punkte) {
        const t = p.t.getTime();
        if (t >= von && t < von + US_STUNDE && typeof p.werte[key] === "number") wert = p.werte[key];
      }
      werte.set(id, wert);
    }
    const eintraege = [...werte].filter(([, wert]) => wert != null).map(([id, wert]) => ({ id, wert }));
    bilder.push({ zeit: new Date(von), werte, auffaellig: key === "temperatur" ? usAuffaellige(eintraege) : new Set() });
  }
  return bilder;
}

// Messgröße des Zeitraffers: die der Standort-Tabelle, sonst die Startgröße.
function usZeitrafferKey(daten) {
  return daten.standortKey || daten.startKey;
}

function usZeitrafferAktuell(zustand, jetzt) {
  const zr = zustand.zeitraffer;
  return Boolean(zr && zr.geladenAm && jetzt.getTime() - zr.geladenAm.getTime() < 10 * 60000);
}

// Sensoren so, wie sie im gewählten Bild aussehen (für Marker und Stadtmittel).
function usBildSensoren(state, bild) {
  const key = usZeitrafferKey(state.daten);
  return usBewertbare(state.daten).map((s) => {
    const wert = bild.werte.has(s.id) ? bild.werte.get(s.id) : null;
    return { ...s, werte: wert == null ? {} : { [key]: wert }, zeit: null, still: wert == null, auffaellig: bild.auffaellig.has(s.id) };
  });
}

function usZeigeBild(state) {
  const zr = state.zeitraffer;
  if (!zr || !zr.offen || !zr.bilder) return;
  const bild = zr.bilder[zr.index];
  const m = state.daten.messgroessen.find((x) => x.key === usZeitrafferKey(state.daten));
  if (!bild || !m) return;
  const sensoren = usBildSensoren(state, bild);
  const werte = usStadtwerte(sensoren, m.key);
  for (const sensor of sensoren) {
    const marker = state.marker.get(sensor.id);
    if (!marker) continue;
    marker.setIcon(window.L.divIcon({
      className: "us-divicon",
      html: `<div class="us-pin">${usMarkerHtml(sensor, m, usMarkerFarbe(m, sensor.werte[m.key], werte, state.daten.abstandMin))}</div>`,
      iconSize: [0, 0],
    }));
  }
  const jetztEl = document.querySelector(`#us-${state.uid}-panel .us-jetzt`);
  const ort = state.daten.paket.ort;
  if (jetztEl) jetztEl.outerHTML = usJetztHtml(werte, m, ort, bild.zeit, `Um ${usFormatUhrzeit(bild.zeit)} Uhr${ort ? ` in ${escapeHtml(ort)}` : ""}`);
  const zeitEl = document.getElementById(`us-${state.uid}-zr-zeit`);
  if (zeitEl) zeitEl.textContent = usFormatUhrzeit(bild.zeit);
  const datumEl = document.getElementById(`us-${state.uid}-zr-datum`);
  if (datumEl) datumEl.textContent = usFormatDatum(bild.zeit);
  const regler = document.getElementById(`us-${state.uid}-zr-regler`);
  if (regler) regler.value = String(zr.index);
}

function usSpielKnopfHtml(laeuft) {
  return `<button type="button" class="us-rund us-zr-spielen" data-us-aktion="zr-spielen" aria-label="${laeuft ? "Anhalten" : "Abspielen"}">`
    + `<svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="${laeuft ? "M6 5h4v14H6zM14 5h4v14h-4z" : "M8 5v14l11-7z"}"/></svg></button>`;
}

function usZeitrafferLeisteHtml(state) {
  const zr = state.zeitraffer;
  const uid = state.uid;
  if (!zr || !zr.offen) {
    return '<button type="button" class="us-zr-start" data-us-aktion="zr-start">'
      + '<svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M8 5v14l11-7z"/></svg>'
      + "Letzte 24 Stunden abspielen</button>";
  }
  if (zr.laedt) {
    const anteil = zr.gesamt ? Math.round((zr.fertig / zr.gesamt) * 100) : 0;
    return `<div class="us-zr-laden"><div class="us-zr-zeile"><span>Verläufe werden geladen … ${zr.fertig} von ${zr.gesamt}</span>`
      + '<button type="button" class="btn btn-sm btn-link" data-us-aktion="zr-abbrechen">Abbrechen</button></div>'
      + `<div class="progress" role="progressbar" aria-label="Ladefortschritt" aria-valuenow="${anteil}" aria-valuemin="0" aria-valuemax="100">`
      + `<div class="progress-bar" style="width:${anteil}%"></div></div></div>`;
  }
  if (zr.fehler) {
    return `<div class="us-zr-zeile"><span>${escapeHtml(zr.fehler)}</span>`
      + '<button type="button" class="btn btn-sm btn-link" data-us-aktion="zr-zu">Schließen</button></div>';
  }
  const fehlen = zr.fehlend ? `<div class="us-leise">Für ${zr.fehlend} ${zr.fehlend === 1 ? "Sensor fehlen" : "Sensoren fehlen"} Daten.</div>` : "";
  return `<div class="us-zr-spieler">${usSpielKnopfHtml(Boolean(zr.timer))}<div class="us-zr-uhr"><div class="us-zr-zeit" id="us-${uid}-zr-zeit"></div><div class="us-leise" id="us-${uid}-zr-datum"></div></div>`
    + `<input type="range" class="form-range us-zr-regler" id="us-${uid}-zr-regler" min="0" max="24" step="1" value="${zr.index}" aria-label="Stunde wählen">`
    + '<button type="button" class="btn-close" data-us-aktion="zr-zu" aria-label="Zeitraffer schließen"></button></div>' + fehlen;
}

function usZeichneZeitraffer(state) {
  const el = document.getElementById(`us-${state.uid}-zeitraffer`);
  if (!el) return;
  el.innerHTML = usZeitrafferLeisteHtml(state);
  el.classList.toggle("is-offen", Boolean(state.zeitraffer && state.zeitraffer.offen));
  usZeigeBild(state);
}

function usHalteZeitraffer(state) {
  const zr = state.zeitraffer;
  if (zr && zr.timer) {
    clearInterval(zr.timer);
    zr.timer = null;
  }
}

function usSpieleZeitraffer(state) {
  const zr = state.zeitraffer;
  if (!zr || !zr.bilder) return;
  if (zr.timer) {
    usHalteZeitraffer(state);
  } else {
    if (zr.index >= 24) zr.index = 0;
    zr.timer = setInterval(() => {
      if (!usIstAktiv(state)) return;
      if (zr.index >= 24) {
        usHalteZeitraffer(state);
        usZeichneZeitraffer(state);
        return;
      }
      zr.index += 1;
      usZeigeBild(state);
    }, 1000);
  }
  usZeichneZeitraffer(state);
}

async function usStarteZeitraffer(state) {
  const jetzt = new Date();
  if (usZeitrafferAktuell(state, jetzt) && state.zeitraffer.bilder) {
    Object.assign(state.zeitraffer, { offen: true, index: 0, fehler: "" });
    usZeichneZeitraffer(state);
    usSpieleZeitraffer(state);
    return;
  }
  const ac = new AbortController();
  state.ac.signal.addEventListener("abort", () => ac.abort(), { once: true });
  state.zeitraffer = { offen: true, laedt: true, fertig: 0, gesamt: usBewertbare(state.daten).length, ac, index: 0, timer: null };
  const zr = state.zeitraffer;
  usZeichneZeitraffer(state);
  let reihen;
  try {
    reihen = await usLadeZeitraffer(state.daten, state.configdata, {
      signal: ac.signal,
      onFortschritt: (fertig, gesamt) => {
        zr.fertig = fertig;
        zr.gesamt = gesamt;
        if (state.zeitraffer === zr && usIstAktiv(state)) usZeichneZeitraffer(state);
      },
    });
  } catch (fehler) {
    if (state.zeitraffer !== zr || !usIstAktiv(state)) return;
    if (fehler.name === "AbortError") {
      state.zeitraffer = null;
    } else {
      Object.assign(zr, { laedt: false, fehler: "Die Verläufe konnten nicht geladen werden." });
    }
    usZeichneZeitraffer(state);
    return;
  }
  if (state.zeitraffer !== zr || !usIstAktiv(state)) return;
  zr.laedt = false;
  if (!reihen.size) {
    zr.fehler = "Die Verläufe konnten nicht geladen werden.";
    usZeichneZeitraffer(state);
    return;
  }
  Object.assign(zr, {
    geladenAm: jetzt, reihen, fehlend: zr.gesamt - reihen.size,
    bilder: usZeitrafferBilder(reihen, usZeitrafferKey(state.daten), jetzt),
  });
  usZeichneZeitraffer(state);
  usSpieleZeitraffer(state);
}

function usSchliesseZeitraffer(state) {
  const zr = state.zeitraffer;
  if (!zr) return;
  usHalteZeitraffer(state);
  if (zr.laedt) zr.ac.abort();
  zr.offen = false;
  if (!zr.bilder) state.zeitraffer = null;
  usZeichneZeitraffer(state);
  usZeichne(state);
}

// ===========================================================================
// Ansicht: Zustand, Lebenszyklus, Karte, Liste, Licht aus, QR
// ===========================================================================

const usInstanzen = new Map();

function usIstAktiv(state) {
  return state.aktiv && state.root.isConnected && usInstanzen.get(state.root) === state;
}

function usEntferneModal(modal) {
  const instanz = window.bootstrap && window.bootstrap.Modal ? window.bootstrap.Modal.getInstance(modal) : null;
  if (instanz) {
    instanz.hide();
    instanz.dispose();
  }
  modal.remove();
  if (!document.querySelector(".modal.show")) {
    document.body.classList.remove("modal-open");
    document.body.style.removeProperty("overflow");
    document.body.style.removeProperty("padding-right");
  }
  document.querySelectorAll(".modal-backdrop").forEach((el) => el.remove());
}

function usAufraeumen(state) {
  state.aktiv = false;
  state.ac.abort();
  clearInterval(state.timer);
  usHalteZeitraffer(state);
  if (state.chart) state.chart.destroy();
  if (state.map) state.map.remove();
  state.chart = null;
  state.map = null;
  state.marker.clear();
  if (usInstanzen.get(state.root) === state) usInstanzen.delete(state.root);
}

function onPageLeave(page) {
  usInstanzen.forEach((state) => usAufraeumen(state));
  const qr = document.getElementById("us-qr-modal");
  if (qr) usEntferneModal(qr);
  document.body.classList.remove("us-vollbild", "us-dunkel");
}

function usLeseDunkel() {
  try {
    return window.localStorage.getItem("us-dunkel") === "1";
  } catch (_e) {
    return false;
  }
}

function usSchalteDunkel(state, knopf) {
  state.dunkel = !state.dunkel;
  document.body.classList.toggle("us-dunkel", state.dunkel);
  knopf.setAttribute("aria-pressed", String(state.dunkel));
  knopf.title = state.dunkel ? "Licht an" : "Licht aus";
  try {
    window.localStorage.setItem("us-dunkel", state.dunkel ? "1" : "0");
  } catch (_e) {}
}

function usLadeElement(id, erzeuge, fertig) {
  if (fertig && fertig()) return Promise.resolve();
  const vorhanden = document.getElementById(id);
  if (vorhanden && vorhanden.dataset.usStatus === "geladen") return Promise.resolve();
  if (vorhanden && vorhanden.dataset.usStatus !== "fehler") {
    return new Promise((ok, nein) => {
      vorhanden.addEventListener("load", () => ok(), { once: true });
      vorhanden.addEventListener("error", () => nein(new Error(`Datei konnte nicht geladen werden: ${id}`)), { once: true });
    });
  }
  if (vorhanden) vorhanden.remove();
  return new Promise((ok, nein) => {
    const el = erzeuge();
    el.id = id;
    el.addEventListener("load", () => { el.dataset.usStatus = "geladen"; ok(); }, { once: true });
    el.addEventListener("error", () => { el.dataset.usStatus = "fehler"; nein(new Error(`Datei konnte nicht geladen werden: ${id}`)); }, { once: true });
    document.head.appendChild(el);
  });
}

function usLadeSkript(id, src, fertig) {
  return usLadeElement(id, () => Object.assign(document.createElement("script"), { src }), fertig);
}

function usLadeStil(id, href) {
  return usLadeElement(id, () => Object.assign(document.createElement("link"), { rel: "stylesheet", href }));
}

function usLadeLeaflet() {
  return Promise.all([
    usLadeStil("us-leaflet-css", "vendor/leaflet/leaflet.css"),
    usLadeSkript("us-leaflet-js", "vendor/leaflet/leaflet.js", () => typeof window.L !== "undefined"),
  ]);
}

// Das Menü der Vorlage liegt im ausgeblendeten Kopf; es muss direkt unter <body> hängen.
function usMenueNachBody() {
  const menue = document.getElementById("offcanvasNavbar");
  if (menue && menue.parentElement !== document.body) document.body.appendChild(menue);
}

async function usOeffneQr() {
  let modal = document.getElementById("us-qr-modal");
  if (!modal) {
    modal = document.createElement("div");
    modal.className = "modal us-qr-modal";
    modal.id = "us-qr-modal";
    modal.tabIndex = -1;
    modal.setAttribute("aria-labelledby", "us-qr-titel");
    modal.innerHTML = '<div class="modal-dialog modal-dialog-centered modal-sm"><div class="modal-content text-center">'
      + '<div class="modal-header border-0 pb-0"><h2 class="h5 modal-title w-100" id="us-qr-titel">Auf dem Handy öffnen</h2>'
      + '<button type="button" class="btn-close" data-bs-dismiss="modal" aria-label="Schließen"></button></div>'
      + '<div class="modal-body pt-2" id="us-qr-inhalt"></div></div></div>';
    document.body.appendChild(modal);
  }
  try {
    await usLadeSkript("us-qrcode-js", "vendor/qrcode/qrcode.min.js", () => typeof window.qrcode === "function");
  } catch (_e) {}
  if (!modal.isConnected) return;
  const url = window.location.href.split("#")[0] + "#startseite";
  let svg = "";
  if (typeof window.qrcode === "function") {
    try {
      const qr = window.qrcode(0, "M");
      qr.addData(url);
      qr.make();
      svg = qr.createSvgTag({ scalable: true });
    } catch (_e) {}
  }
  modal.querySelector("#us-qr-inhalt").innerHTML = '<p class="small text-secondary">Mit der Handykamera scannen, um diese Karte unterwegs zu öffnen.</p>'
    + `<div class="us-qr-bild">${svg || '<p class="text-danger small">Der QR-Code konnte nicht erzeugt werden.</p>'}</div>`
    + `<p class="small text-muted text-break mb-0">${escapeHtml(url)}</p>`;
  if (window.bootstrap && window.bootstrap.Modal) window.bootstrap.Modal.getOrCreateInstance(modal).show();
}

function usAktiveMessgroesse(state) {
  const m = state.daten.messgroessen;
  return m.find((x) => x.key === state.key) || m[0] || null;
}

function usMeldung(state, text) {
  const el = document.getElementById(`us-${state.uid}-meldung`);
  if (el) el.textContent = text;
}

function usKartenPadding(state) {
  const blatt = document.getElementById(`us-${state.uid}-blatt`);
  const detail = document.getElementById(`us-${state.uid}-detail`);
  const detailOffen = detail && !detail.hidden;
  if (window.matchMedia("(max-width: 767.98px)").matches) {
    const unten = Math.max(blatt ? blatt.offsetHeight : 0, detailOffen ? detail.offsetHeight : 0);
    return { paddingTopLeft: [24, 72], paddingBottomRight: [24, unten + 24] };
  }
  return { paddingTopLeft: [(blatt ? blatt.offsetWidth + 16 : 0) + 32, 80], paddingBottomRight: [(detailOffen ? detail.offsetWidth + 16 : 0) + 56, 32] };
}

function usFliegeZu(state, sensor) {
  const map = state.map;
  const { paddingTopLeft: [l, t], paddingBottomRight: [r, b] } = usKartenPadding(state);
  const zoom = Math.max(map.getZoom(), 15);
  const punkt = map.project([sensor.lat, sensor.lon], zoom).subtract(window.L.point((l - r) / 2, (t - b) / 2));
  map.flyTo(map.unproject(punkt, zoom), zoom, { duration: 0.6 });
}

function usAktualisiereMarker(state) {
  if (!state.map) return;
  const m = usAktiveMessgroesse(state);
  if (!m) return;
  const werte = usStadtwerte(usBewertbare(state.daten), m.key);
  for (const sensor of state.daten.sensoren) {
    const marker = state.marker.get(sensor.id);
    if (!marker) continue;
    const gewaehlt = state.auswahl.includes(sensor.id);
    const farbe = usMarkerFarbe(m, sensor.werte[m.key], werte, sensor.abstandMin ?? state.daten.abstandMin);
    marker.setIcon(window.L.divIcon({
      className: "us-divicon",
      html: `<div class="us-pin${gewaehlt ? " us-pin--gewaehlt" : ""}">${usMarkerHtml(sensor, m, farbe)}</div>`,
      iconSize: [0, 0],
    }));
    marker.setZIndexOffset(gewaehlt ? 1000 : sensor.still ? -100 : 0);
  }
}

function usBaueKarte(state) {
  const L = window.L;
  const map = L.map(document.getElementById(`us-${state.uid}-karte`), { zoomControl: false });
  L.control.zoom({ position: "bottomright" }).addTo(map);
  L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
    maxZoom: 19,
    attribution: '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a>',
  }).addTo(map);
  state.map = map;
  for (const sensor of state.daten.sensoren) {
    if (sensor.lat == null) continue;
    const marker = L.marker([sensor.lat, sensor.lon], { icon: L.divIcon({ className: "us-divicon", iconSize: [0, 0] }), title: sensor.anzeigename });
    marker.on("click", () => usWaehleSensor(state, sensor.id));
    marker.addTo(map);
    state.marker.set(sensor.id, marker);
  }
  usAktualisiereMarker(state);
  const punkte = [...state.marker.values()].map((mk) => mk.getLatLng());
  if (punkte.length) map.fitBounds(L.latLngBounds(punkte), { ...usKartenPadding(state), maxZoom: 15 });
  else map.setView([51.16, 10.45], 6);
}

// Selektor aus allen data-us-Attributen, damit der Tastaturfokus das Neuzeichnen übersteht.
function usFokusSelektor(el) {
  const teile = [...((el && el.attributes) || [])].filter((a) => a.name.startsWith("data-us-"))
    .map((a) => `[${a.name}=${JSON.stringify(a.value)}]`);
  return teile.length ? teile.join("") : null;
}

function usMerkeFokus(behaelter) {
  const aktiv = document.activeElement;
  const box = behaelter.find((b) => b && aktiv && b.contains(aktiv));
  return box ? { box, selektor: usFokusSelektor(aktiv) } : null;
}

// Nur wenn der Fokus beim Neuzeichnen verloren ging, nicht wenn er inzwischen woanders ist.
function usStelleFokusHer(merk) {
  const aktiv = document.activeElement;
  if (!merk || !merk.selektor || (aktiv && aktiv !== document.body)) return;
  const el = merk.box.querySelector(merk.selektor);
  if (el) el.focus({ preventScroll: true });
}

function usZeichne(state) {
  const { uid, daten } = state;
  const m = usAktiveMessgroesse(state);
  if (m) usMarkiere(daten.sensoren, m, daten.abstandMin, new Date());
  const panel = document.getElementById(`us-${uid}-panel`);
  const flaeche = document.getElementById(`us-${uid}-flaeche`);
  const fokus = usMerkeFokus([panel, flaeche]);
  if (panel) {
    const offen = [...panel.querySelectorAll("details")].map((d) => d.open);
    panel.innerHTML = usPanelHtml(daten, state.key, uid, state.richtung, usInfoHtml(state.configdata));
    panel.querySelectorAll("details").forEach((d, i) => { if (offen[i]) d.open = true; });
  }
  const legende = m ? usLegendeHtml(m, usStadtwerte(usBewertbare(daten), m.key), daten.abstandMin) : "";
  const legendeEl = document.getElementById(`us-${uid}-legende`);
  if (legendeEl) legendeEl.innerHTML = legende;
  if (flaeche && m) {
    flaeche.innerHTML = `<div class="us-flaeche-innen"><div class="us-flaeche-kopf"><h2 class="us-flaeche-titel">Alle Sensoren</h2>`
      + `<div class="us-legende us-legende--inline">${legende}</div></div>${usListeHtml(daten.sensoren, m, uid)}</div>`;
  }
  usAktualisiereMarker(state);
  usZeigeBild(state);
  document.querySelectorAll(`#us-${uid} [data-us-sensor]`).forEach((el) => {
    const gewaehlt = state.auswahl.includes(el.dataset.usSensor);
    el.classList.toggle("is-gewaehlt", gewaehlt);
  });
  usStelleFokusHer(fokus);
}

async function usWaehleSensor(state, id) {
  const sensor = state.daten.sensoren.find((s) => s.id === id);
  if (!sensor) return;
  if (!sensor.geladen) {
    try {
      await usLadeSensorWert(state.daten, sensor, state.configdata, { signal: state.ac.signal });
    } catch (fehler) {
      if (fehler.name === "AbortError" || !usIstAktiv(state)) return;
      usMeldung(state, `Der Wert von ${sensor.anzeigename} konnte nicht geladen werden.`);
      return;
    }
    if (!usIstAktiv(state)) return;
  }
  const vergleichen = state.vergleich && state.auswahl.length > 0;
  if (vergleichen) {
    if (state.auswahl.includes(id) || state.auswahl.length >= US_VERGLEICHSFARBEN.length) return;
    state.auswahl = [...state.auswahl, id];
  } else {
    state.auswahl = [id];
  }
  usZeichne(state);
  usZeigeDetail(state);
  if (!vergleichen && state.map && sensor.lat != null) usFliegeZu(state, sensor);
}

function usSchalteBlatt(state) {
  const blatt = document.getElementById(`us-${state.uid}-blatt`);
  if (!blatt) return;
  const folge = { zu: "halb", halb: "ganz", ganz: "zu" };
  blatt.dataset.hoehe = folge[blatt.dataset.hoehe] || "halb";
}

async function usAktualisiereAnsicht(state) {
  if (!usIstAktiv(state) || document.visibilityState !== "visible") return;
  try {
    const neu = await usAktualisiere(state.daten, state.configdata, { signal: state.ac.signal });
    if (!usIstAktiv(state)) return;
    state.daten = neu;
    state.reihen.clear();
    usMeldung(state, "");
    usZeichne(state);
    if (state.auswahl.length) usZeigeDetail(state);
  } catch (fehler) {
    if (fehler.name === "AbortError" || !usIstAktiv(state)) return;
    const stand = state.daten.stand ? `vom Stand ${usFormatUhrzeit(state.daten.stand)}` : "vom letzten Abruf";
    usMeldung(state, `Aktualisierung fehlgeschlagen – angezeigt werden die Werte ${stand}.`);
  }
}

function usBindeEreignisse(state) {
  const wurzel = document.getElementById(`us-${state.uid}`);
  wurzel.addEventListener("input", (ev) => {
    const zr = state.zeitraffer;
    if (!ev.target.classList.contains("us-zr-regler") || !zr || !zr.bilder) return;
    usHalteZeitraffer(state);
    zr.index = Number(ev.target.value);
    usZeigeBild(state);
    const knopf = wurzel.querySelector(".us-zr-spielen");
    if (knopf) knopf.outerHTML = usSpielKnopfHtml(false);
  });
  wurzel.addEventListener("click", (ev) => {
    const ziel = ev.target.closest("[data-us-aktion],[data-us-key],[data-us-richtung],[data-us-sensor],[data-us-fenster],[data-us-detailkey],[data-us-entfernen]");
    if (!ziel || !wurzel.contains(ziel)) return;
    const d = ziel.dataset;
    if (d.usAktion === "dunkel") usSchalteDunkel(state, ziel);
    else if (d.usAktion === "qr") usOeffneQr();
    else if (d.usAktion === "blatt") usSchalteBlatt(state);
    else if (d.usAktion === "zr-start") usStarteZeitraffer(state);
    else if (d.usAktion === "zr-spielen") usSpieleZeitraffer(state);
    else if (d.usAktion === "zr-abbrechen" || d.usAktion === "zr-zu") usSchliesseZeitraffer(state);
    else if (d.usAktion === "detail-zu") {
      state.auswahl = [];
      state.vergleich = false;
      usZeichne(state);
      usZeigeDetail(state);
    } else if (d.usAktion === "vergleich") {
      state.vergleich = !state.vergleich;
      if (!state.vergleich) state.auswahl = state.auswahl.slice(0, 1);
      usZeichne(state);
      usZeigeDetail(state);
    } else if (d.usFenster) {
      state.fenster = Number(d.usFenster);
      usZeigeDetail(state);
    } else if (d.usDetailkey) {
      state.detailKey = d.usDetailkey;
      usZeigeDetail(state);
    } else if (d.usEntfernen) {
      state.auswahl = state.auswahl.filter((x) => x !== d.usEntfernen);
      usZeichne(state);
      usZeigeDetail(state);
    } else if (d.usKey) {
      state.key = d.usKey;
      state.detailKey = null;
      usZeichne(state);
      if (state.auswahl.length) usZeigeDetail(state);
    } else if (d.usRichtung) {
      state.richtung = d.usRichtung;
      usZeichne(state);
    } else if (d.usSensor) usWaehleSensor(state, d.usSensor);
  });
}

async function usBaueAnsicht(state) {
  const { uid, daten, configdata } = state;
  const titel = String(configdata.titel || "Umweltsensoren");
  const seitentitel = String(configdata.seitentitel || "");
  const karte = daten.modus === "karte";
  document.body.classList.add("us-vollbild");
  document.body.classList.toggle("us-dunkel", state.dunkel);
  usMenueNachBody();
  state.root.innerHTML = `<div class="us-app" id="us-${uid}">`
    + (karte
      ? `<div class="us-karte" id="us-${uid}-karte" role="region" aria-label="Karte der Sensoren"></div>`
      : `<div class="us-flaeche" id="us-${uid}-flaeche"></div>`)
    + `<div class="us-titelkarte"><h1 class="us-titel">${escapeHtml(titel)}</h1>`
    + `${seitentitel && seitentitel !== titel ? `<div class="us-untertitel">${escapeHtml(seitentitel)}</div>` : ""}</div>`
    + '<div class="us-knoepfe">'
    + `<button type="button" class="us-rund" data-us-aktion="dunkel" aria-pressed="${state.dunkel}" title="${state.dunkel ? "Licht an" : "Licht aus"}" aria-label="Licht aus">${US_ICONS.mond}</button>`
    + `<button type="button" class="us-rund" data-us-aktion="qr" title="Aufs Handy" aria-label="Aufs Handy">${US_ICONS.handy}</button>`
    + `<button type="button" class="us-rund" data-bs-toggle="offcanvas" data-bs-target="#offcanvasNavbar" aria-controls="offcanvasNavbar" title="Menü" aria-label="Menü">${US_ICONS.menue}</button>`
    + "</div>"
    + `<section class="us-blatt" id="us-${uid}-blatt" data-hoehe="halb" aria-label="Übersicht">`
    + '<button type="button" class="us-griff" data-us-aktion="blatt" aria-label="Übersicht größer oder kleiner"><span></span></button>'
    + `<div class="us-meldung" id="us-${uid}-meldung" role="status"></div>`
    + `<div class="us-blatt-inhalt" id="us-${uid}-panel"></div></section>`
    + (karte ? `<div class="us-zeitraffer" id="us-${uid}-zeitraffer"></div><div class="us-legende" id="us-${uid}-legende"></div>` : "")
    + `<section class="us-detail" id="us-${uid}-detail" aria-label="Sensor-Details" hidden></section>`
    + "</div>";
  usBindeEreignisse(state);
  usZeichne(state);
  if (karte) {
    try {
      await usLadeLeaflet();
    } catch (fehler) {
      if (!usIstAktiv(state)) return;
      const el = document.getElementById(`us-${uid}-karte`);
      if (el) el.innerHTML = '<div class="alert alert-warning m-3">Die Karte konnte nicht geladen werden.</div>';
      return;
    }
    if (!usIstAktiv(state)) return;
    usBaueKarte(state);
    usZeichneZeitraffer(state);
  }
  state.timer = setInterval(() => usAktualisiereAnsicht(state), 10 * 60 * 1000);
}

async function app(configdata = {}, enclosingHtmlDivElement) {
  if (!enclosingHtmlDivElement) {
    throw new Error("Der Inhaltsbereich der App wurde nicht gefunden.");
  }
  const root = enclosingHtmlDivElement;
  const paketUrl = getOdasApiUrl(configdata, "datensatz");
  if (isKeineDatenquelleKonfiguriert(paketUrl)) {
    root.innerHTML = '<div class="alert alert-info" role="status">Es ist keine Datenquelle konfiguriert.</div>';
    return;
  }
  const alt = usInstanzen.get(root);
  if (alt) usAufraeumen(alt);
  const state = {
    uid: Math.random().toString(36).slice(2, 8), root, configdata, aktiv: true, ac: new AbortController(),
    daten: null, key: "", richtung: "hoch", auswahl: [], fenster: 24, vergleich: false, detailKey: null, reihen: new Map(), detailLauf: 0,
    map: null, marker: new Map(), chart: null, timer: null, zeitraffer: null, dunkel: usLeseDunkel(),
  };
  usInstanzen.set(root, state);
  root.innerHTML = '<div class="us-lade-hinweis" role="status"><span class="spinner-border spinner-border-sm me-2" aria-hidden="true"></span>Sensoren werden geladen …</div>';
  let daten;
  try {
    daten = await usLadeUebersicht(paketUrl, configdata, { signal: state.ac.signal });
  } catch (fehler) {
    if (fehler.name === "AbortError" || !usIstAktiv(state)) return;
    usAufraeumen(state);
    renderOdasFehler(root, fehler, { url: paketUrl, erwarteterTyp: "ckan-ps" });
    return;
  }
  if (!usIstAktiv(state)) return;
  if (!daten.sensoren.length) {
    usAufraeumen(state);
    root.innerHTML = '<div class="alert alert-info" role="status">Der Datensatz enthält keine Sensortabellen.</div>';
    return;
  }
  state.daten = daten;
  state.key = daten.startKey;
  await usBaueAnsicht(state);
}

function isOdasProxyEnabled(configdata = {}) {
  return String(configdata.proxyAktiv || "").trim().toLowerCase() === "ja";
}

// Hinweis: seit der Proxy-Origin-Pruefung (ODAS-Plattform 2026-08-25) bekommt
// /odp-data die volle Ziel-URL statt nur Pfad+Query (siehe getOdasProxyEndpoint).
// extractPathFromUrl() bleibt als oeffentlicher Helfer erhalten (Testvertraege),
// wird intern aber nicht mehr aufgerufen.
function extractPathFromUrl(url) {
  try {
    const parsedUrl = new URL(url);
    return parsedUrl.pathname + parsedUrl.search;
  } catch (_error) {
    return String(url || "");
  }
}

function getOdasAppBasePath(pathname) {
  let appPath =
    pathname === undefined
      ? typeof window !== "undefined"
        ? window.location.pathname
        : "/"
      : String(pathname || "/");

  if (!appPath.endsWith("/")) {
    const lastSlashIndex = appPath.lastIndexOf("/");
    const lastSegment = appPath.substring(lastSlashIndex + 1);
    if (lastSegment.includes(".")) {
      appPath = appPath.substring(0, lastSlashIndex + 1);
    }
  }

  return appPath.replace(/\/+$/, "");
}

function getOdasProxyEndpoint(targetUrl, pathname) {
  const appPath = getOdasAppBasePath(pathname);
  return `${appPath}/odp-data?path=${encodeURIComponent(targetUrl)}`;
}

function isKeineDatenquelleKonfiguriert(targetUrl) {
  const quelle = String(targetUrl || "").trim();
  return !quelle || /^\{\{.*\}\}$/.test(quelle) || /^<.*>$/.test(quelle);
}

// Optionales { signal } (AbortController) reicht einen Abbruch bis zum fetch() durch,
// z. B. aus onPageLeave(); ein AbortError bleibt erkennbar.
async function fetchViaOdasProxy(targetUrl, { signal } = {}) {
  if (isKeineDatenquelleKonfiguriert(targetUrl)) {
    throw new Error("Keine Datenquelle konfiguriert.");
  }

  const response = await fetch(getOdasProxyEndpoint(targetUrl), {
    method: "POST",
    signal,
  });

  if (!response.ok) {
    let body = "";
    try {
      body = await response.text();
    } catch (_e) {}
    const originHint = /origin not allowed/i.test(body) ? " – URL origin not allowed" : "";
    throw new Error(`ODAS-Proxy-Fehler: HTTP ${response.status}${originHint}`);
  }

  const proxyData = await response.json();
  if (!proxyData || typeof proxyData.content !== "string") {
    throw new Error("ODAS-Proxy-Antwort enthält keinen content-String.");
  }

  return proxyData.content;
}

async function fetchOdasResource(targetUrl, configdata = {}, { signal } = {}) {
  if (isKeineDatenquelleKonfiguriert(targetUrl)) {
    throw new Error("Keine Datenquelle konfiguriert.");
  }

  if (isOdasProxyEnabled(configdata)) {
    return fetchViaOdasProxy(targetUrl, { signal });
  }

  try {
    const response = await fetch(targetUrl, { signal });
    if (!response.ok) {
      throw new Error(`HTTP ${response.status}`);
    }
    return await response.text();
  } catch (error) {
    if (error && error.name === "AbortError") throw error;
    throw new Error(
      `Direkter Datenabruf fehlgeschlagen (${error.message}). Bitte prüfen Sie die Daten-URL und die CORS-Freigabe der Datenquelle.`,
    );
  }
}

/**
 * Löst eine benannte Datenressource aus configdata.apiurls auf.
 * Neue apiurls-Form (typ: "array"); das frühere skalare apiurl wird nicht mehr gelesen.
 * @param {Object} configdata
 * @param {string} name - der name-Schlüssel des gewünschten Eintrags
 * @returns {string} getrimmte URL, oder "" für den Zustand "keine Quelle konfiguriert"
 */
function getOdasApiUrl(configdata, name) {
  const liste = Array.isArray(configdata && configdata.apiurls)
    ? configdata.apiurls
    : [];
  const treffer = liste.find((eintrag) => eintrag && eintrag.name === name);
  return String((treffer && treffer.url) || "").trim();
}

async function fetchOdasJson(targetUrl, configdata = {}, options = {}) {
  const rawContent = await fetchOdasResource(targetUrl, configdata, options);
  try {
    return JSON.parse(rawContent);
  } catch (_error) {
    throw new Error(
      `Die konfigurierte Daten-URL liefert kein JSON, sondern ${describeNonJsonPayload(rawContent)}. ` +
        "Bitte in der Instanzkonfiguration den API-Endpunkt der Datenquelle eintragen, " +
        "nicht den Datensatz- oder Download-Link.",
    );
  }
}

function describeNonJsonPayload(rawContent) {
  const text = String(rawContent == null ? "" : rawContent).trim();
  if (!text) return "eine leere Antwort";
  if (text.startsWith("<")) return "eine HTML-Seite";
  const firstLine = text.split(/\r?\n/, 1)[0];
  if (/[,;]/.test(firstLine)) return "eine CSV- oder Textdatei";
  return "unlesbaren Inhalt";
}

const TYP_BEZEICHNUNG = {
  "ckan-dkan-ds": "Tabellen-API mit Daten-ID",
  "ckan-ps": "Datensatz-API",
  "ckan-dl": "Datei-Download",
  "ods21": "Open-Data-Suche (API v2.1)",
  "wfs": "Kartendienst (WFS)",
  "sparql": "Wissensdatenbank (SPARQL)",
  "csv-zip": "Statische Datei"
};

function validateUrlTypErwartung(url, erwarteterTyp) {
  const u = String(url || "");
  if (!erwarteterTyp || isKeineDatenquelleKonfiguriert(u)) return null;
  const checks = {
    "ckan-dkan-ds": /\/api\/3\/action\/datastore_search\?resource_id=/i,
    "ckan-ps": /\/api\/3\/action\/package_show\?id=/i,
    "ckan-dl": /\/dataset\/.*\/resource\/.*\/download\//i,
    "ods21": /\/api\/explore\/v2\.1\//i,
    "wfs": /service=WFS/i,
    "sparql": /\/api\/ts\/v1\/kg\/sparql/i,
    "csv-zip": /\.(csv|json|zip)(\?|$)/i
  };
  const re = checks[erwarteterTyp];
  if (!re) return null;
  if (!re.test(u)) {
    const soll = TYP_BEZEICHNUNG[erwarteterTyp] || erwarteterTyp;
    return `Typ passt nicht: erwartet „${soll}", erhalten „${u.slice(0, 60)}…". Prüfen Sie den Hilfe-Tooltip bei „URLs zu Datenressourcen".`;
  }
  return null;
}

function classifyOdasFehler(error, kontext = {}) {
  const msg = String((error && error.message) || error || "");
  const url = String(kontext.url || "");
  const label = String(kontext.label || "Datenressource");
  const typLabel = String(kontext.typLabel || TYP_BEZEICHNUNG[kontext.erwarteterTyp] || "Datenquelle");
  if (/Keine Datenquelle konfiguriert/i.test(msg) || isKeineDatenquelleKonfiguriert(url)) {
    return {
      kind: "KEINE_QUELLE",
      titel: "Es ist keine Datenquelle konfiguriert.",
      hinweis: `Prüfen Sie unter „URLs zu Datenressourcen → ${label}", ob eine gültige ${typLabel}-URL eingetragen ist (Hilfe-Tooltip beachten).`,
      detail: msg,
      alertClass: "alert-info"
    };
  }
  if (/Typ passt nicht: erwartet/i.test(msg)) {
    return {
      kind: "TYP_MISMATCH",
      titel: msg,
      hinweis: `Diese App erwartet ${typLabel}. Korrigieren Sie die URL gemäß Hilfe-Tooltip (Beispiel dort).`,
      detail: msg,
      alertClass: "alert-danger"
    };
  }
  if (/URL origin not allowed/i.test(msg)) {
    return {
      kind: "PROXY_ORIGIN",
      titel: "ODAS-Proxy blockiert: Ziel-Origin nicht freigegeben.",
      hinweis: "Tragen Sie die Ziel-Origin als eigenen Eintrag unter „URLs zu Datenressourcen“ ein oder prüfen Sie proxyAktiv.",
      detail: msg,
      alertClass: "alert-danger"
    };
  }
  if (/ODAS-Proxy-Fehler/i.test(msg) || /kein content-String/i.test(msg)) {
    return {
      kind: "PROXY_HTTP",
      titel: msg,
      hinweis: "Prüfen Sie proxyAktiv und Erreichbarkeit im ODAS-Live-System (lokal 404 ist normal).",
      detail: msg,
      alertClass: "alert-danger"
    };
  }
  // Nur der Proxy-Helfer (Apps mit proxyAktiv) meldet "Direkter Datenabruf fehlgeschlagen".
  if (/Direkter Datenabruf fehlgeschlagen/i.test(msg)) {
    const corsHint = /Failed to fetch/i.test(msg) ? " – vermutlich CORS blockiert → im ODAS-Live proxyAktiv=ja." : "";
    return {
      kind: "DIREKT_CORS_HTTP",
      titel: msg,
      hinweis: `Prüfen Sie URL und CORS der Quelle${corsHint}`,
      detail: msg,
      alertClass: "alert-danger"
    };
  }
  if (/Failed to fetch/i.test(msg)) {
    return {
      kind: "NETZWERK",
      titel: msg,
      hinweis: "Die Quelle war nicht erreichbar. Prüfen Sie Internetverbindung und Erreichbarkeit der Quelle.",
      detail: msg,
      alertClass: "alert-danger"
    };
  }
  if (/liefert kein JSON/i.test(msg) || /HTML-Seite|CSV-|leere Antwort|unlesbaren/i.test(msg)) {
    return {
      kind: "PAYLOAD_TYP",
      titel: msg,
      hinweis: "Tragen Sie den passenden Endpunkt ein – nicht die Datensatzseite (/dataset/…) – Hilfe-Tooltip beachten.",
      detail: msg,
      alertClass: "alert-danger"
    };
  }
  if (/CKAN.*Fehler|success:false/i.test(msg)) {
    return {
      kind: "CKAN_API",
      titel: msg,
      hinweis: "Prüfen Sie Daten-ID / Datensatz-ID (existiert die Tabelle/Datei noch auf dem Portal?).",
      detail: msg,
      alertClass: "alert-danger"
    };
  }
  if (/\b404\b/.test(msg)) {
    return {
      kind: "HTTP_404",
      titel: msg,
      hinweis: "Die angefragte Adresse wurde nicht gefunden (404). Prüfen Sie, ob URL und Datensatz noch existieren. Lokal ohne ODAS gibt es weder Proxy noch Relay – Abrufe darüber enden dort mit 404.",
      detail: msg,
      alertClass: "alert-danger"
    };
  }
  return {
    kind: "UNBEKANNT",
    titel: msg || "Unbekannter Fehler beim Laden.",
    hinweis: "Prüfen Sie Konfiguration und Erreichbarkeit der Quelle.",
    detail: msg,
    alertClass: "alert-danger"
  };
}

function renderOdasFehler(container, error, kontext = {}) {
  if (!container) return;
  const typWarn = validateUrlTypErwartung(kontext.url, kontext.erwarteterTyp);
  if (typWarn && !/Typ passt nicht/i.test(String(error && error.message))) {
    error = new Error(typWarn);
  }
  const info = classifyOdasFehler(error, kontext);
  const url = String(kontext.url || "");
  const urlZeile = url ? `<p class="mb-1 small text-muted">Konfigurierte URL: <code>${escapeHtml(url.length > 80 ? url.slice(0, 80) + "…" : url)}</code></p>` : "";
  const titel = kontext.leer ? "Keine Datensätze gefunden." : info.titel;
  const alertClass = kontext.leer ? "alert-info" : info.alertClass;
  container.innerHTML = `<div class="alert ${alertClass}" role="alert"><strong>${escapeHtml(titel)}</strong><p class="mb-1">${escapeHtml(info.hinweis)}</p>${urlZeile}<details class="small"><summary>Details</summary><code>${escapeHtml(info.detail || String(error))}</code></details></div>`;
}

function isLeerErgebnis(json) {
  if (!json) return true;
  if (Array.isArray(json) && json.length === 0) return true;
  if (Array.isArray(json.records) && json.records.length === 0) return true;
  if (Array.isArray(json.results) && json.results.length === 0) return true;
  if (json.result && Array.isArray(json.result.records) && json.result.records.length === 0) return true;
  return false;
}

function escapeHtml(value = "") {
  return String(value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");
}

/*
 * Diese Funktion kann Bibliotheken und benötigte Skripte laden.
 */
function addToHead() {}
