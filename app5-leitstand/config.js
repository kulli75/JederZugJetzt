// Konfiguration der Apps 3 bis 5. KEINE Geheimnisse: die Client-ID einer Benutzer-Anmeldung (OAuth, PKCE) ist oeffentlich.
window.JZJ_CONFIG = {
  portalUrl: "https://sandbox-esridech.maps.arcgis.com",
  appId: "ChkfNvSTgXvk55TS",
  webmapId: "771f4bfaa64f4319aa19e756a2194599",       // WebMap "JZJ Netz-Lagebild" (Netz + Feature Layer der Zugpositionen)
  zuegeLayerTitel: "zugposition",                      // Teilstring des Ebenentitels in der WebMap (ohne Gross/Klein)
  zuegeItemId: "81181cba9ebf4b9ca07a9c6b2c6c485e",     // Item JZJ_Zugpositionen_StoreLatest (nur App 4 ohne Karte)
  schwellenMin: [3, 6],                                // VORSCHLAG: pünktlich < 3 min, leicht verspätet 3-6 min, stark verspätet ab 6 min
  aktuellMin: 15,                                      // VORSCHLAG: Positionen älter als 15 min gelten nicht als aktuell
  refreshS: 5,                                         // Abfrageintervall der Kartenebene in Sekunden
  panelS: 10,                                          // Abfrageintervall der Kennzahlen in Sekunden
  quelle: "gtfs.de (Fahrplan/Echtzeit) · DB InfraGO (Netz), berechnet, keine GPS-Messung"
};
