// Modus 5 – Bewegung: Züge gleiten zwischen zwei Datenständen von der alten zur neuen berechneten Position (reine Optik).
// KEINE Echtzeit-Extrapolation: Es wird nichts vorausgerechnet, die Bewegung zeigt nur den Weg zwischen den zwei letzten Datenständen.
// Dazu: kurze Spur (zurückgelegtes Stück) und Puls bei stark verspäteten Zügen. Umsetzung mit GraphicsLayern (je Frame nur Geometrie ändern).
import { KAPSEL, rgba, fokusRecords } from "./ebenen.js";
import { hatWert, klasse, cfg } from "./tools.js";
import { inFokus } from "./netz_daten.js";
import { Satz } from "./modus_hilfe.js";
import { STUFE_ZUG } from "./ebenen.js";

export const info = {
  id: "bewegung", name: "Bewegung", kurz: "Gleiten · Spur · Puls",
  hinweis: "Die Züge gleiten optisch von der alten zur neuen berechneten Position (zwischen zwei Datenständen). Das ist keine Echtzeit-Vorhersage und keine GPS-Messung.",
};
const FRAME_MS = 100;
let satz = null, ctxRef = null, viewRef = null, gKern = null, gSpur = null, gHalo = null, items = new Map(), raf = 0, letzterFrame = 0, dauer = 10000, zoomNah = false, wHandle = null;

const sym = (k, nah, bearing, dim) => {
  if (dim) return { type: "simple-marker", style: "circle", size: 4, color: rgba("gedimmt", 0.25), outline: { width: 0 } };
  if (k === "unsicher") return { type: "simple-marker", style: "circle", size: nah ? 7 : 4, color: [0, 0, 0, 0], outline: { color: rgba("unsicher", 0.85), width: 1.1 } };
  return nah
    ? { type: "simple-marker", style: "path", path: KAPSEL, size: 14, angle: bearing || 0, color: rgba(k, 0.95), outline: { color: [255, 255, 255, 0.85], width: 0.7 } }
    : { type: "simple-marker", style: "circle", size: k === "ok" ? 4 : 6, color: rgba(k, 0.9), outline: { width: 0 } };
};
const haloSym = (size) => ({ type: "simple-marker", style: "circle", size, color: rgba("stark", 0.18), outline: { color: rgba("stark", 0.5), width: 0.8 } });

export async function aktiviere(view, records, ctx) {
  ctxRef = ctx; viewRef = view; satz = new Satz(ctx);
  const basis = ctx.basisEbene(0.45); if (basis) satz.add(basis);
  const { GraphicsLayer } = ctx.M;
  gSpur = satz.add(new GraphicsLayer({ title: "Spuren", listMode: "hide" }));
  gHalo = satz.add(new GraphicsLayer({ title: "Puls", listMode: "hide" }));
  gKern = satz.add(new GraphicsLayer({ title: "Züge (berechnet)", listMode: "hide" }));
  dauer = (cfg.refreshS || 10) * 1000;
  zoomNah = view.scale <= STUFE_ZUG;
  const [reactiveUtils] = await $arcgis.import(["@arcgis/core/core/reactiveUtils.js"]);
  wHandle = reactiveUtils.watch(() => view.scale, (s) => { const nah = s <= STUFE_ZUG; if (nah !== zoomNah) { zoomNah = nah; for (const e of items.values()) setzeSymbol(e); } });
  letzterFrame = 0; raf = requestAnimationFrame(frame);
}

function setzeSymbol(e) { e.g.symbol = sym(e.k, zoomNah, e.bearing, !e.fok); }

export function aktualisiere(records, fokus) {
  if (!satz) return;
  const { Graphic } = ctxRef.M, jetzt = performance.now(), seen = new Set();
  for (const r of fokusRecords(records, fokus)) { // Filter: Züge außerhalb des Fokus werden entfernt (siehe Aufräumen unten)
    const id = String(r.id); seen.add(id);
    const k = klasse(r), fok = inFokus(r, fokus);
    let e = items.get(id);
    if (!e) {
      const g = new Graphic({ geometry: { type: "point", x: r.lon, y: r.lat, spatialReference: { wkid: 4326 } }, attributes: { trip_id: id, linie: r.linie } });
      e = { g, x: r.lon, y: r.lat, von: { x: r.lon, y: r.lat }, nach: { x: r.lon, y: r.lat }, t0: jetzt, k, fok, bearing: r.bearing || 0, halo: null, spur: null };
      items.set(id, e); gKern.add(g); setzeSymbol(e);
    } else {
      e.von = { x: e.x, y: e.y }; e.nach = { x: r.lon, y: r.lat }; e.t0 = jetzt; // von der aktuell gezeigten zur neuen Position
      if (e.k !== k || e.fok !== fok || e.bearing !== (r.bearing || 0)) { e.k = k; e.fok = fok; e.bearing = r.bearing || 0; setzeSymbol(e); }
    }
    e.stark = k === "stark" && fok;
    if (e.stark && !e.halo) { e.halo = new Graphic({ geometry: e.g.geometry, symbol: haloSym(14) }); gHalo.add(e.halo); }
    if (!e.stark && e.halo) { gHalo.remove(e.halo); e.halo = null; }
  }
  for (const [id, e] of items) if (!seen.has(id)) { gKern.remove(e.g); if (e.halo) gHalo.remove(e.halo); if (e.spur) gSpur.remove(e.spur); items.delete(id); }
}

function frame(t) {
  raf = requestAnimationFrame(frame);
  if (!satz || t - letzterFrame < FRAME_MS) return;
  letzterFrame = t;
  const jetzt = performance.now(), puls = 14 + 6 * Math.sin(jetzt / 350), { Graphic } = ctxRef.M;
  for (const e of items.values()) {
    const p = Math.min(1, (jetzt - e.t0) / dauer), s = p * p * (3 - 2 * p); // sanft ein- und ausgleiten
    const x = e.von.x + (e.nach.x - e.von.x) * s, y = e.von.y + (e.nach.y - e.von.y) * s;
    if (x !== e.x || y !== e.y) {
      e.x = x; e.y = y;
      const geom = { type: "point", x, y, spatialReference: { wkid: 4326 } };
      e.g.geometry = geom; if (e.halo) e.halo.geometry = geom;
      if (e.fok && (e.von.x !== e.nach.x || e.von.y !== e.nach.y)) { // Spur: Stück zwischen alter und aktueller Position
        const line = { type: "polyline", paths: [[[e.von.x, e.von.y], [x, y]]], spatialReference: { wkid: 4326 } };
        if (!e.spur) { e.spur = new Graphic({ geometry: line, symbol: { type: "simple-line", color: rgba(e.k === "unsicher" ? "ok" : e.k, 0.55), width: 1.4, cap: "round" } }); gSpur.add(e.spur); } else e.spur.geometry = line;
      }
    }
    if (p >= 1 && e.spur) { gSpur.remove(e.spur); e.spur = null; } // Spur verschwindet, sobald der Zug angekommen ist
    if (e.halo && e.stark) e.halo.symbol = haloSym(puls);
  }
}

export function deaktiviere() {
  cancelAnimationFrame(raf); raf = 0; wHandle?.remove(); wHandle = null;
  satz?.entferne(); satz = null; items = new Map(); gKern = gSpur = gHalo = null;
}
export const klickEbenen = () => [gKern].filter(Boolean);
