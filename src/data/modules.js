/**
 * Factorio Module — abgeleitet aus src/data/generated/modules.json.
 *
 * KEINE hartkodierten Effekt-Werte hier. Modul-Struktur (App-IDs) und
 * Icon-Pfade bleiben kuratiert (siehe MODUL_ID_MAP / MODUL_ICON_PATH),
 * weil die App-interne ID-Konvention ('geschwindigkeit-1') nicht 1:1 der
 * Factorio-ID ('speed-module') entspricht.
 */

import modulesGen  from './generated/modules.json' with { type: 'json' };
import machinesGen from './generated/machines.json' with { type: 'json' };
import { ABSTRACT_STANDARD_ID } from './machines.js';
import { kuratierteMaschine }  from './curated/machines.js';

// ── App-interne ID → Factorio-Rezept-/Modul-ID (App-Namenskonvention) ────────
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

// Reihenfolge für die UI-Anzeige (bleibt fixiert, App-Konvention).
const APP_ID_REIHENFOLGE = [
  'geschwindigkeit-1','geschwindigkeit-2','geschwindigkeit-3',
  'produktivitaet-1','produktivitaet-2','produktivitaet-3',
  'effizienz-1','effizienz-2','effizienz-3',
  'qualitaet-1','qualitaet-2','qualitaet-3',
];

function buildModuleTypen() {
  const empty = { id: 'keins', name: 'Kein Modul', nameEn: 'No Module',
                  speedBonus: 0, produktivitaet: 0, qualityBonus: 0, energyBonus: 0,
                  pollutionBonus: 0 };
  const rows = [empty];
  for (const appId of APP_ID_REIHENFOLGE) {
    const factorioId = MODUL_RECIPE_ID[appId];
    const proto      = modulesGen.modules[factorioId];
    if (!proto) continue;
    const e = proto.effect ?? {};
    rows.push({
      id:             appId,
      name:           proto.name.de,
      nameEn:         proto.name.en,
      speedBonus:     e.speed        ?? 0,
      produktivitaet: e.productivity ?? 0,
      qualityBonus:   e.quality      ?? 0,
      energyBonus:    e.consumption  ?? 0,
      pollutionBonus: e.pollution    ?? 0,
    });
  }
  return rows;
}

export const MODULE_TYPEN = buildModuleTypen();
export const MODULE_MAP   = Object.fromEntries(MODULE_TYPEN.map(m => [m.id, m]));

// ── Icon-Pfade: App-Konvention, bleibt kuratiert ─────────────────────────────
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

// ── Modul-Slots pro abstract-Maschine (aus Prototyp abgeleitet) ──────────────
export const MODUL_SLOTS = Object.fromEntries(
  Object.entries(ABSTRACT_STANDARD_ID).map(([abs, id]) => {
    const m = machinesGen.machines[id] ?? kuratierteMaschine(id);
    return [abs, m?.module_slots ?? 0];
  }),
);
