// Lokaler Prüfserver: liefert die App aus und spielt /odp-data mit den Mini-Portalen nach.
// Aufruf: node tests/ckan-mock-server.cjs [port=5526]  →  http://127.0.0.1:5526/app/
// Portal umschalten: GET /__mock/portal/<temperatur|feinstaub|wetter|leer|fehler>, dann neu laden.
// Zeitstempel werden auf „jetzt“ verschoben, damit die Sensoren nicht still wirken.
// Kartenkacheln kommen echt von tile.openstreetmap.org (Internet nötig).
const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");
const { PORTALE, JETZT, BASIS, ckanAntwort } = require("./fixtures/portal.cjs");

const PORT = Number(process.argv[2] || 5526);
const WURZEL = path.resolve(__dirname, "..");
const URLS = {
  temperatur: BASIS + "package_show?id=temperatursensoren",
  feinstaub: BASIS + "package_show?id=feinstaubsensoren-ettlingen",
  wetter: BASIS + "package_show?id=wetterstationen-ettlingen",
  leer: "",
  fehler: BASIS + "package_show?id=temperatursensoren",
};
const TYPEN = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8", ".svg": "image/svg+xml", ".png": "image/png", ".jpg": "image/jpeg",
};
let aktuell = "temperatur";

function portalFuer(ziel) {
  const q = new URL(ziel).searchParams;
  const id = q.get("id");
  const rid = q.get("resource_id");
  for (const name of ["temperatur", "feinstaub", "wetter"]) {
    const p = PORTALE[name];
    if (id && (p.paket.name === id || p.paket.id === id)) return p;
    if (rid && p.tabellen[rid]) return p;
  }
  return PORTALE[aktuell] || PORTALE.temperatur;
}

function verschiebeZeiten(text) {
  const versatz = Math.floor((Date.now() - JETZT.getTime()) / 60000) * 60000;
  return text.replace(/"(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2})(\+00:00)?"/g, (_m, zeit, zone) =>
    `"${new Date(Date.parse(zeit + "Z") + versatz).toISOString().slice(0, 19)}${zone || ""}"`);
}

function sende(res, status, typ, inhalt) {
  res.writeHead(status, { "Content-Type": typ, "Cache-Control": "no-store" });
  res.end(inhalt);
}

const server = http.createServer((req, res) => {
  const url = new URL(req.url, `http://127.0.0.1:${PORT}`);
  const umschalten = url.pathname.match(/^\/__mock\/portal\/(\w+)$/);
  if (umschalten && umschalten[1] in URLS) {
    aktuell = umschalten[1];
    return sende(res, 200, "text/plain; charset=utf-8", `Portal: ${aktuell}`);
  }
  if (url.pathname.endsWith("/odp-data") && req.method === "POST") {
    if (aktuell === "fehler") return sende(res, 502, "text/plain; charset=utf-8", "Bad Gateway");
    const ziel = url.searchParams.get("path") || "";
    const antwort = verschiebeZeiten(JSON.stringify(ckanAntwort(portalFuer(ziel), ziel)));
    return sende(res, 200, TYPEN[".json"], JSON.stringify({ content: antwort }));
  }
  if (url.pathname === "/odas-config/config.json") {
    const cfg = JSON.parse(fs.readFileSync(path.join(WURZEL, "odas-config/config.json"), "utf8"));
    cfg.apiurls = [{ name: "datensatz", url: URLS[aktuell] }];
    return sende(res, 200, TYPEN[".json"], JSON.stringify(cfg));
  }
  let datei = path.join(WURZEL, decodeURIComponent(url.pathname));
  if (!datei.startsWith(WURZEL + path.sep)) return sende(res, 403, "text/plain", "verboten");
  if (fs.existsSync(datei) && fs.statSync(datei).isDirectory()) datei = path.join(datei, "index.html");
  if (!fs.existsSync(datei)) return sende(res, 404, "text/plain", "nicht gefunden");
  sende(res, 200, TYPEN[path.extname(datei)] || "application/octet-stream", fs.readFileSync(datei));
});

server.listen(PORT, "127.0.0.1", () => console.log(`Umweltsensoren-Prüfserver: http://127.0.0.1:${PORT}/app/ (Portal ${aktuell})`));
