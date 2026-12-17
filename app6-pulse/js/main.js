// Pulse – Ablauf: Anmeldung (ArcGIS Online) prüfen → Live-Daten laden → Kapitel rendern → Karte steuern → Assistent. Ohne Anmeldung: nur das Anmelde-Tor, keine Daten.
// Alle Texte aus Daten werden per textContent gesetzt (nie innerHTML).
import { cfg, S0, S1, bestLines, hotspots, kpis, min, minText, worstLines, zahl, zugart, ZUGART_NAME, delayed } from "./tools.js";
import { fmtStand, ladeLive } from "./daten.js";
import { prepareAuthentication } from "./auth.js";
import { flugZu, flugZuDeutschland, flugZuRecords, initKarte, setzeBottom, setzeFokus, zeichne } from "./karte.js";
import { baueAssistent, regelChat } from "./assistent.js";

const $ = (id) => document.getElementById(id);
const h = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text !== undefined) e.textContent = text; return e; };
const reduziert = matchMedia("(prefers-reduced-motion: reduce)").matches;

let store = { records: [], modus: "live", datenstand: null, label: "" };
let fokus = { typ: "alle" };
let linienTab = "worst";
let auth = null, signedIn = false, kartenBereit = false, assistentGebaut = false;

function toast(text, ms = 6000) { const t = $("toast"); t.textContent = text; t.hidden = false; clearTimeout(toast.t); toast.t = setTimeout(() => (t.hidden = true), ms); }

function tween(el, to, fmt = (v) => String(Math.round(v)), dur = 1300) {
  const from = Number(el.dataset.v ?? 0);
  el.dataset.v = String(to);
  if (reduziert || from === to) { el.textContent = fmt(to); return; }
  const t0 = performance.now();
  const step = (t) => { const p = Math.min(1, (t - t0) / dur), e = 1 - Math.pow(1 - p, 3); el.textContent = fmt(from + (to - from) * e); if (p < 1) requestAnimationFrame(step); };
  requestAnimationFrame(step);
}
const dez = (v) => Number(v).toLocaleString("de-DE", { minimumFractionDigits: 1, maximumFractionDigits: 1 });

// ---------- Mobil: Sheet einklappen („Peek“), damit die Karte nach einer Auswahl sichtbar bleibt ----------
const mobil = () => matchMedia("(max-width: 760px)").matches;
const aktivInner = () => document.querySelector(`.kap[data-kap="${document.body.dataset.kap}"] .inner`);
function paddingNormal() {
  if (!mobil()) { setzeBottom(null); return; }
  const inner = aktivInner();
  setzeBottom(inner ? Math.min(Math.round(innerHeight * 0.62), inner.offsetHeight + 100) : null);
}
function peekAn(label) {
  if (!mobil()) return;
  const bar = aktivInner()?.querySelector(".peekbar"); if (!bar) return;
  bar.querySelector(".t").textContent = label;
  document.body.classList.add("peek"); setzeBottom(130);
}
function peekAus() { document.body.classList.remove("peek"); requestAnimationFrame(paddingNormal); }

// ---------- Kopfzeile / Status ----------
function renderStatus() {
  const pill = $("modusPill"), alter = store.datenstand ? (Date.now() - store.datenstand) / 60000 : Infinity;
  const alt = alter > cfg.aktuellMin;
  pill.hidden = false; pill.className = "pill " + (alt ? "alt" : "live");
  pill.querySelector("b").textContent = alt ? "LIVE · DATEN VERALTET" : "LIVE";
  $("eyebrow").textContent = "Echtzeit-Lagebild · Personenzüge";
  $("heroStand").textContent = `Datenstand ${fmtStand(store.datenstand)} · Live-Layer, Positionen berechnet, keine GPS-Messung`;
  const btn = $("loginBtn");
  btn.hidden = !(auth && signedIn); btn.textContent = "Abmelden";
}

/** Anmelde-Tor: ohne Anmeldung bei ArcGIS Online keine Daten. knoepfe: Liste aus { label, fn, primaer }. */
function zeigeTor(text, knoepfe = []) {
  $("gate").hidden = false; $("gateText").textContent = text;
  const box = $("gateBtns"); box.replaceChildren();
  for (const k of knoepfe) { const b = h("button", k.primaer ? "ghost" : "ghost sek", k.label); b.type = "button"; b.addEventListener("click", k.fn); box.append(b); }
}
async function meldeAn() {
  try { await auth.signIn(); }
  catch (e) { zeigeTor("Anmeldung nicht möglich: " + (e?.message || "Fehler"), [{ label: "Erneut versuchen", fn: meldeAn, primaer: true }]); }
}

// ---------- Kapitel ----------
function renderKpis() {
  const k = kpis(store.records);
  $("heroSchwelle").textContent = String(S0 / 60);
  tween($("heroZahl"), k.quote == null ? 0 : Math.round(k.quote * 100));
  if (k.quote == null) $("heroZahl").textContent = "–";
  tween($("heroN"), k.nWert, (v) => zahl(Math.round(v)));
  const pct = (n) => (k.nWert ? Math.round((n / k.nWert) * 100) + " %" : "–");
  tween($("nOk"), k.ok, (v) => zahl(Math.round(v))); tween($("nLeicht"), k.leicht, (v) => zahl(Math.round(v))); tween($("nStark"), k.stark, (v) => zahl(Math.round(v)));
  $("lOk").textContent = `${pct(k.ok)} · unter ${S0 / 60} min`; $("lLeicht").textContent = `${pct(k.leicht)} · ${S0 / 60}–${S1 / 60} min`; $("lStark").textContent = `${pct(k.stark)} · ab ${S1 / 60} min`;
  const bar = $("bar").children, w = (n) => (k.nWert ? (n / k.nWert) * 100 : 0) + "%";
  requestAnimationFrame(() => { bar[0].style.width = w(k.ok); bar[1].style.width = w(k.leicht); bar[2].style.width = w(k.stark); });
  $("sAvg").textContent = k.avg == null ? "–" : (k.avg < 0 ? "−" : "+") + dez(Math.abs(k.avg) / 60) + " min";
  $("sMax").textContent = k.max ? minText(k.max.delay) : "–";
  $("sMaxSub").textContent = k.max ? `${k.max.linie} nach ${k.max.ziel}` : "";
  $("sFp").textContent = zahl(k.nFahrplan);
  const mix = $("mix"); mix.replaceChildren();
  for (const a of ["fern", "regional", "sbahn", "sonstige"]) if (k.mix[a]) { const s = h("span"); s.append(ZUGART_NAME[a] + " ", h("b", "", zahl(k.mix[a]))); mix.append(s); }
  mix.append(h("span", "", "Zugart abgeleitet aus Liniennamen (Vorschlag)"));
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
  const arr = hotspots(store.records, 5);
  if (!arr.length) { ol.append(h("li", "empty", "Aktuell kein Abschnitt mit mindestens zwei Zügen und auffälliger mittlerer Verspätung.")); return; }
  for (const x of arr) {
    const li = h("li"), b = h("button", "row"); b.type = "button";
    b.setAttribute("aria-pressed", String(fokus.typ === "abschnitt" && fokus.von === x.von && fokus.nach === x.nach));
    const t = h("span", "t", `${x.von} → ${x.nach}`); t.append(h("small", "", `${x.n} Züge · Linien ${x.linien.slice(0, 4).join(", ")}`));
    b.append(t, h("span", "v" + (x.avg >= S1 ? " red" : ""), "Ø " + minText(x.avg)));
    b.addEventListener("click", () => { setzeAbschnitt(x, true); });
    li.append(b); ol.append(li);
  }
}
async function setzeAbschnitt(x, nutzer = false) {
  fokus = { typ: "abschnitt", von: x.von, nach: x.nach };
  if (nutzer) peekAn(`${x.von} → ${x.nach}`);
  setzeFokus(fokus); renderHotspots();
  await flugZuRecords(store.records.filter((r) => r.letzter === x.von && r.naechster === x.nach));
}

function renderLinien() {
  const ol = $("linien"); ol.replaceChildren();
  const arr = (linienTab === "worst" ? worstLines : bestLines)(store.records, 6);
  $("linienHinweis").textContent = `Ø Verspätung je Linie, mindestens ${cfg.mindestZuegeLinie} Züge mit Echtzeitwert · Datenstand ${fmtStand(store.datenstand)}`;
  if (!arr.length) { ol.append(h("li", "empty", "Zu wenige Züge mit Echtzeitwert für ein Ranking.")); return; }
  const maxAvg = Math.max(...arr.map((e) => Math.max(e.avg, 60)));
  for (const e of arr) {
    const li = h("li"), b = h("button", "row"); b.type = "button";
    b.setAttribute("aria-pressed", String(fokus.typ === "linie" && fokus.linie === e.linie));
    const t = h("span", "t", e.linie); t.append(h("small", "", `${e.n} Züge`));
    const mini = h("span", "mini"), fill = h("i"); fill.style.width = Math.max(4, (Math.max(e.avg, 0) / maxAvg) * 100) + "%"; if (e.avg < S0) fill.style.background = "var(--net)"; else if (e.avg >= S1) fill.style.background = "var(--rot)"; mini.append(fill);
    b.append(t, mini, h("span", "v" + (e.avg >= S1 ? " red" : e.avg < S0 ? " blue" : ""), minText(e.avg)));
    b.addEventListener("click", async () => { fokus = { typ: "linie", linie: e.linie }; peekAn("Linie " + e.linie); setzeFokus(fokus); renderLinien(); await flugZuRecords(store.records.filter((r) => r.linie === e.linie)); });
    li.append(b); ol.append(li);
  }
}

function renderQuellen() { $("rS0").textContent = String(S0 / 60); $("rS1").textContent = String(S1 / 60); $("quelle").textContent = cfg.quelle + " · Quelle der Daten: " + store.label; }

function renderAlles() { renderStatus(); renderKpis(); renderTicker(); renderHotspots(); renderLinien(); renderQuellen(); if (kartenBereit) zeichne(store.records, fokus); }

// ---------- Story: Kapitelwechsel steuert die Karte ----------
async function aufKapitel(id) {
  document.body.dataset.kap = id;
  document.querySelectorAll(".kap").forEach((s) => s.classList.toggle("aktiv", s.dataset.kap === id));
  peekAus();
  if (!kartenBereit) return;
  if (id === "lage" || id === "puenktlich" || id === "quellen") { fokus = { typ: "alle" }; setzeFokus(fokus); renderHotspots(); renderLinien(); await flugZuDeutschland(); }
  else if (id === "hotspots") { const x = hotspots(store.records, 1)[0]; if (x) await setzeAbschnitt(x); }
  else if (id === "linien") { const x = (linienTab === "worst" ? worstLines : bestLines)(store.records, 1)[0]; if (x) { fokus = { typ: "linie", linie: x.linie }; setzeFokus(fokus); renderLinien(); await flugZuRecords(store.records.filter((r) => r.linie === x.linie)); } }
}
function initStory() {
  const io = new IntersectionObserver((es) => es.forEach((e) => { if (e.isIntersecting) { const id = e.target.dataset.kap; if (document.body.dataset.kap !== id) aufKapitel(id); } }), { rootMargin: "-45% 0px -45% 0px" });
  document.querySelectorAll(".kap").forEach((s) => io.observe(s));
  document.querySelectorAll(".inner").forEach((inner) => {
    const bar = h("div", "peekbar"), t = h("span", "t"), b = h("button", "", "Liste ↑"); b.type = "button";
    b.addEventListener("click", peekAus); bar.append(t, b); inner.append(bar);
  });
  document.querySelector(".kap").classList.add("aktiv");
  addEventListener("resize", () => requestAnimationFrame(() => (document.body.classList.contains("peek") ? setzeBottom(130) : paddingNormal())));
  const rv = new IntersectionObserver((es) => es.forEach((e) => e.isIntersecting && e.target.classList.add("in")), { threshold: 0.15 });
  document.querySelectorAll(".rv").forEach((e) => rv.observe(e));
  $("tabWorst").addEventListener("click", () => tab("worst")); $("tabBest").addEventListener("click", () => tab("best"));
}
function tab(t) { linienTab = t; $("tabWorst").setAttribute("aria-selected", String(t === "worst")); $("tabBest").setAttribute("aria-selected", String(t === "best")); renderLinien(); }

// ---------- Start ----------
async function boot() {
  initStory();
  $("loginBtn").addEventListener("click", () => { auth?.signOut(); location.reload(); });
  await customElements.whenDefined("arcgis-map");
  const karteP = initKarte($("karte")).then(() => { kartenBereit = true; }).catch((e) => { console.error("[karte]", e); toast("Karte konnte nicht geladen werden: " + (e?.message || "Fehler")); });
  if (!cfg.appId) { zeigeTor("Es ist keine Client-ID konfiguriert (config.js). Ohne Anmeldung gibt es keine Daten."); return; }
  try { auth = await prepareAuthentication(); signedIn = !!(await auth.findCredential()); }
  catch (e) { console.warn("[auth]", e); zeigeTor("Die Anmeldung konnte nicht vorbereitet werden: " + (e?.message || "Fehler")); return; }
  if (!signedIn) {
    zeigeTor("Diese App zeigt Live-Daten aus ArcGIS Online (Organisation sandbox-esridech). Bitte melde dich mit deinem Konto an.", [{ label: "Mit ArcGIS Online anmelden", fn: meldeAn, primaer: true }]);
    return;
  }
  try {
    const s = await ladeLive();
    if (!s.records.length) throw new Error(`Der Layer liefert keine Züge mit Position (abgefragt: ${s.diag.abgefragt}).`);
    store = s;
    toast(`Live: ${s.diag.abgefragt} Züge, ${s.diag.mitWert} mit Verspätungswert. Datenstand ${fmtStand(s.datenstand)}`, 8000);
  } catch (e) {
    console.warn("[live]", e);
    zeigeTor("Live-Daten konnten nicht geladen werden: " + (e?.message || "Fehler"), [
      { label: "Erneut versuchen", fn: () => location.reload(), primaer: true },
      { label: "Mit anderem Konto anmelden", fn: () => { auth.signOut(); location.reload(); }, primaer: false },
    ]);
    return;
  }
  $("gate").hidden = true;
  renderAlles();
  await karteP;
  zeichne(store.records, fokus);
  $("kiHost").classList.add("calcite-mode-dark");
  assistentGebaut = true;
  const assistOpts = {
    live: true, getStore: () => store,
    zeigeZug: (r) => { fokus = { typ: "zug", id: r.id }; peekAn(`Zug ${r.linie} → ${r.ziel}`); setzeFokus(fokus); flugZu(r.lon, r.lat, 11); },
    onFehler: (msg) => {
      const hint = $("kiHinweis"); hint.textContent = "KI-Assistent meldet einen Fehler: " + msg + " "; hint.style.color = "var(--rot)";
      const b = h("button", "ghost", "Ohne KI weiter"); b.type = "button"; b.addEventListener("click", () => { regelChat($("kiHost"), assistOpts, "REGELBASIERT · OHNE KI · Esri-Assistent hat einen Fehler gemeldet"); hint.textContent = "Regelbasierte Antworten ohne Sprachmodell."; hint.style.color = ""; });
      hint.append(b);
    },
  };
  const form = await baueAssistent($("kiHost"), assistOpts);
  $("kiHinweis").textContent = form === "esri" ? "Esri-KI-Assistent (Beta) mit dem Agent „Zuglage“. Antworten nennen Datenstand; Zahlen stammen aus Berechnungen." : "Regelbasierte Antworten ohne Sprachmodell (der Esri-Assistent konnte nicht starten).";
  setInterval(async () => {
    try { const s = await ladeLive(); if (s.records.length) { store = s; renderAlles(); } }
    catch (e) { console.warn("[refresh]", e); toast("Aktualisierung fehlgeschlagen, letzter Stand bleibt sichtbar."); }
  }, cfg.refreshS * 1000);
}
boot().catch((e) => { console.error(e); zeigeTor("Fehler beim Start: " + (e?.message || e)); });
