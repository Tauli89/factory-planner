/**
 * Gemeinsame Modul-Effekt-Faktoren für Produktionsmaschinen UND Abbaumaschinen.
 *
 * Bis hierher rechnete die Haupttabelle Verschmutzung als `anzahl × ppm`,
 * also ganz ohne Modul-Einfluss, während der Energie-Faktor inline in
 * berechneStromverbrauch stand. Beide Regeln liegen jetzt an einer Stelle,
 * damit Miner und Produktionsmaschinen nicht auseinanderlaufen.
 *
 * Bewusst ohne React und ohne Import aus berechnung.js: so kann sowohl die
 * App als auch tools/verify-samples.mjs dieselbe Funktion laden.
 */

// Engine-Konstante, nicht im Dump enthalten (dort steht unter
// utility-constants nur minimum_recipe_overload_multiplier, etwas anderes).
// Factorio kappt den Energieverbrauch bei −80 %; derselbe Wert stand vorher
// als Literal in berechneStromverbrauch.
export const MIN_ENERGIE_FAKTOR = 0.2;

/**
 * Multiplikator auf energy_usage durch Modul-/Beacon-Effekte.
 * Negative Boni (Effizienzmodule) werden bei −80 % gekappt, positive nicht.
 */
export function energieFaktor(energyBonus = 0) {
  if (!energyBonus) return 1;
  return energyBonus < 0
    ? Math.max(MIN_ENERGIE_FAKTOR, 1 + energyBonus)
    : 1 + energyBonus;
}

/**
 * Multiplikator auf die Verschmutzung einer Maschine.
 *
 * Factorio skaliert Verschmutzung mit dem Energieverbrauch UND mit dem
 * pollution-Effekt der Module (Produktivitätsmodule: +10 % je Modul).
 * Ein Effizienzmodul senkt damit auch die Verschmutzung, ein
 * Produktivitätsmodul erhöht sie doppelt — über Energie und über pollution.
 */
export function verschmutzungsFaktor(pollutionBonus = 0, energyBonus = 0) {
  return (1 + pollutionBonus) * energieFaktor(energyBonus);
}

/**
 * Verschmutzung pro Minute für eine Maschinengruppe.
 * @param {number} anzahl              Maschinen
 * @param {number} basisProMinute      emissions_per_minute.pollution des Prototyps
 * @param {object} bonus               { pollutionBonus, energyBonus }
 */
export function verschmutzungProMinute(anzahl, basisProMinute, bonus = {}) {
  if (!anzahl || !basisProMinute) return 0;
  const { pollutionBonus = 0, energyBonus = 0 } = bonus;
  return anzahl * basisProMinute * verschmutzungsFaktor(pollutionBonus, energyBonus);
}
