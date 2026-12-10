// Ladefälle aus dem Abschluss-Review: Einzelfehler, viele Kandidaten,
// Standort-Tabelle ohne Wertspalte oder ohne passende Zuordnung.
const test = require("node:test");
const assert = require("node:assert/strict");
const { ladeApp } = require("./lade-app.cjs");
const { PORTALE, JETZT, URL_T, BASIS, cfg, fakeOdpFetch } = require("./fixtures/portal.cjs");

function mit(portal) { const log = []; return { c: ladeApp({ fetch: fakeOdpFetch(portal, log) }), log }; }
function ohneTabelle(portal, id) { const tabellen = { ...portal.tabellen }; delete tabellen[id]; return { ...portal, tabellen }; }
function mitStandortTabelle(portal, aendern) {
  const st = portal.tabellen[portal.standortId];
  return { ...portal, tabellen: { ...portal.tabellen, [portal.standortId]: aendern(st) } };
}
const U_WETTER = BASIS + "package_show?id=wetterstationen-ettlingen";
const U_ST = BASIS + "package_show?id=stationen";

// n Tabellen „Messstation NN“ mit Wetterdaten, optional eine Standort-Tabelle „Messstationen“ am Ende.
function stationen(n, mitStandort) {
  const w = PORTALE.wetter;
  const vorlage = w.paket.resources.find((r) => r.name === "Wetterstation Oberweier");
  const resources = [];
  const tabellen = {};
  for (let i = 1; i <= n; i++) {
    resources.push({ id: `st-${i}`, name: `Messstation ${String(i).padStart(2, "0")}`, datastore_active: true });
    tabellen[`st-${i}`] = w.tabellen[vorlage.id];
  }
  if (mitStandort) {
    tabellen["st-liste"] = {
      fields: [{ id: "_id", type: "int" }, { id: "sensor_id", type: "text" }, { id: "latitude", type: "numeric" }, { id: "longitude", type: "numeric" }],
      records: resources.map((r, i) => ({ _id: i + 1, sensor_id: r.name, latitude: 48.9 + i * 0.001, longitude: 8.4 })),
    };
    resources.push({ id: "st-liste", name: "Messstationen", datastore_active: true });
  }
  return { paket: { ...w.paket, id: "stationen-id", name: "stationen", resources }, tabellen };
}

test("Wetter: eine kaputte Station legt die Instanz nicht lahm", async () => {
  const w = PORTALE.wetter;
  const opfer = w.paket.resources.find((r) => r.name === "Wetterstation Gatschina Park");
  const { c } = mit(ohneTabelle(w, opfer.id));
  const d = await c.usLadeUebersicht(U_WETTER, cfg(U_WETTER), { jetzt: JETZT });
  assert.equal(d.modus, "liste");
  assert.equal(d.sensoren.find((s) => s.id === opfer.id).geladen, false);
  assert.equal(d.sensoren.filter((s) => s.geladen).length, d.sensoren.length - 1);
});

test("Karte: erste Sensor-Tabelle kaputt, die nächste liefert die Spalten", async () => {
  const t = PORTALE.temperatur;
  const erster = t.paket.resources.find((r) => r.datastore_active && r.id !== t.standortId);
  const { c } = mit(ohneTabelle(t, erster.id));
  const d = await c.usLadeUebersicht(URL_T, cfg(URL_T), { jetzt: JETZT });
  assert.equal(d.modus, "karte");
  assert.equal(d.zeitspalte, "timestamp");
});

test("Kaputte Standort-Tabelle bleibt ein Fehler", async () => {
  const t = PORTALE.temperatur;
  const { c } = mit(ohneTabelle(t, t.standortId));
  await assert.rejects(c.usLadeUebersicht(URL_T, cfg(URL_T), { jetzt: JETZT }), /Not found/);
});

test("40 Messstationen ohne Standort-Tabelle: höchstens 9 Abrufe, keiner verworfen", async () => {
  const { c, log } = mit(stationen(40, false));
  const d = await c.usLadeUebersicht(U_ST, cfg(U_ST), { jetzt: JETZT });
  assert.equal(d.modus, "liste");
  assert.ok(log.length <= 9, `Abrufe beim Öffnen: ${log.length}`);
  assert.equal(d.sensoren.filter((s) => s.geladen).length, log.length - 1);
});

test("Standort-Tabelle „Messstationen“ hinter 40 Stationen wird gefunden", async () => {
  const { c, log } = mit(stationen(40, true));
  const d = await c.usLadeUebersicht(U_ST, cfg(U_ST), { jetzt: JETZT });
  assert.equal(d.modus, "karte");
  assert.ok(log.length <= 12, `Abrufe beim Öffnen: ${log.length}`);
});

test("Standort-Tabelle ohne Wertspalte: Werte aus den Sensor-Tabellen, auch nach dem Aktualisieren", async () => {
  const portal = mitStandortTabelle(PORTALE.temperatur, (st) => ({
    fields: st.fields.filter((f) => f.id !== "aktuelle_temperatur"),
    records: st.records.map(({ aktuelle_temperatur, ...r }) => r),
  }));
  const { c } = mit(portal);
  const d = await c.usLadeUebersicht(URL_T, cfg(URL_T), { jetzt: JETZT });
  assert.equal(d.modus, "karte");
  assert.equal(d.standortKey, null);
  assert.equal(d.startKey, "temperatur");
  assert.equal(c.usZeitrafferKey(d), "temperatur");
  const aktiv = (x) => x.sensoren.filter((s) => s.lat != null && !s.still);
  assert.ok(aktiv(d).length >= 5 && aktiv(d).every((s) => typeof s.werte.temperatur === "number"));
  const d2 = await c.usAktualisiere(d, cfg(URL_T), { jetzt: JETZT });
  assert.ok(aktiv(d2).length >= 5 && aktiv(d2).every((s) => typeof s.werte.temperatur === "number"));
});

test("Standort-Tabelle ohne passende Zuordnung: Liste statt leerer Karte", async () => {
  const portal = mitStandortTabelle(PORTALE.temperatur, (st) => ({
    ...st, records: st.records.map((r) => ({ ...r, sensor_id: `fremd-${r.sensor_id}`, messdaten_url: "" })),
  }));
  const { c } = mit(portal);
  const d = await c.usLadeUebersicht(URL_T, cfg(URL_T), { jetzt: JETZT });
  assert.equal(d.modus, "liste");
  assert.equal(d.sensoren.filter((s) => s.geladen).length, d.sensoren.length);
});
