// Mini-Portale mit den echten Spaltenformen der Ettlinger Sensordaten (opendata.readi.de)
// und ein Nachbau von /odp-data. Messreihen sind erzeugt; Namen, Felder, Zeitformate
// und Sonderfälle (Werte als Text, Zeitzone +00:00, stille Sensoren) folgen den echten Daten.
const fs = require("node:fs");
const path = require("node:path");

const JETZT = new Date("2026-12-10T10:05:00Z");
const BASIS = "https://opendata.readi.de/api/3/action/";
const URL_T = BASIS + "package_show?id=temperatursensoren";
const MIN = 60 * 1000;
const STUNDE = 60 * MIN;
const TAG = 24 * STUNDE;

function cfg(url) {
  return { apiurls: [{ name: "datensatz", url }], proxyAktiv: "ja" };
}

function echt(datei) {
  return JSON.parse(fs.readFileSync(path.join(__dirname, "echt", datei), "utf8"));
}

function uuid(praefix, nr) {
  return `${praefix}0000000-0000-4000-8000-${String(nr).padStart(12, "0")}`;
}

// "2026-12-10T09:59:00" (UTC ohne Zone, wie die echten Sensortabellen)
function isoOhneZone(ms) {
  return new Date(ms).toISOString().slice(0, 19);
}

// Zeitpunkte von alt nach neu, im Abstand schrittMin, letzter Wert bei ende.
function zeitreihe(ende, tage, schrittMin) {
  const zeiten = [];
  for (let t = ende - tage * TAG; t <= ende; t += schrittMin * MIN) zeiten.push(t);
  return zeiten;
}

function tagesgang(ms, mittel, amplitude) {
  const stunde = new Date(ms).getUTCHours() + new Date(ms).getUTCMinutes() / 60;
  return Math.round((mittel + amplitude * Math.sin((2 * Math.PI * (stunde - 14)) / 24)) * 10) / 10;
}

function tabelle(fields, zeilen) {
  return { fields: [{ id: "_id", type: "int" }, ...fields], records: zeilen.map((z, i) => ({ _id: i + 1, ...z })) };
}

// ---------------------------------------------------------------------------
// Temperatur: Standort-Tabelle + 8 Sensoren (0008 ohne Standort-Zeile)
// ---------------------------------------------------------------------------
function temperaturPortal(sensorListe) {
  const standortId = uuid("1", 0);
  const resources = [{ id: standortId, name: "Sensor Standorte", format: "CSV", datastore_active: true }];
  const tabellen = {};
  const standortZeilen = [];
  const ende = JETZT.getTime() - 6 * MIN;
  sensorListe.forEach((s, i) => {
    const id = uuid("1", i + 1);
    resources.push({ id, name: s.name, format: "DataStore", datastore_active: true });
    const letzte = s.letzte ? s.letzte.getTime() : ende;
    const zeilen = zeitreihe(letzte, s.tage ?? 31, 10).map((t) => ({
      timestamp: isoOhneZone(t), temperature: tagesgang(t, s.wert, s.amplitude ?? 1.5), humidity: 90,
    }));
    tabellen[id] = tabelle([{ id: "timestamp", type: "timestamp" }, { id: "temperature", type: "float8" }, { id: "humidity", type: "float8" }], zeilen);
    if (s.ohneStandort) return;
    standortZeilen.push({
      sensor_id: s.sensorId ?? s.name,
      latitude: s.lat ?? 48.93 + i * 0.003,
      longitude: s.lon ?? 8.39 + i * 0.004,
      messdaten_url: s.ohneLink ? "" : `<a href="https://opendata.readi.de/dataset/temperatursensoren/resource/${id}"target="_blank">Zum Sensor</a>`,
      aktuelle_temperatur: s.wert,
      letzte_aktualisierung: s.standortZeit ?? "2026-12-10T11:00:01",
    });
  });
  resources.push({ id: uuid("1", 999), name: "Datensatzbeschreibung", format: "PDF", datastore_active: false });
  tabellen[standortId] = tabelle([
    { id: "sensor_id", type: "text" }, { id: "latitude", type: "numeric" }, { id: "longitude", type: "numeric" },
    { id: "messdaten_url", type: "text" }, { id: "aktuelle_temperatur", type: "numeric" }, { id: "letzte_aktualisierung", type: "timestamp" },
  ], standortZeilen);
  return {
    paket: { id: uuid("1", 1000), name: "temperatursensoren", title: "Temperatursensoren",
      license_id: "http://dcat-ap.de/def/licenses/cc-by-sa/4.0", organization: { name: "stadt-ettlingen", title: "Stadt Ettlingen" }, resources },
    tabellen, standortId,
  };
}

const TEMPERATUR_SENSOREN = [
  { name: "swe-milesight-em300-0001", wert: 7.8 },
  { name: "swe-milesight-em300-0002", wert: 7.5 },
  { name: "swe-milesight-em300-0003", wert: 19.4, amplitude: 0.5, letzte: new Date("2026-11-04T12:20:01Z"),
    standortZeit: "2026-11-04T13:20:01", tage: 3 },
  { name: "swe-milesight-em300-0004", wert: 6.8, ohneLink: true },
  { name: "swe-milesight-em300-0005", wert: 7.9, sensorId: "em300-0005" },
  { name: "swe-milesight-em300-0006", wert: 7.4 },
  { name: "swe-milesight-em300-0037", wert: 21.1, amplitude: 0.5 },
  { name: "swe-milesight-em300-0008", wert: 7.6, ohneStandort: true },
];

function mitStandorten(n) {
  return temperaturPortal(Array.from({ length: n }, (_, i) => ({
    name: `swe-milesight-em300-${String(i + 1).padStart(4, "0")}`, wert: 7 + (i % 10) / 10, tage: 2,
  })));
}

// ---------------------------------------------------------------------------
// Feinstaub: 7 Sensoren ohne Standort-Tabelle, Werte als Text, Stundenwerte
// ---------------------------------------------------------------------------
function feinstaubPortal() {
  const felder = echt("seehof.json").fields.filter((f) => f.id !== "_id");
  const namen = ["Rathaus Ettlingen", "Stadtbahnhof Ettlingen", "Schillerstraße", "Pforzheimerstraße", "Seehof", "Stadtwerke Ettlingen", "Erbprinz Ettlingen"];
  const still = new Set(["Rathaus Ettlingen", "Stadtbahnhof Ettlingen", "Schillerstraße"]);
  const resources = [];
  const tabellen = {};
  const volleStunde = Math.floor(JETZT.getTime() / STUNDE) * STUNDE - STUNDE;
  namen.forEach((name, i) => {
    const id = uuid("2", i + 1);
    resources.push({ id, name, format: "CSV", datastore_active: true });
    if (i === 5) resources.push({ id: uuid("2", 900), name: "Aktuelle Daten der Umweltsensoren in Ettlingen", format: "HTML", datastore_active: false });
    const ende = still.has(name) ? volleStunde - 2 * TAG : volleStunde;
    const zeilen = zeitreihe(ende, 31, 60).map((t) => {
      const z = {};
      for (const f of felder) z[f.id] = null;
      Object.assign(z, {
        timestamp: name === "Seehof" ? isoOhneZone(t) + "+00:00" : isoOhneZone(t),
        pm1: String(2 + i / 2), pm2_5: String(4 + i), pm4: String(5 + i), pm10: String(7 + i), pm_total: String(8 + i),
        weather_p: "1002.2", weather_rh: "80.8", weather_t: String(tagesgang(t, 4, 2)),
        gas_no2: "88.2", gas_co: "-3.4", gas_o3: "16.5", gas_so2: "0.1", aggregation_interval: "hourly",
      });
      return z;
    });
    tabellen[id] = tabelle(felder, zeilen);
  });
  return {
    paket: { id: uuid("2", 1000), name: "feinstaubsensoren-ettlingen", title: "Feinstaubsensoren Ettlingen",
      license_id: "http://dcat-ap.de/def/licenses/cc-by/4.0", organization: { name: "stadt-ettlingen", title: "Stadt Ettlingen" }, resources },
    tabellen, standortId: null,
  };
}

// ---------------------------------------------------------------------------
// Wetter: 6 Stationen, unterschiedliche Spalten, Schlauchturm nur Wind
// ---------------------------------------------------------------------------
const WETTER_VOLL = ["abs_hum_avg", "abs_press_avg", "air_density", "dew_pt_avg", "mix_ratio_avg", "precip_abs_int", "precip_abs",
  "precip_diff", "precip_type", "rel_hum_avg", "rel_press_avg", "spec_enthalpy", "temp_avg", "wet_bulb_temp", "windchill_temp",
  "wnd_dir_compass_corr", "wnd_spd_avg", "wnd_spd_max", "timestamp"];

function wetterPortal() {
  const stationen = [
    { name: "Wetterstation Oberweier", spalten: WETTER_VOLL },
    { name: "Wetterstation Gatschina Park", spalten: WETTER_VOLL },
    { name: "Wetterstation Schluttenbach", spalten: WETTER_VOLL },
    { name: "Wetterstation Schöllbronn/Spessart", spalten: WETTER_VOLL },
    { name: "Wetterstation Spessart", spalten: WETTER_VOLL, letzte: new Date("2026-11-20T08:01:19Z") },
    { name: "Wetterstation Schlauchturm", spalten: ["timestamp", "wnd_dir_compass_corr", "wnd_spd_avg", "wnd_spd_max"] },
  ];
  const resources = [{ id: uuid("3", 900), name: "Wetterdaten live", format: "HTML", datastore_active: false }];
  const tabellen = {};
  stationen.forEach((s, i) => {
    const id = uuid("3", i + 1);
    resources.push({ id, name: s.name, format: i === 5 ? "DataStore" : "", datastore_active: true });
    const ende = s.letzte ? s.letzte.getTime() : JETZT.getTime() - 5 * MIN;
    const zeilen = zeitreihe(ende, 3, 10).map((t) => {
      const z = {};
      for (const sp of s.spalten) z[sp] = sp === "timestamp" ? isoOhneZone(t) : 1;
      if ("temp_avg" in z) z.temp_avg = tagesgang(t, 8, 2);
      if ("rel_hum_avg" in z) z.rel_hum_avg = 85;
      if ("rel_press_avg" in z) z.rel_press_avg = 1012;
      if ("precip_abs" in z) z.precip_abs = 4.41;
      z.wnd_spd_avg = 1.5 + i / 10;
      z.wnd_spd_max = 3;
      return z;
    });
    tabellen[id] = tabelle(s.spalten.map((sp) => ({ id: sp, type: sp === "timestamp" ? "timestamp" : "float8" })), zeilen);
  });
  return {
    paket: { id: uuid("3", 1000), name: "wetterstationen-ettlingen", title: "Wetterstationen Ettlingen",
      license_id: "http://dcat-ap.de/def/licenses/cc-by-nc/4.0", organization: { name: "stadt-ettlingen", title: "Stadt Ettlingen" }, resources },
    tabellen, standortId: null,
  };
}

// ---------------------------------------------------------------------------
// CKAN-Antworten und Nachbau von /odp-data
// ---------------------------------------------------------------------------
function sortiere(records, sort) {
  const kopie = records.slice();
  const m = String(sort || "").match(/^\s*"?([^"\s]+)"?\s*(asc|desc)?\s*$/i);
  if (!m) return kopie;
  const [, spalte, richtung] = m;
  kopie.sort((a, b) => (a[spalte] < b[spalte] ? -1 : a[spalte] > b[spalte] ? 1 : 0));
  if (String(richtung).toLowerCase() === "desc") kopie.reverse();
  return kopie;
}

// Liefert die CKAN-Antwort (Objekt) für eine Ziel-URL.
function ckanAntwort(portal, ziel, { leer = [] } = {}) {
  const url = new URL(ziel);
  const aktion = url.pathname.split("/").pop();
  const q = url.searchParams;
  if (aktion === "package_show") {
    const id = q.get("id");
    if (id !== portal.paket.name && id !== portal.paket.id) return { success: false, error: { message: "Not found" } };
    return { success: true, result: portal.paket };
  }
  if (aktion === "datastore_search") {
    const rid = q.get("resource_id");
    const t = portal.tabellen[rid];
    if (!t) return { success: false, error: { message: `Not found: Resource "${rid}" was not found.` } };
    const ressource = portal.paket.resources.find((r) => r.id === rid);
    const alle = leer.includes(ressource.name) ? [] : t.records;
    const limit = q.has("limit") ? Number(q.get("limit")) : 100;
    const records = sortiere(alle, q.get("sort")).slice(0, limit);
    return { success: true, result: { resource_id: rid, fields: t.fields, records, total: alle.length, limit } };
  }
  return { success: false, error: { message: `Unbekannte Aktion ${aktion}` } };
}

function abbruchFehler() {
  const e = new Error("The operation was aborted.");
  e.name = "AbortError";
  return e;
}

// fetch-Ersatz für den App-Kontext: erwartet POST …/odp-data?path=<Ziel-URL>.
function fakeOdpFetch(portal, log, { fehlerAb, leer } = {}) {
  return async (endpunkt, init = {}) => {
    if (init.signal && init.signal.aborted) throw abbruchFehler();
    const u = new URL(endpunkt, "http://127.0.0.1/app/");
    if (!u.pathname.endsWith("/odp-data")) throw new Error(`Unerwarteter Abruf ohne Proxy: ${endpunkt}`);
    const ziel = u.searchParams.get("path");
    log.push(ziel);
    await new Promise((f) => setTimeout(f, 1));
    if (init.signal && init.signal.aborted) throw abbruchFehler();
    if (fehlerAb && log.length >= fehlerAb) {
      return { ok: false, status: 502, text: async () => "Bad Gateway", json: async () => ({}) };
    }
    const inhalt = JSON.stringify(ckanAntwort(portal, ziel, { leer }));
    return { ok: true, status: 200, json: async () => ({ content: inhalt }), text: async () => JSON.stringify({ content: inhalt }) };
  };
}

const PORTALE = {
  get temperatur() { return cache("temperatur", () => temperaturPortal(TEMPERATUR_SENSOREN)); },
  get feinstaub() { return cache("feinstaub", feinstaubPortal); },
  get wetter() { return cache("wetter", wetterPortal); },
  mitStandorten,
};
const zwischenspeicher = new Map();
function cache(name, bauen) {
  if (!zwischenspeicher.has(name)) zwischenspeicher.set(name, bauen());
  return zwischenspeicher.get(name);
}

module.exports = { PORTALE, JETZT, URL_T, BASIS, cfg, echt, fakeOdpFetch, ckanAntwort };
