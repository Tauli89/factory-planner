import { REZEPTE_MAP, MASCHINEN, ITEM_TO_REZEPTE_IDS, REZEPT_ZU_ITEM_ID, ergibtFuer } from '../data/recipes.js';
import { MASCHINEN_STROMVERBRAUCH, ENERGIEQUELLEN, ABSTRACT_STANDARD_ID } from '../data/machines.js';
import { DURCH_TECH_GESPERRTE_REZEPTE } from '../data/gamedata-adapter.js';
import gamedata     from '../data/gamedata.json' with { type: 'json' };
import machinesGen  from '../data/generated/machines.json' with { type: 'json' };
import modulesGen   from '../data/generated/modules.json' with { type: 'json' };
import { kuratierteMaschine } from '../data/curated/machines.js';
import { energieFaktor as energieFaktorVon } from './modulEffekte.js';
import { getEnergieQuelle, istElektrisch } from './brennstoff.js';
import { waehleRezept, baueRezeptKontext, rezeptFuerSchluessel } from './rezeptAuswahl.js';

// ── Beacon-Modul-Effekte ─────────────────────────────────────────────────────
// Beacons übertragen Modul-Effekte auf umliegende Maschinen. Physikalisch
// relevante Felder (in dieser App-Logik): speed, productivity, energy
// (Umbenennung: Prototyp nennt es consumption → hier energy).
function buildBeaconEffekte() {
  const out = {};
  for (const [id, m] of Object.entries(modulesGen.modules)) {
    const e = m.effect ?? {};
    const eff = {};
    if (e.speed        != null && e.speed        !== 0) eff.speed        = e.speed;
    if (e.productivity != null && e.productivity !== 0) eff.productivity = e.productivity;
    if (e.consumption  != null && e.consumption  !== 0) eff.energy       = e.consumption;
    if (Object.keys(eff).length) out[id] = eff;
  }
  return out;
}
export const BEACON_MODUL_EFFEKTE = buildBeaconEffekte();

// ── Maschinen-Geschwindigkeit (aus Prototyp) ─────────────────────────────────
// Für Bergbau nutzt der Prototyp mining_speed → wird in generated/machines.json
// als crafting_speed abgelegt (Konvention der Pipeline).
function getMachine(id) {
  return machinesGen.machines[id] ?? kuratierteMaschine(id);
}
const MASCHINENGESCHWINDIGKEIT = Object.fromEntries(
  Object.entries(ABSTRACT_STANDARD_ID).map(([abs, id]) => [abs, getMachine(id)?.crafting_speed ?? 1]),
);

// ── Anzeigenamen (aus Locale via Pipeline) ───────────────────────────────────
export const MASCHINEN_LABEL = Object.fromEntries(
  Object.entries(ABSTRACT_STANDARD_ID).map(([abs, id]) => [abs, getMachine(id)?.name?.de ?? id]),
);
export const MASCHINEN_LABEL_EN = Object.fromEntries(
  Object.entries(ABSTRACT_STANDARD_ID).map(([abs, id]) => [abs, getMachine(id)?.name?.en ?? id]),
);

/**
 * Gibt alle Maschinen zurück, die ein bestimmtes Rezept herstellen können.
 * Sortiert nach crafting_speed aufsteigend.
 */
export function getVerfuegbareMaschinen(rezeptId) {
  const recipe = gamedata.recipes[rezeptId];
  if (!recipe?.made_in?.length) return [];
  return recipe.made_in
    .map(machineId => {
      const m = gamedata.machines[machineId];
      if (!m) return null;
      return { id: machineId, nameDe: m.name.de, nameEn: m.name.en, speed: m.crafting_speed, energyUsage: m.energy_usage_kw };
    })
    .filter(Boolean)
    .sort((a, b) => a.speed - b.speed);
}

/**
 * Returns the fastest machine ID that is already unlocked (either always available
 * or its recipe has been researched). Falls back to slowest machine if none unlocked.
 */
export function getBesteMaschineId(rezeptId, freigeschalteteRezepte) {
  const maschinen = getVerfuegbareMaschinen(rezeptId); // sorted asc by speed
  if (!maschinen.length) return null;
  for (let i = maschinen.length - 1; i >= 0; i--) {
    const m = maschinen[i];
    if (!DURCH_TECH_GESPERRTE_REZEPTE.has(m.id) || freigeschalteteRezepte.has(m.id)) {
      return m.id;
    }
  }
  return maschinen[0].id;
}

/**
 * Gibt alle Rezepte zurück, die dasselbe Hauptprodukt erzeugen wie `id`
 * (id kann eine Rezept-ID oder eine Item-ID sein).
 */
export function getVerfuegbareRezepte(id) {
  const itemId   = REZEPT_ZU_ITEM_ID[id] ?? id;
  const rezeptIds = ITEM_TO_REZEPTE_IDS[itemId] ?? (REZEPTE_MAP[id] ? [id] : []);
  return rezeptIds.map(rid => REZEPTE_MAP[rid]).filter(Boolean);
}

/**
 * Gibt die Foundry als zusätzliche Maschinen-Option zurück wenn der Maschinentyp
 * Schmelzofen ist (Vulcanus-Ersatz: Foundry speed 4 statt Elektrischer Ofen speed 2).
 */
export function getVulcanusExtraMaschinen(maschinenType) {
  if (maschinenType !== MASCHINEN.SCHMELZOFEN) return null;
  const m = gamedata.machines['foundry'];
  if (!m) return null;
  return { id: 'foundry', nameDe: m.name.de, nameEn: m.name.en, speed: m.crafting_speed, energyUsage: m.energy_usage_kw };
}

// Netz gegen eine Kette, die trotz Pfad-Schutz nicht endet. Der Pfad-Schutz
// allein garantiert die Terminierung schon (jeder Pfad wächst streng und ist
// durch die Zahl der Items beschränkt); diese Grenze fängt nur ab, dass ein
// künftiger Umbau die App im Browser einfriert — Muster wie
// FIXPUNKT_MAX_ITERATIONEN in utils/minerBerechnung.js.
export const BFS_MAX_EBENEN = 200;

/**
 * Berechnet alle benötigten Produktionsraten (BFS, kein exponentielles Rekursion-Problem).
 * modulBoni:      { [maschinenType]: { speedBonus, produktivitaet } }
 * rezeptOverrides: { [itemOderRezeptId]: rezeptId } – alternatives Rezept pro Produkt
 * optionen:       { rezeptWahlKontext, ueberschuss, zyklen }
 *   rezeptWahlKontext  techtreeModus / freigeschalteteRezepte / rezeptWahl
 *   ueberschuss        Map, die mit den Nebenausgängen gefüllt wird (Items/s)
 *   zyklen             Array, in dem abgeschnittene Kreisläufe protokolliert werden
 *
 * `ueberschuss` und `zyklen` sind Ausgabe-Objekte des Aufrufers — dasselbe
 * Muster wie `akkumulator`, der seit jeher hineingereicht und gefüllt wird.
 * Die Rückgabe bleibt deshalb der Akkumulator; kein Aufrufer bricht.
 */
export function berechneProduktion(rootId, rootRate, akkumulator = {}, modulBoni = {}, rezeptOverrides = {}, ignorierteItems = null, optionen = {}) {
  const { rezeptWahlKontext = null, ueberschuss = null, zyklen = null } = optionen;
  const kontext = baueRezeptKontext(rezeptOverrides, rezeptWahlKontext);

  // Je Eintrag zusätzlich der Pfad: die Items, über die dieser Bedarf
  // hereinkommt. Treffen mehrere Zweige auf dasselbe Item, wird die Vereinigung
  // mitgeführt — sie schneidet genau dann, wenn im Item-Graphen wirklich ein
  // Kreis liegt (ein Item ist gleichzeitig Vorfahr und Nachfahr).
  let pending = { [rootId]: { rate: rootRate, pfad: new Set() } };
  let ebene = 0;
  while (Object.keys(pending).length > 0) {
    if (++ebene > BFS_MAX_EBENEN) {
      zyklen?.push({ item: null, ueber: null, rateProSek: 0, grund: 'iterationsgrenze' });
      break;
    }
    const nextPending = {};
    for (const [id, { rate, pfad }] of Object.entries(pending)) {
      akkumulator[id] = (akkumulator[id] ?? 0) + rate;
      if (ignorierteItems?.has(id)) continue;
      const rezept = waehleRezept(id, kontext);
      if (!rezept || rezept.zeit === 0) continue;
      // Teiler ist der Nettoertrag DIESES Produkts, nicht die Menge des ersten
      // Ausgangs. Bei einem Rezept mit einem Ausgang ohne Katalysator und ohne
      // Wahrscheinlichkeit ist das derselbe Wert wie bisher.
      const proZyklus      = ergibtFuer(rezept, id);
      const modulBonus     = modulBoni[rezept.maschine];
      const produktivitaet = modulBonus?.produktivitaet ?? 0;
      const ingredientFaktor = 1 / (1 + produktivitaet);
      const eigenerPfad = new Set(pfad).add(id);
      for (const zutat of rezept.zutaten) {
        if (zutat.id === id) continue; // skip self-referential ingredients (e.g. pentapod-egg)
        const zutatRate = (zutat.menge / proZyklus) * rate * ingredientFaktor;
        if (eigenerPfad.has(zutat.id)) {
          // Kreislauf: dieser Zweig endet hier, statt sich aufzuhängen.
          // Er wird protokolliert und nicht stillschweigend fallengelassen.
          zyklen?.push({ item: zutat.id, ueber: id, rateProSek: zutatRate, grund: 'kreislauf' });
          continue;
        }
        const eintrag = nextPending[zutat.id] ?? (nextPending[zutat.id] = { rate: 0, pfad: new Set() });
        eintrag.rate += zutatRate;
        for (const p of eigenerPfad) eintrag.pfad.add(p);
      }
      // Nebenausgänge. Produktivität kürzt sich heraus: sie senkt die Zyklenzahl
      // und hebt den Ertrag je Zyklus um denselben Faktor.
      if (ueberschuss) {
        for (const neben of rezept.ausgaenge ?? []) {
          if (neben.id === id || !(neben.mengeNetto > 0)) continue;
          ueberschuss[neben.id] = (ueberschuss[neben.id] ?? 0) + (neben.mengeNetto / proZyklus) * rate;
        }
      }
    }
    pending = nextPending;
  }
  return akkumulator;
}

/**
 * Berechnet die Anzahl benötigter Maschinen für eine gegebene Rate.
 * boni:                   { miningBonus, assemblerBonus } aus ForschungContext
 * modulBoni:              { [maschinenType]: { speedBonus, produktivitaet } }
 * maschinenQualitaetMulti: Geschwindigkeitsmultiplikator durch Maschinenqualität (Standard: 1.0)
 *                          Höhere Qualität = schnellere Maschine = weniger Maschinen benötigt
 * rezeptAuswahl:          Schlüssel → Rezept-ID (utils/rezeptAuswahl.js)
 *
 * `id` ist der Schlüssel des Produktions-Akkumulators, nicht zwingend eine
 * Rezept-ID. Vorher stand hier `REZEPTE_MAP[id]` — bei gesetzter Rezeptwahl
 * rechnete die Maschinenzahl deshalb mit dem Zielrezept weiter, während die
 * Zutaten schon aus dem gewählten kamen: 10.000 Flüssiggas/min über die
 * Erweiterte Ölverarbeitung ergaben 19 statt 16 Raffinerien.
 */
export function maschinenAnzahl(id, mengeProSekunde, boni = {}, modulBoni = {}, maschinenQualitaetMulti = 1, maschinenOverrideId = null, beaconConfig = null, rezeptAuswahl = {}) {
  const rezept = rezeptFuerSchluessel(id, rezeptAuswahl);
  if (!rezept || rezept.zeit === 0) return null;

  let geschwindigkeit;
  const gewaehlt = maschinenOverrideId ? getMachine(maschinenOverrideId) : null;
  if (gewaehlt) {
    geschwindigkeit = gewaehlt.crafting_speed;
  } else {
    geschwindigkeit = MASCHINENGESCHWINDIGKEIT[rezept.maschine] ?? 1.0;
  }

  // Maschinenqualität steigert die Basisgeschwindigkeit
  if (maschinenQualitaetMulti !== 1) {
    geschwindigkeit *= maschinenQualitaetMulti;
  }

  // Forschungs-Assembler-Geschwindigkeitsbonus (nicht für Bergbau)
  if (rezept.maschine !== MASCHINEN.BERGBAU && boni.assemblerBonus > 0) {
    geschwindigkeit *= (1 + boni.assemblerBonus);
  }

  // Modulgeschwindigkeitsbonus (Geschwindigkeitsmodule: positiv, Produktivitätsmodule: negativ)
  const modulBonus = modulBoni[rezept.maschine];
  if (modulBonus?.speedBonus) {
    geschwindigkeit *= (1 + modulBonus.speedBonus);
  }

  // Beacon-Geschwindigkeitsbonus (Beacons übertragen 50% des Modul-Effekts)
  if (beaconConfig?.anzahlBeacons > 0) {
    const bkEffekt = BEACON_MODUL_EFFEKTE[beaconConfig.modulTyp];
    if (bkEffekt?.speed) {
      geschwindigkeit *= (1 + beaconConfig.anzahlBeacons * beaconConfig.moduleProBeacon * bkEffekt.speed * 0.5);
    }
  }

  // Produktivitätsmodule erhöhen den effektiven Output pro Zyklus (direkt + Beacon)
  const produktivitaet = modulBonus?.produktivitaet ?? 0;
  const beaconProd = beaconConfig?.anzahlBeacons > 0
    ? (BEACON_MODUL_EFFEKTE[beaconConfig.modulTyp]?.productivity ?? 0)
      * beaconConfig.anzahlBeacons * beaconConfig.moduleProBeacon * 0.5
    : 0;
  // Wie in berechneProduktion: der Nettoertrag DIESES Produkts je Zyklus —
  // dieselbe Quelle wie die Zutatenrechnung statt einer zweiten Formel.
  const effektiverOutput = ergibtFuer(rezept, id) * (1 + produktivitaet + beaconProd);

  const basisRate = (effektiverOutput / rezept.zeit) * geschwindigkeit;

  if (rezept.maschine === MASCHINEN.BERGBAU && boni.miningBonus > 0) {
    const effektiveRate = basisRate * (1 + boni.miningBonus);
    return Math.ceil(mengeProSekunde / effektiveRate);
  }

  return Math.ceil(mengeProSekunde / basisRate);
}

// Private: output items/sec from ONE machine, mirrors maschinenAnzahl logic without ceil
function getMachineRatePerSec(id, boni, modulBoni, maschinenQualitaetMulti, maschinenOverrideId, beaconConfig, rezeptAuswahl = {}) {
  const rezept = rezeptFuerSchluessel(id, rezeptAuswahl);
  if (!rezept || rezept.zeit === 0) return null;

  let speed;
  const gewaehlt = maschinenOverrideId ? getMachine(maschinenOverrideId) : null;
  if (gewaehlt) {
    speed = gewaehlt.crafting_speed;
  } else {
    speed = MASCHINENGESCHWINDIGKEIT[rezept.maschine] ?? 1.0;
  }
  if (maschinenQualitaetMulti !== 1) speed *= maschinenQualitaetMulti;
  if (rezept.maschine !== MASCHINEN.BERGBAU && (boni.assemblerBonus ?? 0) > 0) speed *= (1 + boni.assemblerBonus);
  const mb = modulBoni[rezept.maschine];
  if (mb?.speedBonus) speed *= (1 + mb.speedBonus);
  if (beaconConfig?.anzahlBeacons > 0) {
    const bkE = BEACON_MODUL_EFFEKTE[beaconConfig.modulTyp];
    if (bkE?.speed) speed *= (1 + beaconConfig.anzahlBeacons * beaconConfig.moduleProBeacon * bkE.speed * 0.5);
  }
  const prod = mb?.produktivitaet ?? 0;
  const bProd = beaconConfig?.anzahlBeacons > 0
    ? (BEACON_MODUL_EFFEKTE[beaconConfig.modulTyp]?.productivity ?? 0)
      * beaconConfig.anzahlBeacons * beaconConfig.moduleProBeacon * 0.5
    : 0;
  let rate = (ergibtFuer(rezept, id) * (1 + prod + bProd) / rezept.zeit) * speed;
  if (rezept.maschine === MASCHINEN.BERGBAU && (boni.miningBonus ?? 0) > 0) rate *= (1 + boni.miningBonus);
  return rate;
}

/**
 * Berechnet den Gesamtstromverbrauch der Produktionskette.
 * Gibt pro Maschine die Anzahl und kW-Werte zurück, sowie den Gesamtverbrauch
 * und Energieempfehlungen.
 *
 * `maschinenAuswahl` (rezeptId → konkrete Maschinen-ID) kommt aus
 * utils/maschinenAuswahl.js und ist dieselbe Auswahl, die die Tabelle anzeigt.
 * Fehlt ein Eintrag, greift der Standard-Vertreter des Typs — dieselbe Quelle,
 * aus der auch MASCHINEN_STROMVERBRAUCH gebildet wird.
 *
 * In perTyp — und damit in Gesamtverbrauch, Solarpanel- und Dampfmaschinen-
 * Empfehlung — steht ausschließlich, was `energy_source.type === "electric"`
 * hat:
 *   burner (Steinofen, Stahlofen, Biokammer …) kommt getrennt in
 *     `brennstoffTypen` zurück; die Leistung ist dieselbe Zahl, nur eben kJ/s
 *     aus Brennstoff statt kW aus dem Netz.
 *   void (Offshore-Pumpe) verbraucht die 60 kW des Prototyps nirgends und
 *     zählt deshalb gar nicht — siehe istElektrisch() in utils/brennstoff.js.
 */
export function berechneStromverbrauch(produktion, boni = {}, modulBoni = {}, maschinenQualitaetMulti = 1, maschinenAuswahl = {}, beaconConfigs = {}, rezeptAuswahl = {}) {
  const perTyp          = {}; // maschinenKey → { anzahl, kwProMaschine, totalKW, name, abstractTyp }
  const brennstoffTypen = {}; // maschinenId  → { anzahl, kwProMaschine, leistungKW, effectivity, name }

  for (const [id, rateProSek] of Object.entries(produktion)) {
    const rezept = rezeptFuerSchluessel(id, rezeptAuswahl);
    if (!rezept || rezept.zeit === 0) continue;

    const overrideId = maschinenAuswahl[id] ?? ABSTRACT_STANDARD_ID[rezept.maschine] ?? null;
    const beaconCfg  = beaconConfigs[id] ?? null;
    const anzahl = maschinenAnzahl(id, rateProSek, boni, modulBoni, maschinenQualitaetMulti, overrideId, beaconCfg, rezeptAuswahl);
    if (!anzahl) continue;

    let maschinenKey, kwProMaschine, name;
    const gewaehlt = overrideId ? getMachine(overrideId) : null;
    if (gewaehlt) {
      maschinenKey  = overrideId;
      kwProMaschine = gewaehlt.energy_usage_kw;
      name          = { de: gewaehlt.name.de, en: gewaehlt.name.en };
    } else {
      maschinenKey  = rezept.maschine;
      kwProMaschine = MASCHINEN_STROMVERBRAUCH[rezept.maschine] ?? 0;
      name          = null;
    }

    if (kwProMaschine === 0) continue;

    let energieFaktor = modulBoni[rezept.maschine]?.energyBonus ?? 0;
    if (beaconCfg?.anzahlBeacons > 0) {
      const bkEffekt = BEACON_MODUL_EFFEKTE[beaconCfg.modulTyp];
      if (bkEffekt?.energy != null) {
        energieFaktor += beaconCfg.anzahlBeacons * beaconCfg.moduleProBeacon * bkEffekt.energy * 0.5;
      }
    }
    // Kappung bei −80 % liegt jetzt in utils/modulEffekte.js, damit Miner und
    // Produktionsmaschinen denselben Faktor benutzen.
    const effectiveKwPro = kwProMaschine * energieFaktorVon(energieFaktor);

    // Die Weiche braucht die konkrete Factorio-Maschine: der abstrakte Typ
    // BIOKAMMER steht z. B. für die Biokammer, einen Verbrenner.
    const konkreteId = overrideId;
    const quelle     = konkreteId ? getEnergieQuelle(konkreteId) : null;

    if (quelle?.type === 'burner') {
      const m = getMachine(konkreteId);
      if (!brennstoffTypen[konkreteId]) {
        brennstoffTypen[konkreteId] = {
          anzahl: 0, kwProMaschine, leistungKW: 0,
          effectivity: quelle.effectivity ?? 1,
          name: name ?? (m ? { de: m.name.de, en: m.name.en } : null),
        };
      }
      brennstoffTypen[konkreteId].anzahl     += anzahl;
      brennstoffTypen[konkreteId].leistungKW += anzahl * effectiveKwPro;
      continue;
    }

    // Nicht-elektrische Quellen ausser burner (derzeit "void", Offshore-Pumpe):
    // kein Beitrag zu Stromtabelle, Gesamtverbrauch, Solar/Dampf.
    if (konkreteId && !istElektrisch(konkreteId)) continue;

    if (!perTyp[maschinenKey]) {
      // abstractTyp nur fürs UI (Farbe je Maschinengruppe) — die Rechnung
      // hängt ausschließlich an der konkreten Maschine.
      perTyp[maschinenKey] = { anzahl: 0, kwProMaschine, totalKW: 0, name, abstractTyp: rezept.maschine };
    }
    perTyp[maschinenKey].anzahl  += anzahl;
    perTyp[maschinenKey].totalKW += anzahl * effectiveKwPro;
  }

  const gesamtKW = Object.values(perTyp).reduce((s, v) => s + v.totalKW, 0);
  const gesamtMW = gesamtKW / 1000;

  return {
    perTyp,
    brennstoffTypen,
    gesamtKW,
    gesamtMW,
    solarPanels:    Math.ceil(gesamtKW / ENERGIEQUELLEN.solarPanel.leistungKW),
    dampfmaschinen: Math.ceil(gesamtKW / ENERGIEQUELLEN.dampfmaschine.leistungKW),
  };
}

/**
 * Analysiert die Produktionskette auf Effizienz und Engpässe.
 * herstellungEintraege: gefilterte eintraege aus ErgebnisTabelle (nur !istRohstoff)
 * Gibt zurück: { effizienzScore, bottleneck, vorschlaege }
 */
export function analysiereProduktion(herstellungEintraege, boni, modulBoni, mQMulti, sprache, rezeptAuswahl = {}) {
  const iDE = sprache !== 'en';

  const details = herstellungEintraege
    .filter(e => e.anzahl !== null && e.anzahl > 0)
    .map(e => {
      const machineRate = getMachineRatePerSec(e.id, boni, modulBoni, mQMulti, e.selectedMaschinenId, e.beaconCfg, rezeptAuswahl);
      if (!machineRate) return null;

      const exactMachines  = e.craftingRate / machineRate;
      const actualMachines = e.anzahl;
      const utilization    = exactMachines / actualMachines;
      const wastedMachines = actualMachines - exactMachines;

      const rezept = rezeptFuerSchluessel(e.id, rezeptAuswahl);
      const currentBaseSpeed = (e.selectedMaschinenId && getMachine(e.selectedMaschinenId))
        ? getMachine(e.selectedMaschinenId).crafting_speed
        : (MASCHINENGESCHWINDIGKEIT[rezept?.maschine] ?? 1.0);

      const verfuegbare  = e.verfuegbareMaschinen ?? [];
      const schnellste   = verfuegbare.length > 0 ? verfuegbare[verfuegbare.length - 1] : null;
      const isNichtSchnellste = schnellste && schnellste.speed > currentBaseSpeed + 0.001;

      const mb = modulBoni[rezept?.maschine];
      const hasSpeedModule = (mb?.speedBonus ?? 0) > 0;

      return {
        id: e.id, name: e.name, maschine: rezept?.maschine,
        exactMachines, actualMachines, utilization, wastedMachines,
        machineRatePerMin: machineRate * 60,
        craftingRatePerMin: e.craftingRate * 60,
        currentBaseSpeed, schnellste, isNichtSchnellste, hasSpeedModule,
      };
    })
    .filter(Boolean);

  if (details.length === 0) return { effizienzScore: 100, bottleneck: null, vorschlaege: [] };

  const totalExact  = details.reduce((s, d) => s + d.exactMachines,  0);
  const totalActual = details.reduce((s, d) => s + d.actualMachines, 0);
  const effizienzScore = Math.round((totalExact / totalActual) * 100);

  // Zwei Klassifikationen für den Analyse-Kasten:
  //   'engpass'    – Lieferung < Bedarf (Utilization > 100 %). Rot, Warndreieck.
  //   'auslastung' – Lieferung ≥ Bedarf, aber Aufrundungsreserve. Neutraler Hinweis.
  // Bei aktueller Anzahl per Math.ceil() kann 'engpass' nur bei manuell reduzierter
  // Maschinenzahl auftreten — die Klassifikation ist trotzdem sauber getrennt.
  const engpassEintrag = details
    .filter(d => d.utilization > 1.0001)
    .reduce((max, d) => (!max || d.utilization > max.utilization) ? d : max, null);
  const auslastungEintrag = details
    .filter(d => d.wastedMachines > 0.01 && d.utilization <= 1.0001)
    .reduce((max, d) => (!max || d.wastedMachines > max.wastedMachines) ? d : max, null);

  let bottleneck = null;
  if (engpassEintrag) {
    bottleneck = {
      typ:           'engpass',
      rezeptId:      engpassEintrag.id,
      itemName:      engpassEintrag.name,
      istDurchsatz:  engpassEintrag.craftingRatePerMin,
      sollDurchsatz: engpassEintrag.actualMachines * engpassEintrag.machineRatePerMin,
      auslastung:    Math.round(engpassEintrag.utilization * 100),
    };
  } else if (auslastungEintrag) {
    bottleneck = {
      typ:           'auslastung',
      rezeptId:      auslastungEintrag.id,
      itemName:      auslastungEintrag.name,
      istDurchsatz:  auslastungEintrag.craftingRatePerMin,
      sollDurchsatz: auslastungEintrag.actualMachines * auslastungEintrag.machineRatePerMin,
      auslastung:    Math.round(auslastungEintrag.utilization * 100),
    };
  }

  const vorschlaege = [];

  // Machine upgrade suggestions
  for (const d of details) {
    if (!d.isNichtSchnellste) continue;
    const newActual = Math.ceil(d.exactMachines / (d.schnellste.speed / d.currentBaseSpeed));
    const ersparnis = d.actualMachines - newActual;
    if (ersparnis <= 0) continue;
    const mName = iDE ? d.schnellste.nameDe : d.schnellste.nameEn;
    vorschlaege.push({
      typ: 'upgrade', itemId: d.id, ersparnis,
      beschreibung: iDE
        ? `Upgrade auf ${mName} bei „${d.name}": ${d.actualMachines} → ${newActual} Maschinen`
        : `Upgrade to ${mName} at "${d.name}": ${d.actualMachines} → ${newActual} machines`,
    });
  }

  // Speed Module 3 suggestions (if none active)
  for (const d of details) {
    if (d.hasSpeedModule || d.maschine === MASCHINEN.BERGBAU || d.maschine === MASCHINEN.RECYCLER) continue;
    const newActual = Math.ceil(d.exactMachines / 1.5); // speed-module-3: +50%
    const ersparnis = d.actualMachines - newActual;
    if (ersparnis <= 0) continue;
    vorschlaege.push({
      typ: 'module', itemId: d.id, ersparnis,
      beschreibung: iDE
        ? `Geschwindigkeitsmodul 3 in „${d.name}" (${d.actualMachines}×) → spart ${ersparnis} Maschine${ersparnis > 1 ? 'n' : ''}`
        : `Speed Module 3 in "${d.name}" (${d.actualMachines}×) → saves ${ersparnis} machine${ersparnis > 1 ? 's' : ''}`,
    });
  }

  // Throughput-to-integer suggestions
  for (const d of details) {
    const frac = d.exactMachines % 1;
    if (frac < 0.05 || frac > 0.95) continue;
    const targetRate = (d.actualMachines * d.machineRatePerMin).toFixed(1);
    const auslastungTeil = iDE
      ? (d.actualMachines === 1
          ? 'die Maschine zu 100% ausgelastet'
          : `alle ${d.actualMachines} Maschinen zu 100% ausgelastet`)
      : (d.actualMachines === 1
          ? 'the machine fully utilized'
          : `all ${d.actualMachines} machines fully utilized`);
    vorschlaege.push({
      typ: 'durchsatz', itemId: d.id, ersparnis: 0,
      beschreibung: iDE
        ? `„${d.name}": Zieldurchsatz auf ${targetRate}/min → ${auslastungTeil}`
        : `"${d.name}": set target to ${targetRate}/min → ${auslastungTeil}`,
    });
  }

  vorschlaege.sort((a, b) => b.ersparnis - a.ersparnis);
  return { effizienzScore, bottleneck, vorschlaege: vorschlaege.slice(0, 6) };
}
