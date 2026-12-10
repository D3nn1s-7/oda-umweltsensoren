const test = require("node:test");
const assert = require("node:assert/strict");
const { ladeApp } = require("./lade-app.cjs");
const { PORTALE, JETZT, URL_T, cfg, fakeOdpFetch } = require("./fixtures/portal.cjs");
const c = ladeApp();

test("usZeitrafferBilder: 25 Stundenbilder, letzter Wert je Stunde", () => {
  const ende = new Date("2026-12-10T10:05:00Z");
  const reihen = new Map([["a", [{ t: new Date("2026-12-10T09:10:00Z"), werte: { temperatur: 7 } }, { t: new Date("2026-12-10T09:50:00Z"), werte: { temperatur: 8 } },
    { t: new Date("2026-12-10T10:01:00Z"), werte: { temperatur: 9 } }]]]);
  const b = c.usZeitrafferBilder(reihen, "temperatur", ende);
  assert.equal(b.length, 25);
  assert.equal(b[0].zeit.toISOString(), "2026-12-09T10:00:00.000Z"); assert.equal(b[24].zeit.toISOString(), "2026-12-10T10:00:00.000Z");
  assert.equal(b[23].werte.get("a"), 8); assert.equal(b[24].werte.get("a"), 9); assert.equal(b[0].werte.get("a"), null);
});
test("usLadeZeitraffer: 7 Sensoren, limit 180, Teilfehler toleriert", async () => {
  const log = []; const c2 = ladeApp({ fetch: fakeOdpFetch(PORTALE.temperatur, log, { fehlerAb: 8 }) });
  const d = await c2.usLadeUebersicht(URL_T, cfg(URL_T), { jetzt: JETZT });
  const fortschritt = [];
  const r = await c2.usLadeZeitraffer(d, cfg(URL_T), { jetzt: JETZT, onFortschritt: (f, g) => fortschritt.push([f, g]) });
  assert.ok(log.slice(4).every((u) => /limit=180/.test(u)));
  assert.equal(fortschritt.at(-1)[1], 7); assert.ok(r.size < 7);
});
test("usZeitrafferAktuell: 10 Minuten", () => {
  const z = { zeitraffer: { geladenAm: new Date("2026-12-10T10:00:00Z") } };
  assert.equal(c.usZeitrafferAktuell(z, new Date("2026-12-10T10:09:00Z")), true);
  assert.equal(c.usZeitrafferAktuell(z, new Date("2026-12-10T10:11:00Z")), false);
});
