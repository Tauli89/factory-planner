import { useMemo, Fragment, useState, useEffect, useRef } from 'react';
import { REZEPTE_MAP, MASCHINEN } from '../data/recipes';
import WithTooltip from './WithTooltip';
import {
  analysiereProduktion,
  MASCHINEN_LABEL, MASCHINEN_LABEL_EN, getVerfuegbareMaschinen, BEACON_MODUL_EFFEKTE,
  getVulcanusExtraMaschinen,
} from '../utils/berechnung';
import { berechnePlanKennzahlen } from '../utils/planErgebnis';
import { ABSTRACT_TO_MACHINE_ID } from '../data/gamedata-adapter';
import { useForschung } from '../context/ForschungContext';
import { useTechtree } from '../context/TechtreeContext';
import { useSprache } from '../context/SprachContext';
import { useModul } from '../context/ModulContext';
import { useEinstellungen } from '../context/EinstellungenContext';
import { useQuality } from '../context/QualityContext';
import { usePlaneten } from '../context/PlanetenContext';
import { PLANETEN_MAP } from '../data/planets';
import { BELT_FARBE } from '../data/belts';
import { formatQualityFaktor } from '../data/quality';
import { MASCHINEN_DETAIL_NAME } from '../data/machines';
import { getItemName, istFluid } from '../data/gamedata-adapter';
import {
  brennstoffRateProSekunde, getBrennstoffeFuer, getBrennstoffFuer,
} from '../utils/brennstoff';
import { getRezeptWahlInfo, rezeptFuerSchluessel, VORGABE_ROHSTOFF } from '../utils/rezeptAuswahl';
import Icon from './Icon';

// ── Constants ─────────────────────────────────────────────────────────────────

const DEFAULT_BEACON_CONFIG = { anzahlBeacons: 0, modulTyp: 'speed-module-3', moduleProBeacon: 2 };

const LS_SPALTEN = 'factoryplanner_spalten_v1';
const DEFAULT_SPALTEN = { zeigeSek: true, zeigeBaender: true, zeigeWagons: false, zeigePollution: false };

function ladeSpaltenConfig() {
  try {
    const raw = localStorage.getItem(LS_SPALTEN);
    if (!raw) return DEFAULT_SPALTEN;
    return { ...DEFAULT_SPALTEN, ...JSON.parse(raw) };
  } catch { return DEFAULT_SPALTEN; }
}

// ── Brennstoff-Zeilen fuer den Rohstoff-Abschnitt ────────────────────────────
// Beide Helfer erzeugen bzw. ergaenzen Eintraege in derselben Form wie die
// uebrigen Rohstoffzeilen, damit der Abschnitt sie ohne Sonderfall rendert.

function transportSpalten(rateProSek, foerderband) {
  return {
    baender: foerderband?.durchsatz ? Math.ceil(rateProSek / foerderband.durchsatz) : null,
    wagons:  { anzahl: Math.ceil(rateProSek * 60 / 2400), istFluid: false },
  };
}

function macheBrennstoffZeile(itemId, rateProSek, { sprache, einheitMulti, foerderband, ohneKette }) {
  return {
    id:   itemId,
    name: getItemName(itemId, sprache === 'de' ? 'de' : 'en'),
    rateProSek,
    rateProMin:     rateProSek * 60,
    rateProEinheit: rateProSek * einheitMulti,
    craftingRate:   rateProSek,
    istRohstoff: true,
    istIgnoriert: false,
    hatRezept: false,
    istZiel: false,
    qualitaet: null,
    anzahl: null,
    baseAnzahl: null,
    beaconCfg: null,
    beaconActive: false,
    maschine: null,
    verfuegbareMaschinen: [],
    selectedMaschinenId: null,
    selectedMaschinenLabel: null,
    defaultMaschinenId: null,
    ...transportSpalten(rateProSek, foerderband),
    pollutionProMin: 0,
    prodBonus: 0,
    prodPfeil: null,
    istVerfuegbar: true,
    istBrennstoff: true,
    // Kein Abbauweg im Dump: Bedarf ausgewiesen, Kette bewusst nicht verfolgt.
    brennstoffOhneKette: ohneKette,
  };
}

/**
 * Zeile für einen Nebenausgang, der ohne Abnehmer anfällt.
 *
 * Bewusst eine eigene Zeile mit Vorzeichen statt einer Verrechnung mit den
 * Rohstoffen: Stufe 1 bilanziert keine Kreisläufe. „Hier bleiben 1295 Schweröl
 * übrig, entscheide selbst" ist die ehrliche Darstellung — wer will, wählt für
 * das Item ein Rezept, das es weiterverarbeitet.
 */
function macheUeberschussZeile(itemId, rateProSek, { sprache, einheitMulti, foerderband, auchBedarf }) {
  return {
    id:   itemId,
    name: getItemName(itemId, sprache === 'de' ? 'de' : 'en'),
    rateProSek,
    rateProMin:     rateProSek * 60,
    rateProEinheit: rateProSek * einheitMulti,
    craftingRate:   rateProSek,
    istRohstoff: true,
    istIgnoriert: false,
    hatRezept: false,
    istZiel: false,
    qualitaet: null,
    anzahl: null,
    baseAnzahl: null,
    beaconCfg: null,
    beaconActive: false,
    maschine: null,
    verfuegbareMaschinen: [],
    selectedMaschinenId: null,
    selectedMaschinenLabel: null,
    defaultMaschinenId: null,
    ...transportSpalten(rateProSek, foerderband),
    pollutionProMin: 0,
    prodBonus: 0,
    prodPfeil: null,
    istVerfuegbar: true,
    miner: null,
    istUeberschuss: true,
    ueberschussAuchBedarf: auchBedarf,
  };
}

function mitBrennstoffAufschlag(eintrag, aufschlag, einheitMulti, foerderband) {
  const rateProSek = eintrag.rateProSek + aufschlag;
  return {
    ...eintrag,
    rateProSek,
    rateProMin:     rateProSek * 60,
    rateProEinheit: rateProSek * einheitMulti,
    craftingRate:   eintrag.craftingRate + aufschlag,
    ...transportSpalten(rateProSek, foerderband),
    istBrennstoff:  true,
    brennstoffAnteilProSek: aufschlag,
  };
}

const BEACON_MODUL_GRUPPEN = [
  { key: 'speed',        de: 'Geschwindigkeit', en: 'Speed',        ids: ['speed-module', 'speed-module-2', 'speed-module-3'] },
  { key: 'efficiency',   de: 'Effizienz',       en: 'Efficiency',   ids: ['efficiency-module', 'efficiency-module-2', 'efficiency-module-3'] },
  { key: 'productivity', de: 'Produktivität',   en: 'Productivity', ids: ['productivity-module', 'productivity-module-2', 'productivity-module-3'] },
];

const BEACON_MODUL_NAMEN = {
  de: {
    'speed-module':          'Geschwindigkeitsmodul 1 (+20%)',
    'speed-module-2':        'Geschwindigkeitsmodul 2 (+30%)',
    'speed-module-3':        'Geschwindigkeitsmodul 3 (+50%)',
    'efficiency-module':     'Effizienzmodul 1 (-30% Energie)',
    'efficiency-module-2':   'Effizienzmodul 2 (-40% Energie)',
    'efficiency-module-3':   'Effizienzmodul 3 (-50% Energie)',
    'productivity-module':   'Produktivitätsmodul 1 (+4% Prod.)',
    'productivity-module-2': 'Produktivitätsmodul 2 (+6% Prod.)',
    'productivity-module-3': 'Produktivitätsmodul 3 (+10% Prod.)',
  },
  en: {
    'speed-module':          'Speed Module 1 (+20%)',
    'speed-module-2':        'Speed Module 2 (+30%)',
    'speed-module-3':        'Speed Module 3 (+50%)',
    'efficiency-module':     'Efficiency Module 1 (-30% energy)',
    'efficiency-module-2':   'Efficiency Module 2 (-40% energy)',
    'efficiency-module-3':   'Efficiency Module 3 (-50% energy)',
    'productivity-module':   'Productivity Module 1 (+4% prod.)',
    'productivity-module-2': 'Productivity Module 2 (+6% prod.)',
    'productivity-module-3': 'Productivity Module 3 (+10% prod.)',
  },
};

const MASCHINEN_FARBE = {
  [MASCHINEN.SCHMELZOFEN]:  'text-orange-400',
  [MASCHINEN.ASSEMBLER]:    'text-blue-400',
  [MASCHINEN.CHEMIEANLAGE]: 'text-cyan-400',
  [MASCHINEN.OELRAFFINERIE]:'text-yellow-500',
  [MASCHINEN.ZENTRIFUGE]:   'text-green-400',
  [MASCHINEN.HOCHOFEN]:     'text-red-400',
  [MASCHINEN.EM_ANLAGE]:    'text-violet-400',
  [MASCHINEN.BIOKAMMER]:    'text-lime-400',
  [MASCHINEN.BEISSERNEST]:  'text-emerald-400',
  [MASCHINEN.KRYOGENANLAGE]:'text-sky-300',
  [MASCHINEN.RAUMPLATTFORM]:'text-indigo-300',
  [MASCHINEN.BERGBAU]:      'text-gray-400',
};

const ITEM_FARBEN = [
  'bg-blue-500/20 text-blue-300 border-blue-500/40',
  'bg-purple-500/20 text-purple-300 border-purple-500/40',
  'bg-pink-500/20 text-pink-300 border-pink-500/40',
  'bg-orange-500/20 text-orange-300 border-orange-500/40',
  'bg-teal-500/20 text-teal-300 border-teal-500/40',
  'bg-lime-500/20 text-lime-300 border-lime-500/40',
];

const T = {
  de: {
    herstellung:       'Herstellung',
    rohstoffe:         'Rohstoffe / Fluide',
    alsRohstoff:       'Als Rohstoff behandeln',
    alsMittelprodukt:  'Als Zwischenprodukt behandeln',
    produkt:           'Produkt',
    proMin:            '/ Min',
    proSek:            '/ Sek',
    maschine:          'Maschine',
    anzahl:            'Anz.',
    baender:           'Bänder',
    boniAktiv:         'Forschungsboni aktiv:',
    boniKeineFrei:     'keine (Frei-Modus)',
    bergbauBonus:      (v) => `⛏ Bergbau-Produktivität +${v}%`,
    assemblerBonus:    (v) => `⚙ Assembler-Geschwindigkeit +${v}%`,
    qualitaetAktiv:    'Quality-Crafting:',
    zielQualitaet:     'Ziel',
    maschinenQ:        'Maschinen',
    craftingFaktor:    'Crafting-Faktor',
    qualNormal:        'Normal',
    stromverbrauch:    'Stromverbrauch',
    maschinenTyp:      'Maschinen-Typ',
    kwProMaschine:     'kW / Maschine',
    gesamtKW:          'Gesamt',
    gesamtverbrauch:   'Gesamtverbrauch Fabrik',
    solarEmpfehlung:   'Solarpanels',
    dampfEmpfehlung:   'Dampfmaschinen',
    brennstoffZeile:   'Brennstoff',
    brennstoffGruppe:  'Brennstoffbetrieben (kein Strom)',
    brennstoffTooltip: 'Diese Maschinen ziehen keinen Strom, sondern verbrennen Brennstoff. Sie zählen deshalb nicht in Gesamtverbrauch, Solarpanels oder Dampfmaschinen — ihr Brennstoffbedarf steht unter „Rohstoffe / Fluide".',
    brennstoffWahlTip: 'Brennstoff für diesen Maschinentyp — Auswahl aus allen Items der zulässigen Brennstoffkategorie',
    brennstoffBadge:   'Brennstoffbedarf enthalten',
    brennstoffOhneKette:    'Herstellungskette nicht mitberechnet',
    brennstoffOhneKetteTip: 'Dieser Brennstoff ist herstellbar. Sein Bedarf wird ausgewiesen, aber bewusst nicht in die Produktionskette oben zurückgeführt.',
    beaconAnzahl:      'Beacons',
    beaconModul:       'Modultyp',
    beaconProBeacon:   'Module/Beacon',
    beaconGeschw:      'Geschw.',
    beaconEnergie:     'Energie',
    beaconProd:        'Prod.',
    beaconMaschinen:   'Maschinen',
    beaconKonfig:      'Beacons konfigurieren',
    beaconHeader:      'Beacon',
    ignorierenHeader:  'Ignorieren',
    spaltenBtn:        'Spalten',
    spalteSek:              '/ Sek',
    spalteBaender:          'Förderbänder',
    spalteWagons:           'Wagons/Min',
    proStd:                 '/ Std',
    spaltePollution:        'Verschmutzung/Min',
    spaltePollutionSek:     'Verschmutzung/Sek',
    spaltePollutionStd:     'Verschmutzung/Std',
    pollutionTooltip:       'Verschmutzung zieht Beißer an — je höher, desto häufiger Angriffe',
    gesamtPollution:        'Gesamt-Verschmutzung',
    ueberschuss:            'Überschuss',
    ueberschussTip:         'Nebenausgänge, die in dieser Kette anfallen, aber niemand abnimmt. Sie werden nicht gegen den Bedarf verrechnet — wähle für das Item ein Rezept, das es weiterverarbeitet (z. B. „Leichtöl zu Flüssiggas spalten").',
    ueberschussAuchBedarf:  'wird oben auch gebraucht — nicht verrechnet',
    zyklusHinweis:          'Kreislauf erkannt',
    zyklusHinweisText:      (item, ueber, rate) =>
      `${item} über ${ueber}: ${rate} — dieser Zweig endet hier, sonst würde die Kette im Kreis laufen.`,
    zyklusGrenze:           'Die Kette wurde nach der maximalen Suchtiefe abgebrochen.',
    rezeptWahl:             'Rezept',
    rezeptWahlRohstoff:     'Rohstoff (nicht auflösen)',
    rezeptWahlTip:          'Über welches Rezept dieses Item hergestellt wird. „Rohstoff" beendet die Kette hier — die Menge steht dann unter „Rohstoffe / Fluide".',
    rezeptWahlVorgabe:      'Vorgabe',
    minerMaschine:          'Abbau',
    minerTooltip:           'Abbaumaschinen für diesen Rohstoff — inkl. Bergbau-Produktivität aus dem Techtree',
    minerModulHinweis:      (s, p, e) => `Module aktiv: Geschwindigkeit ${s} %, Produktivität ${p} %, Energie ${e} %. Konfiguration unter "Module" über der Tabelle.`,
    ergiebigkeitTooltip:    'Ergiebigkeit des Vorkommens in Prozent. Feldabhängig, deshalb Vorgabe 100 %.',
    minerFluidHinweis:      (fluid, menge, zeit) =>
      `Benötigt zusätzlich ${fluid} als Abbau-Input (Dump: ${menge} pro Abbauvorgang, mining_time ${zeit} s). Nicht in der Produktionskette oben enthalten.`,
    analyseTitle:      '🔍 Produktionsanalyse',
    effizienzHinweis:  v => `Produktion läuft auf ${v}% Effizienz`,
    engpass:           'Engpass',
    engpassText:       (name, ist, soll, aut) =>
      `${name}: ${ist.toFixed(1)}/min benötigt, Maschinen liefern nur ${soll.toFixed(1)}/min (${aut}% Auslastung)`,
    auslastung:        'Auslastung',
    auslastungText:    (name, ist, soll, aut) =>
      `${name}: ${ist.toFixed(1)}/min benötigt, Maschinen liefern ${soll.toFixed(1)}/min (${aut}% Auslastung – Aufrundungsreserve)`,
    vorschlaegeTitle:  'Optimierungsvorschläge',
    keinVorschlag:     'Keine Verbesserungen – Produktion ist optimal!',
  },
  en: {
    herstellung:       'Production',
    rohstoffe:         'Resources / Fluids',
    alsRohstoff:       'Treat as raw material',
    alsMittelprodukt:  'Treat as intermediate',
    produkt:           'Product',
    proMin:            '/ Min',
    proSek:            '/ Sec',
    maschine:          'Machine',
    anzahl:            'Qty.',
    baender:           'Belts',
    boniAktiv:         'Research bonuses active:',
    boniKeineFrei:     'none (Free mode)',
    bergbauBonus:      (v) => `⛏ Mining Productivity +${v}%`,
    assemblerBonus:    (v) => `⚙ Assembler Speed +${v}%`,
    qualitaetAktiv:    'Quality Crafting:',
    zielQualitaet:     'Target',
    maschinenQ:        'Machines',
    craftingFaktor:    'Crafting factor',
    qualNormal:        'Normal',
    stromverbrauch:    'Power Consumption',
    maschinenTyp:      'Machine type',
    kwProMaschine:     'kW / machine',
    gesamtKW:          'Total',
    gesamtverbrauch:   'Total factory power',
    solarEmpfehlung:   'Solar Panels',
    dampfEmpfehlung:   'Steam Engines',
    brennstoffZeile:   'Fuel',
    brennstoffGruppe:  'Fuel-burning (no electricity)',
    brennstoffTooltip: 'These machines draw no electricity, they burn fuel. They are therefore excluded from total consumption, solar panels and steam engines — their fuel demand is listed under "Resources / Fluids".',
    brennstoffWahlTip: 'Fuel for this machine type — chosen from every item in the allowed fuel category',
    brennstoffBadge:   'includes fuel demand',
    brennstoffOhneKette:    'production chain not included',
    brennstoffOhneKetteTip: 'This fuel is craftable. Its demand is shown but deliberately not fed back into the production chain above.',
    beaconAnzahl:      'Beacons',
    beaconModul:       'Module type',
    beaconProBeacon:   'Modules/Beacon',
    beaconGeschw:      'speed',
    beaconEnergie:     'energy',
    beaconProd:        'prod.',
    beaconMaschinen:   'Machines',
    beaconKonfig:      'Configure beacons',
    beaconHeader:      'Beacon',
    ignorierenHeader:  'Ignore',
    spaltenBtn:        'Columns',
    spalteSek:              '/ Sec',
    spalteBaender:          'Belts',
    spalteWagons:           'Wagons/Min',
    proStd:                 '/ Hr',
    spaltePollution:        'Pollution/Min',
    spaltePollutionSek:     'Pollution/Sec',
    spaltePollutionStd:     'Pollution/Hr',
    pollutionTooltip:       'Pollution attracts biters — the higher it is, the more frequent the attacks',
    gesamtPollution:        'Total Pollution',
    ueberschuss:            'Surplus',
    ueberschussTip:         'By-products this chain produces that nothing consumes. They are not netted against demand — pick a recipe for the item that processes it further (e.g. "Light oil cracking").',
    ueberschussAuchBedarf:  'also needed above — not netted',
    zyklusHinweis:          'Cycle detected',
    zyklusHinweisText:      (item, ueber, rate) =>
      `${item} via ${ueber}: ${rate} — this branch ends here, otherwise the chain would loop.`,
    zyklusGrenze:           'The chain was cut off at the maximum search depth.',
    rezeptWahl:             'Recipe',
    rezeptWahlRohstoff:     'Raw material (do not resolve)',
    rezeptWahlTip:          'Which recipe produces this item. "Raw material" ends the chain here — the amount then appears under "Raw materials / fluids".',
    rezeptWahlVorgabe:      'default',
    minerMaschine:          'Mining',
    minerTooltip:           'Mining machines for this resource — includes mining productivity from the tech tree',
    minerModulHinweis:      (s, p, e) => `Modules active: speed ${s} %, productivity ${p} %, energy ${e} %. Configure under "Modules" above the table.`,
    ergiebigkeitTooltip:    'Yield of the deposit in percent. Field-dependent, hence the 100 % default.',
    minerFluidHinweis:      (fluid, menge, zeit) =>
      `Also requires ${fluid} as a mining input (dump: ${menge} per mining operation, mining_time ${zeit} s). Not included in the production chain above.`,
    analyseTitle:      '🔍 Production Analysis',
    effizienzHinweis:  v => `Production runs at ${v}% efficiency`,
    engpass:           'Bottleneck',
    engpassText:       (name, ist, soll, aut) =>
      `${name}: ${ist.toFixed(1)}/min needed, machines only produce ${soll.toFixed(1)}/min (${aut}% utilized)`,
    auslastung:        'Utilization',
    auslastungText:    (name, ist, soll, aut) =>
      `${name}: ${ist.toFixed(1)}/min needed, machines produce ${soll.toFixed(1)}/min (${aut}% utilized – rounded-up headroom)`,
    vorschlaegeTitle:  'Optimization Suggestions',
    keinVorschlag:     'No improvements found – production is optimal!',
  },
};

// ── Helpers ───────────────────────────────────────────────────────────────────

function fmtNum(value, decimals, sprache) {
  return new Intl.NumberFormat(sprache === 'de' ? 'de-DE' : 'en-US', {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  }).format(value);
}

function formatPower(kw, sprache) {
  if (kw >= 1_000_000) return `${fmtNum(kw / 1_000_000, 2, sprache)} GW`;
  if (kw >= 1_000)     return `${fmtNum(kw / 1_000, 2, sprache)} MW`;
  return `${fmtNum(kw, 1, sprache)} kW`;
}

// ── BeaconKonfigurator ────────────────────────────────────────────────────────

function BeaconKonfigurator({ config, onChange, baseAnzahl, currentAnzahl, sprache, tx }) {
  const modulEffekt        = BEACON_MODUL_EFFEKTE[config.modulTyp] ?? {};
  const factor             = config.anzahlBeacons * config.moduleProBeacon * 0.5 * 100;
  const speedBonus         = factor * (modulEffekt.speed ?? 0);
  const productivityBonus  = factor * (modulEffekt.productivity ?? 0);
  const energyVal          = modulEffekt.energy ?? 0;
  const energyRed          = energyVal < 0 ? factor * Math.abs(energyVal) : 0;
  const energyInc          = energyVal > 0 ? factor * energyVal : 0;
  const hasSpeedEffect     = speedBonus > 0;
  const hasProductivity    = productivityBonus > 0;
  const hasEnergyEffect    = energyRed > 0;
  const hasEnergyPenalty   = energyInc > 0;
  const machineSaving      = baseAnzahl !== null && currentAnzahl !== null && baseAnzahl !== currentAnzahl;

  const set = (field, val) => onChange({ ...config, [field]: val });

  return (
    <div className="flex flex-wrap gap-4 items-end px-4 py-3 bg-blue-950/30 border border-blue-700/30 rounded-lg">
      <div className="flex flex-col gap-1">
        <label className="text-xs text-gray-400">{tx.beaconAnzahl}</label>
        <input
          type="number"
          min={0} max={20}
          value={config.anzahlBeacons}
          onChange={e => set('anzahlBeacons', Math.max(0, Math.min(20, parseInt(e.target.value, 10) || 0)))}
          className="bg-gray-700 border border-gray-600 text-white text-sm rounded px-2 py-1 w-20 focus:outline-none focus:ring-1 focus:ring-amber-400"
        />
      </div>
      <div className="flex flex-col gap-1">
        <label className="text-xs text-gray-400">{tx.beaconModul}</label>
        <div className="flex items-center gap-2">
          <img
            src={`/images/icons/modules/${config.modulTyp}.png`}
            alt={config.modulTyp}
            className="w-7 h-7 flex-shrink-0"
            style={{ imageRendering: 'pixelated' }}
          />
          <select
            value={config.modulTyp}
            onChange={e => set('modulTyp', e.target.value)}
            className="bg-gray-700 border border-gray-600 text-gray-200 text-sm rounded px-2 py-1 focus:outline-none focus:ring-1 focus:ring-amber-400"
          >
            {BEACON_MODUL_GRUPPEN.map(g => (
              <optgroup key={g.key} label={sprache === 'de' ? g.de : g.en}>
                {g.ids.map(id => (
                  <option key={id} value={id}>
                    {(BEACON_MODUL_NAMEN[sprache] ?? BEACON_MODUL_NAMEN.en)[id]}
                  </option>
                ))}
              </optgroup>
            ))}
          </select>
        </div>
      </div>
      <div className="flex flex-col gap-1">
        <label className="text-xs text-gray-400">{tx.beaconProBeacon}</label>
        <select
          value={config.moduleProBeacon}
          onChange={e => set('moduleProBeacon', parseInt(e.target.value, 10))}
          className="bg-gray-700 border border-gray-600 text-gray-200 text-sm rounded px-2 py-1 focus:outline-none focus:ring-1 focus:ring-amber-400"
        >
          <option value={1}>1</option>
          <option value={2}>2</option>
        </select>
      </div>
      {config.anzahlBeacons > 0 && (
        <div className="flex flex-wrap items-center gap-2 text-xs bg-gray-800/50 rounded px-3 py-2">
          <img
            src={`/images/icons/modules/${config.modulTyp}.png`}
            alt={config.modulTyp}
            className="w-5 h-5 flex-shrink-0"
            style={{ imageRendering: 'pixelated' }}
          />
          {hasSpeedEffect && (
            <span className="text-amber-300">+{speedBonus.toFixed(0)}% {tx.beaconGeschw}</span>
          )}
          {hasProductivity && (
            <span className="text-green-300">+{productivityBonus.toFixed(1)}% {tx.beaconProd}</span>
          )}
          {hasEnergyEffect && (
            <span className="text-green-300">−{energyRed.toFixed(0)}% {tx.beaconEnergie}</span>
          )}
          {hasEnergyPenalty && (
            <span className="text-red-300">+{energyInc.toFixed(0)}% {tx.beaconEnergie}</span>
          )}
          {machineSaving && (
            <>
              <span className="text-gray-600">|</span>
              <span className="text-gray-300">
                {tx.beaconMaschinen}:{' '}
                <span className="text-gray-400 line-through">{baseAnzahl}</span>
                {' → '}
                <span className="text-green-400 font-bold">{currentAnzahl}</span>
              </span>
            </>
          )}
        </div>
      )}
    </div>
  );
}

// ── ProduktionsAnalyse ────────────────────────────────────────────────────────

function ProduktionsAnalyse({ analyseData, tx }) {
  const [offen, setOffen] = useState(false);
  if (!analyseData) return null;

  const { effizienzScore, bottleneck, vorschlaege } = analyseData;
  const scoreColor  = effizienzScore >= 90 ? 'text-green-400' : effizienzScore >= 70 ? 'text-yellow-400' : 'text-red-400';
  const borderColor = effizienzScore >= 90 ? 'border-green-700/40' : effizienzScore >= 70 ? 'border-yellow-700/40' : 'border-red-700/40';

  return (
    <div className={`rounded-xl border ${borderColor} bg-gray-900/60 overflow-hidden`}>
      <button
        onClick={() => setOffen(v => !v)}
        className="w-full flex items-center justify-between px-4 py-3 text-left hover:bg-gray-800/30 transition-colors"
      >
        <span className="text-amber-400 font-bold">{tx.analyseTitle}</span>
        <div className="flex items-center gap-3">
          <div className="flex items-baseline gap-0.5">
            <span className={`text-3xl font-black tabular-nums leading-none ${scoreColor}`}>{effizienzScore}</span>
            <span className={`text-lg font-bold ${scoreColor}`}>%</span>
          </div>
          <span className="text-gray-500 text-xs">{offen ? '▲' : '▼'}</span>
        </div>
      </button>

      {offen && (
        <div className="px-4 pb-5 pt-3 flex flex-col gap-4 border-t border-gray-700/40">
          <p className="text-sm text-gray-400">{tx.effizienzHinweis(effizienzScore)}</p>

          {bottleneck && bottleneck.typ === 'engpass' && (
            <div className="flex items-start gap-3 bg-red-900/20 border border-red-500/30 rounded-lg px-4 py-3">
              <span className="text-lg leading-none mt-0.5">⚠️</span>
              <div>
                <div className="text-red-300 font-semibold text-sm mb-0.5">{tx.engpass}</div>
                <div className="text-gray-300 text-sm">
                  {tx.engpassText(bottleneck.itemName, bottleneck.istDurchsatz, bottleneck.sollDurchsatz, bottleneck.auslastung)}
                </div>
              </div>
            </div>
          )}

          {bottleneck && bottleneck.typ === 'auslastung' && (
            <div className="flex items-start gap-3 bg-yellow-900/10 border border-yellow-700/30 rounded-lg px-4 py-3">
              <div>
                <div className="text-yellow-300/90 font-semibold text-sm mb-0.5">{tx.auslastung}</div>
                <div className="text-gray-400 text-sm">
                  {tx.auslastungText(bottleneck.itemName, bottleneck.istDurchsatz, bottleneck.sollDurchsatz, bottleneck.auslastung)}
                </div>
              </div>
            </div>
          )}

          <div>
            <div className="text-xs font-semibold text-gray-400 uppercase tracking-wide mb-2">
              {tx.vorschlaegeTitle}
            </div>
            {vorschlaege.length === 0 ? (
              <div className="text-sm text-green-400">✓ {tx.keinVorschlag}</div>
            ) : (
              <div className="flex flex-col gap-2">
                {vorschlaege.map((v, i) => (
                  <div
                    key={i}
                    className="flex items-start gap-3 bg-gray-800/50 border border-gray-700/40 rounded-lg px-3 py-2.5"
                  >
                    <span className={`font-bold text-sm flex-shrink-0 mt-0.5 tabular-nums w-7 text-right ${
                      v.ersparnis > 0 ? 'text-green-400' : 'text-blue-400'
                    }`}>
                      {v.ersparnis > 0 ? `−${v.ersparnis}` : '→'}
                    </span>
                    <span className="text-gray-200 text-sm">{v.beschreibung}</span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

// ── Sub-components ────────────────────────────────────────────────────────────

// ── Maschinen- und Abbau-Auswahl ─────────────────────────────────────────────
// Beide Selects stehen an zwei Stellen: in ihrer eigenen Spalte (ab md) und
// unter dem Produktnamen (unter md, wo die Spalte ausgeblendet ist). Als
// gemeinsame Komponente, damit es nicht zwei Varianten gibt, die auseinander
// laufen — die Spalten selbst bleiben unveraendert.

function MaschinenSelect({ eintrag, sprache, onChange, maschinenLabels }) {
  if (eintrag.verfuegbareMaschinen.length <= 1) {
    return <span>{eintrag.selectedMaschinenLabel ?? maschinenLabels[eintrag.maschine] ?? '—'}</span>;
  }
  return (
    <select
      value={eintrag.selectedMaschinenId ?? eintrag.defaultMaschinenId ?? eintrag.verfuegbareMaschinen[0]?.id ?? ''}
      onChange={ev => onChange?.(eintrag.id, ev.target.value)}
      className="bg-gray-800 border border-gray-600 text-gray-200 text-xs rounded px-1.5 py-1 focus:outline-none focus:ring-1 focus:ring-amber-400 max-w-[180px] cursor-pointer"
    >
      {eintrag.verfuegbareMaschinen.map(m => (
        <option key={m.id} value={m.id}>
          {sprache === 'de' ? m.nameDe : m.nameEn} ({m.speed}/s)
        </option>
      ))}
    </select>
  );
}

function MinerSelect({ eintrag, sprache, onChange }) {
  if (!eintrag.miner) return <span>—</span>;
  if (eintrag.miner.moegliche.length <= 1) {
    return <span>{sprache === 'de' ? eintrag.miner.extraktor.name.de : eintrag.miner.extraktor.name.en}</span>;
  }
  return (
    <select
      value={eintrag.miner.extraktor.id}
      onChange={ev => onChange?.(eintrag.id, ev.target.value)}
      className="bg-gray-800 border border-gray-600 text-gray-200 text-xs rounded px-1.5 py-1 focus:outline-none focus:ring-1 focus:ring-amber-400 max-w-[180px] cursor-pointer"
    >
      {eintrag.miner.moegliche.map(m => (
        <option key={m.id} value={m.id}>
          {sprache === 'de' ? m.name.de : m.name.en}
        </option>
      ))}
    </select>
  );
}

/**
 * Rezeptwahl unter dem Produktnamen — in JEDER Breite sichtbar, weil es dafür
 * keine eigene Spalte gibt.
 *
 * Sie erscheint nur, wo es wirklich etwas zu wählen gibt: bei Items mit
 * mehreren herstellenden Rezepten und bei denen, deren Rezept anders heißt als
 * das Item (Flüssiggas). Die Vorgabe kommt aus utils/rezeptAuswahl.js und ist
 * dieselbe Quelle, mit der gerechnet wird.
 */
function RezeptSelect({ eintrag, sprache, tx, onChange }) {
  const info = eintrag.rezeptWahlInfo;
  if (!info?.zeigen || !onChange) return null;

  const wert = info.effektivId ?? VORGABE_ROHSTOFF;
  const titel = info.begruendung
    ? `${tx.rezeptWahlTip}\n\n${info.begruendung}`
    : tx.rezeptWahlTip;

  return (
    <div className="mt-1.5 flex items-center gap-1.5 text-xs text-gray-400">
      <span className="text-gray-500">{tx.rezeptWahl}:</span>
      <select
        value={wert}
        onChange={e => onChange(eintrag.id, e.target.value)}
        title={titel}
        className="bg-gray-800 border border-gray-600 text-gray-200 text-xs rounded px-1.5 py-0.5 max-w-[220px] focus:outline-none focus:ring-1 focus:ring-amber-400"
      >
        {info.kandidaten.map(r => (
          <option key={r.id} value={r.id}>
            {(sprache === 'de' ? r.name : r.nameEn)}
            {r.id === info.vorgabeId ? ` (${tx.rezeptWahlVorgabe})` : ''}
          </option>
        ))}
        <option value={VORGABE_ROHSTOFF}>
          {tx.rezeptWahlRohstoff}{info.vorgabeId === null ? ` (${tx.rezeptWahlVorgabe})` : ''}
        </option>
      </select>
    </div>
  );
}

/**
 * Auswahl unter dem Produktnamen — nur unter md sichtbar, weil dort die
 * Spalten „Maschine" bzw. „Abbau" ausgeblendet sind. Ohne das war die
 * Maschine im Techtree-Modus auf dem Handy gar nicht einstellbar (P2).
 */
function AuswahlUnterName({ eintrag, sprache, tx, maschinenLabels, zeigeMaschine, zeigeMiner, onMaschinenOverrideChange, onMinerOverrideChange }) {
  const zeigt = (zeigeMaschine && !eintrag.istRohstoff && eintrag.verfuegbareMaschinen.length > 1 && onMaschinenOverrideChange)
    || (zeigeMiner && eintrag.miner && eintrag.miner.moegliche.length > 1 && onMinerOverrideChange);
  if (!zeigt) return null;

  return (
    <div className="md:hidden mt-1.5 flex items-center gap-1.5 text-xs text-gray-400">
      {zeigeMaschine && !eintrag.istRohstoff ? (
        <>
          <span className="text-gray-500">{tx.maschine}:</span>
          <MaschinenSelect
            eintrag={eintrag}
            sprache={sprache}
            onChange={onMaschinenOverrideChange}
            maschinenLabels={maschinenLabels}
          />
        </>
      ) : null}
      {zeigeMiner && eintrag.miner ? (
        <>
          <span className="text-gray-500">{tx.minerMaschine}:</span>
          <MinerSelect eintrag={eintrag} sprache={sprache} onChange={onMinerOverrideChange} />
        </>
      ) : null}
    </div>
  );
}

function QualityBadge({ qualitaet }) {
  if (!qualitaet) return null;
  return (
    <span className={`ml-1.5 text-xs px-1.5 py-0.5 rounded border font-medium align-middle ${qualitaet.badge}`}>
      {qualitaet.icon} {qualitaet.name}
    </span>
  );
}

function StromverbrauchAbschnitt({
  stromDaten, gesamtVerschmutzung = 0, tx, sprache, maschinenLabels,
  brennstoffWahl = {}, onBrennstoffWahlChange = null, einheitMulti = 60, einheitLabel = '/ Min',
}) {
  const { perTyp, brennstoffTypen = {}, gesamtMW, solarPanels, dampfmaschinen } = stromDaten;
  const [sortKey, setSortKey] = useState(null);
  const [sortDir, setSortDir] = useState('asc');

  const onSort = (key) => {
    if (sortKey === key) {
      if (sortDir === 'asc') setSortDir('desc');
      else { setSortKey(null); setSortDir('asc'); }
    } else { setSortKey(key); setSortDir('asc'); }
  };

  const sortIcon = (key) => (
    sortKey === key
      ? <span className="ml-0.5 text-amber-400">{sortDir === 'asc' ? '↑' : '↓'}</span>
      : <span className="ml-0.5 text-gray-600 opacity-60">↕</span>
  );

  const eintraege = useMemo(() => {
    const raw = Object.entries(perTyp);
    if (!sortKey) return raw;
    return [...raw].sort(([, a], [, b]) => {
      let va, vb;
      switch (sortKey) {
        case 'anzahl':        va = a.anzahl;                             vb = b.anzahl;                             break;
        case 'kwProMaschine': va = a.kwProMaschine;                     vb = b.kwProMaschine;                     break;
        case 'totalKW':       va = a.totalKW ?? a.anzahl * a.kwProMaschine;
                              vb = b.totalKW ?? b.anzahl * b.kwProMaschine; break;
        default: return 0;
      }
      return sortDir === 'asc' ? va - vb : vb - va;
    });
  }, [perTyp, sortKey, sortDir]);

  // Verbrenner stehen als eigene Gruppe unter den Stromzeilen: statt kW zeigen
  // sie den gewaehlten Brennstoff und dessen Verbrauch. Reihenfolge stabil
  // nach Maschinen-ID, damit sie beim Sortieren der Stromspalten nicht springt.
  const brennstoffEintraege = useMemo(() => (
    Object.entries(brennstoffTypen)
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([maschinenId, entry]) => {
        const brennstoff = getBrennstoffFuer(maschinenId, brennstoffWahl);
        return [maschinenId, {
          ...entry,
          brennstoff,
          moegliche: getBrennstoffeFuer(maschinenId),
          rateProSek: brennstoffRateProSekunde(entry.leistungKW, brennstoff, entry.effectivity ?? 1),
        }];
      })
  ), [brennstoffTypen, brennstoffWahl]);

  return (
    <div>
      <h2 className="text-amber-400 font-bold text-lg mb-3 border-b border-gray-700 pb-1">
        ⚡ {tx.stromverbrauch}
      </h2>
      <div className="overflow-x-auto rounded-lg border border-gray-700 mb-3">
        <table className="w-full text-sm text-left">
          <thead className="bg-gray-800 text-gray-400 uppercase text-xs">
            <tr>
              <th className="px-4 py-3">{tx.maschinenTyp}</th>
              <th className="px-4 py-3 text-right cursor-pointer select-none hover:text-white transition-colors" onClick={() => onSort('anzahl')}>
                <span className="inline-flex items-center justify-end">{tx.anzahl}{sortIcon('anzahl')}</span>
              </th>
              <th className="px-4 py-3 text-right cursor-pointer select-none hover:text-white transition-colors" onClick={() => onSort('kwProMaschine')}>
                <span className="inline-flex items-center justify-end">{tx.kwProMaschine}{sortIcon('kwProMaschine')}</span>
              </th>
              <th className="px-4 py-3 text-right cursor-pointer select-none hover:text-white transition-colors" onClick={() => onSort('totalKW')}>
                <span className="inline-flex items-center justify-end">{tx.gesamtKW}{sortIcon('totalKW')}</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {eintraege.map(([maschinenType, entry], i) => {
              const { anzahl, kwProMaschine, totalKW: rawTotalKW, name: overrideName, abstractTyp } = entry;
              const totalKW = rawTotalKW ?? (anzahl * kwProMaschine);
              // Zeilen sind nach konkreter Maschine gruppiert; die Farbe haengt
              // weiterhin am abstrakten Typ, damit die Gruppen erkennbar bleiben.
              const farbe   = MASCHINEN_FARBE[abstractTyp ?? maschinenType] ?? 'text-gray-400';
              let name;
              if (overrideName) {
                name = sprache === 'de' ? overrideName.de : overrideName.en;
              } else {
                const detailName = MASCHINEN_DETAIL_NAME[maschinenType];
                name = detailName
                  ? (sprache === 'de' ? detailName.de : detailName.en)
                  : (maschinenLabels[maschinenType] ?? maschinenType);
              }
              return (
                <tr key={maschinenType} className={i % 2 === 0 ? 'bg-gray-900' : 'bg-gray-800/30'}>
                  <td className={`px-4 py-2 font-medium ${farbe}`}>{name}</td>
                  <td className="px-4 py-2 text-right text-gray-300">{fmtNum(anzahl, 0, sprache)}</td>
                  <td className="px-4 py-2 text-right text-gray-400">{fmtNum(kwProMaschine, 0, sprache)} kW</td>
                  <td className="px-4 py-2 text-right font-bold text-yellow-400">{formatPower(totalKW, sprache)}</td>
                </tr>
              );
            })}
            {brennstoffEintraege.length > 0 && (
              <tr className="bg-gray-800/60">
                <td colSpan={4} className="px-4 py-1.5 text-xs uppercase tracking-wide text-orange-300/80" title={tx.brennstoffTooltip}>
                  🔥 {tx.brennstoffGruppe}
                </td>
              </tr>
            )}
            {brennstoffEintraege.map(([maschinenId, entry], i) => (
              <tr key={maschinenId} className={i % 2 === 0 ? 'bg-gray-900' : 'bg-gray-800/30'}>
                <td className="px-4 py-2 font-medium text-orange-300">
                  {entry.name ? (sprache === 'de' ? entry.name.de : entry.name.en) : maschinenId}
                </td>
                <td className="px-4 py-2 text-right text-gray-300">{fmtNum(entry.anzahl, 0, sprache)}</td>
                <td className="px-4 py-2 text-right">
                  {entry.moegliche.length > 1 && onBrennstoffWahlChange ? (
                    <select
                      value={entry.brennstoff?.id ?? ''}
                      onChange={ev => onBrennstoffWahlChange(maschinenId, ev.target.value)}
                      title={tx.brennstoffWahlTip}
                      className="bg-gray-800 border border-gray-600 text-gray-200 text-xs rounded px-1.5 py-1 focus:outline-none focus:ring-1 focus:ring-orange-400 max-w-[180px] cursor-pointer"
                    >
                      {entry.moegliche.map(b => (
                        <option key={b.id} value={b.id}>
                          {sprache === 'de' ? b.name.de : b.name.en} ({fmtNum(b.fuel_value_mj, 2, sprache)} MJ)
                        </option>
                      ))}
                    </select>
                  ) : (
                    <span className="text-xs text-gray-400">
                      {entry.brennstoff
                        ? (sprache === 'de' ? entry.brennstoff.name.de : entry.brennstoff.name.en)
                        : tx.brennstoffZeile}
                    </span>
                  )}
                </td>
                <td className="px-4 py-2 text-right font-bold text-orange-400 whitespace-nowrap tabular-nums">
                  {entry.brennstoff
                    ? `${fmtNum(entry.rateProSek * einheitMulti, 2, sprache)} ${einheitLabel}`
                    : '—'}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="flex flex-wrap gap-4 items-center bg-gray-800/50 rounded-lg px-4 py-3 text-sm">
        <div>
          <span className="text-gray-400">{tx.gesamtverbrauch}:</span>
          <span className="text-yellow-300 font-bold ml-2">{formatPower(gesamtMW * 1000, sprache)}</span>
        </div>
        {/* Ohne Strombedarf (reiner Verbrenner-Plan) sagen 0 Solarpanels und
            0 Dampfmaschinen nichts — dann bleiben die beiden Zeilen weg. */}
        {gesamtMW > 0 && (
          <>
            <div className="h-4 border-l border-gray-600 hidden sm:block" />
            <div className="flex items-center gap-1.5">
              <span className="text-yellow-500">☀</span>
              <span className="text-gray-400">{tx.solarEmpfehlung}:</span>
              <span className="text-amber-300 font-bold">{solarPanels}</span>
            </div>
            <div className="flex items-center gap-1.5">
              <span className="text-blue-400">💨</span>
              <span className="text-gray-400">{tx.dampfEmpfehlung}:</span>
              <span className="text-blue-300 font-bold">{dampfmaschinen}</span>
            </div>
          </>
        )}
        {/* Biokammer und Beisernest haben eine negative Emission: sie reinigen
            Verschmutzung. Ein Plan mit negativer Summe darf sie deshalb zeigen
            statt gar nichts — vorher blendete `> 0` genau diesen Fall aus. */}
        {gesamtVerschmutzung !== 0 && (
          <>
            <div className="h-4 border-l border-gray-600 hidden sm:block" />
            <div className="flex items-center gap-1.5" title={tx.pollutionTooltip}>
              <span className="text-lime-500">☁</span>
              <span className="text-gray-400">{tx.gesamtPollution}:</span>
              <span className={`font-bold tabular-nums ${gesamtVerschmutzung < 0 ? 'text-sky-300' : 'text-lime-300'}`}>
                {fmtNum(gesamtVerschmutzung, 1, sprache)}/min
              </span>
            </div>
          </>
        )}
      </div>
    </div>
  );
}

function Abschnitt({
  titel, titelTip = null, eintraege, zeigeMaschine = false, tx, maschinenLabels,
  beitraegeMap = {}, zeigeBeitraege = false, beltFarbe,
  istQualityAktiv, sprache, onMaschinenOverrideChange = null,
  beaconConfigs = {}, onBeaconConfigChange = null,
  bottleneckId = null, diffMap = null,
  onToggleItem = null, toggleTipOn = '', toggleTipOff = '',
  spalten = DEFAULT_SPALTEN, einheitLabel = null, einheitDecimals = 2,
  nichtverfuegbarLabel = '', pollutionLabel = null,
  zeigeMiner = false, onMinerOverrideChange = null,
  ergiebigkeiten = {}, onErgiebigkeitChange = null,
  onRezeptWahlChange = null,
}) {
  // Hooks must come before any early return
  const [openBeaconId, setOpenBeaconId] = useState(null);
  const [sortKey, setSortKey]           = useState(null);
  const [sortDir, setSortDir]           = useState('asc');

  const onSort = (key) => {
    if (sortKey === key) {
      if (sortDir === 'asc') setSortDir('desc');
      else { setSortKey(null); setSortDir('asc'); }
    } else { setSortKey(key); setSortDir('asc'); }
  };

  const sortiertEintraege = useMemo(() => {
    if (!sortKey) return eintraege;
    return [...eintraege].sort((a, b) => {
      if (sortKey === 'name') {
        return sortDir === 'asc' ? a.name.localeCompare(b.name) : b.name.localeCompare(a.name);
      }
      let va, vb;
      switch (sortKey) {
        case 'rate':      va = a.rateProEinheit ?? a.rateProMin; vb = b.rateProEinheit ?? b.rateProMin; break;
        case 'anzahl':    va = a.anzahl ?? 0;                   vb = b.anzahl ?? 0;                   break;
        case 'baender':   va = a.baender ?? 0;                  vb = b.baender ?? 0;                  break;
        case 'wagons':    va = a.wagons?.anzahl ?? 0;           vb = b.wagons?.anzahl ?? 0;           break;
        case 'pollution': va = a.pollutionProMin ?? 0;          vb = b.pollutionProMin ?? 0;          break;
        case 'minerAnzahl': va = a.miner?.anzahl ?? 0;          vb = b.miner?.anzahl ?? 0;            break;
        default: return 0;
      }
      return sortDir === 'asc' ? va - vb : vb - va;
    });
  }, [eintraege, sortKey, sortDir]);

  const sortIcon = (key) => (
    sortKey === key
      ? <span className="ml-0.5 text-amber-400">{sortDir === 'asc' ? '↑' : '↓'}</span>
      : <span className="ml-0.5 text-gray-600 opacity-60">↕</span>
  );

  if (eintraege.length === 0) return null;

  const zeigeBaender   = !!(spalten.zeigeBaender) && eintraege.some(e => e.baender !== null);
  const zeigeSek       = !!(spalten.zeigeSek) && einheitLabel !== tx.proSek;
  const zeigeWagons    = !!(spalten.zeigeWagons);
  // Verschmutzung gilt jetzt auch für den Rohstoff-Abschnitt: dort stammt sie
  // von den Abbaumaschinen.
  const zeigePollution = !!(spalten.zeigePollution) && (zeigeMaschine || zeigeMiner);
  const zeigeBeacon    = zeigeMaschine && !!onBeaconConfigChange;
  const zeigeToggle    = !!onToggleItem;

  return (
    <div>
      <h2 className="text-amber-400 font-bold text-lg mb-3 border-b border-gray-700 pb-1" title={titelTip ?? undefined}>
        {titel}{titelTip && <span className="ml-1.5 text-xs text-gray-500 cursor-help align-middle">?</span>}
      </h2>
      <div className="overflow-x-auto rounded-lg border border-gray-700">
        <table className="w-full text-sm text-left">
          <thead className="bg-gray-800 text-gray-400 uppercase text-xs">
            <tr>
              <th className="px-4 py-3 cursor-pointer select-none hover:text-white transition-colors" onClick={() => onSort('name')}>
                <span className="inline-flex items-center">{tx.produkt}{sortIcon('name')}</span>
              </th>
              <th className="px-4 py-3 text-right cursor-pointer select-none hover:text-white transition-colors" onClick={() => onSort('rate')}>
                <span className="inline-flex items-center justify-end">{einheitLabel ?? tx.proMin}{sortIcon('rate')}</span>
              </th>
              {zeigeSek && (
                <th className="px-4 py-3 text-right">{tx.proSek}</th>
              )}
              {zeigeBaender && (
                <th className={`px-4 py-3 text-right cursor-pointer select-none hover:text-white transition-colors hidden sm:table-cell ${beltFarbe}`} onClick={() => onSort('baender')}>
                  <span className="inline-flex items-center justify-end">{tx.baender}{sortIcon('baender')}</span>
                </th>
              )}
              {zeigeWagons && (
                <th className="px-4 py-3 text-right text-amber-500/70 cursor-pointer select-none hover:text-amber-300 transition-colors hidden sm:table-cell" onClick={() => onSort('wagons')}>
                  <span className="inline-flex items-center justify-end">{tx.spalteWagons}{sortIcon('wagons')}</span>
                </th>
              )}
              {zeigePollution && (
                <th className="px-4 py-3 text-right text-lime-600/80 cursor-pointer select-none hover:text-lime-400 transition-colors" title={tx.pollutionTooltip} onClick={() => onSort('pollution')}>
                  <span className="inline-flex items-center justify-end">{pollutionLabel ?? tx.spaltePollution}{sortIcon('pollution')}</span>
                </th>
              )}
              {zeigeMaschine && (
                <th className="px-4 py-3 text-right hidden md:table-cell">{tx.maschine}</th>
              )}
              {zeigeMaschine && (
                <th className="px-4 py-3 text-right cursor-pointer select-none hover:text-white transition-colors" onClick={() => onSort('anzahl')}>
                  <span className="inline-flex items-center justify-end">{tx.anzahl}{sortIcon('anzahl')}</span>
                </th>
              )}
              {zeigeMiner && (
                <th className="px-4 py-3 text-right hidden md:table-cell" title={tx.minerTooltip}>{tx.minerMaschine}</th>
              )}
              {zeigeMiner && (
                <th className="px-4 py-3 text-right cursor-pointer select-none hover:text-white transition-colors" title={tx.minerTooltip} onClick={() => onSort('minerAnzahl')}>
                  <span className="inline-flex items-center justify-end">{tx.anzahl}{sortIcon('minerAnzahl')}</span>
                </th>
              )}
              {zeigeBeacon && (
                <th className="px-2 py-3 text-center">{tx.beaconHeader}</th>
              )}
              {zeigeToggle && (
                <th className="px-2 py-3 text-center">{tx.ignorierenHeader}</th>
              )}
            </tr>
          </thead>
          <tbody>
            {sortiertEintraege.map((e, i) => {
              const istBottleneck  = e.id === bottleneckId;
              const maschinenFarbe = e.beaconActive ? 'text-green-400' : (MASCHINEN_FARBE[e.maschine] ?? 'text-gray-400');
              const beitraege      = zeigeBeitraege ? (beitraegeMap[e.id] ?? []) : [];
              const hatMehrere     = beitraege.length > 1;
              const rowBg          = e.istIgnoriert ? 'bg-orange-900/10' : (i % 2 === 0 ? 'bg-gray-900' : 'bg-gray-800/30');
              const extraBorder    = istBottleneck
                ? ' border-l-4 border-red-500'
                : (e.istVerfuegbar === false)
                  ? ' border-l-4 border-red-800/70'
                  : e.istIgnoriert
                    ? ' border-l-4 border-orange-500/50'
                    : '';
              const beaconOffen    = openBeaconId === e.id;

              return (
                <Fragment key={e.id}>
                  <tr className={`${rowBg}${extraBorder}`}>
                    <td className={`py-2 text-white font-medium ${istBottleneck || e.istIgnoriert || e.istVerfuegbar === false ? 'pl-3 pr-4' : 'px-4'}`}>
                      <WithTooltip itemId={e.id}>
                        <span className="inline-flex items-center gap-1.5">
                          <Icon id={e.id} size={20} />
                          <span>{e.name}</span>
                          {e.istVerfuegbar === false && (
                            <span
                              className="text-xs text-red-400/90 leading-none"
                              title={nichtverfuegbarLabel}
                            >⚠</span>
                          )}
                          {e.istBrennstoff && (
                            <span
                              className="text-xs leading-none"
                              title={tx.brennstoffBadge}
                            >🔥</span>
                          )}
                        </span>
                      </WithTooltip>
                      {e.ueberschussAuchBedarf && (
                        <span
                          className="ml-1.5 text-[10px] px-1.5 py-0.5 rounded border border-cyan-700/50 bg-cyan-900/30 text-cyan-300/90 align-middle cursor-help"
                          title={tx.ueberschussTip}
                        >{tx.ueberschussAuchBedarf}</span>
                      )}
                      {e.brennstoffOhneKette && (
                        <span
                          className="ml-1.5 text-[10px] px-1.5 py-0.5 rounded border border-orange-700/50 bg-orange-900/30 text-orange-300/90 align-middle cursor-help"
                          title={tx.brennstoffOhneKetteTip}
                        >{tx.brennstoffOhneKette}</span>
                      )}
                      {istQualityAktiv && e.qualitaet && (
                        <QualityBadge qualitaet={e.qualitaet} />
                      )}
                      <AuswahlUnterName
                        eintrag={e}
                        sprache={sprache}
                        tx={tx}
                        maschinenLabels={maschinenLabels}
                        zeigeMaschine={zeigeMaschine}
                        zeigeMiner={zeigeMiner}
                        onMaschinenOverrideChange={onMaschinenOverrideChange}
                        onMinerOverrideChange={onMinerOverrideChange}
                      />
                      <RezeptSelect
                        eintrag={e}
                        sprache={sprache}
                        tx={tx}
                        onChange={onRezeptWahlChange}
                      />
                    </td>
                    <td className={`px-4 py-2 text-right whitespace-nowrap tabular-nums ${e.istUeberschuss ? 'text-cyan-300' : 'text-green-400'}`}>
                      {e.istUeberschuss ? '+' : ''}{fmtNum(e.rateProEinheit ?? e.rateProMin, einheitDecimals, sprache)}
                      {e.prodPfeil && (
                        <span
                          className="ml-1 text-xs text-green-500/70 whitespace-nowrap"
                          title={sprache === 'de' ? 'Bereits durch Produktivitätsmodule reduziert' : 'Already reduced by productivity modules'}
                        >{e.prodPfeil}</span>
                      )}
                    </td>
                    {zeigeSek && (
                      <td className="px-4 py-2 text-right text-gray-400">{fmtNum(e.rateProSek, 3, sprache)}</td>
                    )}
                    {zeigeBaender && (
                      <td className={`px-4 py-2 text-right font-bold hidden sm:table-cell ${e.baender !== null ? beltFarbe : 'text-gray-600'}`}>
                        {e.baender !== null ? fmtNum(e.baender, 0, sprache) : '—'}
                      </td>
                    )}
                    {zeigeWagons && (
                      <td className={`px-4 py-2 text-right font-bold tabular-nums hidden sm:table-cell ${e.wagons.istFluid ? 'text-cyan-300' : 'text-amber-300'}`}>
                        {fmtNum(e.wagons.anzahl, 0, sprache)}
                      </td>
                    )}
                    {zeigePollution && (
                      <td
                        className="px-4 py-2 text-right tabular-nums text-lime-400"
                        title={tx.pollutionTooltip}
                      >
                        {e.pollutionProMin !== 0 ? fmtNum(e.pollutionProMin, 1, sprache) : '—'}
                      </td>
                    )}
                    {zeigeMaschine && (
                      <td className="px-4 py-2 text-right text-xs hidden md:table-cell text-gray-400">
                        <MaschinenSelect
                          eintrag={e}
                          sprache={sprache}
                          onChange={onMaschinenOverrideChange}
                          maschinenLabels={maschinenLabels}
                        />
                      </td>
                    )}
                    {zeigeMaschine && (
                      <td className={`px-4 py-2 text-right font-bold ${maschinenFarbe}`}>
                        <span className="inline-flex items-center justify-end gap-1.5 flex-wrap">
                          {e.beaconActive && (
                            <span className="text-xs text-blue-400 font-normal">
                              🔵{e.beaconCfg.anzahlBeacons}
                            </span>
                          )}
                          {e.prodBonus > 0 && (
                            <span
                              title={`+${(e.prodBonus * 100).toFixed(0)}% ${sprache === 'de' ? 'Produktivität → Rohstoffe reduziert' : 'productivity → ingredients reduced'}`}
                              className="text-xs bg-green-900/40 text-green-400 border border-green-700/40 rounded px-1 font-bold cursor-help"
                            >P</span>
                          )}
                          {e.anzahl != null ? fmtNum(e.anzahl, 0, sprache) : '—'}
                          {diffMap != null && e.anzahl != null && diffMap[e.id] != null && (() => {
                            const other = diffMap[e.id];
                            const diff = e.anzahl - other;
                            if (diff === 0) return null;
                            const pct = Math.round(Math.abs(diff) / other * 100);
                            return (
                              <span className={`text-xs font-normal ${diff < 0 ? 'text-green-400' : 'text-red-400'}`}>
                                {diff < 0 ? `▼ −${pct}%` : `▲ +${pct}%`}
                              </span>
                            );
                          })()}
                        </span>
                      </td>
                    )}
                    {zeigeMiner && (
                      <td className="px-4 py-2 text-right text-xs hidden md:table-cell text-gray-400">
                        {e.miner ? (
                          <div className="inline-flex items-center justify-end gap-1">
                            <MinerSelect eintrag={e} sprache={sprache} onChange={onMinerOverrideChange} />
                            {e.miner.ergiebigkeitRelevant && (
                              <span className="inline-flex items-center gap-0.5" title={tx.ergiebigkeitTooltip}>
                                <input
                                  type="number"
                                  min={1}
                                  max={10000}
                                  step={10}
                                  value={Math.round((ergiebigkeiten[e.id] ?? 1) * 100)}
                                  onChange={ev => {
                                    const pct = Number(ev.target.value);
                                    if (!Number.isFinite(pct) || pct <= 0) return;
                                    onErgiebigkeitChange?.(e.id, pct / 100);
                                  }}
                                  className="w-14 bg-gray-800 border border-gray-600 text-gray-200 text-xs rounded px-1 py-1 focus:outline-none focus:ring-1 focus:ring-amber-400"
                                />
                                <span className="text-gray-500">%</span>
                              </span>
                            )}
                          </div>
                        ) : '—'}
                      </td>
                    )}
                    {zeigeMiner && (
                      <td className="px-4 py-2 text-right font-bold tabular-nums text-gray-200">
                        {e.miner ? (
                          <span className="inline-flex items-center justify-end gap-1">
                            {e.miner.modulBonus && (
                              <span
                                title={tx.minerModulHinweis(
                                  ((e.miner.modulBonus.speedBonus ?? 0) * 100).toFixed(0),
                                  ((e.miner.modulBonus.produktivitaet ?? 0) * 100).toFixed(0),
                                  ((e.miner.modulBonus.energyBonus ?? 0) * 100).toFixed(0),
                                )}
                                className="text-xs bg-green-900/40 text-green-400 border border-green-700/40 rounded px-1 font-bold cursor-help"
                              >M</span>
                            )}
                            {fmtNum(e.miner.anzahl, 0, sprache)}
                            {e.miner.benoetigtesFluid && (
                              <span
                                className="text-xs text-amber-400/90 leading-none cursor-help"
                                title={tx.minerFluidHinweis(
                                  getItemName(e.miner.benoetigtesFluid.item, sprache),
                                  e.miner.benoetigtesFluid.amount,
                                  e.miner.abbauZeit,
                                )}
                              >⚠</span>
                            )}
                          </span>
                        ) : <span className="text-gray-600">—</span>}
                      </td>
                    )}
                    {zeigeBeacon && (
                      <td className="px-2 py-1.5">
                        <div className="flex items-center justify-center gap-0.5">
                          <button
                            onClick={() => setOpenBeaconId(beaconOffen ? null : e.id)}
                            title={tx.beaconKonfig}
                            className={`text-xs leading-none px-0.5 transition-colors ${
                              beaconOffen
                                ? 'text-amber-300'
                                : e.beaconActive
                                  ? 'text-blue-400 hover:text-blue-200'
                                  : 'text-gray-600 hover:text-gray-300'
                            }`}
                          >
                            ◈
                          </button>
                          <button
                            onClick={() => {
                              const cfg = beaconConfigs[e.id] ?? DEFAULT_BEACON_CONFIG;
                              onBeaconConfigChange(e.id, { ...cfg, anzahlBeacons: Math.max(0, cfg.anzahlBeacons - 1) });
                            }}
                            className="w-4 text-center text-xs text-gray-500 hover:text-white transition-colors leading-none"
                          >−</button>
                          <span className={`tabular-nums text-xs w-5 text-center select-none ${e.beaconActive ? 'text-blue-300 font-bold' : 'text-gray-500'}`}>
                            {(beaconConfigs[e.id] ?? DEFAULT_BEACON_CONFIG).anzahlBeacons}
                          </span>
                          <button
                            onClick={() => {
                              const cfg = beaconConfigs[e.id] ?? DEFAULT_BEACON_CONFIG;
                              onBeaconConfigChange(e.id, { ...cfg, anzahlBeacons: Math.min(20, cfg.anzahlBeacons + 1) });
                            }}
                            className="w-4 text-center text-xs text-gray-500 hover:text-white transition-colors leading-none"
                          >+</button>
                        </div>
                      </td>
                    )}
                    {zeigeToggle && (
                      <td className="px-2 py-1.5 text-center">
                        {e.hatRezept && !e.istZiel && (
                          <input
                            type="checkbox"
                            checked={e.istIgnoriert}
                            onChange={() => onToggleItem(e.id)}
                            title={e.istIgnoriert ? toggleTipOff : toggleTipOn}
                            className="w-3.5 h-3.5 accent-orange-400 cursor-pointer"
                          />
                        )}
                      </td>
                    )}
                  </tr>

                  {hatMehrere && (
                    <tr className={rowBg}>
                      <td colSpan={10} className="px-4 pb-2.5 pt-0">
                        <div className="flex gap-1.5 flex-wrap">
                          {beitraege.map(b => (
                            <span
                              key={b.id}
                              className={`text-xs px-2 py-0.5 rounded-full border ${ITEM_FARBEN[b.colorIdx]}`}
                            >
                              {b.name}: {fmtNum(b.rateProMin, 1, sprache)}/min
                            </span>
                          ))}
                        </div>
                      </td>
                    </tr>
                  )}

                  {beaconOffen && zeigeBeacon && (
                    <tr className={rowBg}>
                      <td colSpan={10} className="px-2 pb-2 pt-0">
                        <BeaconKonfigurator
                          config={beaconConfigs[e.id] ?? DEFAULT_BEACON_CONFIG}
                          onChange={cfg => onBeaconConfigChange(e.id, cfg)}
                          baseAnzahl={e.baseAnzahl}
                          currentAnzahl={e.anzahl}
                          sprache={sprache}
                          tx={tx}
                        />
                      </td>
                    </tr>
                  )}
                </Fragment>
              );
            })}
          </tbody>
        </table>
      </div>
      {(zeigeBaender || zeigeWagons) && (
        <p className="sm:hidden text-xs text-gray-600 mt-1 text-right">
          {sprache === 'de' ? '↳ Für alle Spalten Desktop nutzen' : '↳ For all columns use desktop'}
        </p>
      )}
    </div>
  );
}

// ── Main component ─────────────────────────────────────────────────────────────

export default function ErgebnisTabelle({
  produktion, perItem = [], foerderband = null,
  maschinenAuswahl = {}, onMaschinenOverrideChange = null,
  beaconConfigs = {}, onBeaconConfigChange = null,
  diffMap = null,
  ignorierteItems = new Set(), onToggleIgnoriertesItem = null,
  minerOverrides = {}, onMinerOverrideChange = null,
  ergiebigkeiten = {}, onErgiebigkeitChange = null,
  brennstoffWahl = {}, onBrennstoffWahlChange = null,
  rezeptWahlKontext = null, onRezeptWahlChange = null,
  rezeptAuswahl = {}, ueberschuss = {}, zyklenHinweise = [],
}) {
  // effektiveBoni ist ein useMemo im ForschungContext und behaelt seine
  // Referenz zwischen Renders. Das fruehere Objekt-Literal im Render-Body
  // erzeugte bei jedem Durchlauf eine neue Referenz und invalidierte damit
  // den stromDaten-useMemo — dieselbe Familie wie die R4-Renderschleife.
  const { effektiveBoni: boni } = useForschung();
  const { techtreeModus }  = useTechtree();
  const { sprache }        = useSprache();
  const { modulBoni }      = useModul();
  const { einstellungen, setEinstellungen } = useEinstellungen();
  const { zielQualitaet, maschinenQualitaet, gesamtQualityChance, qualityFaktorPerMaschine } = useQuality();
  const { aktivePlaneten, istRezeptVerfuegbar } = usePlaneten();
  const tx = T[sprache];
  const anzeigeEinheit  = einstellungen.anzeigeEinheit ?? 'min';
  const einheitMulti    = ({ sek: 1, min: 60, std: 3600 })[anzeigeEinheit] ?? 60;
  const einheitLabel    = anzeigeEinheit === 'sek' ? tx.proSek : anzeigeEinheit === 'std' ? tx.proStd : tx.proMin;
  const einheitDecimals = { sek: 4, min: 2, std: 1 }[anzeigeEinheit] ?? 2;
  const pollutionLabel  = anzeigeEinheit === 'sek' ? tx.spaltePollutionSek
                        : anzeigeEinheit === 'std' ? tx.spaltePollutionStd
                        : tx.spaltePollution;

  const [spalten, setSpalten]                     = useState(ladeSpaltenConfig);
  const [spaltenDropdownOffen, setSpaltenDropdownOffen] = useState(false);
  const dropdownRef = useRef(null);

  useEffect(() => {
    try { localStorage.setItem(LS_SPALTEN, JSON.stringify(spalten)); } catch { /* ignore */ }
  }, [spalten]);

  useEffect(() => {
    if (!spaltenDropdownOffen) return;
    const close = (e) => {
      if (!dropdownRef.current?.contains(e.target)) setSpaltenDropdownOffen(false);
    };
    document.addEventListener('mousedown', close);
    return () => document.removeEventListener('mousedown', close);
  }, [spaltenDropdownOffen]);

  const zielIds = useMemo(
    () => new Set(perItem.map(p => p.id).filter(Boolean)),
    [perItem],
  );

  // Alle Zahlen des Plans kommen aus einer Rechnung (utils/planErgebnis.js) —
  // dieselbe, die auch der Export benutzt. Die Tabelle ergaenzt nur Namen,
  // Einheiten und Spalten.
  const kennzahlen = useMemo(
    () => berechnePlanKennzahlen({
      produktion, ueberschuss, zielIds, ignorierteItems, rezeptAuswahl, maschinenAuswahl, beaconConfigs,
      minerOverrides, ergiebigkeiten, brennstoffWahl,
      boni, modulBoni, mQMulti: maschinenQualitaet.maschinenMulti,
    }),
    [produktion, ueberschuss, zielIds, ignorierteItems, rezeptAuswahl, maschinenAuswahl, beaconConfigs,
     minerOverrides, ergiebigkeiten, brennstoffWahl, boni, modulBoni,
     maschinenQualitaet.maschinenMulti],
  );

  const maschinenLabels = sprache === 'de' ? MASCHINEN_LABEL : MASCHINEN_LABEL_EN;
  const istQualityAktiv = zielQualitaet.tierIndex > 0;

  const zielProduktMap = useMemo(() => {
    const map = {};
    for (const p of perItem) {
      if (!p.id) continue;
      map[p.id] = {
        gewuenschteRateSek: p.mengeProMin / 60,
        qualitaet:          p.qualitaet ?? zielQualitaet,
        craftingFaktor:     p.qualityFaktor ?? 1,
      };
    }
    return map;
  }, [perItem, zielQualitaet]);

  const beitraegeMap = useMemo(() => {
    if (perItem.length <= 1) return {};
    const result = {};
    for (let i = 0; i < perItem.length; i++) {
      const item = perItem[i];
      const name = sprache === 'de'
        ? (REZEPTE_MAP[item.id]?.name   ?? item.id)
        : (REZEPTE_MAP[item.id]?.nameEn ?? item.id);
      for (const [rid, rate] of Object.entries(item.produktion)) {
        if (!result[rid]) result[rid] = [];
        result[rid].push({ id: item.id, name, rateProMin: rate * 60, colorIdx: i % ITEM_FARBEN.length });
      }
    }
    return result;
  }, [perItem, sprache]);

  const zeigeBeitraege = perItem.length > 1;

  if (!produktion || Object.keys(produktion).length === 0) return null;

  const mQMulti = maschinenQualitaet.maschinenMulti;
  const maxProdBonus = Object.values(modulBoni).reduce((max, b) => Math.max(max, b.produktivitaet ?? 0), 0);
  const hatAktiveProduktivitaet = maxProdBonus > 0;
  const prodEinsparungText = hatAktiveProduktivitaet
    ? `↓ −${(Math.round((1 - 1 / (1 + maxProdBonus)) * 1000) / 10).toFixed(1)}% ${sprache === 'de' ? 'durch Module' : 'via modules'}`
    : null;
  const istVulcanus = aktivePlaneten.has('vulcanus');

  const eintraege = Object.entries(produktion).map(([id, rateProSek]) => {
    // Dieselbe Auswahl wie die Rechnung: Fluessiggas ist eine Herstellungszeile,
    // sobald ein Rezept dahintersteht — auch wenn es anders heisst als das Item.
    const rezept         = rezeptFuerSchluessel(id, rezeptAuswahl);
    const istRohstoffNativ = !rezept || rezept.zeit === 0;
    const hatRezept      = !istRohstoffNativ;

    const zielInfo    = zielProduktMap[id];
    const istZiel     = !!zielInfo;

    const istIgnoriert = hatRezept && !istZiel && ignorierteItems.has(id);
    const istRohstoff  = istRohstoffNativ || istIgnoriert;
    const displayRate = istZiel ? zielInfo.gewuenschteRateSek : rateProSek;
    const craftingRate = rateProSek;

    const vulcanusErsatzId = (!istRohstoff && istVulcanus && rezept?.maschine === MASCHINEN.SCHMELZOFEN)
      ? 'foundry'
      : null;
    // Die Auswahl kommt fertig aufgeloest herein (utils/maschinenAuswahl.js).
    // Hier steht bewusst keine eigene Fallback-Kette mehr — genau die war der
    // zweite Default-Pfad, der Anzeige und Rechnung auseinanderlaufen liess.
    // Maschinenzahl und Verschmutzung kommen aus der gemeinsamen Rechnung.
    const kz           = kennzahlen.proRezept[id] ?? null;
    const overrideId   = istRohstoff ? null : (kz?.maschinenId ?? null);
    const beaconCfg    = istRohstoff ? null : (kz?.beaconCfg ?? null);
    const beaconActive = beaconCfg?.anzahlBeacons > 0;
    const baseAnzahl   = istRohstoff ? null : (kz?.baseAnzahl ?? null);
    const anzahl       = istRohstoff ? null : (kz?.anzahl ?? null);

    const baender = foerderband?.durchsatz ? Math.ceil(displayRate / foerderband.durchsatz) : null;
    const qualitaet = istZiel ? (zielInfo.qualitaet ?? zielQualitaet) : null;
    const istFluidItem = istFluid(id);
    const wagons = {
      anzahl: istFluidItem
        ? Math.ceil(displayRate * 60 / 25000)
        : Math.ceil(displayRate * 60 / 2400),
      istFluid: istFluidItem,
    };

    // In Frei-Modus: global selectors replace per-row dropdowns → no dropdown needed
    // Gefragt wird nach dem tatsaechlichen Rezept, nicht nach dem Zeilen-Schluessel:
    // made_in steht am Rezept (oil-refinery), nicht am Item (petroleum-gas).
    const alleMaschinen        = !istRohstoff ? getVerfuegbareMaschinen(rezept.id) : [];
    const baseMaschinen        = techtreeModus ? alleMaschinen : [];
    const vulcanusExtra        = vulcanusErsatzId ? getVulcanusExtraMaschinen(rezept.maschine) : null;
    const verfuegbareMaschinen = (vulcanusExtra && !baseMaschinen.some(m => m.id === vulcanusExtra.id))
      ? [...baseMaschinen, vulcanusExtra]
      : baseMaschinen;
    const defaultMaschinenId   = rezept ? (ABSTRACT_TO_MACHINE_ID[rezept.maschine] ?? null) : null;
    const selectedMaschineObj  = overrideId
      ? ([...alleMaschinen, ...(vulcanusExtra ? [vulcanusExtra] : [])].find(m => m.id === overrideId) ?? null)
      : null;
    const selectedMaschinenLabel = selectedMaschineObj
      ? (sprache === 'de' ? selectedMaschineObj.nameDe : selectedMaschineObj.nameEn)
      : null;

    // Zeilenname: der Schluessel selbst. Ist er eine Rezept-ID (Zielzeile),
    // steht der Rezeptname da wie bisher; ist er eine Item-ID, der Itemname —
    // die Zeile "Fluessiggas" heisst nicht "Erweiterte Oelverarbeitung", nur
    // weil sie darueber aufgeloest wird. Welches Rezept es ist, zeigt die
    // Auswahl unter dem Namen.
    const zeilenRezept = REZEPTE_MAP[id];

    return {
      id,
      name:                sprache === 'de' ? (zeilenRezept?.name ?? getItemName(id, 'de')) : (zeilenRezept?.nameEn ?? getItemName(id, 'en')),
      rateProSek:          displayRate,
      rateProMin:          displayRate * 60,
      craftingRate,
      istRohstoff,
      istIgnoriert,
      hatRezept,
      istZiel,
      qualitaet,
      anzahl,
      baseAnzahl,
      beaconCfg,
      beaconActive,
      maschine:            rezept?.maschine ?? null,
      verfuegbareMaschinen,
      selectedMaschinenId: overrideId,
      selectedMaschinenLabel,
      defaultMaschinenId,
      baender,
      wagons,
      pollutionProMin: istRohstoff ? 0 : (kz?.pollutionProMin ?? 0),
      prodBonus:      istRohstoff ? 0 : (modulBoni[rezept?.maschine]?.produktivitaet ?? 0),
      prodPfeil:      istRohstoff && prodEinsparungText ? prodEinsparungText : null,
      rateProEinheit: displayRate * einheitMulti,
      istVerfuegbar:  istRohstoff ? true : istRezeptVerfuegbar(rezept.id),
      // Zielprodukte haben ihre eigene Rezeptauswahl ueber dem Plan; hier
      // waeren es zwei Bedienelemente fuer dieselbe Entscheidung.
      rezeptWahlInfo: (rezeptWahlKontext && !istZiel)
        ? getRezeptWahlInfo(id, rezeptWahlKontext)
        : null,
    };
  });

  const herstellung = eintraege.filter(e => !e.istRohstoff);
  const rohstoffeRoh = eintraege.filter(e =>  e.istRohstoff);

  // ── Rohstoffzeilen: Brennstoff und Abbaumaschinen aus den Kennzahlen ──────
  // Abbaubare Brennstoffe (Kohle) sind normale Rohstoffe: ihr Bedarf wird auf
  // eine vorhandene Zeile addiert bzw. legt eine neue an und geht ganz normal
  // in die Miner-Rechnung.
  // Brennstoffe ohne Abbauweg (Feststoffbrennstoff, Raketentreibstoff,
  // Kernbrennstoff, Holz) bekommen den sichtbaren Hinweis: ihr Bedarf wird
  // NICHT in die Produktionskette zurueckgefuehrt — die BFS-Struktur bleibt
  // unangetastet (Entscheidung Robin, Verbrenner-Session).
  const { minerZeilen, brennstoffAufschlag, neueBrennstoffZeilen } = kennzahlen;
  const brennstoffZeilen = neueBrennstoffZeilen.map(({ id, rateProSek, ohneKette }) =>
    macheBrennstoffZeile(id, rateProSek, { sprache, einheitMulti, foerderband, ohneKette }));

  const rohstoffe = [...rohstoffeRoh, ...brennstoffZeilen].map(e => {
    const aufschlag = brennstoffAufschlag[e.id] ?? 0;
    const basis = aufschlag > 0 ? mitBrennstoffAufschlag(e, aufschlag, einheitMulti, foerderband) : e;
    const miner = minerZeilen[e.id] ?? null;
    return miner
      ? { ...basis, miner, pollutionProMin: miner.pollutionProMin }
      : { ...basis, miner: null };
  });

  // ── Ueberschuss: dritter Abschnitt, weder Herstellung noch Rohstoff ───────
  // Er geht bewusst NICHT in analysiereProduktion (nur `herstellung` geht dort
  // hinein): ein Nebenausgang ohne Abnehmer ist kein Engpass und keine
  // schlechte Auslastung — die Raffinerie laeuft zu 100 %, auch wenn Schweroel
  // uebrig bleibt.
  const ueberschussZeilen = kennzahlen.ueberschussZeilen.map(({ id, rateProSek, auchBedarf }) =>
    macheUeberschussZeile(id, rateProSek, { sprache, einheitMulti, foerderband, auchBedarf }));

  // Miner-Strom steht in derselben Tabelle wie die Produktionsmaschinen —
  // eine Zeile je Miner-Typ, Summen aus dem zusammengefuehrten perTyp.
  // Verbrenner beider Seiten (Produktion + Abbau) landen in brennstoffTypen und
  // damit ausdruecklich NICHT in gesamtKW, Solarpanels oder Dampfmaschinen.
  const stromDatenGesamt      = kennzahlen.strom;
  const gesamtVerschmutzung   = kennzahlen.gesamtVerschmutzung;

  const nichtverfuegbarLabel = (() => {
    if (aktivePlaneten.size === 0) return '';
    const namen = [...aktivePlaneten]
      .map(id => sprache === 'de' ? (PLANETEN_MAP[id]?.de ?? id) : (PLANETEN_MAP[id]?.en ?? id))
      .join(', ');
    return sprache === 'de'
      ? `Nicht auf ${namen} herstellbar`
      : `Not craftable on ${namen}`;
  })();

  // Analysis (computed inline — only runs when eintraege changes)
  const analyseData = herstellung.length > 0
    ? analysiereProduktion(herstellung, boni, modulBoni, mQMulti, sprache, rezeptAuswahl)
    : null;
  // Roten Zeilen-Border nur für echte Engpässe, nicht für Auslastungshinweise.
  const bottleneckId = analyseData?.bottleneck?.typ === 'engpass'
    ? analyseData.bottleneck.rezeptId
    : null;

  const bonusHinweis = boni.miningBonus > 0 || boni.assemblerBonus > 0;
  const aktiveModulBoni = Object.entries(modulBoni).filter(
    ([, b]) => b.speedBonus !== 0 || b.produktivitaet > 0
  );
  const beltFarbe = foerderband ? (BELT_FARBE[foerderband.id] ?? 'text-gray-300') : 'text-gray-300';
  const maxCraftingFaktor = Math.max(...Object.values(qualityFaktorPerMaschine), 1);

  return (
    <div className="flex flex-col gap-6 mt-6">

      {bonusHinweis && (
        <div className="flex gap-4 text-xs text-gray-500 bg-gray-800/50 rounded-lg px-3 py-2">
          <span className="text-amber-400 font-semibold">{tx.boniAktiv}</span>
          {boni.miningBonus > 0 && (
            <span>{tx.bergbauBonus((boni.miningBonus * 100).toFixed(0))}</span>
          )}
          {boni.assemblerBonus > 0 && (
            <span>{tx.assemblerBonus((boni.assemblerBonus * 100).toFixed(0))}</span>
          )}
        </div>
      )}

      {!techtreeModus && (
        <div className="flex gap-4 text-xs text-gray-500 bg-gray-800/50 rounded-lg px-3 py-2">
          <span className="text-amber-400 font-semibold">{tx.boniAktiv}</span>
          <span>{tx.boniKeineFrei}</span>
        </div>
      )}

      {aktiveModulBoni.length > 0 && (
        <div className="flex flex-wrap gap-2 text-xs bg-gray-800/50 rounded-lg px-3 py-2">
          <span className="text-green-400 font-semibold shrink-0">
            {sprache === 'de' ? 'Module aktiv:' : 'Modules active:'}
          </span>
          {aktiveModulBoni.map(([maschinenType, b]) => (
            <span key={maschinenType} className="text-gray-400">
              {maschinenLabels[maschinenType]}:
              {b.speedBonus  !== 0 && ` ⚡${b.speedBonus > 0 ? '+' : ''}${(b.speedBonus * 100).toFixed(0)}%`}
              {b.produktivitaet > 0 && ` 📦+${(b.produktivitaet * 100).toFixed(0)}%`}
            </span>
          ))}
        </div>
      )}

      {istQualityAktiv && (
        <div className="flex flex-wrap items-center gap-3 text-xs bg-gray-800/50 rounded-lg px-3 py-2">
          <span className={zielQualitaet.farbe}>★ {tx.qualitaetAktiv}</span>
          <span className={`px-2 py-0.5 rounded border font-medium ${zielQualitaet.badge}`}>
            {tx.zielQualitaet}: {zielQualitaet.icon} {sprache === 'de' ? zielQualitaet.name : zielQualitaet.nameEn}
          </span>
          <span className={`px-2 py-0.5 rounded border font-medium ${maschinenQualitaet.badge}`}>
            {tx.maschinenQ}: {maschinenQualitaet.icon} {sprache === 'de' ? maschinenQualitaet.name : maschinenQualitaet.nameEn}
            {maschinenQualitaet.maschinenMulti !== 1 && ` (⚡×${maschinenQualitaet.maschinenMulti})`}
          </span>
          {gesamtQualityChance > 0 && (
            <>
              <span className="text-gray-400">
                {tx.craftingFaktor}: <span className="text-amber-300 font-bold">{formatQualityFaktor(maxCraftingFaktor)}</span>
              </span>
              <span className="text-gray-500">
                ({(gesamtQualityChance * 100).toFixed(1)}% {sprache === 'de' ? 'Chance' : 'chance'})
              </span>
            </>
          )}
          {gesamtQualityChance === 0 && (
            <span className="text-amber-300">
              {sprache === 'de'
                ? '⚠ Keine Qualitätsmodule → Zutaten werden nicht angepasst'
                : '⚠ No quality modules → ingredients not adjusted'}
            </span>
          )}
        </div>
      )}

      <div className="flex flex-col gap-2">
        <div className="flex items-center justify-between gap-2">
          {/* Unit toggle */}
          <div className="flex rounded-lg border border-gray-700 overflow-hidden text-xs font-medium">
            {[
              { id: 'sek', label: tx.proSek },
              { id: 'min', label: tx.proMin },
              { id: 'std', label: tx.proStd },
            ].map(({ id, label }) => (
              <button
                key={id}
                onClick={() => setEinstellungen(prev => ({ ...prev, anzeigeEinheit: id }))}
                className={`px-2.5 py-1.5 transition-colors ${
                  anzeigeEinheit === id
                    ? 'bg-amber-500/20 text-amber-300'
                    : 'text-gray-500 hover:text-white hover:bg-gray-800'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          {/* Columns dropdown */}
          <div className="relative" ref={dropdownRef}>
            <button
              onClick={() => setSpaltenDropdownOffen(v => !v)}
              className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium transition-colors border ${
                spaltenDropdownOffen
                  ? 'bg-amber-500/20 text-amber-300 border-amber-500/40'
                  : 'bg-gray-800 text-gray-400 border-gray-700 hover:text-white hover:bg-gray-700'
              }`}
            >
              ☰ {tx.spaltenBtn} {spaltenDropdownOffen ? '▲' : '▼'}
            </button>
            {spaltenDropdownOffen && (
              <div className="absolute right-0 mt-1 z-10 bg-gray-800 border border-gray-700 rounded-lg shadow-xl p-3 flex flex-col gap-2.5 min-w-[180px]">
                {[
                  { key: 'zeigeSek',      label: tx.spalteSek,      disabled: false },
                  { key: 'zeigeBaender',  label: tx.spalteBaender,  disabled: !foerderband?.durchsatz },
                  { key: 'zeigeWagons',   label: tx.spalteWagons,   disabled: false },
                  { key: 'zeigePollution',label: pollutionLabel, disabled: false },
                ].map(({ key, label, disabled }) => (
                  <label
                    key={key}
                    className={`flex items-center gap-2 select-none ${disabled ? 'opacity-40 cursor-not-allowed' : 'cursor-pointer hover:text-white'}`}
                  >
                    <input
                      type="checkbox"
                      checked={spalten[key]}
                      disabled={disabled}
                      onChange={() => { if (!disabled) setSpalten(prev => ({ ...prev, [key]: !prev[key] })); }}
                      className="accent-amber-400 w-3.5 h-3.5 flex-shrink-0"
                    />
                    <span className="text-sm text-gray-300">{label}</span>
                  </label>
                ))}
              </div>
            )}
          </div>
        </div>

        <Abschnitt
          titel={tx.herstellung}
          eintraege={herstellung}
          zeigeMaschine
          tx={tx}
          maschinenLabels={maschinenLabels}
          beitraegeMap={beitraegeMap}
          zeigeBeitraege={zeigeBeitraege}
          beltFarbe={beltFarbe}
          istQualityAktiv={istQualityAktiv}
          sprache={sprache}
          onMaschinenOverrideChange={onMaschinenOverrideChange}
          beaconConfigs={beaconConfigs}
          onBeaconConfigChange={onBeaconConfigChange}
          bottleneckId={bottleneckId}
          diffMap={diffMap}
          onToggleItem={onToggleIgnoriertesItem}
          toggleTipOn={tx.alsRohstoff}
          toggleTipOff={tx.alsMittelprodukt}
          spalten={spalten}
          einheitLabel={einheitLabel}
          einheitDecimals={einheitDecimals}
          nichtverfuegbarLabel={nichtverfuegbarLabel}
          pollutionLabel={pollutionLabel}
          onRezeptWahlChange={onRezeptWahlChange}
        />
      </div>

      <Abschnitt
        titel={tx.rohstoffe}
        eintraege={rohstoffe}
        zeigeMiner
        onRezeptWahlChange={onRezeptWahlChange}
        onMinerOverrideChange={onMinerOverrideChange}
        ergiebigkeiten={ergiebigkeiten}
        onErgiebigkeitChange={onErgiebigkeitChange}
        pollutionLabel={pollutionLabel}
        tx={tx}
        maschinenLabels={maschinenLabels}
        beitraegeMap={beitraegeMap}
        zeigeBeitraege={zeigeBeitraege}
        beltFarbe={beltFarbe}
        istQualityAktiv={istQualityAktiv}
        sprache={sprache}
        onToggleItem={onToggleIgnoriertesItem}
        toggleTipOn={tx.alsRohstoff}
        toggleTipOff={tx.alsMittelprodukt}
        spalten={spalten}
        einheitLabel={einheitLabel}
        einheitDecimals={einheitDecimals}
        nichtverfuegbarLabel={nichtverfuegbarLabel}
      />

      {ueberschussZeilen.length > 0 && (
        <div>
          <Abschnitt
            titel={tx.ueberschuss}
            titelTip={tx.ueberschussTip}
            eintraege={ueberschussZeilen}
            tx={tx}
            maschinenLabels={maschinenLabels}
            beltFarbe={beltFarbe}
            istQualityAktiv={istQualityAktiv}
            sprache={sprache}
            spalten={spalten}
            einheitLabel={einheitLabel}
            einheitDecimals={einheitDecimals}
            nichtverfuegbarLabel={nichtverfuegbarLabel}
          />
        </div>
      )}

      {zyklenHinweise.length > 0 && (
        <div className="rounded-lg border border-amber-700/50 bg-amber-900/20 px-4 py-3 text-sm">
          <div className="font-semibold text-amber-300 mb-1">⟳ {tx.zyklusHinweis}</div>
          <ul className="text-amber-200/80 text-xs flex flex-col gap-0.5">
            {zyklenHinweise.slice(0, 5).map((z, i) => (
              <li key={i}>
                {z.grund === 'iterationsgrenze'
                  ? tx.zyklusGrenze
                  : tx.zyklusHinweisText(
                      getItemName(z.item, sprache === 'de' ? 'de' : 'en'),
                      getItemName(z.ueber, sprache === 'de' ? 'de' : 'en'),
                      `${fmtNum(z.rateProSek * einheitMulti, einheitDecimals, sprache)} ${einheitLabel}`,
                    )}
              </li>
            ))}
          </ul>
        </div>
      )}

      {/* Der Abschnitt haengt nicht mehr allein am Strom: ein reiner
          Gleba-Plan laeuft nur mit Verbrennern (gesamtKW 0) und haette sonst
          weder Brennstofftabelle noch Verschmutzungssumme gezeigt. */}
      {(stromDatenGesamt.gesamtKW > 0
        || Object.keys(stromDatenGesamt.brennstoffTypen).length > 0
        || gesamtVerschmutzung !== 0) && (
        <StromverbrauchAbschnitt
          stromDaten={stromDatenGesamt}
          gesamtVerschmutzung={gesamtVerschmutzung}
          tx={tx}
          sprache={sprache}
          maschinenLabels={maschinenLabels}
          brennstoffWahl={brennstoffWahl}
          onBrennstoffWahlChange={onBrennstoffWahlChange}
          einheitMulti={einheitMulti}
          einheitLabel={einheitLabel}
        />
      )}

      <ProduktionsAnalyse analyseData={analyseData} tx={tx} />
    </div>
  );
}
