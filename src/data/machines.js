/**
 * Factorio Maschinendaten – Stromverbrauch
 * Quellen: wiki.factorio.com (Vanilla 2.0 + Space Age, verifiziert April 2026)
 * Alle Werte in kW (Nenn-Verbrauch, keine Module).
 *
 * Für ASSEMBLER wird der Montageautomat 2 (150 kW, Geschwindigkeit 0.75) angenommen,
 * da dieser den Standardwert in berechnung.js widerspiegelt.
 */

import { MASCHINEN } from './recipes';

// ---------------------------------------------------------------------------
// Stromverbrauch pro Maschinen-Typ in kW
// ---------------------------------------------------------------------------
export const MASCHINEN_STROMVERBRAUCH = {
  [MASCHINEN.ASSEMBLER]:     150,  // Montageautomat 2
  [MASCHINEN.SCHMELZOFEN]:   180,  // Elektrischer Ofen
  [MASCHINEN.CHEMIEANLAGE]:  210,  // Chemieanlage
  [MASCHINEN.OELRAFFINERIE]: 420,  // Ölraffinerie
  [MASCHINEN.ZENTRIFUGE]:    350,  // Zentrifuge
  [MASCHINEN.BERGBAU]:        90,  // Elektrischer Bergbaubohrer
  [MASCHINEN.HOCHOFEN]:     2500,  // Hochofen [SA]
  [MASCHINEN.EM_ANLAGE]:    2000,  // Elektromagnetische Anlage [SA]
  [MASCHINEN.BIOKAMMER]:     500,  // Biokammer [SA]
  [MASCHINEN.KRYOGENANLAGE]:1500,  // Kryogenanlage [SA]
  [MASCHINEN.RECYCLER]:      180,  // Recycler [SA]
  [MASCHINEN.RAUMPLATTFORM]:   0,  // Raumplattform-Hub (kein Stromverbrauch)
  [MASCHINEN.CRUSHER]:       540,  // Asteroid-Zerkleinerer [SA]
};

// Welcher konkrete Maschinenname steckt hinter dem generischen Typ.
// Namen 1:1 aus Factorio 2.1 base.cfg / space-age.cfg (entity-name.*).
export const MASCHINEN_DETAIL_NAME = {
  [MASCHINEN.ASSEMBLER]:     { de: 'Montagemaschine 2',           en: 'Assembling machine 2' },
  [MASCHINEN.SCHMELZOFEN]:   { de: 'Lichtbogenofen',              en: 'Electric furnace' },
  [MASCHINEN.CHEMIEANLAGE]:  { de: 'Chemiefabrik',                en: 'Chemical plant' },
  [MASCHINEN.OELRAFFINERIE]: { de: 'Ölraffinerie',                en: 'Oil refinery' },
  [MASCHINEN.ZENTRIFUGE]:    { de: 'Zentrifuge',                  en: 'Centrifuge' },
  [MASCHINEN.BERGBAU]:       { de: 'Elektrischer Erzförderer',    en: 'Electric mining drill' },
  [MASCHINEN.HOCHOFEN]:      { de: 'Gießerei',                    en: 'Foundry' },
  [MASCHINEN.EM_ANLAGE]:     { de: 'Elektromagnetische Fabrik',   en: 'Electromagnetic plant' },
  [MASCHINEN.BIOKAMMER]:     { de: 'Biokammer',                   en: 'Biochamber' },
  [MASCHINEN.KRYOGENANLAGE]: { de: 'Tieftemperaturanlage',        en: 'Cryogenic plant' },
  [MASCHINEN.RECYCLER]:      { de: 'Recycler',                    en: 'Recycler' },
  [MASCHINEN.RAUMPLATTFORM]: { de: 'Raumplattform-Zentrale',      en: 'Space platform hub' },
  [MASCHINEN.CRUSHER]:       { de: 'Zerkleinerer',                en: 'Crusher' },
};

// ---------------------------------------------------------------------------
// Verschmutzung pro Maschinen-Typ in Einheiten/Minute
// Quelle: data-raw-dump.json aus Factorio 2.1.12 (energy_source.emissions_per_minute.pollution)
// Für ASSEMBLER gilt der Montageautomat 2 als Standard.
// Biokammer emittiert NEGATIV (saugt Pollution ab).
// ---------------------------------------------------------------------------
export const MASCHINEN_VERSCHMUTZUNG = {
  [MASCHINEN.ASSEMBLER]:      3.0,  // Montagemaschine 2
  [MASCHINEN.SCHMELZOFEN]:    1.0,  // Lichtbogenofen (Electric Furnace)
  [MASCHINEN.CHEMIEANLAGE]:   4.0,  // Chemiefabrik
  [MASCHINEN.OELRAFFINERIE]:  6.0,  // Ölraffinerie
  [MASCHINEN.ZENTRIFUGE]:     4.0,  // Zentrifuge
  [MASCHINEN.BERGBAU]:       10.0,  // Elektrischer Erzförderer
  [MASCHINEN.HOCHOFEN]:       6.0,  // Gießerei (Foundry) [SA]
  [MASCHINEN.EM_ANLAGE]:      4.0,  // Elektromagnetische Fabrik [SA]
  [MASCHINEN.BIOKAMMER]:     -1.0,  // Biokammer [SA] — saugt Pollution AB
  [MASCHINEN.KRYOGENANLAGE]:  6.0,  // Tieftemperaturanlage [SA]
  [MASCHINEN.RECYCLER]:       2.0,  // Recycler [SA]
  [MASCHINEN.RAUMPLATTFORM]:  0.0,  // Raumplattform-Zentrale — im Weltraum
  [MASCHINEN.CRUSHER]:        1.0,  // Zerkleinerer [SA]
};

// Pollution für konkrete Maschinen-IDs (relevant bei Maschinenauswahl-Override)
// 1:1 aus data-raw-dump.json (energy_source.emissions_per_minute.pollution)
export const MACHINE_ID_VERSCHMUTZUNG = {
  'assembling-machine-1':    4.0,
  'assembling-machine-2':    3.0,
  'assembling-machine-3':    2.0,
  'stone-furnace':           2.0,
  'steel-furnace':           4.0,
  'electric-furnace':        1.0,
  'chemical-plant':          4.0,
  'oil-refinery':            6.0,
  'centrifuge':              4.0,
  'electric-mining-drill':  10.0,
  'burner-mining-drill':    12.0,
  'pumpjack':               10.0,
  'rocket-silo':             0.0, // kein energy_source.emissions in 2.1
  'foundry':                 6.0,
  'electromagnetic-plant':   4.0,
  'biochamber':             -1.0,
  'cryogenic-plant':         6.0,
  'recycler':                2.0,
  'crusher':                 1.0,
  'big-mining-drill':       40.0,
};

// ---------------------------------------------------------------------------
// Energiequellen (für Empfehlungen)
// ---------------------------------------------------------------------------
export const ENERGIEQUELLEN = {
  solarPanel: {
    leistungKW: 60,    // Durchschnitt Nauvis (Tag/Nacht-Zyklus)
    de: 'Solarpanel',
    en: 'Solar Panel',
  },
  dampfmaschine: {
    leistungKW: 900,
    de: 'Dampfmaschine',
    en: 'Steam Engine',
  },
};
