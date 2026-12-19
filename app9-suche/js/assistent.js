// KI-Assistent. Zwei Formen:
//  1) LIVE (angemeldet): Esri-KI-Komponente <arcgis-assistant> (Maps SDK 5.2, Beta) mit einem eigenen Skill-Agent „Zuglage“.
//     Die Werkzeuge rechnen deterministisch (tools.js); das Sprachmodell formuliert nur. Aufbau wie arbeit/jost/dev/sdk/public/
//     (train_agent.js, assistant_panel.js), dort nach dem Esri-Beispiel „ai-custom-agent“ gebaut. UNGETESTET in dieser App.
//     Ohne Web Map mit Embeddings stehen die Standard-Agents (Navigation, Datenexploration) nicht zur Verfügung.
//  2) DEMO/Fallback: regelbasierte Kurzantworten aus denselben Funktionen, deutlich als „ohne KI“ gekennzeichnet.
// Der Assistent liest nur, er schreibt nirgends hin (CLAUDE.md §5).
import { S0, S1, beschreibe, bestLines, delayed, findTrip, hotspots, kpis, min, minText, rankLines, worstLines, zahl } from "./tools.js";
import { fmtStand } from "./daten.js";

export const VORSCHLAEGE = [
  "Wie ist die Lage gerade?",
  "Welche Züge sind über 10 Minuten verspätet?",
  "Welche Linien sind am schlechtesten?",
  "Wo hakt es gerade am meisten?",
  "Zeig mir den Zug mit der größten Verspätung.",
  "Filter: Linie RE6a, über 5 Minuten",
  "Filter: Züge nach Köln",
];

const modusText = (s) => (s.modus === "live" ? "Live" : "Replay (aufgezeichnet, keine Live-Lage)");

// ---------- gemeinsame Auswertungen (Text bzw. JSON) ----------
function zusammenfassung(s, linie) {
  const rec = linie ? s.records.filter((r) => String(r.linie).toUpperCase() === String(linie).trim().toUpperCase()) : s.records;
  const k = kpis(rec);
  return {
    mode: modusText(s), dataTimestamp: fmtStand(s.datenstand), lineFilter: linie || "alle Linien",
    punctualBelowMinutes: S0 / 60, heavyFromMinutes: S1 / 60,
    trainsTotal: k.n, trainsWithDelayValue: k.nWert, trainsTimetableOnly: k.nFahrplan,
    punctual: k.ok, slightlyLate: k.leicht, heavilyLate: k.stark,
    punctualityRatePercent: k.quote == null ? null : Math.round(k.quote * 100),
    meanDelayMinutes: k.avg == null ? null : Math.round((k.avg / 60) * 10) / 10,
    note: "Positionen berechnet, keine GPS-Messung.",
  };
}

// ---------- Form 1: Esri-Assistent ----------
async function baueAgent(opts) {
  // Ein erneuter Versuch, falls ein KI-Modul wegen kurzer Netzstörung nicht geladen werden konnte (im Test einmal beobachtet).
  const importiere = async (liste) => { try { return await $arcgis.import(liste); } catch (e) { console.warn("[assistent] Import fehlgeschlagen, neuer Versuch:", e?.message || e); await new Promise((r) => setTimeout(r, 1500)); return await $arcgis.import(liste); } };
  const [{ SkillAgent }, { FunctionTool }, { createSchema }] = await importiere([
    "@arcgis/ai-components/agent-utils/SkillAgent.js",
    "@arcgis/ai-components/agent-utils/tools/FunctionTool.js",
    "@arcgis/ai-components/agent-utils/createSchema.js",
  ]);
  const stand = () => { const s = opts.getStore(); return { mode: modusText(s), dataTimestamp: fmtStand(s.datenstand) }; };
  const tool = async (name, description, properties, required, execute) =>
    new FunctionTool({ name, description, inputSchema: await createSchema({ type: "object", properties, required }), execute: async (i) => JSON.stringify(execute(i || {})) });
  const lim = (v, d, lo, hi) => Math.min(hi, Math.max(lo, Number.isFinite(Number(v)) ? Number(v) : d));

  const tools = {
    getLiveSummary: await tool("getLiveSummary", "Zählt die Züge, die Pünktlichkeitsquote, die Verteilung und die mittlere Verspätung, optional für eine Linie. Liefert Datenstand und Live/Replay.",
      { lineName: { type: "string", description: "Optional: nur diese Linie, wie in den Daten, z. B. RE1." } }, [], (i) => zusammenfassung(opts.getStore(), i.lineName)),
    findDelayedTrains: await tool("findDelayedTrains", "Listet Züge mit mindestens der gegebenen Verspätung (größte zuerst), mit Linie, Ziel, Halten und tripIdentifier. Züge nur mit Fahrplan fehlen, ihre Verspätung ist unbekannt.",
      { minimumDelayMinutes: { type: "number", description: "Standard 5." }, lineName: { type: "string" }, limit: { type: "number", description: "Standard 10, höchstens 25." } }, [],
      (i) => {
        const r = delayed(opts.getStore().records, lim(i.minimumDelayMinutes, 5, 0, 600), i.lineName, Math.floor(lim(i.limit, 10, 1, 25)));
        return { ...stand(), matchingTrains: r.treffer, trains: r.liste.map(beschreibe), note: "Positionen berechnet, keine GPS-Messung." };
      }),
    rankLinesByDelay: await tool("rankLinesByDelay", "Rangliste der Linien nach mittlerer Verspätung. order=worst (Standard) oder best. Eine Linie zählt erst ab einer Mindestzahl von Zügen mit Wert.",
      { order: { type: "string", enum: ["worst", "best"] }, minimumTrains: { type: "number" }, limit: { type: "number" } }, [],
      (i) => {
        const s = opts.getStore(), mt = Math.floor(lim(i.minimumTrains, 3, 1, 100)), l = Math.floor(lim(i.limit, 8, 1, 25));
        const arr = (i.order === "best" ? bestLines : worstLines)(s.records, l, mt);
        return { ...stand(), minimumTrainsPerLine: mt, lines: arr.map((e) => ({ line: e.linie, trainsWithValue: e.n, meanDelayMinutes: Math.round((e.avg / 60) * 10) / 10, heavilyLate: e.stark })) };
      }),
    findHotspotSections: await tool("findHotspotSections", "Abschnitte (letzter zu nächster Halt) mit der höchsten mittleren Verspätung, mindestens 2 Züge je Abschnitt.",
      { limit: { type: "number" } }, [],
      (i) => ({ ...stand(), sections: hotspots(opts.getStore().records, Math.floor(lim(i.limit, 5, 1, 15))).map((h) => ({ from: h.von, to: h.nach, trains: h.n, meanDelayMinutes: Math.round((h.avg / 60) * 10) / 10, lines: h.linien })) })),
    setFilter: await tool("setFilter", "Setzt die Filter der Such-App: Liste und Karte zeigen danach nur die passenden Züge. Verändert keine Daten, nur die Ansicht. Alle Angaben sind optional und werden kombiniert (UND). Mit mode=replace (Standard) wird der bisherige Filter ersetzt, mit mode=add ergänzt, mit mode=clear gelöscht. Liefert die Zahl der Treffer, die gesetzten Filter und die ersten Treffer.",
      { mode: { type: "string", enum: ["replace", "add", "clear"] }, query: { type: "string", description: "Optional: Freitext mit Operatoren wie die Suchleiste, z. B. RE6a >10 oder nach Köln oder Hamburg → Bremen." },
        lineName: { type: "string", description: "Linie wie in den Daten, z. B. RE6a." }, destination: { type: "string", description: "Ziel enthält …" }, stop: { type: "string", description: "Letzter oder nächster Halt enthält …" },
        trainNumber: { type: "string", description: "Fahrt-ID beginnt mit …" }, minimumDelayMinutes: { type: "number" }, maximumDelayMinutes: { type: "number" },
        status: { type: "string" }, quality: { type: "string", enum: ["A", "B", "C"] }, trainType: { type: "string", enum: ["fern", "regional", "sbahn", "sonstige"] } }, [],
      (i) => { if (typeof opts.setFilter !== "function") throw new Error("Filter sind in dieser Ansicht nicht verfügbar."); return opts.setFilter(i); }),
    showTrainOnMap: await tool("showTrainOnMap", "Zeigt einen Zug auf der Karte (Zoom und Hervorhebung). tripIdentifier stammt aus findDelayedTrains, niemals erfinden.",
      { tripIdentifier: { type: "string" } }, ["tripIdentifier"],
      (i) => { const r = findTrip(opts.getStore().records, i.tripIdentifier); if (!r) throw new Error(`Kein Zug mit der Fahrt ${i.tripIdentifier} unterwegs.`); opts.zeigeZug(r); return { ...stand(), shownOnMap: true, train: beschreibe(r) }; }),
  };
  const loader = (t) => async () => t;
  const skillText = await (await fetch("skills/zuglage.md", { cache: "no-store" })).text();
  return new SkillAgent({
    id: "zuglage", name: "Zuglage", modelTier: "default",
    description: "Beantwortet Fragen zur aktuellen Lage der Personenzüge (Pünktlichkeit, verspätete Züge, Linien, Problem-Abschnitte) und zeigt Züge auf der Karte. Für alle Fragen zu Verspätungen verwenden.",
    systemPrompt: "Du bist der Zuglage-Agent einer Echtzeit-Karte der Personenzüge in Deutschland. Antworte auf Deutsch. Nutze nur Zahlen aus den Werkzeugen und nenne immer Datenstand und ob Live oder Replay.",
    instructions: "Positionen sind berechnet, keine GPS-Messungen. Züge mit Qualität C haben nur eine Fahrplanposition. Die Daten enthalten keine Ursachen von Verspätungen.",
    skillLoaders: [async () => skillText],
    toolLoaders: Object.fromEntries(Object.entries(tools).map(([n, t]) => [n, loader(t)])),
  });
}

async function baueEsriAssistent(host, opts) {
  const agent = await baueAgent(opts);
  const a = document.createElement("arcgis-assistant");
  a.setAttribute("heading", "Frag die Lage");
  a.setAttribute("description", "Esri-KI-Assistent (Beta). Zahlen kommen aus Berechnungen, nicht vom Modell. Positionen sind berechnet, keine GPS-Messung.");
  a.setAttribute("entry-message", "Frag nach Pünktlichkeit, verspäteten Zügen, Linien oder Problem-Abschnitten. Jede Antwort nennt ihren Datenstand.");
  a.setAttribute("log-enabled", ""); a.setAttribute("copy-enabled", ""); a.setAttribute("keep-suggested-prompts", "");
  a.addEventListener("arcgisError", (e) => { console.warn("[assistent] arcgisError", e.detail); opts.onFehler?.(e.detail?.message || String(e.detail)); });
  const ag = document.createElement("arcgis-assistant-agent");
  ag.agent = agent;
  a.append(ag);
  a.suggestedPrompts = VORSCHLAEGE;
  host.replaceChildren(a);
}

// ---------- Form 2: regelbasiert (ohne KI) ----------
function antwort(frage, s, opts) {
  const f = frage.toLowerCase();
  const fm = /^\s*(filter|suche|suchen|finde)\s*:?\s+(.+)$/i.exec(frage);
  if (fm && typeof opts.setFilter === "function") {
    const r = opts.setFilter({ mode: "replace", query: fm[2] });
    return `Filter gesetzt: ${r.activeFilters.join(" · ") || "(keiner erkannt)"}\n${r.matchingTrains} von ${r.trainsTotal} Zügen passen. Liste und Karte zeigen die Treffer.\nDatenstand: ${r.dataTimestamp} · ${r.mode}`;
  }
  const fuss = `Datenstand: ${fmtStand(s.datenstand)} · ${modusText(s)}`;
  const woerter = new Set(f.split(/[^a-z0-9äöüß]+/).filter(Boolean));
  const linienTreffer = [...new Set(s.records.map((r) => r.linie))].find((l) => l && woerter.has(String(l).toLowerCase().replace(/\s+/g, "")));
  if (/zeig|karte|größte verspätung|groesste/.test(f) && /zug|größte|groesste|spät/.test(f)) {
    const r = delayed(s.records, 0, null, 1).liste[0];
    if (r) { opts.zeigeZug(r); return `Der Zug mit der größten Verspätung: ${r.linie} nach ${r.ziel}, ${minText(r.delay)}, zuletzt ${r.letzter}, nächster Halt ${r.naechster}. Er ist auf der Karte markiert.\n${fuss}`; }
  }
  if (/hakt|hotspot|abschnitt|strecke|problem/.test(f)) {
    const h = hotspots(s.records, 4);
    return h.length ? "Auffälligste Abschnitte (Ø Verspätung, mindestens 2 Züge):\n" + h.map((x) => `• ${x.von} → ${x.nach}: Ø ${minText(x.avg)}, ${x.n} Züge`).join("\n") + "\n" + fuss : "Aktuell gibt es keinen Abschnitt mit mindestens zwei Zügen und auffälliger mittlerer Verspätung.\n" + fuss;
  }
  if (/linie|ranking|schlecht|pünktlichste|puenktlichste|beste/.test(f) && !linienTreffer) {
    const gut = /pünktlichste|puenktlichste|beste/.test(f), arr = (gut ? bestLines : worstLines)(s.records, 5);
    return (gut ? "Pünktlichste" : "Am stärksten verspätete") + " Linien (Ø Verspätung, mindestens 3 Züge mit Wert):\n" + arr.map((e) => `• ${e.linie}: Ø ${minText(e.avg)}, ${e.n} Züge`).join("\n") + "\n" + fuss;
  }
  if (/über|ueber|mehr als|verspätet/.test(f) && /zug|züge|zuege/.test(f)) {
    const m = f.match(/(\d+)\s*(min|minuten)?/), grenze = m ? Number(m[1]) : 10, r = delayed(s.records, grenze, linienTreffer, 5);
    return `${r.treffer} Züge sind ${grenze} Minuten oder mehr verspätet${linienTreffer ? " (Linie " + linienTreffer + ")" : ""}.` + (r.liste.length ? "\n" + r.liste.map((x) => `• ${x.linie} nach ${x.ziel}: ${minText(x.delay)}, nächster Halt ${x.naechster}`).join("\n") : "") + "\n" + fuss;
  }
  const z = zusammenfassung(s, linienTreffer);
  return `${linienTreffer ? "Linie " + linienTreffer : "Gesamtlage"}: ${zahl(z.trainsWithDelayValue)} Züge mit Verspätungswert, davon ${z.punctualityRatePercent ?? "–"} % pünktlich (unter ${z.punctualBelowMinutes} min), ${z.slightlyLate} leicht und ${z.heavilyLate} stark verspätet (ab ${z.heavyFromMinutes} min). Mittlere Verspätung: ${z.meanDelayMinutes ?? "–"} min. Nur Fahrplan (unsicher): ${z.trainsTimetableOnly}.\n${fuss}`;
}

function baueRegelChat(host, opts, hinweis) {
  host.innerHTML = `
    <div class="chat" role="region" aria-label="Frag die Lage (regelbasiert, ohne KI)">
      <div class="chat-note mono">${hinweis}</div>
      <div class="chat-log" id="chatLog" aria-live="polite"></div>
      <div class="chat-chips" id="chatChips"></div>
      <form class="chat-form" id="chatForm"><input id="chatIn" maxlength="200" autocomplete="off" placeholder="Frage zur Lage …" aria-label="Frage" /><button type="submit" aria-label="Senden">↑</button></form>
    </div>`;
  const log = host.querySelector("#chatLog"), input = host.querySelector("#chatIn");
  const add = (txt, wer) => { const d = document.createElement("div"); d.className = "msg " + wer; d.textContent = txt; log.append(d); log.scrollTop = log.scrollHeight; };
  const frag = (q) => { if (!q.trim()) return; add(q, "du"); add(antwort(q, opts.getStore(), opts), "bot"); };
  add("Frag nach Pünktlichkeit, verspäteten Zügen, Linien oder Abschnitten. Antworten stammen aus festen Berechnungen (ohne Sprachmodell).", "bot");
  host.querySelector("#chatForm").addEventListener("submit", (e) => { e.preventDefault(); frag(input.value); input.value = ""; });
  const chips = host.querySelector("#chatChips");
  for (const v of VORSCHLAEGE) { const b = document.createElement("button"); b.type = "button"; b.textContent = v; b.addEventListener("click", () => frag(v)); chips.append(b); }
}

/** Wechselt manuell zum regelbasierten Chat (z. B. wenn der Esri-Assistent einen Fehler meldet). */
export function regelChat(host, opts, hinweis = "REGELBASIERT · OHNE KI") { baueRegelChat(host, opts, hinweis); }

/** opts: { getStore(), zeigeZug(record), live: boolean } */
export async function baueAssistent(host, opts) {
  if (opts.live) {
    try {
      await baueEsriAssistent(host, opts);
      return "esri";
    } catch (e) {
      console.warn("[assistent] Esri-Assistent nicht verfügbar:", e?.message || e);
      baueRegelChat(host, opts, "REGELBASIERT · OHNE KI · Esri-Assistent nicht verfügbar (" + (e?.message || "Fehler") + ")");
      return "regel";
    }
  }
  baueRegelChat(host, opts, "REGELBASIERT · OHNE KI · Der Esri-KI-Assistent braucht die Anmeldung (Live-Modus)");
  return "regel";
}
