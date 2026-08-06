/**
 * Factorio Maschinen — abgeleitet aus src/data/generated/machines.json
 * (Prototyp-Werte) und src/data/generated/energy_sources.json.
 *
 * KEINE hartkodierten Spielwerte hier. Änderung erfolgt via
 *   npm run data:sync    (regeneriert generated/*.json aus dem Dump)
 * Ergänzungen die im Dump nicht existieren liegen in src/data/curated/.
 */

import { MASCHINEN } from './recipes.js';
import machinesGen from './generated/machines.json' with { type: 'json' };
import energyGen   from './generated/energy_sources.json' with { type: 'json' };
import { SOLAR_TAG_NACHT_FAKTOR } from './curated/energy_sources.js';
import { kuratierteMaschine }     from './curated/machines.js';

// ── Abstract App-Maschinentyp → konkrete Factorio-ID (Standard-Repräsentant) ─
// Wenn ein User in der App keine Override auswählt, wird dieser Vertreter
// benutzt. Alle Werte unten werden aus dessen Prototyp abgeleitet.
export const ABSTRACT_STANDARD_ID = {
  [MASCHINEN.ASSEMBLER]:     'assembling-machine-2',
  [MASCHINEN.SCHMELZOFEN]:   'electric-furnace',
  [MASCHINEN.CHEMIEANLAGE]:  'chemical-plant',
  [MASCHINEN.OELRAFFINERIE]: 'oil-refinery',
  [MASCHINEN.ZENTRIFUGE]:    'centrifuge',
  [MASCHINEN.BERGBAU]:       'electric-mining-drill',
  [MASCHINEN.HOCHOFEN]:      'foundry',
  [MASCHINEN.EM_ANLAGE]:     'electromagnetic-plant',
  [MASCHINEN.BIOKAMMER]:     'biochamber',
  [MASCHINEN.BEISSERNEST]:   'captive-biter-spawner',
  [MASCHINEN.KRYOGENANLAGE]: 'cryogenic-plant',
  [MASCHINEN.RECYCLER]:      'recycler',
  [MASCHINEN.RAUMPLATTFORM]: 'space-platform-hub',
  [MASCHINEN.CRUSHER]:       'crusher',
};

function getMachine(id) {
  return machinesGen.machines[id] ?? kuratierteMaschine(id);
}

// ── Stromverbrauch pro abstract-Type in kW ───────────────────────────────────
export const MASCHINEN_STROMVERBRAUCH = Object.fromEntries(
  Object.entries(ABSTRACT_STANDARD_ID).map(([abs, id]) => [abs, getMachine(id)?.energy_usage_kw ?? 0]),
);

// ── Anzeigename pro abstract-Type (aus Locale) ───────────────────────────────
export const MASCHINEN_DETAIL_NAME = Object.fromEntries(
  Object.entries(ABSTRACT_STANDARD_ID).map(([abs, id]) => {
    const m = getMachine(id);
    return [abs, m?.name ?? { de: id, en: id }];
  }),
);

// ── Verschmutzung pro abstract-Type in pollution/min ─────────────────────────
export const MASCHINEN_VERSCHMUTZUNG = Object.fromEntries(
  Object.entries(ABSTRACT_STANDARD_ID).map(([abs, id]) => [abs, getMachine(id)?.emissions_per_minute?.pollution ?? 0]),
);

// ── Verschmutzung pro konkreter Factorio-ID (für User-Override) ──────────────
export const MACHINE_ID_VERSCHMUTZUNG = Object.fromEntries(
  Object.entries(machinesGen.machines).map(([id, m]) => [id, m.emissions_per_minute?.pollution ?? 0]),
);

// ── Energiequellen (Empfehlungen) ────────────────────────────────────────────
// Solar-Panel: max_power_kw × Tag/Nacht-Mittelungsfaktor (kuratiert, s. curated/).
// Steam-Engine: analytisch aus fluid_usage × Δtemp × heat_capacity (Pipeline).
const solar = energyGen.energy_sources['solar-panel'];
const steam = energyGen.energy_sources['steam-engine'];
export const ENERGIEQUELLEN = {
  solarPanel:    { leistungKW: solar.max_power_kw * SOLAR_TAG_NACHT_FAKTOR, de: solar.name.de, en: solar.name.en },
  dampfmaschine: { leistungKW: steam.max_power_kw,                          de: steam.name.de, en: steam.name.en },
};
