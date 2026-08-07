/**
 * Rezept-Auswahl — die eine Quelle für die Frage:
 * "Über welches Rezept wird dieses Item in der Kette hergestellt?"
 *
 * Bisher gab es darauf nur eine Antwort: das Rezept, dessen ID gleich der
 * Item-ID ist (`REZEPTE_MAP[id]`). Für 29 Items gibt es kein solches Rezept —
 * Flüssiggas heißt als Rezept `advanced-oil-processing` bzw.
 * `basic-oil-processing` — und dort endete die Kette wortlos als Rohstoff.
 *
 * Ab hier fragen Anzeige UND Rechnung dieselbe Funktion, nach dem Muster von
 * utils/maschinenAuswahl.js. Die Reihenfolge ist bewusst so gewählt, dass
 * heute richtige Ergebnisse richtig bleiben:
 *
 *   1. Wahl des Nutzers        — inkl. "als Rohstoff führen" (VORGABE_ROHSTOFF)
 *   2. Kuratierte Vorgabe      — src/data/curated/rezeptVorgaben.js
 *   3. Gleichnamiges Rezept    — exakt das bisherige Verhalten
 *   4. Item hat einen Abbauweg — Rohstoff (Wasser, Eisenerz, Kohle, …)
 *   5. Regel aus den Daten     — Hauptausgang, darunter späteste Technologie
 *   6. sonst                   — Rohstoff
 *
 * Stufe 3 ist der konservative Kern: solange ein Item ein gleichnamiges Rezept
 * hat, ändert sich nichts. Stufe 4 hält die sieben Items aus der Analyse
 * (water, iron-ore, copper-ore, coal, stone, calcite, heavy-oil) Rohstoff, an
 * denen die gesamte Abbaumaschinen-Rechnung hängt.
 *
 * Bewusst als reine Funktionen ohne React, damit tools/verify-samples.mjs
 * exakt denselben Weg prüft wie die App (analog zu maschinenAuswahl.js).
 */

import { REZEPTE_MAP, ITEM_TO_REZEPTE_IDS }      from '../data/recipes.js';
import { DURCH_TECH_GESPERRTE_REZEPTE }          from '../data/gamedata-adapter.js';
import { hatAbbauQuelle }                        from './minerBerechnung.js';
import { kuratierteRezeptVorgabe, VORGABE_ROHSTOFF } from '../data/curated/rezeptVorgaben.js';
import techGen from '../data/generated/technologies.json' with { type: 'json' };

export { VORGABE_ROHSTOFF };

const TECHS = techGen.technologies;

/**
 * Tiefe einer Technologie = Länge ihrer längsten Voraussetzungskette.
 * Das ist das einzige Maß für "fortgeschrittener", das sich sauber aus dem
 * Dump ableiten lässt: `prerequisites` steht je Technologie da, eine
 * Reihenfolge oder ein Zeitstempel nicht. Der Pfad-Schutz fängt einen
 * künftigen Zyklus im Techbaum ab, statt sich aufzuhängen.
 */
const TECH_TIEFE = (() => {
  const cache = {};
  const tiefe = (id, pfad) => {
    if (cache[id] != null) return cache[id];
    const tech = TECHS[id];
    if (!tech || pfad.has(id)) return 0;
    pfad.add(id);
    let max = 0;
    for (const vor of tech.prerequisites ?? []) max = Math.max(max, tiefe(vor, pfad) + 1);
    pfad.delete(id);
    cache[id] = max;
    return max;
  };
  const out = {};
  for (const id of Object.keys(TECHS)) out[id] = tiefe(id, new Set());
  return out;
})();

/**
 * Rezept-ID → Tiefe der spätesten Technologie, die es freischaltet.
 * Rezepte ohne Technologie sind von Anfang an verfügbar und bekommen −1,
 * stehen in der Sortierung also hinter jedem freigeschalteten Rezept.
 */
export const REZEPT_TECH_TIEFE = (() => {
  const out = {};
  for (const tech of Object.values(TECHS)) {
    for (const rezeptId of tech.unlocks_recipes ?? []) {
      const t = TECH_TIEFE[tech.id] ?? 0;
      if (out[rezeptId] == null || t > out[rezeptId]) out[rezeptId] = t;
    }
  }
  return out;
})();

/** Ist dieses Rezept im aktuellen Modus überhaupt wählbar? */
function istVerfuegbar(rezeptId, kontext) {
  const { techtreeModus = false, freigeschalteteRezepte = null } = kontext;
  if (!techtreeModus || !freigeschalteteRezepte) return true;
  return !DURCH_TECH_GESPERRTE_REZEPTE.has(rezeptId) || freigeschalteteRezepte.has(rezeptId);
}

/**
 * Alle Rezepte, die dieses Item liefern — im Techtree-Modus nur die
 * freigeschalteten, im Frei-Modus alle. Rezepte mit `zeit === 0` bleiben
 * draußen: die führt die Berechnung ohnehin als Rohstoff.
 */
export function getRezeptKandidaten(itemId, kontext = {}) {
  return (ITEM_TO_REZEPTE_IDS[itemId] ?? [])
    .map(id => REZEPTE_MAP[id])
    .filter(r => r && r.zeit > 0 && istVerfuegbar(r.id, kontext));
}

/** Menge dieses Items je Zyklus — die Rohmenge, nicht der Nettoertrag. */
function mengeVon(rezept, itemId) {
  return rezept.ausgaenge?.find(a => a.id === itemId)?.menge ?? 0;
}

/**
 * Ist das Item in diesem Rezept der Hauptausgang, also der Ausgang mit dem
 * größten Mengenanteil? Bei der Erweiterten Ölverarbeitung (25 Schweröl,
 * 45 Leichtöl, 55 Flüssiggas) trifft das nur auf Flüssiggas zu.
 */
function istHauptausgang(rezept, itemId) {
  const mengen = (rezept.ausgaenge ?? []).map(a => a.menge);
  if (!mengen.length) return false;
  return mengeVon(rezept, itemId) >= Math.max(...mengen) - 1e-9;
}

/**
 * Vorgabe-Rezept nach der Regel: unter den Kandidaten zuerst die, in denen
 * das Item Hauptausgang ist, darunter das von der spätesten Technologie
 * freigeschaltete. Gleichstand entscheidet die größere Ausgangsmenge, danach
 * die ID — damit ist das Ergebnis reproduzierbar und nicht von der
 * Reihenfolge in der generierten Datei abhängig.
 *
 * Für Flüssiggas: Hauptausgang bei Erweiterter Ölverarbeitung (55),
 * Grundlegender Ölverarbeitung (45) und Leichtöl-Spalten (20). Die Erweiterte
 * und das Spalten hängen an derselben Technologie; 55 > 20 entscheidet.
 */
export function getRegelRezeptId(itemId, kontext = {}) {
  const kandidaten = getRezeptKandidaten(itemId, kontext);
  if (!kandidaten.length) return null;

  const haupt = kandidaten.filter(r => istHauptausgang(r, itemId));
  const pool  = haupt.length ? haupt : kandidaten;

  return [...pool]
    .sort((a, b) =>
      ((REZEPT_TECH_TIEFE[b.id] ?? -1) - (REZEPT_TECH_TIEFE[a.id] ?? -1))
      || (mengeVon(b, itemId) - mengeVon(a, itemId))
      || a.id.localeCompare(b.id))[0].id;
}

/**
 * Vorgabe ohne Nutzerwahl — das, was ohne jedes Zutun in der Tabelle steht.
 * `null` heißt Rohstoff.
 */
export function getVorgabeRezeptId(itemId, kontext = {}) {
  const kuratiert = kuratierteRezeptVorgabe(itemId);
  if (kuratiert) {
    if (kuratiert.rezeptId === null) return null;
    // Eine kuratierte Vorgabe, die im Techtree-Modus noch gesperrt ist, darf
    // die Regel nicht aushebeln — dann greift die Regel mit den freigeschalteten
    // Kandidaten.
    if (REZEPTE_MAP[kuratiert.rezeptId] && istVerfuegbar(kuratiert.rezeptId, kontext)) {
      return kuratiert.rezeptId;
    }
  }

  const gleichnamig = REZEPTE_MAP[itemId];
  if (gleichnamig) return gleichnamig.zeit > 0 ? itemId : null;

  if (hatAbbauQuelle(itemId)) return null;

  return getRegelRezeptId(itemId, kontext);
}

/**
 * Effektive Rezept-ID für ein Item in der Kette. `null` heißt Rohstoff —
 * die Kette endet hier und die Abbaumaschinen-Rechnung übernimmt.
 *
 * Zwei Wahlquellen, bewusst unterschiedlich behandelt:
 *
 *   `zielRezepte`  Das Dropdown über dem Plan. Es bietet in BEIDEN Modi alle
 *                  Rezepte an — was dort sichtbar wählbar ist, muss auch
 *                  gerechnet werden, sonst zeigt die App etwas anderes an,
 *                  als sie rechnet.
 *   `rezeptWahl`   Das Dropdown in der Ergebnistabelle. Seine Optionen sind im
 *                  Techtree-Modus auf freigeschaltete Rezepte begrenzt
 *                  (getRezeptKandidaten). Eine gespeicherte Wahl, die dort
 *                  nicht mehr auftaucht — Moduswechsel, geteilter Link,
 *                  zurückgesetzte Forschung — darf deshalb auch nicht mehr
 *                  gerechnet werden: sonst steht im Select Rezept A und in der
 *                  Zeile stehen die Maschinen von Rezept B.
 *
 * @param {string} itemId
 * @param {object} kontext  zielRezepte, rezeptWahl, techtreeModus,
 *                          freigeschalteteRezepte
 */
export function getEffektiveRezeptId(itemId, kontext = {}) {
  const { rezeptWahl = {}, zielRezepte = {} } = kontext;

  // Eine Wahl, die auf ein unbekanntes Rezept zeigt (alter Link, umbenanntes
  // Rezept), wird ignoriert statt die Kette abzuschneiden.
  const ziel = zielRezepte[itemId];
  if (ziel && REZEPTE_MAP[ziel]?.zeit > 0) return ziel;

  const wahl = rezeptWahl[itemId];
  if (wahl === VORGABE_ROHSTOFF) return null;
  if (wahl && REZEPTE_MAP[wahl]?.zeit > 0 && istVerfuegbar(wahl, kontext)) return wahl;

  return getVorgabeRezeptId(itemId, kontext);
}

/**
 * Rezept für ein Item, fertig aufgelöst. `null` heißt Rohstoff.
 * Das ist der Aufruf, den die Berechnung benutzt.
 */
export function waehleRezept(itemId, kontext = {}) {
  const id = getEffektiveRezeptId(itemId, kontext);
  return id ? (REZEPTE_MAP[id] ?? null) : null;
}

/**
 * Auswahlmöglichkeiten für die UI: alle Kandidaten plus die Angabe, was
 * gerade greift und ob überhaupt etwas zu wählen ist.
 *
 * `zeigen` ist true, sobald es mehr als eine sinnvolle Möglichkeit gibt —
 * entweder mehrere Rezepte oder ein Rezept plus die Rohstoff-Alternative.
 */
export function getRezeptWahlInfo(itemId, kontext = {}) {
  const kandidaten = getRezeptKandidaten(itemId, kontext);
  const effektiv   = getEffektiveRezeptId(itemId, kontext);
  const vorgabe    = getVorgabeRezeptId(itemId, kontext);
  const kuratiert  = kuratierteRezeptVorgabe(itemId);
  return {
    kandidaten,
    effektivId:   effektiv,
    vorgabeId:    vorgabe,
    istRohstoff:  effektiv === null,
    istVorgabe:   effektiv === vorgabe,
    begruendung:  kuratiert?.begruendung ?? null,
    // Ein Item mit gleichnamigem Rezept und nur diesem einen Kandidaten
    // braucht keine Auswahl — das ist die grosse Mehrheit der Zeilen.
    zeigen:       kandidaten.length > 1 || (kandidaten.length === 1 && !REZEPTE_MAP[itemId]),
  };
}

/**
 * Auswahl für einen ganzen Plan: itemId → Rezept-ID bzw. VORGABE_ROHSTOFF.
 * Gleiche Form wie baueMaschinenAuswahl(), damit Anzeige und Rechnung
 * dieselbe Map lesen.
 */
export function baueRezeptAuswahl(itemIds, kontext = {}) {
  const auswahl = {};
  for (const id of itemIds) {
    auswahl[id] = getEffektiveRezeptId(id, kontext) ?? VORGABE_ROHSTOFF;
  }
  return auswahl;
}

/**
 * Kontext aus den beiden Wahlquellen der App. Die Rezeptwahl der Zielzeilen
 * (`rezeptOverrides`, das Dropdown über dem Plan) steht über der Wahl in der
 * Ergebnistabelle, weil sie direkt am Ziel hängt.
 *
 * Sie bleiben getrennt statt zusammengeführt: nur die Tabellenwahl wird am
 * Forschungsstand gemessen — siehe getEffektiveRezeptId().
 */
export function baueRezeptKontext(rezeptOverrides = {}, rezeptWahlKontext = null) {
  return {
    ...(rezeptWahlKontext ?? {}),
    zielRezepte: { ...rezeptOverrides },
    rezeptWahl:  { ...(rezeptWahlKontext?.rezeptWahl ?? {}) },
  };
}

/**
 * Rezept hinter einem Schlüssel des Produktions-Akkumulators.
 *
 * Der Akkumulator ist eine flache Map „Schlüssel → Rate"; der Schlüssel ist
 * eine Item-ID (Kette) oder eine Rezept-ID (Zielzeile). Welches Rezept
 * dahintersteht, sagt ausschließlich die fertige Auswahl — nicht mehr die
 * Gleichheit von Schlüssel und Rezept-ID. Fehlt der Schlüssel in der Auswahl,
 * gilt das gleichnamige Rezept wie bisher.
 *
 * `null` heißt Rohstoffzeile.
 */
export function rezeptFuerSchluessel(schluessel, rezeptAuswahl = {}) {
  const rezeptId = rezeptAuswahl[schluessel] ?? schluessel;
  if (rezeptId === VORGABE_ROHSTOFF) return null;
  const rezept = REZEPTE_MAP[rezeptId];
  return rezept && rezept.zeit > 0 ? rezept : null;
}
