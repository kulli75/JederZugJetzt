// Bento – Ablauf: Anmeldung (ArcGIS Online) prüfen → Live-Daten laden → Kacheln rendern → Karte steuern → Assistent.
// Ohne Anmeldung: nur das Anmelde-Tor, keine Daten. Alle Texte aus Daten per textContent (nie innerHTML).
import { cfg, S0, S1, ZUGART_NAME, bestLines, delayed, findTrip, hatWert, histogram, hotspots, inKlasse, klasse, kpis, minText, worstLines, zahl } from "./tools.js";
import { fmtStand, ladeLive } from "./daten.js";
import { prepareAuthentication } from "./auth.js";
import { flugZu, flugZuDeutschland, flugZuRecords, initKarte, onZugKlick, setzeFokus, zeichne } from "./karte.js";
import { baueAssistent, regelChat } from "./assistent.js";

const $ = (id) => document.getElementById(id);
const h = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text !== undefined) e.textContent = text; return e; };
const reduziert = matchMedia("(prefers-reduced-motion: reduce)").matches;
const C = 2 * Math.PI * 52;

let store = { records: [], modus: "live", datenstand: null, label: "" };
let fokus = { typ: "alle" }, histId = null;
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

let nutzerBedient = false;
for (const ev of ["wheel", "touchstart", "pointerdown", "keydown"]) addEventListener(ev, () => { nutzerBedient = true; }, { once: true, passive: true });

// Spotlight-Effekt: Radial-Verlauf folgt dem Mauszeiger
document.addEventListener("pointermove", (e) => { const t = e.target.closest?.(".tile"); if (!t) return; const r = t.getBoundingClientRect(); t.style.setProperty("--mx", e.clientX - r.left + "px"); t.style.setProperty("--my", e.clientY - r.top + "px"); });

// ---------- Kopfzeile / Anmelde-Tor ----------
function renderStatus() {
  const pill = $("modusPill"), alter = store.datenstand ? (Date.now() - store.datenstand) / 60000 : Infinity, alt = alter > cfg.aktuellMin;
  pill.hidden = false; pill.className = "pill " + (alt ? "alt" : "live"); pill.querySelector("b").textContent = alt ? "LIVE · DATEN VERALTET" : "LIVE";
  $("heroStand").textContent = `Datenstand ${fmtStand(store.datenstand)} · Live-Layer · Positionen berechnet, keine GPS-Messung`;
  $("loginBtn").hidden = !(auth && signedIn);
}
function zeigeTor(text, knoepfe = []) {
  $("gate").hidden = false; $("gateText").textContent = text;
  const box = $("gateBtns"); box.replaceChildren();
  for (const k of knoepfe) { const b = h("button", k.primaer ? "btn" : "btn sek", k.label); b.type = "button"; b.addEventListener("click", k.fn); box.append(b); }
}
async function meldeAn() { try { await auth.signIn(); } catch (e) { zeigeTor("Anmeldung nicht möglich: " + (e?.message || "Fehler"), [{ label: "Erneut versuchen", fn: meldeAn, primaer: true }]); } }

// ---------- Kacheln ----------
const MIXFARBE = { fern: "var(--or)", regional: "var(--net)", sbahn: "#5C86C0", sonstige: "var(--grau)" };
function renderKpis() {
  const k = kpis(store.records);
  $("heroSchwelle").textContent = String(S0 / 60);
  if (k.quote == null) $("heroZahl").textContent = "–"; else tween($("heroZahl"), Math.round(k.quote * 100));
  tween($("heroN"), k.nWert, ganz);
  $("sAvg").textContent = k.avg == null ? "–" : (k.avg < 0 ? "−" : "+") + dez(Math.abs(k.avg) / 60) + " min";
  $("sMax").textContent = k.max ? minText(k.max.delay) : "–"; $("sMaxSub").textContent = k.max ? `${k.max.linie} nach ${k.max.ziel}` : "";
  $("sFp").textContent = zahl(k.nFahrplan);
  const echt = store.records.filter((r) => r.quali === "echtzeit").length, alt = store.records.filter((r) => r.quali === "veraltet").length, soll = store.records.filter((r) => r.quali === "fahrplan").length;
  $("sFrisch").textContent = `${zahl(echt)} aktuell (A) · ${zahl(alt)} älter (B) · ${zahl(soll)} Soll (C)`;
  // Donut
  const pct = (n) => (k.nWert ? Math.round((n / k.nWert) * 100) + " %" : "–");
  tween($("nOk"), k.ok, ganz); tween($("nLeicht"), k.leicht, ganz); tween($("nStark"), k.stark, ganz); tween($("dN"), k.nWert, ganz);
  $("lOk").textContent = `${pct(k.ok)} · < ${S0 / 60} min`; $("lLeicht").textContent = `${pct(k.leicht)} · ${S0 / 60}–${S1 / 60} min`; $("lStark").textContent = `${pct(k.stark)} · ab ${S1 / 60} min`;
  let start = 0;
  requestAnimationFrame(() => { for (const [id, n] of [["dOk", k.ok], ["dLeicht", k.leicht], ["dStark", k.stark]]) {
    const len = k.nWert ? (n / k.nWert) * C : 0, el = $(id); el.style.strokeDasharray = `${Math.max(0, len - (len > 3 ? 2 : 0))} ${C}`; el.style.strokeDashoffset = String(-start); start += len; } });
  // Zugart
  const mb = $("mixBar"), ml = $("mixLeg"); mb.replaceChildren(); ml.replaceChildren();
  for (const a of ["fern", "regional", "sbahn", "sonstige"]) if (k.mix[a]) {
    const i = h("i"); i.style.flex = String(k.mix[a]); i.style.background = MIXFARBE[a]; i.title = ZUGART_NAME[a]; mb.append(i);
    const li = h("li"), sw = h("i"); sw.style.background = MIXFARBE[a]; li.append(sw, ZUGART_NAME[a], h("b", "", zahl(k.mix[a]))); ml.append(li);
  }
  renderHist();
}
function renderHist() {
  const box = $("hist"); box.replaceChildren();
  const arr = histogram(store.records), max = Math.max(1, ...arr.map((x) => x.n));
  for (const kl of arr) {
    const b = h("button", "hbar"); b.type = "button"; b.setAttribute("aria-pressed", String(histId === kl.id)); b.setAttribute("aria-label", `${kl.label} Minuten: ${kl.n} Züge`);
    const col = h("div", "col"), bar = h("i"); bar.style.background = kl.von >= S1 / 60 ? "var(--rot)" : kl.von >= S0 / 60 ? "var(--or)" : "var(--net)"; bar.style.color = bar.style.background; col.append(h("b", "", zahl(kl.n)), bar);
    b.append(col, h("span", "", kl.label));
    requestAnimationFrame(() => { bar.style.height = Math.round((kl.n / max) * 130) + "px"; });
    b.addEventListener("click", () => {
      const recs = store.records.filter((r) => inKlasse(r, kl));
      if (!recs.length) return;
      histId = kl.id; waehle(`Verspätung ${kl.label} min`, { typ: "ids", ids: new Set(recs.map((r) => String(r.id))) }, recs);
    });
    box.append(b);
  }
}
function renderHotspots() {
  const ol = $("hotspots"); ol.replaceChildren();
  const arr = hotspots(store.records, 7);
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
  const arr = (linienTab === "worst" ? worstLines : bestLines)(store.records, 8);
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
function renderAlles() { renderStatus(); renderKpis(); renderHotspots(); renderLinien(); renderQuellen(); if (kartenBereit) zeichne(store.records, fokus); }

// ---------- Auswahl / Zug ----------
function zeigeChip(text) { $("resetText").textContent = text; $("reset").hidden = !text; }
function karteSichtbar() {
  const r = $("t-karte").getBoundingClientRect();
  if (r.top < 60 || r.bottom > innerHeight) $("t-karte").scrollIntoView({ behavior: reduziert ? "auto" : "smooth", block: "start" });
}
async function waehle(label, f, recs) {
  fokus = f; if (f.typ !== "ids") histId = null; zeigeChip(label); $("zugInfo").hidden = true;
  setzeFokus(fokus); renderHotspots(); renderLinien(); renderHist(); karteSichtbar();
  await flugZuRecords(recs);
}
async function zuruecksetzen() { fokus = { typ: "alle" }; histId = null; zeigeChip(""); $("zugInfo").hidden = true; setzeFokus(fokus); renderHotspots(); renderLinien(); renderHist(); await flugZuDeutschland(); }
function zeigeZug(r, fliegen = true) {
  fokus = { typ: "zug", id: r.id }; histId = null; zeigeChip(`Zug ${r.linie} → ${r.ziel}`);
  const k = klasse(r), el = $("zugDelay");
  $("zugKlasse").textContent = { ok: "PÜNKTLICH", leicht: "LEICHT VERSPÄTET", stark: "STARK VERSPÄTET", unsicher: "UNSICHER · NUR FAHRPLAN" }[k] + " · Qualität " + ({ echtzeit: "A", veraltet: "B", fahrplan: "C" }[r.quali] || "?");
  $("zugTitel").textContent = `${r.linie} → ${r.ziel}`; el.className = "zd " + k; el.textContent = hatWert(r) ? minText(r.delay) : "Verspätung unbekannt";
  $("zugHalt").textContent = `${r.letzter || "–"} → ${r.naechster || "–"}`; $("zugStand").textContent = "Datenstand " + fmtStand(r.ds || store.datenstand) + " · berechnet, keine GPS-Messung";
  $("zugInfo").hidden = false; setzeFokus(fokus); renderHotspots(); renderLinien(); renderHist(); karteSichtbar();
  if (fliegen) flugZu(r.lon, r.lat, 10);
}
function tab(t) { linienTab = t; $("tabWorst").setAttribute("aria-selected", String(t === "worst")); $("tabBest").setAttribute("aria-selected", String(t === "best")); renderLinien(); }

// ---------- Start ----------
async function boot() {
  $("tabWorst").addEventListener("click", () => tab("worst")); $("tabBest").addEventListener("click", () => tab("best"));
  $("reset").addEventListener("click", zuruecksetzen); $("zugX").addEventListener("click", zuruecksetzen);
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
  $("gate").hidden = true; renderAlles(); await karteP; zeichne(store.records, fokus); scrollTo(0, 0);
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
  // Der Assistent und die Karte ziehen beim Aufbau den Fokus (und damit die Seite) nach unten: zurück nach oben, solange niemand gescrollt hat.
  for (const ms of [0, 800, 2000, 4500]) setTimeout(() => { if (!nutzerBedient && fokus.typ === "alle") scrollTo(0, 0); }, ms);
  $("kiHinweis").textContent = form === "esri" ? "Esri-KI-Assistent (Beta), Agent „Zuglage“. Antworten nennen den Datenstand; Zahlen stammen aus Berechnungen." : "Regelbasierte Antworten ohne Sprachmodell (der Esri-Assistent konnte nicht starten).";
  setInterval(async () => {
    try { const s = await ladeLive(); if (s.records.length) { store = s; renderAlles(); } } catch (e) { console.warn("[refresh]", e); toast("Aktualisierung fehlgeschlagen, letzter Stand bleibt sichtbar."); }
  }, cfg.refreshS * 1000);
}
boot().catch((e) => { console.error(e); zeigeTor("Fehler beim Start: " + (e?.message || e)); });
