const test = require("node:test");
const assert = require("node:assert/strict");
const { ladeApp } = require("./lade-app.cjs");
const { PORTALE, echt } = require("./fixtures/portal.cjs");
const c = ladeApp();

test("usCkanBasis / usDatastoreUrl", () => {
  assert.equal(c.usCkanBasis("https://opendata.readi.de/api/3/action/package_show?id=temperatursensoren"), "https://opendata.readi.de/api/3/action/");
  assert.equal(c.usCkanBasis("https://opendata.readi.de/dataset/temperatursensoren"), "");
  assert.equal(c.usDatastoreUrl("https://x.de/api/3/action/", { resource_id: "abc", limit: 6, sort: "_id desc" }),
    "https://x.de/api/3/action/datastore_search?resource_id=abc&limit=6&sort=_id+desc");
  assert.equal(c.usDatastoreUrl("https://x.de/api/3/action/", { resource_id: "abc", limit: 1 }),
    "https://x.de/api/3/action/datastore_search?resource_id=abc&limit=1");
});

test("usSpaltenInfo: Wörterbuch, Gase und Index verborgen", () => {
  assert.equal(c.usSpaltenInfo("weather_t").key, "temperatur");
  assert.equal(c.usSpaltenInfo("pm2_5").label, "PM2,5");
  for (const id of ["gas_no2", "gas_co", "indexes_aqi", "aerosol_cn", "precip_abs", "_id"]) assert.equal(c.usSpaltenInfo(id), null, id);
});

test("usMessgroessen: Wetterstation Oberweier", () => {
  const felder = ["abs_press_avg", "rel_press_avg", "temp_avg", "rel_hum_avg", "wnd_spd_avg", "wnd_spd_max", "precip_abs", "precip_diff", "timestamp"].map((id) => ({ id }));
  const m = c.usMessgroessen(felder);
  assert.deepEqual([...m.map((x) => x.key)], ["temperatur", "feuchte", "luftdruck", "wind", "niederschlag"]);
  assert.equal(m.find((x) => x.key === "luftdruck").spalte, "rel_press_avg");
  assert.equal(m.find((x) => x.key === "wind").spalte, "wnd_spd_avg");
});

test("usZeitspalte", () => {
  assert.equal(c.usZeitspalte([{ id: "_id" }, { id: "timestamp" }]), "timestamp");
  assert.equal(c.usZeitspalte([{ id: "letzte_aktualisierung", type: "timestamp" }]), "letzte_aktualisierung");
  assert.equal(c.usZeitspalte([{ id: "erfasst_am", type: "timestamp" }]), "erfasst_am");
  assert.equal(c.usZeitspalte([{ id: "wert" }]), null);
});

test("usZahl", () => {
  for (const [ein, aus] of [[7.5, 7.5], ["1.5035628649999997", 1.5035628649999997], ["7,5", 7.5], ["", null], [null, null], ["abc", null], [NaN, null]])
    assert.equal(c.usZahl(ein), aus, JSON.stringify(ein));
});

test("Zeiten: Sensor-Tabelle UTC, Standort-Tabelle Ortszeit, Umstellung", () => {
  assert.equal(c.usZeitUtc("2026-12-10T09:58:47").toISOString(), "2026-12-10T09:58:47.000Z");
  assert.equal(c.usZeitUtc("2026-12-10T09:00:00+00:00").toISOString(), "2026-12-10T09:00:00.000Z");
  assert.equal(c.usZeitBerlin("2026-12-10T11:00:01").toISOString(), "2026-12-10T10:00:01.000Z");
  assert.equal(c.usZeitBerlin("2026-07-01T12:00:00").toISOString(), "2026-07-01T10:00:00.000Z");
  assert.equal(c.usZeitBerlin("2026-10-25T04:00:00").toISOString(), "2026-10-25T03:00:00.000Z");
  assert.equal(c.usZeitBerlin("2026-03-29T04:00:00").toISOString(), "2026-03-29T02:00:00.000Z");
  assert.equal(c.usZeitBerlin("2026-12-10T10:00:00Z").toISOString(), "2026-12-10T10:00:00.000Z");
  assert.equal(c.usZeitUtc(""), null);
  assert.equal(c.usZeitUtc("kein Datum"), null);
  assert.equal(c.usFormatUhrzeit(new Date("2026-12-10T10:05:00Z")), "11:05");
  assert.equal(c.usFormatDatum(new Date("2026-11-04T12:20:01Z")), "04.11.2026");
  assert.equal(c.usFormatZahl(7.45), "7,5");
  assert.equal(c.usFormatZahl(12, 0), "12");
});

test("Standorte: echter Auszug Ettlingen", () => {
  const paket = echt("temperatur-paket.json"), st = echt("temperatur-standorte.json");
  const ress = c.usDatastoreRessourcen(paket);
  const standort = ress.find((r) => c.usIstStandortKandidat(r.name));
  assert.equal(standort.name, "Sensor Standorte");
  const sp = c.usStandortSpalten(st.fields);
  assert.deepEqual([sp.lat, sp.lon, sp.wertSpalte, sp.zeitSpalte], ["latitude", "longitude", "aktuelle_temperatur", "letzte_aktualisierung"]);
  const { zuordnung } = c.usOrdneStandorteZu(st.records, sp, ress.filter((r) => r !== standort));
  assert.equal(zuordnung.size, st.records.filter((r) => r.latitude != null).length);
});

test("Standorte: Link und Name, ohne Standort", () => {
  const p = PORTALE.temperatur;
  const ress = c.usDatastoreRessourcen(p.paket).filter((r) => r.name !== "Sensor Standorte");
  assert.equal(ress.length, 8);
  const st = p.tabellen[p.standortId];
  const { zuordnung, ohneStandort } = c.usOrdneStandorteZu(st.records, c.usStandortSpalten(st.fields), ress);
  assert.equal(zuordnung.size, 7);
  assert.deepEqual(ohneStandort.map((id) => ress.find((r) => r.id === id).name), ["swe-milesight-em300-0008"]);
  const s5 = zuordnung.get(ress.find((r) => r.name.endsWith("0005")).id);
  assert.equal(s5.wert, 7.9);
  assert.equal(s5.zeit, "2026-12-10T11:00:01");
});

test("usStandortSpalten: ohne Koordinaten null", () => {
  assert.equal(c.usStandortSpalten([{ id: "timestamp" }, { id: "temperature" }]), null);
  assert.equal(c.usStandortSpalten([{ id: "lat" }, { id: "lon" }, { id: "name" }]).lat, "lat");
});
