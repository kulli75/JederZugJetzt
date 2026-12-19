// Netzkarte – Ablauf: Anmeldung (ArcGIS Online) prüfen → Live-Daten laden → Karte + Darstellungsmodus → Netzlinien nachladen → Assistent.
// Ohne Anmeldung nur das Anmelde-Tor, keine Daten. Texte aus Daten immer per textContent (nie innerHTML).
import { cfg, S0, S1, findTrip, hatWert, hotspots, kpis, klasse, minText, worstLines, zahl } from "./tools.js";
import { fmtStand, ladeLive } from "./daten.js";
import { prepareAuthentication } from "./auth.js";
import { baueAssistent, regelChat } from "./assistent.js";
import { baueNetz, ladeBetriebsstellen, ladeNetzGeometrie, ladeNetzlinien } from "./netz_daten.js";
import { berechneKomponenten, graphBauer } from "./netz_graph.js";
import { Abbildung } from "./netz_abschnitte.js";
import {
  basisInfo, flugZu, flugZuDeutschland, flugZuRecords, hineinZoomen, holeAnsicht, initKarte, modusListe, onZugKlick,
  onMeldung, registriereModus, setzeAbbildung, setzeOption, setzeBasisNetz, setzeBottom, setzeExtra, setzeFokus, setzeModus, verfuegbareExtras, zeichne,
} from "./karte_netz.js";
import * as neon from "./modus_neon.js";
import * as dichte from "./modus_dichte.js";
import * as abschnitt from "./modus_abschnitt.js";
import * as hex from "./modus_hex.js";
import * as bewegung from "./modus_bewegung.js";

const $ = (id) => document.getElementById(id);
const h = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text !== undefined) e.textContent = text; return e; };
const mobil = () => matchMedia("(max-width: 760px)").matches;
const dez = (v) => Number(v).toLocaleString("de-DE", { minimumFractionDigits: 1, maximumFractionDigits: 1 });

let store = { records: [], datenstand: null, label: "" };
let fokus = { typ: "alle" };
let tabLage = "hot";
let auth = null, signedIn = false, kartenBereit = false, modusId = "neon";

function toast(text, ms = 6000) { const t = $("toast"); t.textContent = text; t.hidden = false; clearTimeout(toast.t); toast.t = setTimeout(() => (t.hidden = true), ms); }

// ---------- Kopf, Tor ----------
function renderStatus() {
  const pill = $("modusPill"), alter = store.datenstand ? (Date.now() - store.datenstand) / 60000 : Infinity, alt = alter > cfg.aktuellMin;
  pill.hidden = false; pill.className = "pill " + (alt ? "alt" : "live"); pill.querySelector("b").textContent = alt ? "LIVE · DATEN VERALTET" : "LIVE";
  $("loginBtn").hidden = !(auth && signedIn);
}
function zeigeTor(text, knoepfe = []) {
  $("gate").hidden = false; $("gateText").textContent = text;
  const box = $("gateBtns"); box.replaceChildren();
  for (const k of knoepfe) { const b = h("button", k.primaer ? "btn" : "btn sek", k.label); b.type = "button"; b.addEventListener("click", k.fn); box.append(b); }
}
async function meldeAn() {
  try { await auth.signIn(); } catch (e) { zeigeTor("Anmeldung nicht möglich: " + (e?.message || "Fehler"), [{ label: "Erneut versuchen", fn: meldeAn, primaer: true }]); }
}

// ---------- Anzeige ----------
function renderKpis() {
  const k = kpis(store.records);
  $("kQuote").textContent = k.quote == null ? "–" : Math.round(k.quote * 100) + " %";
  $("kAvg").textContent = k.avg == null ? "–" : (k.avg < 0 ? "−" : "+") + dez(Math.abs(k.avg) / 60) + " min";
  $("kStark").textContent = zahl(k.stark); $("kN").textContent = zahl(k.nWert);
  $("kStand").textContent = store.datenstand ? new Date(store.datenstand).toLocaleTimeString("de-DE") : "–";
  $("kStand").title = "Datenstand " + fmtStand(store.datenstand) + " · Live-Layer · Positionen berechnet, keine GPS-Messung";
  for (const [id, v] of [["lS0", S0 / 60], ["lS0b", S0 / 60], ["lS1", S1 / 60], ["lS1b", S1 / 60]]) $(id).textContent = String(v);
}
function renderListe() {
  const ol = $("liste"); ol.replaceChildren();
  $("tabHot").setAttribute("aria-selected", String(tabLage === "hot")); $("tabLin").setAttribute("aria-selected", String(tabLage === "lin"));
  if (tabLage === "hot") {
    const arr = hotspots(store.records, 8);
    if (!arr.length) { ol.append(h("li", "empty", "Aktuell kein Abschnitt mit mindestens zwei Zügen und auffälliger mittlerer Verspätung.")); return; }
    for (const x of arr) {
      const li = h("li"), b = h("button", "row"); b.type = "button";
      b.setAttribute("aria-pressed", String(fokus.typ === "abschnitt" && fokus.von === x.von && fokus.nach === x.nach));
      const t = h("span", "t", `${x.von} → ${x.nach}`); t.append(h("small", "", `${x.n} Züge · Linien ${x.linien.slice(0, 4).join(", ")}`));
      b.append(t, h("span", "v" + (x.avg >= S1 ? " red" : ""), "Ø " + minText(x.avg)));
      b.addEventListener("click", () => waehle(`${x.von} → ${x.nach}`, { typ: "abschnitt", von: x.von, nach: x.nach }, store.records.filter((r) => r.letzter === x.von && r.naechster === x.nach)));
      li.append(b); ol.append(li);
    }
  } else {
    const arr = worstLines(store.records, 8);
    if (!arr.length) { ol.append(h("li", "empty", "Zu wenige Züge mit Echtzeitwert für ein Ranking.")); return; }
    for (const e of arr) {
      const li = h("li"), b = h("button", "row"); b.type = "button";
      b.setAttribute("aria-pressed", String(fokus.typ === "linie" && fokus.linie === e.linie));
      const t = h("span", "t", e.linie); t.append(h("small", "", `${e.n} Züge · Ø, mind. ${cfg.mindestZuegeLinie} mit Wert`));
      b.append(t, h("span", "v" + (e.avg >= S1 ? " red" : e.avg < S0 ? " blue" : ""), minText(e.avg)));
      b.addEventListener("click", () => waehle("Linie " + e.linie, { typ: "linie", linie: e.linie }, store.records.filter((r) => r.linie === e.linie)));
      li.append(b); ol.append(li);
    }
  }
}
function renderAlles() { renderStatus(); renderKpis(); renderListe(); if (kartenBereit) zeichne(store.records, fokus); }

// ---------- Auswahl, Zug-Karte ----------
function zeigeChip(text) { $("auswahlText").textContent = text; $("auswahl").hidden = !text; }
function schliesseLage() { document.body.dataset.lage = "zu"; $("lageBtn").setAttribute("aria-expanded", "false"); $("lageBtn").textContent = "Lage ▲"; }
async function waehle(label, f, recs) {
  fokus = f; zeigeChip(label); $("zugKarte").hidden = true; if (mobil()) schliesseLage();
  setzeFokus(fokus); renderListe(); await flugZuRecords(recs);
}
async function zuruecksetzen() {
  fokus = { typ: "alle" }; zeigeChip(""); $("zugKarte").hidden = true; setzeFokus(fokus); renderListe(); await flugZuDeutschland();
}
function zeigeZug(r, fliegen = true) {
  fokus = { typ: "zug", id: r.id }; zeigeChip(`Zug ${r.linie} → ${r.ziel}`);
  const k = klasse(r), el = $("zugDelay");
  $("zugKlasse").textContent = { ok: "PÜNKTLICH", leicht: "LEICHT VERSPÄTET", stark: "STARK VERSPÄTET", unsicher: "UNSICHER · NUR FAHRPLAN" }[k];
  $("zugTitel").textContent = `${r.linie} → ${r.ziel}`;
  el.className = "delay " + k; el.textContent = hatWert(r) ? minText(r.delay) : "Verspätung unbekannt";
  $("zugZwischen").textContent = `zwischen ${r.letzter || "–"} und ${r.naechster || "–"}`;
  $("zugQ").textContent = { echtzeit: "A · aktuelle Prognose", veraltet: "B · ältere Prognose", fahrplan: "C · nur Sollfahrplan" }[r.quali] || r.quali;
  $("zugStand").textContent = "Datenstand " + fmtStand(r.ds || store.datenstand);
  $("zugKarte").hidden = false; if (mobil()) schliesseLage();
  setzeFokus(fokus); renderListe();
  if (fliegen) flugZu(r.lon, r.lat, 10);
}

// ---------- Darstellungsmodi ----------
function baueModi() {
  const box = $("modiBtns"); box.replaceChildren();
  for (const m of modusListe()) {
    const b = h("button"); b.type = "button"; b.dataset.id = m.id; b.append(h("b", "", m.name), h("small", "", m.kurz));
    b.addEventListener("click", () => wechsle(m.id)); box.append(b);
  }
}
async function wechsle(id) {
  modusId = id; { const el = $("modusStatus"); if (el) el.textContent = ""; $("optBox").hidden = id !== "abschnitt"; $("modusDiag").hidden = true; }
  for (const b of $("modiBtns").children) b.setAttribute("aria-pressed", String(b.dataset.id === id));
  const info = modusListe().find((m) => m.id === id); $("modusHinweis").textContent = info?.hinweis || "";
  try { await setzeModus(id); } catch (e) { console.error("[modus]", id, e); toast("Darstellung „" + (info?.name || id) + "“ konnte nicht aktiviert werden: " + (e?.message || "Fehler")); }
  const u = new URL(location.href); u.searchParams.set("modus", id); history.replaceState(null, "", u);
}

// ---------- Netzlinien ----------
/**
 * Test ohne Anmeldung (cfg.netzTest): SYNTHETISCHES Netz aus den Records, ausdrücklich „TESTDATEN“, keine Gleise.
 * Je Abschnitt eine gekrümmte Linie zwischen den geschätzten Halten (damit Abschnitte, die dem Netz folgen, von geraden Linien unterscheidbar sind);
 * Betriebsstellen = Halte mit ~200 m Versatz, 10 % fehlen absichtlich (Rückfall-Test), 20 % mit abweichender Schreibweise.
 */
async function testNetz() {
  const [FeatureLayer, G] = await $arcgis.import(["@arcgis/core/layers/FeatureLayer.js", "@arcgis/core/Graphic.js"]);
  const net = baueNetz(store.records);
  const hash = (s) => { let x = 0; for (const c of s) x = (x * 31 + c.charCodeAt(0)) >>> 0; return x; };
  const source = net.abschnitte.map((a, i) => {
    const dx = a.b.lon - a.a.lon, dy = a.b.lat - a.a.lat, vz = hash(a.key) % 2 ? 1 : -1, amp = 0.14 * vz;
    const pts = [[a.a.lon, a.a.lat]];
    for (const t of [0.2, 0.4, 0.6, 0.8]) { const o = amp * Math.sin(Math.PI * t); pts.push([a.a.lon + dx * t - dy * o, a.a.lat + dy * t + dx * o]); }
    pts.push([a.b.lon, a.b.lat]);
    return new G({ geometry: { type: "polyline", paths: [pts], spatialReference: { wkid: 4326 } }, attributes: { OBJECTID: i + 1 } });
  });
  const layer = new FeatureLayer({ source, objectIdField: "OBJECTID", fields: [{ name: "OBJECTID", type: "oid" }], geometryType: "polyline", spatialReference: { wkid: 4326 }, title: "TESTDATEN Streckennetz" });
  const bst = [];
  for (const h of net.halte) {
    const r = hash(h.name) % 10; if (r === 0) continue;
    const name = r < 3 ? h.name.replace(/ Hbf$/, "") + " (Test)" : h.name;
    bst.push(new G({ geometry: { type: "point", x: h.lon + 0.002, y: h.lat + 0.001, spatialReference: { wkid: 4326 } }, attributes: { OBJECTID: bst.length + 1, NAME: name } }));
  }
  const knoten = new FeatureLayer({ source: bst, objectIdField: "OBJECTID", fields: [{ name: "OBJECTID", type: "oid" }, { name: "NAME", type: "string" }], geometryType: "point", spatialReference: { wkid: 4326 }, title: "TESTDATEN Betriebsstellen" });
  return { layer, knoten, extras: {}, quelle: "testdaten", diag: { hinweis: "synthetisch aus Records, keine Gleisgeometrie" } };
}
function diagText(d) {
  const L = d?.layer; if (!L) return "";
  const namen = { netz: "Streckennetz", knoten: "Betriebsstellen", tunnel: "Tunnel", bruecken: "Eisenbahnbrücken", bue: "Bahnübergänge" };
  return Object.entries(L).map(([k, v]) => !v ? `${namen[k]}: nicht gefunden` : v.fehler ? `${v.titel}: Fehler` : `${v.titel}: ${v.geometryType}, ${v.anzahl ?? "?"} Objekte, ${v.felder.length} Felder (${v.felder.slice(0, 6).map((f) => f.split(":")[0]).join(", ")}${v.felder.length > 6 ? ", …" : ""})`).join(" · ");
}
function baueExtras() {
  let box = $("extras"); if (box) box.remove();
  const liste = verfuegbareExtras(); if (!liste.length) return;
  box = h("div", "extras"); box.id = "extras"; box.append(h("p", "mono k", "Zusatzebenen (optional)"));
  for (const x of liste) {
    const b = h("button", "chipx", x.titel); b.type = "button"; b.setAttribute("aria-pressed", "false");
    b.addEventListener("click", () => { const an = b.getAttribute("aria-pressed") !== "true"; b.setAttribute("aria-pressed", String(an)); setzeExtra(x.key, an); });
    box.append(b);
  }
  $("modi").append(box);
}
function netzText(q) {
  return {
    web_map: "Netzlinien: Web Map (Item " + cfg.netzItemId.slice(0, 8) + "…), Layer „Streckennetz“ und „Betriebsstellen“.",
    db_netz_service: "Netzlinien: Feature Service DB_Netz (ArcGIS Online).",
    portal_item: "Netzlinien: Portal-Item " + cfg.netzItemId.slice(0, 8) + "… (DB_Netz).",
    testdaten: "TESTDATEN: synthetische Linien aus den Zugdaten, keine Gleise.",
  }[q] || "Rückfall: abgeleitete Verbindungen zwischen geschätzten Halten, keine Gleisgeometrie.";
}
async function ladeNetz() {
  $("netzHinweis").textContent = "Netzlinien werden geladen …";
  let res;
  try { res = cfg.netzTest ? await testNetz() : await ladeNetzlinien(); } catch (e) { console.warn("[netz]", e); res = { layer: null, quelle: null, diag: { fehler: String(e?.message || e) } }; }
  setzeBasisNetz(res);
  $("netzHinweis").textContent = netzText(res.quelle) + (res.quelle === "web_map" ? " " + diagText(res.diag) : "");
  baueExtras();
  if (!res.layer) toast("Netzlinien konnten nicht geladen werden – Rückfall auf abgeleitete Verbindungen.", 7000);
  await wechsle(modusId); // Modus mit den (neuen) Basislinien neu aufbauen
  baueNetzGraph(res); // im Hintergrund, Modus „Abschnitts-Netz“ nutzt bis dahin den Rückfall
}

// ---------- Netzgraph im Hintergrund (für Modus „Abschnitts-Netz“) ----------
const statusText = (t, d) => {
  const an = modusId === "abschnitt", el = $("modusStatus"), dg = $("modusDiag"), opt = $("optBox");
  if (el) el.textContent = an ? t : ""; if (opt) opt.hidden = !an;
  if (dg) { dg.hidden = !(an && d); if (an && d != null) $("modusDiagText").textContent = d; }
};
async function baueNetzGraph(res) {
  if (!res.layer) { setzeAbbildung({ status: "aus" }); return; }
  const diag = { quelle: res.quelle };
  try {
    setzeAbbildung({ status: "laedt", text: "Streckennetz wird geladen …" }); statusText("Streckennetz wird geladen … bis dahin gerade Verbindungen (gestrichelt).");
    const fort = (t) => statusText(`${t} … bis dahin gerade Verbindungen (gestrichelt).`);
    const t0 = performance.now();
    const geo = await ladeNetzGeometrie(res.layer, fort); diag.geometrie = { ...geo.zahl, ms: geo.dauerMs };
    if (!geo.polylinien.length) throw new Error("Streckennetz liefert keine Linien");
    const b = graphBauer();
    for (let i = 0; i < geo.polylinien.length; i += 1500) { b.fuegeHinzu(geo.polylinien.slice(i, i + 1500)); fort(`Netzgraph ${Math.min(i + 1500, geo.polylinien.length)} von ${geo.polylinien.length} Linien`); await new Promise((r) => setTimeout(r, 0)); }
    const g = b.fertig(); diag.graph = { ...g.zahl, komponenten: berechneKomponenten(g).anzahl };
    let bst = [];
    if (res.knoten) {
      try { const r = await ladeBetriebsstellen(res.knoten, fort); bst = r.liste; diag.betriebsstellen = { ...r.zahl, felder: r.felder, ms: r.dauerMs, hinweis: r.hinweis }; }
      catch (e) { diag.betriebsstellen = { fehler: String(e?.message || e) }; console.warn("[netz] Betriebsstellen", e); }
    }
    diag.gesamtMs = Math.round(performance.now() - t0);
    console.info("[netz] Graph bereit", JSON.stringify(diag)); window.__netzDiag = diag;
    setzeAbbildung({ status: "bereit", abbildung: new Abbildung(g, bst), text: "" });
    $("netzHinweis").textContent += ` Graph: ${g.zahl.knoten} Knoten, ${g.zahl.segmente} Kanten, ${diag.graph.komponenten} Teilnetz(e), ${bst.length} Betriebsstellen (${diag.gesamtMs} ms).`;
  } catch (e) {
    console.warn("[netz] Graph", e); diag.fehler = String(e?.message || e); window.__netzDiag = diag;
    setzeAbbildung({ status: "fehler", text: "Streckennetz nicht ladbar (" + (e?.message || "Fehler") + ")" });
  }
}

// ---------- Start ----------
async function boot() {
  const wunsch = new URLSearchParams(location.search).get("modus"); if (wunsch) modusId = wunsch;
  $("tabHot").addEventListener("click", () => { tabLage = "hot"; renderListe(); });
  $("tabLin").addEventListener("click", () => { tabLage = "lin"; renderListe(); });
  $("lageBtn").addEventListener("click", () => {
    const auf = document.body.dataset.lage !== "auf"; document.body.dataset.lage = auf ? "auf" : "zu";
    $("lageBtn").setAttribute("aria-expanded", String(auf)); $("lageBtn").textContent = auf ? "Lage ▼" : "Lage ▲";
  });
  $("auswahl").addEventListener("click", zuruecksetzen); $("zugX").addEventListener("click", zuruecksetzen);
  $("kiFab").addEventListener("click", () => { document.body.classList.add("ki-open"); $("kiFab").setAttribute("aria-expanded", "true"); });
  $("kiClose").addEventListener("click", () => { document.body.classList.remove("ki-open"); $("kiFab").setAttribute("aria-expanded", "false"); });
  $("loginBtn").addEventListener("click", () => { auth?.signOut(); location.reload(); });
  for (const m of [neon, dichte, abschnitt, hex, bewegung]) registriereModus(m);
  onMeldung(statusText);
  $("optUnverortet").addEventListener("click", (e) => { const an = e.currentTarget.getAttribute("aria-pressed") !== "true"; e.currentTarget.setAttribute("aria-pressed", String(an)); setzeOption("zeigeUnverortet", an); });
  baueModi();
  if (!modusListe().some((m) => m.id === modusId)) modusId = "neon";

  // Kein Warten auf das Maps SDK vor Anmeldung und Datenabruf: Karte, Anmeldung und Daten starten parallel
  // (vorher blockierte `await whenDefined("arcgis-map")` den ganzen Start, wenn das SDK vom CDN langsam oder gar nicht kam).
  $("gateText").textContent = "Anmeldung und Daten werden vorbereitet …";
  // Die Karte lädt Calcite-/t9n-Dateien nach; einzelne Abrufe vom CDN scheitern gelegentlich ("Failed to fetch dynamically imported module"). Darum bis zu 3 Versuche.
  const startKarte = async () => {
    let letzter;
    for (let i = 1; i <= 3; i++) {
      try { return await Promise.race([customElements.whenDefined("arcgis-map").then(() => initKarte($("karte"))), new Promise((_, rej) => setTimeout(() => rej(new Error("Zeitüberschreitung beim Laden der Karte")), 60000))]); }
      catch (e) { letzter = e; console.warn(`[karte] Start-Versuch ${i} fehlgeschlagen:`, e?.message || e); await new Promise((r) => setTimeout(r, 1500)); }
    }
    throw letzter;
  };
  const karteP = startKarte().then(() => {
    kartenBereit = true;
    onZugKlick((id, extra) => {
      if (extra?.aggregat) { hineinZoomen(extra.punkt); return; }
      const r = id == null ? null : findTrip(store.records, id);
      if (r) zeigeZug(r); else if (fokus.typ === "zug") zuruecksetzen();
    });
  }).catch((e) => { console.error("[karte]", e); toast("Karte konnte nicht geladen werden: " + (e?.message || "Fehler")); });
  setzeBottom(mobil() ? 190 : null); addEventListener("resize", () => setzeBottom(mobil() ? 190 : null));

  if (!cfg.appId) { zeigeTor("Es ist keine Client-ID konfiguriert (config.js). Ohne Anmeldung gibt es keine Daten."); return; }
  try { auth = await prepareAuthentication(); signedIn = !!(await auth.findCredential()); }
  catch (e) { console.warn("[auth]", e); zeigeTor("Die Anmeldung konnte nicht vorbereitet werden: " + (e?.message || "Fehler")); return; }
  if (!signedIn) { zeigeTor("Diese App zeigt Live-Daten aus ArcGIS Online (Organisation sandbox-esridech). Bitte melde dich mit deinem Konto an.", [{ label: "Mit ArcGIS Online anmelden", fn: meldeAn, primaer: true }]); return; }
  try {
    const s = await ladeLive();
    if (!s.records.length) throw new Error(`Der Layer liefert keine Züge mit Position (abgefragt: ${s.diag.abgefragt}).`);
    store = s; toast(`Live: ${s.diag.abgefragt} Züge, ${s.diag.mitWert} mit Verspätungswert. Datenstand ${fmtStand(s.datenstand)}`, 8000);
  } catch (e) {
    console.warn("[live]", e);
    zeigeTor("Live-Daten konnten nicht geladen werden: " + (e?.message || "Fehler"), [{ label: "Erneut versuchen", fn: () => location.reload(), primaer: true }, { label: "Mit anderem Konto anmelden", fn: () => { auth.signOut(); location.reload(); }, primaer: false }]);
    return;
  }
  $("gate").hidden = true; renderAlles(); // Tor sofort weg, KPIs/Listen stehen unabhängig von der Karte
  await karteP; if (!kartenBereit) { toast("Die Karte konnte nicht gestartet werden. Bitte Seite neu laden.", 12000); return; }
  renderAlles();
  await wechsle(modusId); // sofort mit abgeleiteten Verbindungen sichtbar, Netzlinien folgen
  ladeNetz();
  window.__netz = { holeAnsicht, basisInfo, wechsle, store: () => store, halte: () => baueNetz(store.records).halte.map((h) => [h.name, h.lon, h.lat, h.posQuelle]) };

  $("kiHost").classList.add("calcite-mode-dark");
  const assistOpts = {
    live: true, getStore: () => store, zeigeZug: (r) => zeigeZug(r),
    onFehler: (msg) => {
      const hint = $("kiHinweis"); hint.textContent = "KI-Assistent meldet einen Fehler: " + msg + " "; hint.style.color = "var(--rot)";
      const b = h("button", "btn", "Ohne KI weiter"); b.type = "button"; b.addEventListener("click", () => { regelChat($("kiHost"), assistOpts, "REGELBASIERT · OHNE KI · Esri-Assistent hat einen Fehler gemeldet"); hint.textContent = "Regelbasierte Antworten ohne Sprachmodell."; hint.style.color = ""; });
      hint.append(b);
    },
  };
  const form = await baueAssistent($("kiHost"), assistOpts);
  $("kiHinweis").textContent = form === "esri" ? "Esri-KI-Assistent (Beta), Agent „Zuglage“. Antworten nennen den Datenstand; Zahlen stammen aus Berechnungen." : "Regelbasierte Antworten ohne Sprachmodell (der Esri-Assistent konnte nicht starten).";
  setInterval(async () => {
    try { const s = await ladeLive(); if (s.records.length) { store = s; renderAlles(); } } catch (e) { console.warn("[refresh]", e); toast("Aktualisierung fehlgeschlagen, letzter Stand bleibt sichtbar."); }
  }, cfg.refreshS * 1000);
}
boot().catch((e) => { console.error(e); zeigeTor("Fehler beim Start: " + (e?.message || e)); });





