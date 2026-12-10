const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const root = path.join(__dirname, "..");
const pkg = require("../app-package.json");
const { ladeApp } = require("./lade-app.cjs");

test("Paket: Kopf und Version", () => {
  assert.equal(pkg["name-in-url"], "umweltsensoren");
  assert.equal(pkg.name, "Umweltsensoren");
  assert.equal(pkg["app-version"], "1.0.0");
  assert.equal(pkg["app-package-version"], "2");
  assert.equal(pkg["api-version"], "1");
  assert.deepEqual(pkg["odas-services"], ["proxy"]);
  assert.ok(pkg.kurzbeschreibung.length <= 140, "kurzbeschreibung zu lang");
});

test("Paket: nur die freigegebenen Instanzschlüssel", () => {
  assert.deepEqual(Object.keys(pkg["instanz-config"]).sort(), ["apiurls", "beschreibung", "brandingCSS", "brandingCSSFile",
    "datenquelleHinweis", "datenschutz", "fusszeile", "icon", "impressum", "kontakt", "proxyAktiv", "seitentitel", "titel",
    "urlDaten", "weiterfuehrendeLinks"].sort());
});

test("Paket: Datensatz-API und Proxy-Standard", () => {
  const ic = pkg["instanz-config"];
  assert.deepEqual(ic.apiurls.urls.map((u) => u.name), ["datensatz"]);
  assert.equal(ic.apiurls.urls[0].default, "https://opendata.readi.de/api/3/action/package_show?id=temperatursensoren");
  assert.equal(ic.apiurls.urls[0].label, "Datensatz-API – Sensordaten");
  assert.equal(ic.proxyAktiv.default, "ja");
  assert.deepEqual(ic.proxyAktiv.format.optionen, ["nein", "ja"]);
  assert.equal(ic.urlDaten.default, "https://opendata.readi.de/dataset/temperatursensoren");
  for (const [k, f] of Object.entries(ic)) assert.ok(f.category, `category fehlt: ${k}`);
});

test("Konfig-Spiegel: gleiche Schlüssel, Datensatz-URL gespiegelt", () => {
  const lokal = JSON.parse(fs.readFileSync(path.join(root, "odas-config/config.json"), "utf8"));
  assert.deepEqual(Object.keys(lokal).sort(), Object.keys(pkg["instanz-config"]).sort());
  assert.equal(lokal.apiurls.find((u) => u.name === "datensatz").url, pkg["instanz-config"].apiurls.urls[0].default);
  assert.equal(lokal.proxyAktiv, "ja");
});

test("Leerer Link: Info statt Fehler, kein Abruf", async () => {
  let abrufe = 0;
  const c = ladeApp({ fetch: async () => { abrufe++; throw new Error("kein Abruf erwartet"); } });
  const el = { innerHTML: "", isConnected: true, querySelector: () => null, querySelectorAll: () => [] };
  await c.app({ apiurls: [{ name: "datensatz", url: "" }], proxyAktiv: "ja" }, el);
  assert.equal(abrufe, 0);
  assert.match(el.innerHTML, /alert-info/);
  assert.match(el.innerHTML, /Es ist keine Datenquelle konfiguriert\./);
});
test("Lieferung: Beschreibung, Screenshots, Changelog", () => {
  const b = pkg["instanz-config"].beschreibung.default.join("\n"); // Form ["_multiline_", …]
  assert.equal(pkg["instanz-config"].beschreibung.default[0], "_multiline_");
  for (const t of ["Für wen ist diese App?", "## Methodik", "## Datenquelle", "## Open Data App"]) assert.ok(b.includes(t), t);
  assert.equal(pkg.screenshots.length, 6);
  for (const s of pkg.screenshots) assert.ok(fs.existsSync(path.join(root, s)), s);
  assert.match(fs.readFileSync(path.join(root, "CHANGELOG.md"), "utf8"), /## \[?1\.0\.0\]?/);
  const schema = JSON.parse(fs.readFileSync(path.join(root, "assets/schema.json"), "utf8"));
  assert.deepEqual(schema.fields.map((f) => f.name), ["timestamp", "temperature", "humidity"]);
});
