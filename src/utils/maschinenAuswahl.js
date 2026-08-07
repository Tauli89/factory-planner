/**
 * Maschinen-Auswahl — die eine Quelle für die Frage:
 * "Welche konkrete Factorio-Maschine steckt hinter dieser Rezeptzeile?"
 *
 * Vorher gab es dafür zwei Pfade nebeneinander:
 *   Anzeige   — die Selects fielen auf die erste Option ihrer Liste zurück,
 *               solange kein Override gesetzt war.
 *   Rechnung  — fiel auf den Standard-Vertreter ABSTRACT_STANDARD_ID zurück.
 * Im Frei-Modus zeigte das Dropdown "Schmelze" deshalb den Schmelzofen
 * (stone-furnace, erste Option), gerechnet wurde mit dem Lichtbogenofen
 * (electric-furnace, Standard-Vertreter). Seit die Energiequelle über Strom
 * vs. Brennstoff entscheidet, ist das kein Anzeigefehler mehr, sondern ein
 * Zahlenfehler: der eine ist ein Verbrenner, der andere nicht.
 *
 * Ab hier fragen Anzeige UND Rechnung dieselbe Funktion. Der Rückfall auf
 * ABSTRACT_STANDARD_ID steht am Ende genau einer Kette und nirgends sonst;
 * das Ergebnis ist damit immer eine konkrete Maschinen-ID, nie null.
 *
 * Bewusst als reine Funktionen ohne React, damit tools/verify-samples.mjs
 * exakt denselben Weg prüft wie die App (analog zu berechneMiner).
 */

import { MASCHINEN }               from '../data/recipes.js';
import { ABSTRACT_STANDARD_ID }    from '../data/machines.js';
import { getBesteMaschineId }      from './berechnung.js';
import { rezeptFuerSchluessel }    from './rezeptAuswahl.js';

/**
 * Wahl, die für einen ganzen Maschinentyp gilt — ohne den Schluss-Rückfall,
 * damit die rezept-genauen Stufen (Vulcanus-Ersatz, bester Forschungsstand)
 * darunter noch zum Zug kommen.
 */
function vorwahlFuerTyp(maschinenTyp, kontext) {
  const {
    globaleMaschinen = {}, defaultMaschinenPerType = {}, techtreeModus = false,
  } = kontext;
  // Die globale Wahl ist eine Frei-Modus-Einstellung; im Techtree-Modus wird
  // sie nicht angeboten und darf deshalb auch nicht durchschlagen.
  return (techtreeModus ? null : globaleMaschinen[maschinenTyp])
      ?? defaultMaschinenPerType[maschinenTyp]
      ?? null;
}

/**
 * Maschine eines abstrakten Typs, wenn keine rezept-genaue Wahl vorliegt.
 * Speist die globalen Selects — sie zeigen damit exakt die Maschine, mit der
 * gerechnet wird, solange die Zeile keinen eigenen Override hat.
 *
 * @param {string} maschinenTyp  abstrakter Typ aus MASCHINEN
 * @param {object} kontext       globaleMaschinen, defaultMaschinenPerType,
 *                               techtreeModus
 */
export function getGlobaleMaschinenId(maschinenTyp, kontext = {}) {
  if (!maschinenTyp) return null;
  return vorwahlFuerTyp(maschinenTyp, kontext)
      ?? ABSTRACT_STANDARD_ID[maschinenTyp]
      ?? null;
}

/**
 * Effektive Maschine für eine Rezept-Zeile. Null nur für Rohstoffe — die
 * werden von den Abbaumaschinen (utils/minerBerechnung.js) bedient.
 *
 * Reihenfolge (unverändert zu vorher, nur an einer Stelle statt an dreien):
 *   Override der Zeile → globale Wahl (nur Frei-Modus) → Standard-Maschine
 *   aus den Einstellungen → Vulcanus-Ersatz → bester Forschungsstand
 *   (nur Techtree-Modus) → Standard-Vertreter des Typs.
 *
 * `schluessel` ist der Schlüssel der Zeile (Item- oder Rezept-ID); welches
 * Rezept dahintersteht, sagt `rezeptAuswahl`. Die Overrides bleiben am
 * Schlüssel hängen — das ist die Zeile, die der Nutzer vor sich sieht.
 *
 * @param {string} schluessel
 * @param {object} kontext  maschinenOverrides, globaleMaschinen,
 *                          defaultMaschinenPerType, techtreeModus,
 *                          freigeschalteteRezepte, istVulcanus, rezeptAuswahl
 */
export function getEffektiveMaschinenId(schluessel, kontext = {}) {
  const {
    maschinenOverrides = {}, techtreeModus = false,
    freigeschalteteRezepte = null, istVulcanus = false, rezeptAuswahl = {},
  } = kontext;

  const rezept = rezeptFuerSchluessel(schluessel, rezeptAuswahl);
  if (!rezept || rezept.zeit === 0) return null;

  const typ = rezept.maschine;
  // Vulcanus hat keinen Lichtbogenofen; die Gießerei ist dort der Ersatz.
  const vulcanusErsatz = (istVulcanus && typ === MASCHINEN.SCHMELZOFEN) ? 'foundry' : null;
  // Im Techtree-Modus zählt zusätzlich, was der Forschungsstand hergibt.
  // Gefragt wird nach dem tatsächlichen Rezept, nicht nach dem Schlüssel.
  const besteMaschine = (techtreeModus && freigeschalteteRezepte)
    ? getBesteMaschineId(rezept.id, freigeschalteteRezepte)
    : null;

  return maschinenOverrides[schluessel]
      ?? vorwahlFuerTyp(typ, kontext)
      ?? vulcanusErsatz
      ?? besteMaschine
      ?? ABSTRACT_STANDARD_ID[typ]
      ?? null;
}

/**
 * Auswahl für einen ganzen Plan: Zeilen-Schlüssel → konkrete Maschinen-ID.
 * Rohstoff-Zeilen kommen nicht vor.
 */
export function baueMaschinenAuswahl(schluessel, kontext = {}) {
  const auswahl = {};
  for (const id of schluessel) {
    const maschinenId = getEffektiveMaschinenId(id, kontext);
    if (maschinenId) auswahl[id] = maschinenId;
  }
  return auswahl;
}
