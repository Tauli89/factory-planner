/**
 * Brennstoff-Berechnung für Verbrenner-Maschinen.
 *
 * Bis hierher las die App `energy_usage_kw` jeder Maschine als Strombedarf.
 * Das gilt nur für `energy_source.type === "electric"`. Ein Steinofen zieht
 * keinen Strom, sondern verbrennt Kohle: seine 90 kW sind Brennstoffleistung.
 * Er gehörte damit weder in die Stromtabelle noch in Solarpanel-/Dampf-
 * maschinen-Empfehlung — sein Kohlebedarf tauchte umgekehrt nirgends auf.
 *
 * FORMEL (Einheiten machen sie eindeutig):
 *
 *   energy_usage_kw          kJ/s   Leistung, die die Maschine aufnimmt
 *   fuel_value_mj × 1000     kJ     Brennwert eines Brennstoff-Items
 *   effectivity              —      Anteil des Brennwerts, der ankommt
 *
 *   Items/s je Maschine = energy_usage_kw / (fuel_value_mj × 1000 × effectivity)
 *
 * Beispiel Steinofen mit Kohle (beide Werte aus dem Dump, s. machines.json /
 * items.json): 90 / (4 × 1000 × 1) = 0.0225 Kohle/s je Ofen = 1.35 Kohle/min.
 *
 * Modul-Effekte auf den Energieverbrauch wirken genauso auf den Brennstoff:
 * deshalb rechnet diese Datei nicht mit dem Prototyp-kW, sondern mit der
 * bereits um energieFaktor() korrigierten Leistung (`leistungKW`).
 *
 * Bewusst als reine Funktionen ohne React, damit tools/verify-samples.mjs
 * exakt denselben Rechenweg prüft wie die App (analog zu berechneMiner).
 */

import machinesGen from '../data/generated/machines.json' with { type: 'json' };
import itemsGen    from '../data/generated/items.json' with { type: 'json' };

const MACHINES = machinesGen.machines;
const ITEMS    = itemsGen.items;

// App-Konvention, kein Spielwert: wo Kohle zulässig ist, ist sie die Vorauswahl.
// Analog zu getStandardExtraktor(), das den Elektrischen Erzförderer bevorzugt.
const BEVORZUGTER_BRENNSTOFF = 'coal';

/** Energiequelle einer konkreten Factorio-Maschine (aus der Pipeline). */
export function getEnergieQuelle(maschinenId) {
  return MACHINES[maschinenId]?.energy_source ?? null;
}

/** true, wenn die Maschine Brennstoff verbrennt statt Strom zu ziehen. */
export function istVerbrenner(maschinenId) {
  return getEnergieQuelle(maschinenId)?.type === 'burner';
}

/**
 * Zieht die Maschine Strom aus dem Netz?
 *
 * Nur `energy_source.type === "electric"` tut das. Die Offshore-Pumpe steht im
 * Dump mit 60 kW und `type: "void"` — sie verbraucht diese Leistung nirgends,
 * zaehlte in der App aber trotzdem als Strom. "void" (und jeder andere Typ, den
 * ein Patch nachliefert) gehoert deshalb wie "burner" aus der Stromtabelle,
 * dem Gesamtverbrauch und den Solar-/Dampf-Empfehlungen heraus.
 *
 * Maschinen ganz ohne energy_source (kuratierte Raumplattform-Zentrale) bleiben
 * unveraendert im Strompfad; ihre 0 kW fallen dort ohnehin nicht ins Gewicht.
 */
export function istElektrisch(maschinenId) {
  const typ = getEnergieQuelle(maschinenId)?.type;
  return typ == null || typ === 'electric';
}

/**
 * Zulässige Brennstoffe einer Maschine — ausschließlich aus den Daten:
 * jedes Item, dessen fuel_category in fuel_categories der Maschine steht.
 *
 * Fluide sind ausgeschlossen, auch wenn sie einen Brennwert haben
 * (thruster-fuel): eine burner-Energiequelle hat ein Item-Brennstofffach,
 * Fluide gehören zum Typ "fluid" und damit zu keiner hier modellierten
 * Maschine.
 *
 * Sortiert nach Brennwert aufsteigend (dann ID) — stabil und ohne Meinung.
 */
export function getBrennstoffeFuer(maschinenId) {
  const quelle = getEnergieQuelle(maschinenId);
  if (quelle?.type !== 'burner') return [];
  const kategorien = new Set(quelle.fuel_categories ?? []);
  return Object.values(ITEMS)
    .filter(it => it.kind === 'item'
                && it.fuel_value_mj != null
                && kategorien.has(it.fuel_category))
    .sort((a, b) => (a.fuel_value_mj - b.fuel_value_mj) || a.id.localeCompare(b.id));
}

/** Vorauswahl: Kohle wo zulässig, sonst der Brennstoff mit dem kleinsten Brennwert. */
export function getStandardBrennstoff(maschinenId) {
  const moegliche = getBrennstoffeFuer(maschinenId);
  if (!moegliche.length) return null;
  return moegliche.find(it => it.id === BEVORZUGTER_BRENNSTOFF) ?? moegliche[0];
}

/**
 * Gewählter Brennstoff einer Maschine; fällt auf die Vorauswahl zurück, wenn
 * die gespeicherte Wahl für diese Maschine nicht (mehr) zulässig ist.
 */
export function getBrennstoffFuer(maschinenId, brennstoffWahl = {}) {
  const moegliche = getBrennstoffeFuer(maschinenId);
  if (!moegliche.length) return null;
  return moegliche.find(it => it.id === brennstoffWahl[maschinenId])
      ?? getStandardBrennstoff(maschinenId);
}

/**
 * Brennstoff-Items pro Sekunde für eine gegebene Brennstoffleistung.
 *
 * @param {number} leistungKW  kJ/s — Prototyp-kW × Maschinenzahl × energieFaktor
 * @param {object} brennstoff  Item-Eintrag aus items.json (fuel_value_mj)
 * @param {number} effectivity energy_source.effectivity der Maschine
 */
export function brennstoffRateProSekunde(leistungKW, brennstoff, effectivity = 1) {
  const brennwertKj = (brennstoff?.fuel_value_mj ?? 0) * 1000 * effectivity;
  if (!(brennwertKj > 0)) return 0;
  return leistungKW / brennwertKj;
}

/**
 * Verdichtet die Verbrenner-Zeilen (gleiche Form wie perTyp in
 * berechneStromverbrauch, plus leistungKW und effectivity) zum Bedarf je
 * Brennstoff-Item.
 *
 * @param {object} brennstoffTypen  maschinenId → { anzahl, leistungKW, effectivity }
 * @param {object} brennstoffWahl   maschinenId → Brennstoff-Item-ID
 * @returns {object} itemId → Bedarf in Items/Sekunde
 */
export function brennstoffBedarfProSekunde(brennstoffTypen, brennstoffWahl = {}) {
  const out = {};
  for (const [maschinenId, eintrag] of Object.entries(brennstoffTypen)) {
    const brennstoff = getBrennstoffFuer(maschinenId, brennstoffWahl);
    if (!brennstoff) continue;
    const rate = brennstoffRateProSekunde(
      eintrag.leistungKW,
      brennstoff,
      eintrag.effectivity ?? 1,
    );
    if (rate > 0) out[brennstoff.id] = (out[brennstoff.id] ?? 0) + rate;
  }
  return out;
}

// Ob ein Brennstoff in die Rohstoffzeilen passt, entscheidet NICHT "hat ein
// Rezept": Kohle hat auf Vulcanus eines (coal-synthesis) und ist trotzdem der
// Paradefall eines abbaubaren Rohstoffs. Maßgeblich ist, ob der Dump einen
// Abbauweg kennt — die Prüfung dafür liegt bei ABBAU_QUELLE in
// utils/minerBerechnung.js (hatAbbauQuelle).
//
// Brennstoffe ohne Abbauweg (Feststoffbrennstoff, Raketentreibstoff,
// Kernbrennstoff, Holz) sind nur herstellbar. Ihr Bedarf wird ausgewiesen,
// aber bewusst NICHT in die Produktionskette zurückgeführt — die BFS bleibt
// unangetastet. Die UI weist das an der betroffenen Zeile aus.
