/**
 * Miner-Berechnung — nachgelagert zur Produktionskette.
 *
 * Diese Einheit fasst die BFS in berechnung.js NICHT an. Sie konsumiert die
 * fertigen Rohstoff-Raten (Items/Sekunde) und beantwortet nur die Frage:
 * wie viele Abbaumaschinen liefern diese Rate?
 *
 * Alle Werte stammen aus src/data/generated/ (Dump 2.1.12):
 *   resources.json        mining_time, category, Ergebnis-Menge, required_fluid
 *   machines.json         mining_speed (als crafting_speed), kW, Verschmutzung,
 *                         resource_categories, pumping_speed_per_sec
 *   offshore_fluids.json  welche Fluide die Offshore-Pumpe liefern kann
 *
 * Bewusst als reine Funktionen ohne React, damit tools/verify-samples.mjs
 * exakt denselben Rechenweg prüft wie die App (analog zu berechneBoni).
 */

import resourcesGen from '../data/generated/resources.json' with { type: 'json' };
import machinesGen  from '../data/generated/machines.json' with { type: 'json' };
import offshoreGen  from '../data/generated/offshore_fluids.json' with { type: 'json' };
import { energieFaktor, verschmutzungProMinute } from './modulEffekte.js';

const RESOURCES = resourcesGen.resources;
const MACHINES  = machinesGen.machines;
const OFFSHORE  = offshoreGen.offshore_fluids;

/**
 * Abbauquelle je produziertem Item.
 *   { art: 'resource', resource, ergebnis }  — Erzförderer / Pumpjack
 *   { art: 'offshore', fluid }               — Offshore-Pumpe
 * Echte resource-Prototypen haben Vorrang vor Offshore-Fluiden.
 */
export const ABBAU_QUELLE = (() => {
  const map = {};
  for (const res of Object.values(RESOURCES)) {
    for (const ergebnis of res.results) {
      const vorhanden = map[ergebnis.item];
      // Deterministisch bei mehreren Quellen: kleinere resource-ID gewinnt.
      if (!vorhanden || res.id < vorhanden.resource.id) {
        map[ergebnis.item] = { art: 'resource', resource: res, ergebnis };
      }
    }
  }
  for (const fluid of Object.values(OFFSHORE)) {
    if (map[fluid.id]) continue;
    map[fluid.id] = { art: 'offshore', fluid };
  }
  return map;
})();

/** Alle Maschinen, die überhaupt Rohstoffe fördern können. */
export const EXTRAKTOREN = Object.values(MACHINES)
  .filter(m => (m.resource_categories?.length ?? 0) > 0 || m.pumping_speed_per_sec != null)
  .sort((a, b) => a.id.localeCompare(b.id));

/**
 * Zulässige Extraktoren für ein Item — leer, wenn der Dump keinen Abbauweg
 * kennt (z. B. Flüssiggas, das nur aus der Raffinerie kommt).
 */
export function getExtraktorenFuer(itemId) {
  const quelle = ABBAU_QUELLE[itemId];
  if (!quelle) return [];
  if (quelle.art === 'offshore') {
    return EXTRAKTOREN.filter(m => m.pumping_speed_per_sec != null);
  }
  const kategorie = quelle.resource.category;
  return EXTRAKTOREN.filter(m => m.resource_categories?.includes(kategorie));
}

/**
 * Standard-Extraktor: der Elektrische Erzförderer, wo er zulässig ist,
 * sonst der erste passende (Wolfram → Großer Erzförderer, Fluide → Pumpjack,
 * Offshore-Fluide → Pumpwerk).
 */
export function getStandardExtraktor(itemId) {
  const moegliche = getExtraktorenFuer(itemId);
  if (!moegliche.length) return null;
  return moegliche.find(m => m.id === 'electric-mining-drill') ?? moegliche[0];
}

/** Nur Fluid-Vorkommen haben eine feldabhängige Ergiebigkeit. */
export function istErgiebigkeitsAbhaengig(itemId) {
  const quelle = ABBAU_QUELLE[itemId];
  return quelle?.art === 'resource' && quelle.resource.category === 'basic-fluid';
}

/**
 * Fördermenge einer einzelnen Maschine in Items/Sekunde.
 *
 * Erzförderer/Pumpjack: mining_speed / mining_time × Ergebnis-Menge,
 * skaliert mit der Bergbau-Produktivität aus dem Techtree und — nur bei
 * Fluiden — mit der Ergiebigkeit des Vorkommens.
 * Offshore-Pumpe: fester pumping_speed aus dem Prototyp; sie ist kein
 * mining-drill und bekommt daher weder Bergbau-Bonus noch Ergiebigkeit.
 */
export function rateProMaschine(itemId, extraktor, opts = {}) {
  const { miningBonus = 0, ergiebigkeit = 1, modulBonus = null } = opts;
  const quelle = ABBAU_QUELLE[itemId];
  if (!quelle || !extraktor) return null;

  if (quelle.art === 'offshore') {
    // Das Pumpwerk hat keine Modulslots und ist kein mining-drill.
    return extraktor.pumping_speed_per_sec ?? null;
  }

  const { resource, ergebnis } = quelle;
  if (!resource.mining_time) return null;

  const speedBonus     = modulBonus?.speedBonus ?? 0;
  // Produktivität aus Modulen und aus der Bergbau-Forschung landen im
  // selben Topf und addieren sich — wie im Spiel.
  const produktivitaet = modulBonus?.produktivitaet ?? 0;

  const basis = (extraktor.crafting_speed / resource.mining_time) * (ergebnis.amount ?? 1);
  const mitEffekten = basis * (1 + speedBonus) * (1 + miningBonus + produktivitaet);
  return istErgiebigkeitsAbhaengig(itemId) ? mitEffekten * ergiebigkeit : mitEffekten;
}

/**
 * Vollständige Miner-Zeile für einen Rohstoff.
 *
 * @param {string} itemId        Rohstoff-Item (z. B. 'iron-ore')
 * @param {number} rateProSek    benötigte Rate aus der Produktionskette
 * @param {object} opts          miningBonus, extraktorId, ergiebigkeit
 * @returns {null|object}        null, wenn der Dump keinen Abbauweg kennt
 */
export function berechneMiner(itemId, rateProSek, opts = {}) {
  const { miningBonus = 0, extraktorId = null, ergiebigkeit = 1, modulBoni = {} } = opts;

  const moegliche = getExtraktorenFuer(itemId);
  if (!moegliche.length) return null;

  const extraktor =
    moegliche.find(m => m.id === extraktorId) ?? getStandardExtraktor(itemId);

  // Modulkonfiguration ist je Extraktor-Typ hinterlegt (Elektrischer und
  // Großer Erzförderer haben unterschiedliche Slots und Geschwindigkeiten).
  const modulBonus = (extraktor.module_slots ?? 0) > 0
    ? (modulBoni[extraktor.id] ?? null)
    : null;

  const proMaschine = rateProMaschine(itemId, extraktor, { miningBonus, ergiebigkeit, modulBonus });
  if (!proMaschine || proMaschine <= 0) return null;

  const anzahl = Math.ceil(rateProSek / proMaschine);
  const basisKw         = extraktor.energy_usage_kw ?? 0;
  const kwProMaschine   = basisKw * energieFaktor(modulBonus?.energyBonus ?? 0);
  const basisPollution  = extraktor.emissions_per_minute?.pollution ?? 0;
  const quelle = ABBAU_QUELLE[itemId];

  return {
    itemId,
    extraktor,
    moegliche,
    modulBonus,
    ratePerMaschine:      proMaschine,
    anzahl,
    kwProMaschine,
    kwGesamt:             anzahl * kwProMaschine,
    pollutionProMinProMaschine: basisPollution,
    pollutionProMin:      verschmutzungProMinute(anzahl, basisPollution, {
      pollutionBonus: modulBonus?.pollutionBonus ?? 0,
      energyBonus:    modulBonus?.energyBonus ?? 0,
    }),
    ergiebigkeitRelevant: istErgiebigkeitsAbhaengig(itemId),
    // Abbau-Input, den die Produktionskette NICHT kennt (Uranerz braucht
    // Schwefelsäure). Wird in der UI als Hinweis gezeigt, nicht verrechnet.
    benoetigtesFluid:     quelle.art === 'resource' ? quelle.resource.required_fluid : null,
    abbauZeit:            quelle.art === 'resource' ? quelle.resource.mining_time : null,
  };
}

/**
 * Miner-Zeilen für alle Rohstoffe eines Plans.
 *
 * @param {Array<{id: string, rateProSek: number}>} rohstoffe
 * @param {object} opts  miningBonus, extraktorIds {itemId: machineId},
 *                       ergiebigkeiten {itemId: faktor}
 * @returns {Object<string, object>}  itemId → Miner-Zeile (nur wo abbaubar)
 */
export function berechneAlleMiner(rohstoffe, opts = {}) {
  const { miningBonus = 0, extraktorIds = {}, ergiebigkeiten = {}, modulBoni = {} } = opts;
  const out = {};
  for (const { id, rateProSek } of rohstoffe) {
    const zeile = berechneMiner(id, rateProSek, {
      miningBonus,
      extraktorId:  extraktorIds[id] ?? null,
      ergiebigkeit: ergiebigkeiten[id] ?? 1,
      modulBoni,
    });
    if (zeile) out[id] = zeile;
  }
  return out;
}

/**
 * Summen über alle Miner-Zeilen, für die bestehenden Gesamt-Anzeigen.
 * Gruppiert nach Extraktor-Typ, damit die Stromtabelle je Miner-Typ eine
 * eigene Zeile bekommt — gleiche Form wie perTyp in berechneStromverbrauch.
 */
export function fasseMinerZusammen(minerZeilen) {
  const perTyp = {};
  let gesamtKW = 0;
  let gesamtPollutionProMin = 0;

  for (const zeile of Object.values(minerZeilen)) {
    const key = zeile.extraktor.id;
    if (!perTyp[key]) {
      perTyp[key] = {
        anzahl: 0,
        kwProMaschine: zeile.kwProMaschine,
        totalKW: 0,
        name: { de: zeile.extraktor.name.de, en: zeile.extraktor.name.en },
        istMiner: true,
      };
    }
    perTyp[key].anzahl  += zeile.anzahl;
    perTyp[key].totalKW += zeile.kwGesamt;
    gesamtKW            += zeile.kwGesamt;
    gesamtPollutionProMin += zeile.pollutionProMin;
  }

  return { perTyp, gesamtKW, gesamtPollutionProMin };
}
