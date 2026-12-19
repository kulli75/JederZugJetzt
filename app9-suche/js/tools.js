// Deterministische Kennzahlen (CLAUDE.md §5: Zahlen nur aus Daten, nie vom Sprachmodell).
// Alle Funktionen sind rein (Records rein, Zahlen raus) und werden von der Oberfläche UND vom KI-Agenten benutzt.
// Record: { id, linie, ziel, status, quali ('echtzeit'|'veraltet'|'fahrplan'), delay (s|null), letzter, naechster, bearing, lon, lat }
export const cfg = window.PULSE_CONFIG;
export const S0 = cfg.schwellenMin[0] * 60;
export const S1 = cfg.schwellenMin[1] * 60;

export const min = (s) => Math.round(s / 60);
export const minText = (s) => (s == null ? "–" : (s < 0 ? "−" : "+") + Math.abs(min(s)) + " min");
export const zahl = (n) => (n == null || Number.isNaN(n) ? "–" : Number(n).toLocaleString("de-DE"));

/** Hat der Zug einen belastbaren Verspätungswert? Qualität „fahrplan“ (C) zählt nie als Live-Wert. */
export const hatWert = (r) => r.quali !== "fahrplan" && r.delay != null;

/** ok | leicht | stark | unsicher */
export const klasse = (r) => (!hatWert(r) ? "unsicher" : r.delay < S0 ? "ok" : r.delay < S1 ? "leicht" : "stark");

/** Zugart ABGELEITET aus dem Liniennamen (VORSCHLAG, kein Kategorie-Feld im Layer). */
export function zugart(linie) {
  const l = String(linie || "").toUpperCase().replace(/\s+/g, "");
  if (/^S\d/.test(l)) return "sbahn";
  if (["ICE", "IC", "EC", "FLX", "NJ", "RJ"].some((p) => l.startsWith(p))) return "fern";
  if (["RE", "RB", "IRE", "MEX", "RS"].some((p) => l.startsWith(p))) return "regional";
  return "sonstige";
}
export const ZUGART_NAME = { fern: "Fernverkehr", regional: "Regionalverkehr", sbahn: "S-Bahn", sonstige: "Sonstige" };

export function kpis(records) {
  const k = { n: records.length, nWert: 0, nFahrplan: 0, ok: 0, leicht: 0, stark: 0, summe: 0, max: null, mix: { fern: 0, regional: 0, sbahn: 0, sonstige: 0 } };
  for (const r of records) {
    k.mix[zugart(r.linie)]++;
    if (!hatWert(r)) { k.nFahrplan++; continue; }
    k.nWert++;
    k.summe += r.delay;
    k[klasse(r)]++;
    if (!k.max || r.delay > k.max.delay) k.max = r;
  }
  k.quote = k.nWert ? k.ok / k.nWert : null;          // Anteil pünktlich (< S0) an Zügen mit Wert
  k.avg = k.nWert ? k.summe / k.nWert : null;         // Mittelwert in s, zu frühe Züge eingerechnet
  return k;
}

export function rankLines(records, minZuege = cfg.mindestZuegeLinie) {
  const m = new Map();
  for (const r of records) {
    if (!hatWert(r) || !r.linie) continue;
    const e = m.get(r.linie) || { linie: r.linie, n: 0, summe: 0, stark: 0 };
    e.n++; e.summe += r.delay; if (r.delay >= S1) e.stark++;
    m.set(r.linie, e);
  }
  return [...m.values()].filter((e) => e.n >= minZuege).map((e) => ({ ...e, avg: e.summe / e.n }));
}
export const worstLines = (records, limit = 6, minZuege) => rankLines(records, minZuege).sort((a, b) => b.avg - a.avg).slice(0, limit);
export const bestLines = (records, limit = 6, minZuege) => rankLines(records, minZuege).sort((a, b) => a.avg - b.avg).slice(0, limit);

/** Abschnitte (letzter → nächster Halt) mit der höchsten mittleren Verspätung. Nur Abschnitte ab S0 im Mittel. */
export function hotspots(records, limit = 5, minZuege = cfg.mindestZuegeAbschnitt) {
  const m = new Map();
  for (const r of records) {
    if (!hatWert(r) || !r.letzter || !r.naechster || r.letzter === r.naechster) continue;
    const key = r.letzter + "→" + r.naechster;
    const e = m.get(key) || { key, von: r.letzter, nach: r.naechster, n: 0, summe: 0, lon: 0, lat: 0, linien: new Set() };
    e.n++; e.summe += r.delay; e.lon += r.lon; e.lat += r.lat; e.linien.add(r.linie);
    m.set(key, e);
  }
  return [...m.values()].filter((e) => e.n >= minZuege).map((e) => ({ key: e.key, von: e.von, nach: e.nach, n: e.n, avg: e.summe / e.n, lon: e.lon / e.n, lat: e.lat / e.n, linien: [...e.linien].sort() }))
    .filter((e) => e.avg >= S0).sort((a, b) => b.avg - a.avg).slice(0, limit);
}

export function delayed(records, minMin = 5, linie, limit = 10) {
  const l = linie ? String(linie).trim().toUpperCase() : null;
  const hits = records.filter((r) => hatWert(r) && r.delay >= minMin * 60 && (!l || String(r.linie).toUpperCase() === l)).sort((a, b) => b.delay - a.delay);
  return { treffer: hits.length, liste: hits.slice(0, limit) };
}
export const findTrip = (records, id) => records.find((r) => String(r.id) === String(id)) || null;
export const beschreibe = (r) => ({ tripId: r.id, linie: r.linie, ziel: r.ziel, verspaetungMin: hatWert(r) ? min(r.delay) : null, letzterHalt: r.letzter, naechsterHalt: r.naechster, status: r.status, qualitaet: r.quali, nurFahrplan: !hatWert(r) });

/** Verteilung der Verspätungen in Klassen (Bento): Grenzen in Minuten, deterministisch aus den Daten. Züge nur mit Fahrplan zählen nicht. */
export const HIST_KLASSEN = [
  { id: "frueh", label: "< 0", von: -Infinity, bis: 0 }, { id: "0", label: "0–2", von: 0, bis: 3 }, { id: "3", label: "3–5", von: 3, bis: 6 },
  { id: "6", label: "6–9", von: 6, bis: 10 }, { id: "10", label: "10–19", von: 10, bis: 20 }, { id: "20", label: "20+", von: 20, bis: Infinity },
];
export function histogram(records) {
  const out = HIST_KLASSEN.map((k) => ({ ...k, n: 0 }));
  for (const r of records) { if (!hatWert(r)) continue; const m = r.delay / 60; const k = out.find((x) => m >= x.von && m < x.bis); if (k) k.n++; }
  return out;
}
export const inKlasse = (r, k) => hatWert(r) && r.delay / 60 >= k.von && r.delay / 60 < k.bis;