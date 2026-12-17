// Eigene Linien-Symbole (SVG, 24x24, currentColor). Verwendung: <i data-icon="karte"></i> oder window.jzjIcon("karte").
(function () {
  var P = {
    karte: '<path d="M9 4 3 6.5v13L9 17l6 3 6-2.5v-13L15 7 9 4z"/><path d="M9 4v13M15 7v13"/>',
    zug: '<rect x="5" y="3" width="14" height="14" rx="3"/><path d="M5 11h14M9 14.5h.01M15 14.5h.01M8 17l-2 4M16 17l2 4"/>',
    analysen: '<path d="M4 21V11M10 21V4M16 21v-8M2 21h20"/>',
    meldung: '<path d="M12 3 2 20h20L12 3z"/><path d="M12 10v5M12 18h.01"/>',
    filter: '<path d="M4 6h8M18 6h2M4 12h2M12 12h8M4 18h10M20 18h0"/><circle cx="15" cy="6" r="2"/><circle cx="9" cy="12" r="2"/><circle cx="17" cy="18" r="2"/>',
    lage: '<path d="M3 17l6-6 4 4 8-8"/><path d="M15 7h6v6"/>',
    ki: '<path d="M21 12a8 8 0 0 1-11.6 7.1L4 20l1-4.6A8 8 0 1 1 21 12z"/><path d="M9 12h.01M12 12h.01M15 12h.01"/>',
    sonne: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/>',
    mond: '<path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z"/>',
    plus: '<path d="M12 5v14M5 12h14"/>',
    minus: '<path d="M5 12h14"/>',
    ziel: '<path d="M3 11l18-8-8 18-2-8-8-2z"/>',
    suche: '<circle cx="11" cy="11" r="7"/><path d="M21 21l-4.3-4.3"/>'
  };
  window.jzjIcon = function (name) {
    var t = document.createElement("template");
    t.innerHTML = '<svg class="ico" viewBox="0 0 24 24" aria-hidden="true" focusable="false">' + (P[name] || "") + "</svg>";
    return t.content.firstChild;
  };
  var ersetze = function () { document.querySelectorAll("i[data-icon]").forEach(function (e) { e.replaceWith(window.jzjIcon(e.getAttribute("data-icon"))); }); };
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", ersetze); else ersetze();
})();