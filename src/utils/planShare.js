/**
 * Plan-Zustand für Teilen-Link und JSON-Export.
 *
 * Version 1 trug nur die Ziel-Produkte. Wer einen Link öffnete, sah deshalb
 * andere Zahlen als der Absender, sobald dieser Maschinen, Miner, Module,
 * Ergiebigkeiten oder Brennstoffe umgestellt hatte. Version 2 trägt alles,
 * was im Rechner-Tab eingestellt wird und die Zahlen bewegt: Produkte,
 * Maschinen (je Rezept und global), Beacons, Abbaumaschinen, Ergiebigkeiten,
 * Brennstoffwahl, Modulkonfiguration, ignorierte Zeilen und das Förderband.
 *
 * Bewusst NICHT im Link: Forschungsstand, Qualitätsstufe und Planetenauswahl.
 * Das sind eigene Tabs mit eigener Persistenz — ein Link, der sie überschreibt,
 * würde die App des Empfängers umstellen statt einen Plan zu zeigen. Wer diese
 * Werte vergleicht, muss sie beim Empfänger gleich setzen.
 *
 * Version 3 ergänzt `rezeptWahl` (itemId → Rezept-ID bzw. "__rohstoff__"):
 * die Entscheidung, über welches Rezept ein Zwischenprodukt aufgelöst wird.
 * Ohne sie zeigte ein Link, in dem Flüssiggas über die Erweiterte
 * Ölverarbeitung läuft, beim Empfänger wieder eine Rohstoffzeile.
 *
 * `decodePlan` liest alle drei Formate: ein blankes Array ist ein v1-Link,
 * ein Objekt ohne `rezeptWahl` ein v2-Link. Alte Links bleiben damit gültig
 * und ergeben denselben Zustand wie bisher — eine fehlende `rezeptWahl` ist
 * die leere Map, und die bedeutet "Vorgabe", also unverändertes Verhalten.
 *
 * Bewusst als reine Funktionen ohne React, damit tools/verify-samples.mjs den
 * Roundtrip prüfen kann.
 */

export const PLAN_VERSION = 3;

const LEERER_ZUSTAND = {
  items: [],
  maschinenOverrides: {},
  globaleMaschinen:   {},
  beaconConfigs:      {},
  minerOverrides:     {},
  ergiebigkeiten:     {},
  brennstoffWahl:     {},
  rezeptWahl:         {},
  modulConfig:        {},
  ignorierteItems:    [],
  bandId:             null,
};

function istObjekt(v) {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function normalisiereItems(arr) {
  if (!Array.isArray(arr)) return [];
  return arr
    .map((d, i) => ({
      key:            i + 1,
      id:             typeof d?.id === 'string' ? d.id : '',
      mengeProMin:    typeof d?.mengeProMin === 'number' && d.mengeProMin > 0 ? d.mengeProMin : 60,
      rezeptOverride: typeof d?.rezeptOverride === 'string' ? d.rezeptOverride : null,
    }))
    .filter(d => d.id);
}

/** Nur String-Werte durchlassen — der Zustand kommt aus einer URL. */
function normalisiereIdMap(obj) {
  if (!istObjekt(obj)) return {};
  const out = {};
  for (const [k, v] of Object.entries(obj)) {
    if (typeof v === 'string' && v) out[k] = v;
  }
  return out;
}

function normalisiereZahlMap(obj) {
  if (!istObjekt(obj)) return {};
  const out = {};
  for (const [k, v] of Object.entries(obj)) {
    if (typeof v === 'number' && Number.isFinite(v) && v > 0) out[k] = v;
  }
  return out;
}

function normalisiereModulConfig(obj) {
  if (!istObjekt(obj)) return {};
  const out = {};
  for (const [k, v] of Object.entries(obj)) {
    if (!istObjekt(v) || typeof v.modulId !== 'string') continue;
    const anzahl = Number(v.anzahl);
    out[k] = { modulId: v.modulId, anzahl: Number.isFinite(anzahl) && anzahl > 0 ? anzahl : 0 };
  }
  return out;
}

function normalisiereBeacons(obj) {
  if (!istObjekt(obj)) return {};
  const out = {};
  for (const [k, v] of Object.entries(obj)) {
    if (!istObjekt(v)) continue;
    const anzahlBeacons   = Number(v.anzahlBeacons);
    const moduleProBeacon = Number(v.moduleProBeacon);
    if (!Number.isFinite(anzahlBeacons) || anzahlBeacons <= 0) continue;
    out[k] = {
      anzahlBeacons,
      modulTyp:        typeof v.modulTyp === 'string' ? v.modulTyp : 'speed-module-3',
      moduleProBeacon: Number.isFinite(moduleProBeacon) && moduleProBeacon > 0 ? moduleProBeacon : 2,
    };
  }
  return out;
}

/**
 * Baut den Zustand, den Teilen-Link und JSON-Export tragen.
 * Leere Teilzustände bleiben als leere Objekte stehen — der Link soll den
 * Zustand beschreiben, nicht raten.
 */
export function planZustand({
  items = [], maschinenOverrides = {}, globaleMaschinen = {}, beaconConfigs = {},
  minerOverrides = {}, ergiebigkeiten = {}, brennstoffWahl = {}, rezeptWahl = {},
  modulConfig = {}, ignorierteItems = [], bandId = null,
} = {}) {
  return {
    v: PLAN_VERSION,
    items: items
      .filter(i => i.id)
      .map(({ id, mengeProMin, rezeptOverride }) => ({ id, mengeProMin, rezeptOverride: rezeptOverride ?? null })),
    maschinenOverrides: { ...maschinenOverrides },
    globaleMaschinen:   { ...globaleMaschinen },
    beaconConfigs:      { ...beaconConfigs },
    minerOverrides:     { ...minerOverrides },
    ergiebigkeiten:     { ...ergiebigkeiten },
    brennstoffWahl:     { ...brennstoffWahl },
    rezeptWahl:         { ...rezeptWahl },
    modulConfig:        { ...modulConfig },
    ignorierteItems:    [...ignorierteItems],
    bandId:             bandId ?? null,
  };
}

/** Beliebige Eingabe (v1-Array oder v2-Objekt) → geprüfter Zustand oder null. */
export function normalisierePlanZustand(roh) {
  if (Array.isArray(roh)) {
    const items = normalisiereItems(roh);
    return items.length ? { ...LEERER_ZUSTAND, items } : null;
  }
  if (!istObjekt(roh)) return null;
  const items = normalisiereItems(roh.items);
  if (!items.length) return null;
  return {
    items,
    maschinenOverrides: normalisiereIdMap(roh.maschinenOverrides),
    globaleMaschinen:   normalisiereIdMap(roh.globaleMaschinen),
    beaconConfigs:      normalisiereBeacons(roh.beaconConfigs),
    minerOverrides:     normalisiereIdMap(roh.minerOverrides),
    ergiebigkeiten:     normalisiereZahlMap(roh.ergiebigkeiten),
    brennstoffWahl:     normalisiereIdMap(roh.brennstoffWahl),
    rezeptWahl:         normalisiereIdMap(roh.rezeptWahl),
    modulConfig:        normalisiereModulConfig(roh.modulConfig),
    ignorierteItems:    Array.isArray(roh.ignorierteItems)
      ? roh.ignorierteItems.filter(id => typeof id === 'string')
      : [],
    bandId:             typeof roh.bandId === 'string' ? roh.bandId : null,
  };
}

/** Zustand (oder eine blanke Item-Liste) → URL-sicherer String. */
export function encodePlan(zustandOderItems) {
  const zustand = Array.isArray(zustandOderItems)
    ? planZustand({ items: zustandOderItems })
    : zustandOderItems;
  if (!zustand?.items?.length) return null;
  const json = JSON.stringify(zustand);
  // btoa erwartet Latin-1; Item-IDs sind ASCII, Umlaute stecken nur in
  // Anzeigenamen, die hier nicht mitreisen. encodeURIComponent macht den
  // Schritt trotzdem verlustfrei.
  const b64 = btoa(unescape(encodeURIComponent(json)));
  return b64.replace(/\+/g, '-').replace(/\//g, '_').replace(/=/g, '');
}

/** URL-Parameter → geprüfter Zustand oder null. Liest v1 und v2. */
export function decodePlan(str) {
  try {
    const padded = str.replace(/-/g, '+').replace(/_/g, '/');
    const rem = padded.length % 4;
    const b64 = rem ? padded + '='.repeat(4 - rem) : padded;
    const json = decodeURIComponent(escape(atob(b64)));
    return normalisierePlanZustand(JSON.parse(json));
  } catch {
    return null;
  }
}
