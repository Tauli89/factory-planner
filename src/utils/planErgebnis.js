/**
 * Kennzahlen eines Plans — die eine Rechnung hinter Tabelle UND Export.
 *
 * Vorher rechnete die Tabelle in ErgebnisTabelle.jsx und der Export in
 * ExportModal.jsx getrennt. Der Export kannte dabei weder Abbaumaschinen noch
 * den Eigenbedarf befeuerter Erzförderer; Strom- und Verschmutzungssumme
 * wichen deshalb von dem ab, was die App anzeigte. Diese Datei ersetzt beide
 * Rechenwege: wer Zahlen braucht, ruft berechnePlanKennzahlen().
 *
 * Reihenfolge ist dieselbe wie bisher in der Tabelle und bleibt es:
 *   1. Produktionsmaschinen  (Anzahl, Strom, Verschmutzung, Verbrenner-Weiche)
 *   2. Brennstoff dieser Verbrenner — steht vor den Minern fest
 *   3. Abbaumaschinen, Fixpunkt inklusive ihres eigenen Brennstoffs
 *   4. Summen über beide Seiten
 *
 * Die BFS in berechnung.js bleibt unangetastet; hier werden nur ihre fertigen
 * Raten weiterverarbeitet.
 *
 * Bewusst als reine Funktionen ohne React, damit tools/verify-samples.mjs
 * exakt denselben Rechenweg prüft wie die App.
 */

import { maschinenAnzahl, berechneStromverbrauch } from './berechnung.js';
import { rezeptFuerSchluessel }      from './rezeptAuswahl.js';
import { ENERGIEQUELLEN, MASCHINEN_VERSCHMUTZUNG, MACHINE_ID_VERSCHMUTZUNG } from '../data/machines.js';
import { berechneMinerMitBrennstoff, fasseMinerZusammen, hatAbbauQuelle } from './minerBerechnung.js';
import { brennstoffBedarfProSekunde } from './brennstoff.js';
import { verschmutzungProMinute }     from './modulEffekte.js';

/**
 * @param {object}  produktion        itemId/rezeptId → Rate in Items/Sekunde (aus der BFS)
 * @param {object}  ueberschuss       itemId → Items/Sekunde aus Nebenausgängen (aus der BFS)
 * @param {Set}     zielIds           Items, die als Ziel gesetzt sind (nie Rohstoff)
 * @param {Set}     ignorierteItems   Zeilen, die als Rohstoff behandelt werden
 * @param {object}  rezeptAuswahl     Schlüssel → Rezept-ID (utils/rezeptAuswahl.js)
 * @param {object}  maschinenAuswahl  Schlüssel → konkrete Maschine (utils/maschinenAuswahl.js)
 * @param {object}  beaconConfigs     rezeptId → Beacon-Konfiguration
 * @param {object}  minerOverrides    itemId → Extraktor-ID
 * @param {object}  ergiebigkeiten    itemId → Faktor (nur Fluid-Vorkommen)
 * @param {object}  brennstoffWahl    maschinenId → Brennstoff-Item-ID
 * @param {object}  boni              miningBonus / assemblerBonus
 * @param {object}  modulBoni         je Maschinentyp bzw. Extraktor-ID
 * @param {number}  mQMulti           Maschinenqualitäts-Multiplikator
 */
export function berechnePlanKennzahlen({
  produktion = {},
  ueberschuss = {},
  zielIds = new Set(),
  ignorierteItems = new Set(),
  rezeptAuswahl = {},
  maschinenAuswahl = {},
  beaconConfigs = {},
  minerOverrides = {},
  ergiebigkeiten = {},
  brennstoffWahl = {},
  boni = {},
  modulBoni = {},
  mQMulti = 1,
} = {}) {
  // ── 1. Zeilen sortieren: was ist Herstellung, was Rohstoff? ────────────────
  const proRezept     = {};   // rezeptId → Maschinenzahl, Strom-relevante Zahlen
  const rohstoffBasis = {};   // itemId   → Rate aus der Kette (ohne Brennstoff)
  const ignoriert     = new Set();

  for (const [id, rateProSek] of Object.entries(produktion)) {
    // Was hinter einer Zeile steckt, sagt die Rezeptauswahl — nicht mehr die
    // Gleichheit von Schlüssel und Rezept-ID. Sonst bliebe Flüssiggas eine
    // Rohstoffzeile, obwohl die BFS es längst über die Raffinerie auflöst.
    const rezept       = rezeptFuerSchluessel(id, rezeptAuswahl);
    const istRohstoffNativ = !rezept || rezept.zeit === 0;
    const istZiel      = zielIds.has(id);
    const istIgnoriert = !istRohstoffNativ && !istZiel && ignorierteItems.has(id);

    if (istRohstoffNativ || istIgnoriert) {
      rohstoffBasis[id] = (rohstoffBasis[id] ?? 0) + rateProSek;
      if (istIgnoriert) ignoriert.add(id);
      continue;
    }

    const maschinenId = maschinenAuswahl[id] ?? null;
    const beaconCfg   = beaconConfigs[id] ?? null;
    const baseAnzahl  = maschinenAnzahl(id, rateProSek, boni, modulBoni, mQMulti, maschinenId, null, rezeptAuswahl);
    const anzahl      = beaconCfg?.anzahlBeacons > 0
      ? maschinenAnzahl(id, rateProSek, boni, modulBoni, mQMulti, maschinenId, beaconCfg, rezeptAuswahl)
      : baseAnzahl;

    // Verschmutzung folgt derselben Auswahl wie Anzahl und Strom.
    const ppm = (maschinenId ? MACHINE_ID_VERSCHMUTZUNG[maschinenId] : undefined)
      ?? MASCHINEN_VERSCHMUTZUNG[rezept.maschine] ?? 0;
    const mb  = modulBoni[rezept.maschine];
    const pollutionProMin = anzahl === null ? 0 : verschmutzungProMinute(anzahl, ppm, {
      pollutionBonus: mb?.pollutionBonus ?? 0,
      energyBonus:    mb?.energyBonus ?? 0,
    });

    proRezept[id] = {
      id, rezeptId: rezept.id, rateProSek, maschinenId, maschinenTyp: rezept.maschine,
      anzahl, baseAnzahl, beaconCfg, pollutionProMin,
    };
  }

  // ── 2. Produktionsmaschinen: Strom und Brennstoff ─────────────────────────
  // Nur die Herstellungszeilen; ignorierte Zeilen sind hier bereits Rohstoff.
  const produktionOhneIgnorierte = {};
  for (const [id, e] of Object.entries(proRezept)) produktionOhneIgnorierte[id] = e.rateProSek;

  const stromProduktion = berechneStromverbrauch(
    produktionOhneIgnorierte, boni, modulBoni, mQMulti, maschinenAuswahl, beaconConfigs, rezeptAuswahl,
  );
  const produktionsBrennstoff = brennstoffBedarfProSekunde(stromProduktion.brennstoffTypen, brennstoffWahl);

  // ── 3. Abbaumaschinen inklusive ihres eigenen Brennstoffs ─────────────────
  const { minerZeilen, brennstoffBedarf } = berechneMinerMitBrennstoff(
    Object.entries(rohstoffBasis)
      .filter(([id]) => !ignoriert.has(id))
      .map(([id, rateProSek]) => ({ id, rateProSek })),
    produktionsBrennstoff,
    {
      miningBonus:  boni.miningBonus ?? 0,
      extraktorIds: minerOverrides,
      ergiebigkeiten,
      modulBoni,
      brennstoffWahl,
    },
  );
  const minerSummen = fasseMinerZusammen(minerZeilen);

  // ── 4. Brennstoff in die Rohstoffzeilen ───────────────────────────────────
  // Abbaubare Brennstoffe addieren sich auf eine vorhandene Zeile, alles andere
  // bekommt eine eigene. Brennstoffe ohne Abbauweg tragen den Hinweis, dass
  // ihre Herstellungskette bewusst nicht mitgerechnet wird.
  const brennstoffAufschlag = {};
  const rohstoffRaten       = { ...rohstoffBasis };
  const neueBrennstoffZeilen = [];
  for (const [itemId, rate] of Object.entries(brennstoffBedarf)) {
    if (!(rate > 0)) continue;
    if (rohstoffBasis[itemId] != null) {
      brennstoffAufschlag[itemId] = rate;
      rohstoffRaten[itemId] = rohstoffBasis[itemId] + rate;
    } else {
      rohstoffRaten[itemId] = rate;
      neueBrennstoffZeilen.push({ id: itemId, rateProSek: rate, ohneKette: !hatAbbauQuelle(itemId) });
    }
  }

  // ── 4b. Überschuss aus Nebenausgängen ─────────────────────────────────────
  // Eigene Zeilen mit Vorzeichen, NICHT mit den Rohstoffen vermischt: das hier
  // fällt an, es wird nicht gebraucht. Stufe 1 bilanziert bewusst nicht — wer
  // den Überschuss weiterverarbeiten will, wählt ein Rezept (Leichtöl spalten).
  // Die Produktionsanalyse sieht diese Zeilen nicht: sie bekommt nur die
  // Herstellungszeilen und darf einen Überschuss nie als Engpass melden.
  const ueberschussZeilen = Object.entries(ueberschuss)
    .filter(([, rate]) => rate > 1e-12)
    .map(([id, rateProSek]) => ({
      id,
      rateProSek,
      // Wird dasselbe Item anderswo in der Kette gebraucht? Dann steht der
      // Bedarf als eigene Zeile darüber — die App rechnet die beiden bewusst
      // nicht gegeneinander.
      auchBedarf: (produktion[id] ?? 0) > 0,
    }))
    .sort((a, b) => b.rateProSek - a.rateProSek);

  // ── 5. Summen über beide Seiten ───────────────────────────────────────────
  // Verbrenner beider Seiten stehen in brennstoffTypen und damit ausdrücklich
  // NICHT in gesamtKW, Solarpanels oder Dampfmaschinen.
  const perTyp          = { ...stromProduktion.perTyp, ...minerSummen.perTyp };
  const brennstoffTypen = { ...stromProduktion.brennstoffTypen, ...minerSummen.brennstoffTypen };
  const gesamtKW = Object.values(perTyp).reduce((s, v) => s + v.totalKW, 0);

  const strom = {
    perTyp,
    brennstoffTypen,
    gesamtKW,
    gesamtMW:       gesamtKW / 1000,
    solarPanels:    Math.ceil(gesamtKW / ENERGIEQUELLEN.solarPanel.leistungKW),
    dampfmaschinen: Math.ceil(gesamtKW / ENERGIEQUELLEN.dampfmaschine.leistungKW),
  };

  const gesamtVerschmutzung =
    Object.values(proRezept).reduce((s, e) => s + e.pollutionProMin, 0)
    + minerSummen.gesamtPollutionProMin;

  return {
    proRezept,
    rohstoffBasis,
    rohstoffRaten,
    brennstoffAufschlag,
    neueBrennstoffZeilen,
    ueberschussZeilen,
    ignorierteRohstoffe: ignoriert,
    minerZeilen,
    minerSummen,
    brennstoffBedarf,
    stromProduktion,
    strom,
    gesamtVerschmutzung,
  };
}
