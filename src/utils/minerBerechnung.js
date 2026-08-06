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
import { istVerbrenner, istElektrisch, getEnergieQuelle, brennstoffBedarfProSekunde } from './brennstoff.js';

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

/** Kennt der Dump für dieses Item überhaupt einen Abbauweg? */
export function hatAbbauQuelle(itemId) {
  return ABBAU_QUELLE[itemId] != null;
}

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
 *
 * Befeuerte Extraktoren (Befeuerter Erzförderer) landen wie die Verbrenner
 * der Produktionsseite in `brennstoffTypen` statt in perTyp: sie ziehen
 * keinen Strom. Verschmutzung zählt bei ihnen unverändert mit — sie entfällt
 * nicht mit dem Strom.
 *
 * Die Offshore-Pumpe (`energy_source.type = "void"`, 60 kW im Prototyp)
 * verbraucht diese Leistung nirgends und taucht deshalb weder in perTyp noch
 * in brennstoffTypen auf. Ihre Verschmutzung zählt — wie bei den Verbrennern —
 * unverändert mit (im Dump ist sie 0).
 */
export function fasseMinerZusammen(minerZeilen) {
  const perTyp          = {};
  const brennstoffTypen = {};
  let gesamtKW = 0;
  let gesamtPollutionProMin = 0;

  for (const zeile of Object.values(minerZeilen)) {
    const key = zeile.extraktor.id;
    gesamtPollutionProMin += zeile.pollutionProMin;

    if (!istElektrisch(key) && !istVerbrenner(key)) continue;

    if (istVerbrenner(key)) {
      if (!brennstoffTypen[key]) {
        brennstoffTypen[key] = {
          anzahl: 0,
          kwProMaschine: zeile.kwProMaschine,
          leistungKW: 0,
          effectivity: getEnergieQuelle(key)?.effectivity ?? 1,
          name: { de: zeile.extraktor.name.de, en: zeile.extraktor.name.en },
          istMiner: true,
        };
      }
      brennstoffTypen[key].anzahl     += zeile.anzahl;
      brennstoffTypen[key].leistungKW += zeile.kwGesamt;
      continue;
    }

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
  }

  return { perTyp, brennstoffTypen, gesamtKW, gesamtPollutionProMin };
}

// Ein befeuerter Extraktor, der genau den Brennstoff fördert, den er selbst
// verbrennt (Kohle mit dem Befeuerten Erzförderer), erhöht mit jeder Maschine
// den eigenen Bedarf. Mehr Bedarf → mehr Maschinen → mehr Bedarf: die
// Abbildung ist monoton steigend, startet bei 0 und ist durch die Förderrate
// je Maschine nach oben beschränkt. Von unten iteriert erreicht sie deshalb
// nach endlich vielen Schritten einen Fixpunkt statt zu schwingen.
// Die Obergrenze greift nur, wenn der Brennstoff sich nicht selbst trägt
// (Verbrauch je Maschine ≥ Förderung) — dann steht das Ergebnis mit
// `konvergiert: false` da, statt still falsch zu sein.
const FIXPUNKT_MAX_ITERATIONEN = 25;

/**
 * Miner-Zeilen inklusive des Brennstoffs, den Verbrenner-Maschinen selbst
 * verlangen. `zusatzBedarf` ist der Bedarf, der schon vor den Minern feststeht
 * (Produktionsmaschinen wie der Steinofen); er fließt als zusätzliche
 * Rohstoffrate ein und wird damit genauso abgebaut wie jeder andere Rohstoff.
 *
 * Die BFS in berechnung.js bleibt unangetastet — das hier ist ihr
 * nachgelagert und arbeitet nur auf fertigen Rohstoff-Raten.
 *
 * @param {Array<{id: string, rateProSek: number}>} rohstoffe   Basis-Raten aus der Kette
 * @param {object} zusatzBedarf   itemId → Items/s aus Produktions-Verbrennern
 * @param {object} opts           wie berechneAlleMiner, plus brennstoffWahl
 * @returns {{ minerZeilen, brennstoffBedarf, rohstoffRaten, konvergiert }}
 */
export function berechneMinerMitBrennstoff(rohstoffe, zusatzBedarf = {}, opts = {}) {
  const { brennstoffWahl = {}, ...minerOpts } = opts;

  const basisRaten = {};
  for (const { id, rateProSek } of rohstoffe) {
    basisRaten[id] = (basisRaten[id] ?? 0) + rateProSek;
  }

  let minerBedarf = {};
  let minerZeilen = {};
  let rohstoffRaten = {};
  let konvergiert = false;

  for (let i = 0; i < FIXPUNKT_MAX_ITERATIONEN; i++) {
    rohstoffRaten = { ...basisRaten };
    for (const [id, rate] of Object.entries(zusatzBedarf)) {
      rohstoffRaten[id] = (rohstoffRaten[id] ?? 0) + rate;
    }
    for (const [id, rate] of Object.entries(minerBedarf)) {
      rohstoffRaten[id] = (rohstoffRaten[id] ?? 0) + rate;
    }

    minerZeilen = berechneAlleMiner(
      Object.entries(rohstoffRaten).map(([id, rateProSek]) => ({ id, rateProSek })),
      minerOpts,
    );
    const neuerBedarf = brennstoffBedarfProSekunde(
      fasseMinerZusammen(minerZeilen).brennstoffTypen,
      brennstoffWahl,
    );

    if (gleicheRaten(neuerBedarf, minerBedarf)) { konvergiert = true; break; }
    minerBedarf = neuerBedarf;
  }

  // Gesamtbedarf, den die Rohstoffzeilen ausweisen: Produktion + Miner.
  const brennstoffBedarf = { ...zusatzBedarf };
  for (const [id, rate] of Object.entries(minerBedarf)) {
    brennstoffBedarf[id] = (brennstoffBedarf[id] ?? 0) + rate;
  }

  return { minerZeilen, brennstoffBedarf, rohstoffRaten, konvergiert };
}

function gleicheRaten(a, b) {
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
  for (const k of keys) {
    if (Math.abs((a[k] ?? 0) - (b[k] ?? 0)) > 1e-9) return false;
  }
  return true;
}
