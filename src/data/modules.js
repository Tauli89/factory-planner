import { MASCHINEN } from './recipes';

// Factorio 2.1 module stats (Werte 1:1 aus data-raw-dump.json übernommen)
// speedBonus:     speed effect per module (stacked additively per machine)
// produktivitaet: productivity effect per module (stacked additively)
// qualityBonus:   quality upgrade chance per module (stacked additively; kann negativ sein)
// energyBonus:    energy consumption change per module (e.g. +0.50 = +50%)
export const MODULE_TYPEN = [
  { id: 'keins',              name: 'Kein Modul',              nameEn: 'No Module',              speedBonus:  0,     produktivitaet: 0,    qualityBonus:  0,      energyBonus:  0     },

  { id: 'geschwindigkeit-1',  name: 'Geschwindigkeitsmodul',   nameEn: 'Speed Module',           speedBonus:  0.20,  produktivitaet: 0,    qualityBonus: -0.010,  energyBonus:  0.50  },
  { id: 'geschwindigkeit-2',  name: 'Geschwindigkeitsmodul 2', nameEn: 'Speed Module 2',         speedBonus:  0.30,  produktivitaet: 0,    qualityBonus: -0.015,  energyBonus:  0.60  },
  { id: 'geschwindigkeit-3',  name: 'Geschwindigkeitsmodul 3', nameEn: 'Speed Module 3',         speedBonus:  0.50,  produktivitaet: 0,    qualityBonus: -0.025,  energyBonus:  0.70  },

  { id: 'produktivitaet-1',   name: 'Produktivitätsmodul',    nameEn: 'Productivity Module',    speedBonus: -0.05,  produktivitaet: 0.04, qualityBonus:  0,      energyBonus:  0.40  },
  { id: 'produktivitaet-2',   name: 'Produktivitätsmodul 2',  nameEn: 'Productivity Module 2',  speedBonus: -0.10,  produktivitaet: 0.06, qualityBonus:  0,      energyBonus:  0.60  },
  { id: 'produktivitaet-3',   name: 'Produktivitätsmodul 3',  nameEn: 'Productivity Module 3',  speedBonus: -0.15,  produktivitaet: 0.10, qualityBonus:  0,      energyBonus:  0.80  },

  { id: 'effizienz-1',        name: 'Effizienzmodul',         nameEn: 'Efficiency Module',      speedBonus:  0,     produktivitaet: 0,    qualityBonus:  0,      energyBonus: -0.30  },
  { id: 'effizienz-2',        name: 'Effizienzmodul 2',       nameEn: 'Efficiency Module 2',    speedBonus:  0,     produktivitaet: 0,    qualityBonus:  0,      energyBonus: -0.40  },
  { id: 'effizienz-3',        name: 'Effizienzmodul 3',       nameEn: 'Efficiency Module 3',    speedBonus:  0,     produktivitaet: 0,    qualityBonus:  0,      energyBonus: -0.50  },

  // [SA] Qualitätsmodule – 2.1 Werte 0.010 / 0.020 / 0.025 (vorher x10 zu hoch), consumption 0
  { id: 'qualitaet-1',        name: 'Qualitätsmodul',         nameEn: 'Quality Module',         speedBonus: -0.05,  produktivitaet: 0,    qualityBonus:  0.010,  energyBonus:  0     },
  { id: 'qualitaet-2',        name: 'Qualitätsmodul 2',       nameEn: 'Quality Module 2',       speedBonus: -0.05,  produktivitaet: 0,    qualityBonus:  0.020,  energyBonus:  0     },
  { id: 'qualitaet-3',        name: 'Qualitätsmodul 3',       nameEn: 'Quality Module 3',       speedBonus: -0.05,  produktivitaet: 0,    qualityBonus:  0.025,  energyBonus:  0     },
];

export const MODULE_MAP = Object.fromEntries(MODULE_TYPEN.map(m => [m.id, m]));

// Icon paths for compact module display (bypasses Icon.jsx since modules aren't in gamedata items)
export const MODUL_ICON_PATH = {
  'geschwindigkeit-1':  '/images/icons/modules/speed-module.png',
  'geschwindigkeit-2':  '/images/icons/modules/speed-module-2.png',
  'geschwindigkeit-3':  '/images/icons/modules/speed-module-3.png',
  'produktivitaet-1':   '/images/icons/modules/productivity-module.png',
  'produktivitaet-2':   '/images/icons/modules/productivity-module-2.png',
  'produktivitaet-3':   '/images/icons/modules/productivity-module-3.png',
  'effizienz-1':        '/images/icons/modules/efficiency-module.png',
  'effizienz-2':        '/images/icons/modules/efficiency-module-2.png',
  'effizienz-3':        '/images/icons/modules/efficiency-module-3.png',
  'qualitaet-1':        '/images/icons/modules/quality-module.png',
  'qualitaet-2':        '/images/icons/modules/quality-module-2.png',
  'qualitaet-3':        '/images/icons/modules/quality-module-3.png',
};

// Max module slots per machine type
export const MODUL_SLOTS = {
  [MASCHINEN.ASSEMBLER]:    2,
  [MASCHINEN.SCHMELZOFEN]:  2,
  [MASCHINEN.CHEMIEANLAGE]: 3,
  [MASCHINEN.OELRAFFINERIE]:3,
  [MASCHINEN.ZENTRIFUGE]:   2,
  [MASCHINEN.HOCHOFEN]:     4,
  [MASCHINEN.EM_ANLAGE]:    5,
  [MASCHINEN.BIOKAMMER]:    4,
  [MASCHINEN.KRYOGENANLAGE]:8,
  [MASCHINEN.RECYCLER]:     4,
  [MASCHINEN.BERGBAU]:      3,
  [MASCHINEN.RAUMPLATTFORM]:0,
  [MASCHINEN.CRUSHER]:      2,
};

// Maps internal module IDs to Factorio recipe IDs (for tech-unlock checking)
export const MODUL_RECIPE_ID = {
  'geschwindigkeit-1':  'speed-module',
  'geschwindigkeit-2':  'speed-module-2',
  'geschwindigkeit-3':  'speed-module-3',
  'produktivitaet-1':   'productivity-module',
  'produktivitaet-2':   'productivity-module-2',
  'produktivitaet-3':   'productivity-module-3',
  'effizienz-1':        'efficiency-module',
  'effizienz-2':        'efficiency-module-2',
  'effizienz-3':        'efficiency-module-3',
  'qualitaet-1':        'quality-module',
  'qualitaet-2':        'quality-module-2',
  'qualitaet-3':        'quality-module-3',
};
