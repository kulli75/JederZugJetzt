// Filterlogik der Such-App: REINE Funktionen (keine DOM-, keine SDK-Zugriffe), damit sie getestet werden können (test/filter.test.mjs).
// Der Filter wirkt nur auf die bereits geladenen Records (Lesezugriff). Die KI setzt Filter über dieselben Funktionen.
//
// Filter F (alle Felder optional, leere Listen = kein Filter):
//   terms[]   Freitext-Begriffe (alle müssen in Linie, Ziel, Halten oder Fahrt-ID vorkommen)
//   nr[]      Fahrt-ID beginnt mit …             linie[]  Linie exakt
//   ziel[]    Ziel enthält …                     halt[]   letzter ODER nächster Halt enthält …
//   von[]     letzter Halt enthält …             nach[]   nächster Halt enthält …
//   abschnitt[] { von, nach }  letzter Halt enthält von UND nächster Halt enthält nach
//   dmin, dmax  Verspätung in Minuten (Zahl|null); Züge ohne belastbaren Wert fallen heraus, sobald einer gesetzt ist
//   status[]  Status exakt (normalisiert)        quali[]  'A'|'B'|'C'     art[]  fern|regional|sbahn|sonstige
//   frisch    null | 'aktuell' | 'veraltet'     (Datenstand des Zuges gegen aktuellMin)
//   abf       null | { vonMin, bisMin }          Abfahrtszeit als Minuten seit Mitternacht (Ortszeit), nur mit Abfahrtsfeld
//   region    null | { typ:'kreis', lon, lat, km, label? } | { typ:'bbox', w, s, e, n, label? }
import { hatWert, zugart } from "./tools.js";

export const LEER = Object.freeze({ terms: [], nr: [], linie: [], ziel: [], halt: [], von: [], nach: [], abschnitt: [], dmin: null, dmax: null, status: [], quali: [], art: [], frisch: null, abf: null, region: null });
export const leerFilter = () => ({ terms: [], nr: [], linie: [], ziel: [], halt: [], von: [], nach: [], abschnitt: [], dmin: null, dmax: null, status: [], quali: [], art: [], frisch: null, abf: null, region: null });
export const istLeer = (F) => chips(F).length === 0;

/** Kleinschreibung, ä→ae, ö→oe, ü→ue, ß→ss, übrige Akzente weg, Mehrfach-Leerzeichen zusammen. „Köln“ und „Koeln“ treffen sich. */
export function norm(s) {
  return String(s ?? "").toLowerCase().replace(/ä/g, "ae").replace(/ö/g, "oe").replace(/ü/g, "ue").replace(/ß/g, "ss")
    .normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/\s+/g, " ").trim();
}
const kompakt = (s) => norm(s).replace(/\s+/g, "");

const QUALI = { A: "echtzeit", B: "veraltet", C: "fahrplan" };
const ART = { fern: "fern", fernverkehr: "fern", ice: "fern", regional: "regional", regionalverkehr: "regional", re: "regional", rb: "regional", sbahn: "sbahn", "s-bahn": "sbahn", s: "sbahn", sonstige: "sonstige" };
export const ART_NAME = { fern: "Fernverkehr", regional: "Regionalverkehr", sbahn: "S-Bahn", sonstige: "Sonstige" };

// ---------- Freitext-Parser ----------
// Beispiele: "RE6a >10"  ·  "nach Köln"  ·  "Hamburg → Bremen"  ·  "linie:S1 status:fährt q:A"  ·  "10-20"  ·  "ab 14:30 bis 15:00"  ·  "Frankfurt Hbf"
const SCHLUESSEL = {
  linie: "linie", l: "linie", zug: "nr", nr: "nr", id: "nr", fahrt: "nr", ziel: "ziel", nach: "ziel", von: "von", ab: "von", halt: "halt", via: "halt", bahnhof: "halt", stadt: "halt",
  status: "status", q: "quali", qualitaet: "quali", quali: "quali", art: "art", typ: "art", min: "dmin", max: "dmax", frisch: "frisch", alt: "frisch", abfahrt: "abf", zeit: "abf",
};
// Wörter, die einen Wert aus den folgenden Wörtern sammeln (bis zum nächsten Operator): „nach Frankfurt Hbf“
const WORT_OP = { nach: "ziel", ziel: "ziel", von: "von", ab: "von", halt: "halt", via: "halt", linie: "linie", zug: "nr", fahrt: "nr", bis: "bis" };

function tokens(text) {
  const out = []; const re = /"([^"]+)"|(\S+)/g; let m;
  const roh = String(text ?? "").replace(/([a-zäöüß]+):"([^"]+)"/gi, (_, k, v) => k + ":" + v.replace(/ /g, "\uE000")); // key:"Wert mit Leerzeichen"
  while ((m = re.exec(roh))) out.push(m[1] !== undefined ? { w: m[1], q: true } : { w: m[2], q: false });
  return out;
}
const zeitMin = (s) => { const m = /^(\d{1,2})(?::|\.)(\d{2})$/.exec(s); if (!m) return null; const h = +m[1], mi = +m[2]; return h < 24 && mi < 60 ? h * 60 + mi : null; };
const zahl = (s) => { const n = Number(String(s).replace(",", ".")); return Number.isFinite(n) ? n : null; };

/**
 * Wandelt Text in einen TEILFILTER. bekannteLinien (Set normalisierter Linien, optional) hilft, ein Wort wie „RE6a“ als Linie zu erkennen.
 * Liefert { filter, unbekannt[] } – unbekannt = Operatoren, die nicht verstanden wurden (werden als Freitext behandelt, nicht verschluckt).
 */
export function parseText(text, bekannteLinien = new Set()) {
  const F = leerFilter(); const unbekannt = [];
  const toks = tokens(text);
  const istOp = (t) => !t.q && (WORT_OP[norm(t.w)] || /^[<>]=?\d/.test(t.w) || /^\d+([.,]\d+)?[-–]\d+([.,]\d+)?$/.test(t.w) || /^[a-zäöüß]+:/i.test(t.w) || /^(→|->|=>|›)$/.test(t.w) || /(→|->)/.test(t.w));
  for (let i = 0; i < toks.length; i++) {
    const t = toks[i], w = t.w, n = norm(w);
    if (!t.q) {
      // Verspätung: >10  >=10  <5  10-20
      let m;
      if ((m = /^([<>])=?(\d+(?:[.,]\d+)?)$/.exec(w))) { const v = zahl(m[2]); if (m[1] === ">") F.dmin = v; else F.dmax = v; continue; }
      if ((m = /^(\d+(?:[.,]\d+)?)[-–](\d+(?:[.,]\d+)?)$/.exec(w))) { F.dmin = zahl(m[1]); F.dmax = zahl(m[2]); continue; }
      // Pfeil: A → B (Abschnitt), auch zusammengeschrieben A→B
      if ((m = /^(.+?)(?:→|->)(.+)$/.exec(w))) { F.abschnitt.push({ von: m[1], nach: m[2] }); continue; }
      if (/^(→|->|=>|›)$/.test(w)) {
        // Wort davor/danach: die zuletzt als Freitext/Halt abgelegten Wörter wären mehrdeutig, daher nur direkte Nachbarn
        const vor = toks[i - 1], nach = toks[i + 1];
        if (vor && nach && !istOp(nach)) { F.terms = F.terms.filter((x) => x !== vor.w); F.abschnitt.push({ von: vor.w, nach: nach.w }); i++; continue; }
        unbekannt.push(w); continue;
      }
      // key:wert
      if ((m = /^([a-zäöüß]+):(.*)$/i.exec(w))) {
        const key = SCHLUESSEL[norm(m[1])]; let wert = m[2];
        if (key) { if (wert === "" && toks[i + 1] && !istOp(toks[i + 1])) { wert = toks[i + 1].w; i++; } setzeWert(F, key, wert); continue; }
        unbekannt.push(w); F.terms.push(w); continue;
      }
      // Zeitfenster: "ab 14:30 bis 15:00" / "14:30-15:00"
      if ((m = /^(\d{1,2}[:.]\d{2})[-–](\d{1,2}[:.]\d{2})$/.exec(w))) { const a = zeitMin(m[1]), b = zeitMin(m[2]); if (a != null && b != null) { F.abf = { vonMin: a, bisMin: b }; continue; } }
      if ((n === "ab" || n === "bis") && toks[i + 1] && zeitMin(toks[i + 1].w) != null) {
        const z = zeitMin(toks[i + 1].w); F.abf = F.abf || { vonMin: 0, bisMin: 1439 };
        if (n === "ab") F.abf.vonMin = z; else F.abf.bisMin = z; i++; continue;
      }
      // Operatorwort + gesammelter Wert
      const op = WORT_OP[n];
      if (op && op !== "bis" && toks[i + 1]) {
        const teile = []; let j = i + 1;
        while (j < toks.length && (toks[j].q || !istOp(toks[j]))) { teile.push(toks[j].w); j++; if (op === "linie" || op === "nr") break; }
        if (teile.length) { setzeWert(F, op, teile.join(" ")); i = j - 1; continue; }
      }
      // Flags
      if (n === "veraltet") { F.frisch = "veraltet"; continue; }
      if (n === "aktuell") { F.frisch = "aktuell"; continue; }
    }
    // normales Wort: bekannte Linie, reine Zahl = Fahrt-ID, sonst Freitext
    if (!t.q && bekannteLinien.has(kompakt(w))) { F.linie.push(w); continue; }
    if (!t.q && /^\d{3,}$/.test(w)) { F.nr.push(w); continue; }
    F.terms.push(w);
  }
  return { filter: F, unbekannt };
}

function setzeWert(F, key, wert) {
  const v = String(wert).replace(/\uE000/g, " ").trim(); if (!v) return;
  switch (key) {
    case "linie": F.linie.push(v); break;
    case "nr": F.nr.push(v); break;
    case "ziel": F.ziel.push(v); break;
    case "von": F.von.push(v); break;
    case "halt": F.halt.push(v); break;
    case "nach": F.nach.push(v); break;
    case "status": F.status.push(v); break;
    case "quali": { for (const x of v.split(/[,/]/)) { const k = x.trim().toUpperCase(); if (QUALI[k]) F.quali.push(k); } break; }
    case "art": { for (const x of v.split(",")) { const k = ART[norm(x)]; if (k) F.art.push(k); } break; }
    case "dmin": F.dmin = zahl(v); break;
    case "dmax": F.dmax = zahl(v); break;
    case "frisch": { const n = norm(v); F.frisch = /^(ja|aktuell|1|true)$/.test(n) ? "aktuell" : /^(alt|veraltet|0|nein)$/.test(n) ? "veraltet" : null; break; }
    case "abf": { const m = /^(\d{1,2}[:.]\d{2})[-–](\d{1,2}[:.]\d{2})$/.exec(v); if (m) F.abf = { vonMin: zeitMin(m[1]), bisMin: zeitMin(m[2]) }; break; }
    default: break;
  }
}

const uniq = (a) => [...new Set(a.map((x) => String(x)))];
/** Vereinigt einen Teilfilter mit dem Zustand: Listen werden ergänzt (ohne Doppelte), Zahlen/Region/Zeit überschrieben, wenn gesetzt. */
export function merge(F, teil) {
  const R = { ...leerFilter(), ...F };
  for (const k of ["terms", "nr", "linie", "ziel", "halt", "von", "nach", "status", "quali", "art"]) R[k] = uniq([...(F[k] || []), ...(teil[k] || [])]);
  const seen = new Set(); R.abschnitt = [...(F.abschnitt || []), ...(teil.abschnitt || [])].filter((a) => { const k = norm(a.von) + ">" + norm(a.nach); if (seen.has(k)) return false; seen.add(k); return true; });
  for (const k of ["dmin", "dmax", "frisch", "abf", "region"]) R[k] = teil[k] != null ? teil[k] : F[k] ?? null;
  return R;
}

// ---------- Anwenden ----------
const haversineKm = (lon1, lat1, lon2, lat2) => {
  const R = 6371, rad = Math.PI / 180, dLat = (lat2 - lat1) * rad, dLon = (lon2 - lon1) * rad;
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(lat1 * rad) * Math.cos(lat2 * rad) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(a)));
};
export function imRegion(r, region) {
  if (!region) return true;
  if (region.typ === "kreis") return haversineKm(region.lon, region.lat, r.lon, r.lat) <= region.km;
  return r.lon >= region.w && r.lon <= region.e && r.lat >= region.s && r.lat <= region.n;
}
const minuteOfDay = (ms) => { const d = new Date(ms); return d.getHours() * 60 + d.getMinutes(); };

/** Passt ein Zug? ctx: { jetzt: ms, aktuellMin: number } */
export function passt(r, F, ctx = {}) {
  const jetzt = ctx.jetzt ?? Date.now(), aktuellMs = (ctx.aktuellMin ?? 15) * 60000;
  const linie = kompakt(r.linie), ziel = norm(r.ziel), von = norm(r.letzter), nach = norm(r.naechster), id = norm(r.id);
  if (F.linie?.length && !F.linie.some((l) => kompakt(l) === linie)) return false;
  if (F.nr?.length && !F.nr.some((x) => id.startsWith(norm(x)))) return false;
  if (F.ziel?.length && !F.ziel.some((x) => ziel.includes(norm(x)))) return false;
  if (F.von?.length && !F.von.some((x) => von.includes(norm(x)))) return false;
  if (F.nach?.length && !F.nach.some((x) => nach.includes(norm(x)))) return false;
  if (F.halt?.length && !F.halt.some((x) => von.includes(norm(x)) || nach.includes(norm(x)))) return false;
  if (F.abschnitt?.length && !F.abschnitt.some((a) => von.includes(norm(a.von)) && nach.includes(norm(a.nach)))) return false;
  for (const t of F.terms || []) { const q = norm(t); if (!(linie.includes(kompakt(t)) || ziel.includes(q) || von.includes(q) || nach.includes(q) || id.includes(q))) return false; }
  if (F.dmin != null || F.dmax != null) {
    if (!hatWert(r)) return false;
    const m = r.delay / 60;
    if (F.dmin != null && m < F.dmin) return false;
    if (F.dmax != null && m > F.dmax) return false;
  }
  if (F.status?.length && !F.status.some((s) => norm(s) === norm(r.status))) return false;
  if (F.quali?.length && !F.quali.some((k) => QUALI[k] === r.quali)) return false;
  if (F.art?.length && !F.art.includes(zugart(r.linie))) return false;
  if (F.frisch) {
    if (r.ds == null) return false;
    const frisch = jetzt - r.ds <= aktuellMs;
    if ((F.frisch === "aktuell") !== frisch) return false;
  }
  if (F.abf) {
    if (r.abf == null) return false;
    const m = minuteOfDay(r.abf), { vonMin, bisMin } = F.abf;
    if (vonMin <= bisMin ? !(m >= vonMin && m <= bisMin) : !(m >= vonMin || m <= bisMin)) return false; // Fenster über Mitternacht
  }
  if (!imRegion(r, F.region)) return false;
  return true;
}
export const anwenden = (records, F, ctx) => records.filter((r) => passt(r, F, ctx));

// ---------- Chips ----------
const fmtMin = (m) => (m % 1 === 0 ? String(m) : String(m).replace(".", ","));
const hhmm = (min) => String(Math.floor(min / 60)).padStart(2, "0") + ":" + String(min % 60).padStart(2, "0");
/** Chips für die Oberfläche: [{ id, gruppe, label }]. id dient zum Entfernen (entferne). */
export function chips(F) {
  const c = [];
  for (const x of F.terms || []) c.push({ id: "terms|" + x, gruppe: "Text", label: x });
  for (const x of F.nr || []) c.push({ id: "nr|" + x, gruppe: "Fahrt", label: x + "…" });
  for (const x of F.linie || []) c.push({ id: "linie|" + x, gruppe: "Linie", label: x });
  for (const x of F.ziel || []) c.push({ id: "ziel|" + x, gruppe: "Ziel", label: x });
  for (const x of F.von || []) c.push({ id: "von|" + x, gruppe: "Von Halt", label: x });
  for (const x of F.nach || []) c.push({ id: "nach|" + x, gruppe: "Nächster Halt", label: x });
  for (const x of F.halt || []) c.push({ id: "halt|" + x, gruppe: "Halt", label: x });
  for (const a of F.abschnitt || []) c.push({ id: "abschnitt|" + a.von + ">" + a.nach, gruppe: "Abschnitt", label: `${a.von} → ${a.nach}` });
  if (F.dmin != null || F.dmax != null) c.push({ id: "delay|", gruppe: "Verspätung", label: F.dmin != null && F.dmax != null ? `${fmtMin(F.dmin)}–${fmtMin(F.dmax)} min` : F.dmin != null ? `≥ ${fmtMin(F.dmin)} min` : `≤ ${fmtMin(F.dmax)} min` });
  for (const x of F.status || []) c.push({ id: "status|" + x, gruppe: "Status", label: x });
  for (const x of F.quali || []) c.push({ id: "quali|" + x, gruppe: "Qualität", label: x });
  for (const x of F.art || []) c.push({ id: "art|" + x, gruppe: "Zugart", label: ART_NAME[x] || x });
  if (F.frisch) c.push({ id: "frisch|", gruppe: "Frische", label: F.frisch === "aktuell" ? "aktuell" : "veraltet" });
  if (F.abf) c.push({ id: "abf|", gruppe: "Abfahrt", label: `${hhmm(F.abf.vonMin)}–${hhmm(F.abf.bisMin)}` });
  if (F.region) c.push({ id: "region|", gruppe: "Region", label: F.region.label || (F.region.typ === "kreis" ? `${F.region.km} km um Punkt` : "Rechteck") });
  return c;
}
/** Entfernt einen Chip (id aus chips()) und liefert einen neuen Filter. */
export function entferne(F, id) {
  const R = { ...leerFilter(), ...F }; const [k, ...rest] = id.split("|"); const wert = rest.join("|");
  if (["terms", "nr", "linie", "ziel", "halt", "von", "nach", "status", "quali", "art"].includes(k)) R[k] = (F[k] || []).filter((x) => String(x) !== wert);
  else if (k === "abschnitt") R.abschnitt = (F.abschnitt || []).filter((a) => a.von + ">" + a.nach !== wert);
  else if (k === "delay") { R.dmin = null; R.dmax = null; }
  else if (k === "frisch") R.frisch = null;
  else if (k === "abf") R.abf = null;
  else if (k === "region") R.region = null;
  return R;
}

// ---------- URL-Zustand (nur Hash, damit die OAuth-Weiterleitungs-URL unverändert bleibt) ----------
export function toHash(F) {
  const p = new URLSearchParams();
  const l = (k, a) => a?.length && p.set(k, a.join("|"));
  l("q", F.terms); l("nr", F.nr); l("linie", F.linie); l("ziel", F.ziel); l("von", F.von); l("nach", F.nach); l("halt", F.halt); l("status", F.status); l("quali", F.quali); l("art", F.art);
  if (F.abschnitt?.length) p.set("abs", F.abschnitt.map((a) => a.von + ">" + a.nach).join("|"));
  if (F.dmin != null) p.set("dmin", String(F.dmin)); if (F.dmax != null) p.set("dmax", String(F.dmax));
  if (F.frisch) p.set("frisch", F.frisch);
  if (F.abf) p.set("abf", F.abf.vonMin + "-" + F.abf.bisMin);
  if (F.region) p.set("region", F.region.typ === "kreis" ? ["k", F.region.lon.toFixed(4), F.region.lat.toFixed(4), F.region.km, F.region.label || ""].join(",") : ["b", F.region.w.toFixed(4), F.region.s.toFixed(4), F.region.e.toFixed(4), F.region.n.toFixed(4), F.region.label || ""].join(","));
  const s = p.toString(); return s ? "#" + s : "";
}
export function fromHash(hash) {
  const F = leerFilter(); const p = new URLSearchParams(String(hash || "").replace(/^#/, ""));
  const l = (k) => (p.get(k) ? p.get(k).split("|").filter(Boolean) : []);
  F.terms = l("q"); F.nr = l("nr"); F.linie = l("linie"); F.ziel = l("ziel"); F.von = l("von"); F.nach = l("nach"); F.halt = l("halt"); F.status = l("status");
  F.quali = l("quali").filter((x) => QUALI[x]); F.art = l("art").filter((x) => ART_NAME[x]);
  F.abschnitt = l("abs").map((x) => { const [von, nach] = x.split(">"); return { von, nach }; }).filter((a) => a.von && a.nach);
  if (p.get("dmin") != null && p.get("dmin") !== "") F.dmin = zahl(p.get("dmin")); if (p.get("dmax") != null && p.get("dmax") !== "") F.dmax = zahl(p.get("dmax"));
  F.frisch = ["aktuell", "veraltet"].includes(p.get("frisch")) ? p.get("frisch") : null;
  const a = /^(\d+)-(\d+)$/.exec(p.get("abf") || ""); if (a) F.abf = { vonMin: +a[1], bisMin: +a[2] };
  const rg = (p.get("region") || "").split(",");
  if (rg[0] === "k" && rg.length >= 4 && [rg[1], rg[2], rg[3]].every((x) => Number.isFinite(Number(x)))) F.region = { typ: "kreis", lon: +rg[1], lat: +rg[2], km: +rg[3], label: rg[4] || "" };
  if (rg[0] === "b" && rg.length >= 5 && [1, 2, 3, 4].every((i) => Number.isFinite(Number(rg[i])))) F.region = { typ: "bbox", w: +rg[1], s: +rg[2], e: +rg[3], n: +rg[4], label: rg[5] || "" };
  return F;
}

// ---------- Sortieren / Export ----------
const SORT = {
  delay: (r) => (hatWert(r) ? r.delay : -Infinity), linie: (r) => kompakt(r.linie), ziel: (r) => norm(r.ziel), halt: (r) => norm(r.naechster), id: (r) => norm(r.id),
};
export function sortieren(records, key = "delay", richtung = -1) {
  const f = SORT[key] || SORT.delay;
  return [...records].sort((a, b) => { const x = f(a), y = f(b); return (x < y ? -1 : x > y ? 1 : 0) * richtung; });
}
const csvZelle = (v) => { let s = String(v ?? ""); if (/^[=+\-@\t\r]/.test(s)) s = "'" + s; return /[";\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
/** CSV mit Semikolon (Excel de-DE). Kopfzeilen nennen Datenstand und den Hinweis „berechnet, keine GPS-Messung“. */
export function toCsv(records, meta) {
  const kopf = ["Fahrt-ID", "Linie", "Ziel", "Status", "Qualität", "Verspätung_min", "Letzter Halt", "Nächster Halt", "Länge", "Breite", "Datenstand Zug"];
  const q = { echtzeit: "A", veraltet: "B", fahrplan: "C" };
  const zeilen = [
    ["# Jeder Zug. Jetzt. – Suchergebnis"], [`# Datenstand: ${meta.datenstand}`], [`# Filter: ${meta.filter || "(keiner)"}`], ["# Positionen sind berechnet, keine GPS-Messung. Verspätung leer = kein belastbarer Wert (nur Fahrplan)."],
    kopf,
    ...records.map((r) => [r.id, r.linie, r.ziel, r.status, q[r.quali] || r.quali, hatWert(r) ? Math.round(r.delay / 6) / 10 : "", r.letzter, r.naechster, r.lon?.toFixed?.(5) ?? "", r.lat?.toFixed?.(5) ?? "", r.ds ? new Date(r.ds).toISOString() : ""]),
  ];
  return "﻿" + zeilen.map((z) => z.map(csvZelle).join(";")).join("\r\n");
}

/** Auswahllisten aus den Daten (für Auto-Vervollständigung): { linien[], halte[], ziele[], status[] }, sortiert. */
export function vorschlagsListen(records) {
  const l = new Set(), h = new Set(), z = new Set(), s = new Set();
  for (const r of records) { if (r.linie) l.add(r.linie); if (r.letzter) h.add(r.letzter); if (r.naechster) h.add(r.naechster); if (r.ziel) { z.add(r.ziel); h.add(r.ziel); } if (r.status) s.add(r.status); }
  const sort = (a) => [...a].sort((x, y) => x.localeCompare(y, "de"));
  return { linien: sort(l), halte: sort(h), ziele: sort(z), status: sort(s) };
}
export const normLinienSet = (linien) => new Set(linien.map(kompakt));
