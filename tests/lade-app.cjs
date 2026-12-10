// Lädt die ausgelieferte app/app.js in einen eigenen vm-Kontext.
// Browser-Objekte sind nur so weit nachgebildet, wie die reinen Funktionen sie brauchen.
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const QUELLE = fs.readFileSync(path.join(__dirname, "../app/app.js"), "utf8");
const noop = () => {};

function speicher() {
  const daten = new Map();
  return {
    getItem: (k) => (daten.has(k) ? daten.get(k) : null),
    setItem: (k, v) => daten.set(k, String(v)),
    removeItem: (k) => daten.delete(k),
  };
}

function ladeApp({ fetch, localStorage } = {}) {
  const c = vm.createContext({
    console,
    URL,
    URLSearchParams,
    AbortController,
    setTimeout,
    clearTimeout,
    setInterval,
    clearInterval,
    fetch: fetch || (async () => { throw new Error("Kein Abruf im Test vorgesehen."); }),
    localStorage: localStorage || speicher(),
    window: { location: { href: "http://127.0.0.1/app/", pathname: "/app/" }, addEventListener: noop },
    document: {
      addEventListener: noop,
      removeEventListener: noop,
      querySelector: () => null,
      querySelectorAll: () => [],
      getElementById: () => null,
      visibilityState: "visible",
      body: { classList: { add: noop, remove: noop, toggle: noop, contains: () => false } },
    },
  });
  vm.runInContext(QUELLE, c);
  return c;
}

module.exports = { ladeApp };
