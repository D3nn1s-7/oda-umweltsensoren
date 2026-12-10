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
    uba: abstandMin <= 60 && neueste ? usUbaKlasse(key, neueste.werte[key]) : null,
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

async function app(configdata = {}, enclosingHtmlDivElement) {
  if (!enclosingHtmlDivElement) {
    throw new Error("Der Inhaltsbereich der App wurde nicht gefunden.");
  }
  const paketUrl = getOdasApiUrl(configdata, "datensatz");
  if (isKeineDatenquelleKonfiguriert(paketUrl)) {
    enclosingHtmlDivElement.innerHTML = '<div class="alert alert-info" role="status">Es ist keine Datenquelle konfiguriert.</div>';
    return;
  }
  enclosingHtmlDivElement.innerHTML = '<div class="alert alert-info" role="status">Es ist keine Datenquelle konfiguriert.</div>';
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
