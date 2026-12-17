// Glas – Ablauf: Anmeldung (ArcGIS Online) prüfen → Live-Daten laden → Glas-Karten rendern → Karte steuern → Assistent.
// Ohne Anmeldung: nur das Anmelde-Tor, keine Daten. Alle Texte aus Daten per textContent (nie innerHTML).
import { cfg, S0, S1, bestLines, delayed, findTrip, hatWert, hotspots, kpis, klasse, minText, worstLines, zahl } from "./tools.js";
import { fmtStand, ladeLive } from "./daten.js";
import { prepareAuthentication } from "./auth.js";
import { flugZu, flugZuDeutschland, flugZuRecords, initKarte, onZugKlick, setzeBottom, setzeFokus, zeichne } from "./karte.js";
import { baueAssistent, regelChat } from "./assistent.js";

const $ = (id) => document.getElementById(id);
const h = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text !== undefined) e.textContent = text; return e; };
const reduziert = matchMedia("(prefers-reduced-motion: reduce)").matches;
const mobil = () => matchMedia("(max-width: 760px)").matches;
const UMFANG = 2 * Math.PI * 58;

let store = { records: [], modus: "live", datenstand: null, label: "" };
let fokus = { typ: "alle" };
let linienTab = "worst";
let auth = null, signedIn = false, kartenBereit = false;

function toast(text, ms = 6000) { const t = $("toast"); t.textContent = text; t.hidden = false; clearTimeout(toast.t); toast.t = setTimeout(() => (t.hidden = true), ms); }
function tween(el, to, fmt = (v) => String(Math.round(v)), dur = 1200) {
  const from = Number(el.dataset.v ?? 0); el.dataset.v = String(to);
  if (reduziert || from === to) { el.textContent = fmt(to); return; }
  const t0 = performance.now();
  const step = (t) => { const p = Math.min(1, (t - t0) / dur), e = 1 - Math.pow(1 - p, 3); el.textContent = fmt(from + (to - from) * e); if (p < 1) requestAnimationFrame(step); };
  requestAnimationFrame(step);
}
const dez = (v) => Number(v).toLocaleString("de-DE", { minimumFractionDigits: 1, maximumFractionDigits: 1 });
const ganz = (v) => zahl(Math.round(v));

// ---------- Bottom-Sheet (Mobil) ----------
const SNAPS = { peek: () => 176, half: () => Math.round(innerHeight * 0.52), full: () => Math.round(innerHeight * 0.88) };
let snap = "peek";
function setSnap(s) {
  snap = s; document.body.dataset.snap = s;
  const px = SNAPS[s]();
  document.body.style.setProperty("--sheet-px", px + "px");
  setzeBottom(mobil() ? Math.min(px, Math.round(innerHeight * 0.6)) : null);
}
function initSheet() {
  const panel = $("panel"), handle = $("handle");
  let y0 = 0, h0 = 0, t0 = 0, aktiv = false;
  handle.addEventListener("pointerdown", (e) => { aktiv = true; y0 = e.clientY; h0 = panel.offsetHeight; t0 = performance.now(); panel.classList.add("drag"); handle.setPointerCapture(e.pointerId); });
  handle.addEventListener("pointermove", (e) => { if (!aktiv) return; panel.style.height = Math.max(110, Math.min(innerHeight * 0.92, h0 + (y0 - e.clientY))) + "px"; });
  const ende = (e) => {
    if (!aktiv) return; aktiv = false; panel.classList.remove("drag");
    const hNow = panel.offsetHeight, v = (h0 + (y0 - e.clientY) - h0) / Math.max(1, performance.now() - t0); // px/ms, >0 = nach oben
    panel.style.height = "";
    const ziel = hNow + v * 160;
    const best = Object.keys(SNAPS).reduce((a, k) => (Math.abs(SNAPS[k]() - ziel) < Math.abs(SNAPS[a]() - ziel) ? k : a), "peek");
    setSnap(Math.abs(e.clientY - y0) < 6 ? (snap === "peek" ? "half" : snap === "half" ? "full" : "peek") : best); // Tippen wechselt reihum
  };
  handle.addEventListener("pointerup", ende); handle.addEventListener("pointercancel", ende);
  addEventListener("resize", () => setSnap(snap));
  setSnap("peek");
}
function setTab(t) {
  document.body.dataset.tab = t;
  document.querySelectorAll("#panel .tabs button").forEach((b) => b.setAttribute("aria-selected", String(b.dataset.t === t)));
  if (mobil() && snap === "peek") setSnap("half");
  if (!mobil() && t === "ki") document.body.classList.add("ki-open");
}

// ---------- Kopfzeile / Anmelde-Tor ----------
function renderStatus() {
  const pill = $("modusPill"), alter = store.datenstand ? (Date.now() - store.datenstand) / 60000 : Infinity, alt = alter > cfg.aktuellMin;
  pill.hidden = false; pill.className = "pill " + (alt ? "alt" : "live"); pill.querySelector("b").textContent = alt ? "LIVE · DATEN VERALTET" : "LIVE";
  $("heroStand").textContent = `Datenstand ${fmtStand(store.datenstand)} · Live-Layer · Positionen berechnet, keine GPS-Messung`;
  const btn = $("loginBtn"); btn.hidden = !(auth && signedIn);
}
function zeigeTor(text, knoepfe = []) {
  $("gate").hidden = false; $("gateText").textContent = text;
  const box = $("gateBtns"); box.replaceChildren();
  for (const k of knoepfe) { const b = h("button", k.primaer ? "btn" : "btn sek", k.label); b.type = "button"; b.addEventListener("click", k.fn); box.append(b); }
}
async function meldeAn() {
  try { await auth.signIn(); } catch (e) { zeigeTor("Anmeldung nicht möglich: " + (e?.message || "Fehler"), [{ label: "Erneut versuchen", fn: meldeAn, primaer: true }]); }
}

// ---------- Karten ----------
function renderKpis() {
  const k = kpis(store.records);
  $("heroSchwelle").textContent = String(S0 / 60);
  if (k.quote == null) { $("heroZahl").textContent = "–"; $("ringFg").style.strokeDashoffset = String(UMFANG); } else {
    tween($("heroZahl"), Math.round(k.quote * 100)); $("ringFg").style.strokeDashoffset = String(UMFANG * (1 - k.quote));
  }
  tween($("heroN"), k.nWert, ganz);
  const pct = (n) => (k.nWert ? Math.round((n / k.nWert) * 100) + " %" : "–");
  tween($("nOk"), k.ok, ganz); tween($("nLeicht"), k.leicht, ganz); tween($("nStark"), k.stark, ganz);
  $("lOk").textContent = `${pct(k.ok)} · < ${S0 / 60} min`; $("lLeicht").textContent = `${pct(k.leicht)} · ${S0 / 60}–${S1 / 60} min`; $("lStark").textContent = `${pct(k.stark)} · ab ${S1 / 60} min`;
  const bar = $("bar").children, w = (n) => (k.nWert ? (n / k.nWert) * 100 : 0) + "%";
  requestAnimationFrame(() => { bar[0].style.width = w(k.ok); bar[1].style.width = w(k.leicht); bar[2].style.width = w(k.stark); });
  $("sAvg").textContent = k.avg == null ? "–" : (k.avg < 0 ? "−" : "+") + dez(Math.abs(k.avg) / 60) + " min";
  $("sMax").textContent = k.max ? minText(k.max.delay) : "–"; $("sMaxSub").textContent = k.max ? `${k.max.linie} nach ${k.max.ziel}` : "";
  $("sFp").textContent = zahl(k.nFahrplan);
}
function renderTicker() {
  const t = $("tickerTrack"); t.replaceChildren();
  const arr = delayed(store.records, S1 / 60, null, 14).liste;
  if (!arr.length) { t.append(h("span", "", "Aktuell keine stark verspäteten Züge im Datenbestand")); return; }
  const mk = () => arr.map((r) => { const s = h("span"); s.append(h("b", "", r.linie), ` → ${r.ziel} `, h("span", "s", minText(r.delay))); return s; });
  t.append(...mk(), ...mk());
}
function renderHotspots() {
  const ol = $("hotspots"); ol.replaceChildren();
  const arr = hotspots(store.records, 6);
  if (!arr.length) { ol.append(h("li", "empty", "Aktuell kein Abschnitt mit mindestens zwei Zügen und auffälliger mittlerer Verspätung.")); return; }
  for (const x of arr) {
    const li = h("li"), b = h("button", "row"); b.type = "button";
    b.setAttribute("aria-pressed", String(fokus.typ === "abschnitt" && fokus.von === x.von && fokus.nach === x.nach));
    const t = h("span", "t", `${x.von} → ${x.nach}`); t.append(h("small", "", `${x.n} Züge · Linien ${x.linien.slice(0, 4).join(", ")}`));
    b.append(t, h("span", "v" + (x.avg >= S1 ? " red" : ""), "Ø " + minText(x.avg)));
    b.addEventListener("click", () => waehle(`${x.von} → ${x.nach}`, { typ: "abschnitt", von: x.von, nach: x.nach }, store.records.filter((r) => r.letzter === x.von && r.naechster === x.nach)));
    li.append(b); ol.append(li);
  }
}
function renderLinien() {
  const ol = $("linien"); ol.replaceChildren();
  const arr = (linienTab === "worst" ? worstLines : bestLines)(store.records, 7);
  $("linienHinweis").textContent = `Ø, mind. ${cfg.mindestZuegeLinie} Züge mit Wert`;
  if (!arr.length) { ol.append(h("li", "empty", "Zu wenige Züge mit Echtzeitwert für ein Ranking.")); return; }
  const maxAvg = Math.max(...arr.map((e) => Math.max(e.avg, 60)));
  for (const e of arr) {
    const li = h("li"), b = h("button", "row"); b.type = "button";
    b.setAttribute("aria-pressed", String(fokus.typ === "linie" && fokus.linie === e.linie));
    const t = h("span", "t", e.linie); t.append(h("small", "", `${e.n} Züge`));
    const mini = h("span", "mini"), fill = h("i"); fill.style.width = Math.max(4, (Math.max(e.avg, 0) / maxAvg) * 100) + "%"; if (e.avg < S0) fill.style.background = "var(--net)"; else if (e.avg >= S1) fill.style.background = "var(--rot)"; mini.append(fill);
    b.append(t, mini, h("span", "v" + (e.avg >= S1 ? " red" : e.avg < S0 ? " blue" : ""), minText(e.avg)));
    b.addEventListener("click", () => waehle("Linie " + e.linie, { typ: "linie", linie: e.linie }, store.records.filter((r) => r.linie === e.linie)));
    li.append(b); ol.append(li);
  }
}
function renderQuellen() { $("rS0").textContent = String(S0 / 60); $("rS1").textContent = String(S1 / 60); $("quelle").textContent = cfg.quelle + " · Datenquelle: " + store.label; }
function renderAlles() { renderStatus(); renderKpis(); renderTicker(); renderHotspots(); renderLinien(); renderQuellen(); if (kartenBereit) zeichne(store.records, fokus); }

// ---------- Auswahl / Zug-Karte ----------
function zeigeChip(text) { $("auswahlText").textContent = text; $("auswahl").hidden = !text; }
async function waehle(label, f, recs) {
  fokus = f; zeigeChip(label); $("zugKarte").hidden = true;
  if (mobil()) setSnap("peek");
  setzeFokus(fokus); renderHotspots(); renderLinien();
  await flugZuRecords(recs);
}
async function zuruecksetzen() {
  fokus = { typ: "alle" }; zeigeChip(""); $("zugKarte").hidden = true; setzeFokus(fokus); renderHotspots(); renderLinien(); await flugZuDeutschland();
}
function zeigeZug(r, fliegen = true) {
  fokus = { typ: "zug", id: r.id }; zeigeChip(`Zug ${r.linie} → ${r.ziel}`);
  const k = klasse(r), el = $("zugDelay");
  $("zugKlasse").textContent = { ok: "PÜNKTLICH", leicht: "LEICHT VERSPÄTET", stark: "STARK VERSPÄTET", unsicher: "UNSICHER · NUR FAHRPLAN" }[k];
  $("zugTitel").textContent = `${r.linie} → ${r.ziel}`;
  el.className = "delay " + k; el.textContent = hatWert(r) ? minText(r.delay) : "Verspätung unbekannt";
  $("zugVon").textContent = r.letzter || "–"; $("zugNach").textContent = r.naechster || "–";
  $("zugQ").textContent = { echtzeit: "A · aktuelle Prognose", veraltet: "B · ältere Prognose", fahrplan: "C · nur Sollfahrplan" }[r.quali] || r.quali;
  $("zugStand").textContent = "Datenstand " + fmtStand(r.ds || store.datenstand);
  $("zugKarte").hidden = false;
  if (mobil()) setSnap("peek");
  setzeFokus(fokus); renderHotspots(); renderLinien();
  if (fliegen) flugZu(r.lon, r.lat, 10);
}

// ---------- Start ----------
async function boot() {
  initSheet();
  document.querySelectorAll("#panel .tabs button").forEach((b) => b.addEventListener("click", () => setTab(b.dataset.t)));
  $("tabWorst").addEventListener("click", () => tab("worst")); $("tabBest").addEventListener("click", () => tab("best"));
  $("auswahl").addEventListener("click", zuruecksetzen);
  $("zugX").addEventListener("click", zuruecksetzen);
  $("kiFab").addEventListener("click", () => { document.body.classList.add("ki-open"); $("kiFab").setAttribute("aria-expanded", "true"); });
  $("kiClose").addEventListener("click", () => { document.body.classList.remove("ki-open"); $("kiFab").setAttribute("aria-expanded", "false"); });
  $("loginBtn").addEventListener("click", () => { auth?.signOut(); location.reload(); });
  await customElements.whenDefined("arcgis-map");
  const karteP = initKarte($("karte")).then(() => { kartenBereit = true; onZugKlick((id) => { const r = id == null ? null : findTrip(store.records, id); if (r) zeigeZug(r); else if (fokus.typ === "zug") zuruecksetzen(); }); }).catch((e) => { console.error("[karte]", e); toast("Karte konnte nicht geladen werden: " + (e?.message || "Fehler")); });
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
  $("gate").hidden = true; renderAlles(); await karteP; zeichne(store.records, fokus);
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
function tab(t) { linienTab = t; $("tabWorst").setAttribute("aria-selected", String(t === "worst")); $("tabBest").setAttribute("aria-selected", String(t === "best")); renderLinien(); }
boot().catch((e) => { console.error(e); zeigeTor("Fehler beim Start: " + (e?.message || e)); });
