#!/usr/bin/env node
/**
 * tools/extract-data.mjs
 *
 * Zentraler Pipeline-Punkt für den Datenabgleich mit Factorio 2.1.
 *
 * INPUT (im .gitignore):
 *   tools/factorio-data/data-raw-dump.json                       (factorio.exe --dump-data)
 *   tools/factorio-data/locale/{de,en}/{base,space-age,quality}.cfg
 *
 * AUFRUF:
 *   node tools/extract-data.mjs --write    → schreibt src/data/generated/*.json
 *   npm run data:sync                      → --write + tools/verify-samples.mjs
 *
 * OUTPUT:
 *   src/data/generated/{items,recipes,machines,modules,quality,belts,
 *                       technologies,energy_sources,planets,locale,_meta}.json
 *   src/data/gamedata.json  (Kompat-Shim, aus generated/ zusammengesetzt)
 *
 * Änderungs-Diffs liefert seit der Pipeline-Migration `git diff` auf
 * src/data/generated/ nach einem `npm run data:sync` — der frühere
 * Markdown-Report (diff-2.1.md) verglich gegen hardcodierte App-Konstanten,
 * die es nicht mehr gibt, und ist ersatzlos entfallen.
 *
 * Datenprinzip (CLAUDE.md): alle Spieldaten kommen aus dem Dump + Locale.
 * Kuratierte Werte (Solar-Faktor, App-Kategorien) bleiben in src/data/curated/.
 */

import fs   from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO      = path.resolve(__dirname, '..');
const DUMP_DIR  = path.join(__dirname, 'factorio-data');

const DUMP_JSON  = path.join(DUMP_DIR, 'data-raw-dump.json');
const GEN_DIR    = path.join(REPO, 'src', 'data', 'generated');

const WRITE_MODE = process.argv.includes('--write');

// ─── Locale ──────────────────────────────────────────────────────────────────

function parseCfg(filePath) {
  const result = {};
  if (!fs.existsSync(filePath)) return result;
  let section = 'root';
  for (const rawLine of fs.readFileSync(filePath, 'utf8').split('\n')) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#') || line.startsWith(';')) continue;
    if (line.startsWith('[')) {
      section = line.slice(1, line.indexOf(']'));
      if (!result[section]) result[section] = {};
    } else {
      const eq = line.indexOf('=');
      if (eq === -1) continue;
      const key = line.slice(0, eq).trim();
      const val = line.slice(eq + 1);
      if (!result[section]) result[section] = {};
      result[section][key] = val;
    }
  }
  return result;
}

function mergeCfg(...cfgs) {
  const out = {};
  for (const cfg of cfgs) {
    for (const [sec, entries] of Object.entries(cfg)) {
      if (!out[sec]) out[sec] = {};
      Object.assign(out[sec], entries);
    }
  }
  return out;
}

function loadLocale(lang) {
  return mergeCfg(
    parseCfg(path.join(DUMP_DIR, 'locale', lang, 'base.cfg')),
    parseCfg(path.join(DUMP_DIR, 'locale', lang, 'space-age.cfg')),
    parseCfg(path.join(DUMP_DIR, 'locale', lang, 'quality.cfg')),
  );
}

// __1__ / __2__ / … sind Level-Platzhalter (z. B. "Bergbau-Produktivität __1__").
// Für den Basisnamen entfernen wir sie inkl. umgebender Leerzeichen.
function stripLevelPlaceholder(s) {
  if (s == null) return s;
  return s.replace(/\s*__\d+__\s*/g, '').trim();
}

function locName(locale, sections, id) {
  for (const sec of sections) {
    if (locale[sec]?.[id] !== undefined) return stripLevelPlaceholder(locale[sec][id]);
  }
  return null;
}

const LOC_SECTIONS = {
  item:      ['item-name', 'fluid-name', 'entity-name', 'equipment-name'],
  fluid:     ['fluid-name', 'item-name'],
  recipe:    ['recipe-name', 'item-name', 'fluid-name', 'entity-name', 'equipment-name'],
  machine:   ['entity-name', 'item-name'],
  module:    ['item-name'],
  belt:      ['entity-name', 'item-name'],
  tech:      ['technology-name'],
  planet:    ['space-location-name', 'planet-name', 'entity-name'],
  quality:   ['quality-name'],
  energy:    ['entity-name', 'item-name'],
};

function namePair(dumpProto, sectionsKey, deLoc, enLoc, id) {
  return {
    de: locName(deLoc, LOC_SECTIONS[sectionsKey], id) ?? id,
    en: locName(enLoc, LOC_SECTIONS[sectionsKey], id) ?? id,
  };
}

// ─── Helpers für Dump-Werte ──────────────────────────────────────────────────

function parseEnergyKw(str) {
  if (str == null) return 0;
  const s = String(str);
  const m = s.match(/([\d.]+)\s*(k|K|m|M|g|G|t|T)?[Ww]/);
  if (!m) return 0;
  const val  = parseFloat(m[1]);
  const unit = (m[2] || '').toLowerCase();
  return val * ({ k: 1, m: 1000, g: 1e6, t: 1e9 }[unit] ?? 1);
}

function parseKjPerK(str) {
  const m = String(str ?? '').match(/([\d.]+)\s*(k|K|m|M)?J/);
  if (!m) return 0;
  const val = parseFloat(m[1]);
  const unit = (m[2] || '').toLowerCase();
  return val * ({ k: 1, m: 1000 }[unit] ?? 0.001); // → in kJ/K
}

// Energiemenge (fuel_value) → MJ. Der Dump schreibt "4MJ", "250kJ", "1.21GJ".
// MJ ist die Einheit, in der Factorio den Brennwert auch im Tooltip zeigt.
function parseEnergyMj(str) {
  const m = String(str ?? '').match(/([\d.]+)\s*(k|K|m|M|g|G|t|T)?J/);
  if (!m) return 0;
  const val  = parseFloat(m[1]);
  const unit = (m[2] || '').toLowerCase();
  return val * ({ k: 0.001, m: 1, g: 1000, t: 1e6 }[unit] ?? 1e-6);
}

// Verschmutzung hängt in 2.1 IMMER an der Energiequelle, nie an der Entität —
// für alle 20 Maschinen-Prototypen (elektrisch, burner, void) gegen den Dump
// geprüft. Bei Verbrennern ist damit derselbe Pfad gültig wie bei Elektro-
// Maschinen; ein zusätzlicher Entitäts-Fallback wäre toter Code.
function emissionsOf(proto) {
  return proto.energy_source?.emissions_per_minute ?? {};
}

// Energiequelle einer Maschine, auf die für die App relevanten Felder reduziert.
//
//   type          electric | burner | heat | fluid | void | …
//   fuel_categories / effectivity  nur bei burner — sie bestimmen, WELCHE Items
//                 als Brennstoff zulässig sind und wie viel des Brennwerts
//                 tatsächlich ankommt.
//
// Ohne dieses Feld liest die App `energy_usage` blind als Strombedarf und zählt
// Verbrenner (Steinofen, Stahlofen, Befeuerter Erzförderer, Biokammer) fälsch-
// licherweise in die Stromtabelle.
function energySourceOf(proto) {
  const es = proto.energy_source ?? {};
  const out = { type: es.type ?? 'electric' };
  if (es.type === 'burner') {
    out.fuel_categories = es.fuel_categories ?? [];
    // Prototyp-Default ist 1; ein fehlendes Feld heißt "voller Brennwert".
    out.effectivity     = es.effectivity ?? 1;
  }
  return out;
}

// Für Filter der Rezepte: Junk-IDs (recycling / barrel-Pärchen / parameter / unknown)
function isJunkRecipe(id) {
  if (id === 'recipe-unknown') return true;
  if (/^parameter-\d+$/.test(id)) return true;
  if (id.endsWith('-recycling')) return true;
  if (/^empty-.*-barrel$/.test(id)) return true;
  if (id !== 'barrel' && id.endsWith('-barrel')) return true;
  return false;
}

function isParameterId(id) {
  return /^parameter-\d+$/.test(id) || id === 'space-platform-starter-pack-parameter';
}

// ─── Ingredient/Result-Normalisierung ────────────────────────────────────────

function normIngredients(list) {
  return (Array.isArray(list) ? list : []).map(i => ({
    type:   i.type ?? 'item',
    item:   i.name ?? i[0],
    amount: i.amount ?? i[1] ?? 1,
  }));
}

/**
 * Wahrscheinlichkeit eines Ergebnisses, auf EIN Feld normalisiert.
 *
 * Factorio 2.1 schreibt sie auf zwei Arten, keine davon heißt `probability`:
 *
 *   independent_probability: 0.3
 *     Der Ausgang erscheint unabhängig von den anderen mit dieser Chance
 *     (Asteroiden-Brocken, der beim Zerkleinern übrig bleibt).
 *
 *   shared_probability: { min: 0, max: 0.007 }
 *     Alle Ausgänge des Rezepts teilen sich ein Los von 0..1 und bekommen
 *     darin ein Intervall. Die Chance ist die Intervallbreite max − min
 *     (Uran: 235 zieht 0..0.007 = 0.7 %, 238 den Rest = 99.3 %).
 *
 * `probability` bleibt als dritter Fall stehen: die Factorio-Dokumentation
 * kennt das Feld weiterhin, dieser Dump benutzt es nur nirgends.
 */
function normProbability(r) {
  if (r.independent_probability != null) return r.independent_probability;
  if (r.shared_probability != null) {
    const min = r.shared_probability.min ?? 0;
    const max = r.shared_probability.max ?? 1;
    return max - min;
  }
  if (r.probability != null) return r.probability;
  return 1;
}

function normResults(list) {
  return (Array.isArray(list) ? list : []).map(r => {
    const probability = normProbability(r);
    // Katalysator-Anteil: die Menge, die das Rezept nur durchreicht, weil sie
    // vorne wieder hineingeht (Kovarex gibt 41 U-235 aus und verlangt 40).
    // Sie ist KEIN Nettoertrag und darf nicht wie eine Wahrscheinlichkeit
    // behandelt werden.
    const katalysator = r.ignored_by_productivity ?? 0;
    return {
      type:   r.type ?? 'item',
      item:   r.name ?? r[0],
      amount: r.amount ?? r[1] ?? 1,
      ...(probability !== 1 ? { probability } : {}),
      ...(katalysator > 0 ? { catalyst_amount: katalysator } : {}),
      // Freisch-Anteil, mit dem das Ergebnis entsteht (Gleba). Verändert die
      // MENGE nicht — nur mitgeführt, damit die Information nicht verloren geht.
      ...(r.percent_spoiled != null ? { percent_spoiled: r.percent_spoiled } : {}),
    };
  });
}

// ─── Icon-Auflösung ──────────────────────────────────────────────────────────

// Vite-Public-Pfad-Konvention: /images/icons/<kind>/<basename>.png
// Icons werden durch scripts/extract-game-data.js kopiert; wir speichern nur den
// erwarteten Ziel-Pfad, tatsächliche Existenz kann optional geprüft werden.
function iconPath(kind, id) {
  return `/images/icons/${kind}/${id}.png`;
}

// ─── DATEN BAUEN ─────────────────────────────────────────────────────────────

const ITEM_TYPES = [
  'item', 'ammo', 'tool', 'armor', 'gun', 'capsule', 'rail-planner',
  'spidertron-remote', 'selection-tool', 'copy-paste-tool', 'deconstruction-item',
  'upgrade-item', 'blueprint', 'blueprint-book', 'repair-tool', 'asteroid-chunk',
  'space-platform-starter-pack', 'item-with-entity-data',
];

const MACHINE_PROTO_TYPES = ['assembling-machine', 'furnace', 'mining-drill', 'rocket-silo', 'offshore-pump'];

// Engine-Konvention, keine Spielbalance: Factorio rechnet intern in Ticks.
// Bereits an bekannten Werten verifiziert — Bänder (speed × 60 × 8 → 15/s beim
// gelben Band) und Generatoren (steam-engine 900 kW, steam-turbine 5820 kW).
const TICKS_PER_SECOND = 60;

// Brennstoff-Felder eines Item-/Fluid-Prototyps. Nur gesetzt, wenn der Prototyp
// überhaupt einen Brennwert hat — so bleibt `fuel_value_mj != null` das Kriterium
// "dieses Item ist ein Brennstoff", ohne dass die App eine eigene Liste führt.
// fuel_category-Default des Prototyps ist "chemical" (Factorio-Konvention).
function fuelFieldsOf(proto) {
  if (proto.fuel_value == null) return {};
  return {
    fuel_value_mj: parseEnergyMj(proto.fuel_value),
    fuel_category: proto.fuel_category ?? 'chemical',
  };
}

function buildItems(dump, deLoc, enLoc) {
  const out = {};
  for (const type of ITEM_TYPES) {
    for (const [id, proto] of Object.entries(dump[type] ?? {})) {
      if (isParameterId(id)) continue;
      out[id] = {
        id,
        kind:       'item',
        proto_type: type,
        name:       namePair(proto, 'item', deLoc, enLoc, id),
        subgroup:   proto.subgroup ?? 'other',
        stack_size: proto.stack_size ?? 1,
        ...fuelFieldsOf(proto),
        icon:       iconPath('items', id),
      };
    }
  }
  for (const [id, proto] of Object.entries(dump.fluid ?? {})) {
    if (isParameterId(id)) continue;
    out[id] = {
      id,
      kind:       'fluid',
      proto_type: 'fluid',
      name:       namePair(proto, 'fluid', deLoc, enLoc, id),
      subgroup:   proto.subgroup ?? 'fluid',
      default_temperature: proto.default_temperature ?? 15,
      max_temperature:     proto.max_temperature ?? null,
      heat_capacity_kj_per_k: parseKjPerK(proto.heat_capacity),
      ...fuelFieldsOf(proto),
      icon:       iconPath('fluids', id),
    };
  }
  return out;
}

function buildRecipes(dump, deLoc, enLoc, machinesById) {
  const out = {};
  // Rezept-Kategorie → Liste konkreter Maschinen-IDs (für made_in)
  const catToMachines = {};
  for (const [mid, m] of Object.entries(machinesById)) {
    for (const cat of m.crafting_categories ?? []) {
      (catToMachines[cat] ??= []).push(mid);
    }
  }
  // Tech → freigeschaltete Rezepte (für enabled_by)
  const unlockedBy = {};
  for (const [tid, tech] of Object.entries(dump.technology ?? {})) {
    for (const eff of tech.effects ?? []) {
      if (eff.type === 'unlock-recipe' && eff.recipe) {
        (unlockedBy[eff.recipe] ??= []).push(tid);
      }
    }
  }
  for (const [id, proto] of Object.entries(dump.recipe ?? {})) {
    if (isJunkRecipe(id)) continue;
    const results = normResults(proto.results);
    if (results.length === 0) continue; // Rezepte ohne Ergebnisse (defensiv)
    // Erste category: das Prototyp-Feld 'category' (singular) oder 'categories[0]'.
    const category = proto.category ?? proto.categories?.[0] ?? 'crafting';
    out[id] = {
      id,
      name:            namePair(proto, 'recipe', deLoc, enLoc, id),
      category,
      energy_required: proto.energy_required ?? 0.5,
      ingredients:     normIngredients(proto.ingredients),
      results,
      enabled_by:      unlockedBy[id] ?? [],
      made_in:         catToMachines[category] ?? [],
      allow_productivity: proto.allow_productivity ?? false,
      subgroup:        proto.subgroup ?? null,
    };
  }
  return out;
}

// Factorio-Konvention für allowed_effects:
//   fehlt        → ALLE Effekte erlaubt (Default des Prototyps)
//   leeres {}    → ausdrücklich KEINE Effekte
//   Array        → genau diese
// Der Dump lässt das Feld u. a. beim Elektrischen und beim Großen
// Erzförderer weg; ein naives `?? []` würde daraus "keine Module erlaubt"
// machen und genau die beiden Maschinen aussperren, die 3 bzw. 4 Modulslots
// haben. Die Liste aller Effektnamen wird aus dem Dump abgeleitet, nicht
// hardcodiert.
function sammleAlleEffekte(dump) {
  const alle = new Set();
  for (const type of MACHINE_PROTO_TYPES) {
    for (const proto of Object.values(dump[type] ?? {})) {
      if (Array.isArray(proto.allowed_effects)) {
        for (const e of proto.allowed_effects) alle.add(e);
      }
    }
  }
  return [...alle].sort();
}

function normAllowedEffects(wert, alleEffekte) {
  if (wert === undefined) return [...alleEffekte];
  if (Array.isArray(wert)) return wert;
  return [];   // {} → ausdrücklich keine
}

function buildMachines(dump, deLoc, enLoc) {
  const out = {};
  const alleEffekte = sammleAlleEffekte(dump);
  for (const type of MACHINE_PROTO_TYPES) {
    for (const [id, proto] of Object.entries(dump[type] ?? {})) {
      if (isParameterId(id)) continue;
      const emis = emissionsOf(proto);
      out[id] = {
        id,
        name:                namePair(proto, 'machine', deLoc, enLoc, id),
        proto_type:          type,
        crafting_speed:      proto.crafting_speed ?? proto.mining_speed ?? 1,
        energy_usage_kw:     parseEnergyKw(proto.energy_usage),
        drain_kw:            parseEnergyKw(proto.energy_source?.drain ?? '0kW'),
        // Ohne energy_source ist energy_usage_kw NICHT als Strombedarf lesbar:
        // bei type "burner" ist es Brennstoffleistung, bei "void" gar nichts.
        energy_source:       energySourceOf(proto),
        module_slots:        proto.module_slots ?? 0,
        emissions_per_minute: emis,
        crafting_categories: proto.crafting_categories ?? [],
        // Welche resource.category dieser Extraktor bedienen darf. Leer bei
        // Crafting-Maschinen; bei mining-drill z. B. ["basic-solid"] bzw.
        // ["basic-solid","hard-solid"] beim Großen Erzförderer.
        resource_categories: proto.resource_categories ?? [],
        allowed_effects:     normAllowedEffects(proto.allowed_effects, alleEffekte),
        // Offshore-Pumpe: pumping_speed ist Fluid je Tick (gleiche
        // Tick-Konvention wie bei Bändern und Generatoren, s. u.).
        ...(proto.pumping_speed != null
          ? { pumping_speed_per_sec: proto.pumping_speed * TICKS_PER_SECOND }
          : {}),
        icon:                iconPath('machines', id),
      };
    }
  }
  return out;
}

// ─── Abbau: resource-Prototypen und Offshore-Fluide ──────────────────────────
//
// resource-Prototypen liefern alles, was ein Erzförderer/Pumpjack braucht:
// minable.mining_time, die Ergebnis-Items und die resource-category, die
// bestimmt welcher Extraktor überhaupt zulässig ist.
function buildResources(dump, deLoc, enLoc) {
  const out = {};
  for (const [id, proto] of Object.entries(dump.resource ?? {})) {
    if (isParameterId(id)) continue;
    const m = proto.minable ?? {};
    if (m.mining_time == null) continue;   // nicht abbaubar → kein Rohstoff
    const results = m.results
      ? normResults(m.results)
      : (m.result ? [{ type: 'item', item: m.result, amount: m.count ?? 1 }] : []);
    if (!results.length) continue;
    out[id] = {
      id,
      name:          namePair(proto, 'machine', deLoc, enLoc, id), // entity-name
      category:      proto.category ?? 'basic-solid',
      mining_time:   m.mining_time,
      results,
      // Uranerz braucht Schwefelsäure je Abbauvorgang; die Produktionskette
      // der App kennt diesen Bedarf nicht, deshalb hier explizit mitführen.
      required_fluid: m.required_fluid
        ? { item: m.required_fluid, amount: m.fluid_amount ?? 0 }
        : null,
      icon:          iconPath('items', results[0].item),
    };
  }
  return out;
}

// Die Offshore-Pumpe deklariert ihr Fluid nicht selbst — es kommt aus dem
// Tile, auf dem sie steht (tile.fluid). Wir drehen die Zuordnung um: je Fluid
// die Tiles, auf denen es gefördert werden kann.
function buildOffshoreFluids(dump, deLoc, enLoc) {
  const out = {};
  for (const [tileId, tile] of Object.entries(dump.tile ?? {})) {
    const fluid = tile.fluid;
    if (!fluid) continue;
    if (!out[fluid]) {
      out[fluid] = {
        id:    fluid,
        name:  namePair(null, 'fluid', deLoc, enLoc, fluid),
        tiles: [],
        icon:  iconPath('fluids', fluid),
      };
    }
    out[fluid].tiles.push(tileId);
  }
  for (const entry of Object.values(out)) entry.tiles.sort();
  return out;
}

function buildModules(dump, deLoc, enLoc) {
  const out = {};
  for (const [id, proto] of Object.entries(dump.module ?? {})) {
    if (isParameterId(id)) continue;
    out[id] = {
      id,
      name:       namePair(proto, 'module', deLoc, enLoc, id),
      tier:       proto.tier ?? 1,
      category:   proto.category ?? 'speed',
      effect:     proto.effect ?? {},
      limitations: proto.limitation ?? [],
      icon:       iconPath('modules', id),
    };
  }
  return out;
}

function buildQuality(dump, deLoc, enLoc) {
  const out = {};
  for (const [id, proto] of Object.entries(dump.quality ?? {})) {
    if (id === 'quality-unknown') continue;
    out[id] = {
      id,
      name:              namePair(proto, 'quality', deLoc, enLoc, id),
      level:             proto.level ?? 0,
      next:              proto.next ?? null,
      next_probability:  proto.next_probability ?? null,
      color:             proto.color ?? null,
    };
  }
  return out;
}

function buildBelts(dump, deLoc, enLoc) {
  const out = {};
  for (const [id, proto] of Object.entries(dump['transport-belt'] ?? {})) {
    if (isParameterId(id)) continue;
    // Factorio-Konvention: speed = tiles/tick pro Lane. Items/s pro Lane = speed × 60 × 8.
    const items_per_second_per_lane = (proto.speed ?? 0) * 60 * 8;
    out[id] = {
      id,
      name:                    namePair(proto, 'belt', deLoc, enLoc, id),
      speed_tiles_per_tick:    proto.speed ?? 0,
      items_per_second_per_lane,
    };
  }
  return out;
}

function buildTechnologies(dump, deLoc, enLoc) {
  const out = {};
  for (const [id, proto] of Object.entries(dump.technology ?? {})) {
    if (isParameterId(id)) continue;
    const unit = proto.unit ?? null;
    const cost = unit ? {
      count:         unit.count ?? null,
      count_formula: unit.count_formula ?? null,
      time:          unit.time ?? 30,
      ingredients:   normIngredients(unit.ingredients),
    } : null;
    const effects = (proto.effects ?? []).map(e => ({ ...e }));
    const unlocks_recipes = effects
      .filter(e => e.type === 'unlock-recipe' && e.recipe)
      .map(e => e.recipe);
    out[id] = {
      id,
      name:             namePair(proto, 'tech', deLoc, enLoc, id),
      prerequisites:    proto.prerequisites ?? [],
      unlocks_recipes,
      cost,
      effects,
      max_level:        proto.max_level === 'infinite' ? null : (proto.max_level ?? 1),
      is_infinite:      proto.max_level === 'infinite' || !!unit?.count_formula,
      icon:             iconPath('technologies', id),
    };
  }
  return out;
}

function buildPlanets(dump, deLoc, enLoc) {
  const out = {};
  for (const [id, proto] of Object.entries(dump.planet ?? {})) {
    if (isParameterId(id)) continue;
    out[id] = {
      id,
      name: namePair(proto, 'planet', deLoc, enLoc, id),
      icon: iconPath('planets', id),
    };
  }
  return out;
}

// Steam-Generator-Leistung analytisch aus Prototyp:
//   Power_kW = 60 (ticks/s) × fluid_usage_per_tick × ΔT × steam.heat_capacity_kJ_per_K × effectivity
// Für steam-engine (0.5 × 60 × (165-15) × 0.2 × 1 = 900 kW) und
// steam-turbine (1 × 60 × (500-15) × 0.2 × 1 = 5820 kW) verifiziert.
function computeGeneratorKw(proto, dump) {
  const fluidBoxes = proto.fluid_box ? [proto.fluid_box] : (proto.fluid_boxes ?? []);
  const filterName = fluidBoxes[0]?.filter ?? proto.burns_fluid ?? 'steam';
  const fluid = dump.fluid?.[filterName];
  if (!fluid) return null;
  const heatCap = parseKjPerK(fluid.heat_capacity);
  const defT    = fluid.default_temperature ?? 15;
  const maxT    = proto.maximum_temperature ?? fluid.max_temperature ?? defT;
  const usage   = proto.fluid_usage_per_tick ?? 0;
  const eff     = proto.effectivity ?? 1;
  return Math.round(60 * usage * (maxT - defT) * heatCap * eff);
}

function buildEnergySources(dump, deLoc, enLoc) {
  const out = {};
  for (const [id, proto] of Object.entries(dump['solar-panel'] ?? {})) {
    if (isParameterId(id)) continue;
    out[id] = {
      id,
      name:              namePair(proto, 'energy', deLoc, enLoc, id),
      type:              'solar',
      max_power_kw:      parseEnergyKw(proto.production ?? '0kW'),
      icon:              iconPath('items', id),
    };
  }
  for (const [id, proto] of Object.entries(dump.generator ?? {})) {
    if (isParameterId(id)) continue;
    out[id] = {
      id,
      name:              namePair(proto, 'energy', deLoc, enLoc, id),
      type:              'generator',
      max_power_kw:      computeGeneratorKw(proto, dump),
      fluid_usage_per_tick: proto.fluid_usage_per_tick ?? 0,
      maximum_temperature:  proto.maximum_temperature ?? null,
      icon:              iconPath('items', id),
    };
  }
  return out;
}

function buildLocaleFlat(deLoc, enLoc) {
  // Speichert alle relevanten Sections roh je Sprache, damit App/Adapter
  // gezielt fallback-Lookups fahren können (z. B. Level-Basisnamen).
  const keep = ['item-name','fluid-name','entity-name','equipment-name','recipe-name','technology-name','space-location-name','planet-name','quality-name'];
  const pick = (loc) => Object.fromEntries(keep.map(k => [k, loc[k] ?? {}]));
  return { de: pick(deLoc), en: pick(enLoc) };
}

function buildMeta(dump) {
  // Der Dump hat kein Version-Feld — wir tragen sie explizit ein, weil der
  // Aufruf-Kontext (die Skript-Anweisung des User) sie kennt.
  return {
    generatedFrom: 'Factorio 2.1.12 (build 87038) — data-raw-dump.json',
    regenerate:    'npm run data:sync',
    editByHand:    'NEIN — händische Änderungen werden bei nächstem data:sync überschrieben',
    generatedAt:   new Date().toISOString(),
    stats: {
      items:         Object.keys(dump.item ?? {}).length,
      fluids:        Object.keys(dump.fluid ?? {}).length,
      recipes:       Object.keys(dump.recipe ?? {}).length,
      technologies:  Object.keys(dump.technology ?? {}).length,
      modules:       Object.keys(dump.module ?? {}).length,
      quality:       Object.keys(dump.quality ?? {}).length,
      belts:         Object.keys(dump['transport-belt'] ?? {}).length,
      resources:     Object.keys(dump.resource ?? {}).length,
    },
  };
}

function buildAll(dump, deLoc, enLoc) {
  const machines = buildMachines(dump, deLoc, enLoc);
  return {
    _meta:          buildMeta(dump),
    items:          buildItems(dump, deLoc, enLoc),
    recipes:        buildRecipes(dump, deLoc, enLoc, machines),
    machines,
    modules:        buildModules(dump, deLoc, enLoc),
    quality:        buildQuality(dump, deLoc, enLoc),
    belts:          buildBelts(dump, deLoc, enLoc),
    technologies:   buildTechnologies(dump, deLoc, enLoc),
    planets:        buildPlanets(dump, deLoc, enLoc),
    energy_sources: buildEnergySources(dump, deLoc, enLoc),
    resources:       buildResources(dump, deLoc, enLoc),
    offshore_fluids: buildOffshoreFluids(dump, deLoc, enLoc),
    locale:         buildLocaleFlat(deLoc, enLoc),
  };
}

// ─── Schreiben nach src/data/generated/ ──────────────────────────────────────

function ensureDir(d) { if (!fs.existsSync(d)) fs.mkdirSync(d, { recursive: true }); }

function writeSection(fileName, meta, payload) {
  const outPath = path.join(GEN_DIR, fileName);
  const wrapped = { _meta: meta, ...payload };
  // Stable, kompakte Ausgabe: 2-Space-Indent, keys sortiert (für Diff-Freundlichkeit).
  const json = JSON.stringify(wrapped, sortReplacer, 2) + '\n';
  fs.writeFileSync(outPath, json, 'utf8');
  return { file: fileName, bytes: Buffer.byteLength(json, 'utf8') };
}

function sortReplacer(_key, value) {
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    return Object.fromEntries(Object.entries(value).sort(([a],[b]) => a.localeCompare(b)));
  }
  return value;
}

function writeAll(data) {
  ensureDir(GEN_DIR);
  const { _meta, locale, ...sections } = data;
  const written = [];
  for (const [key, payload] of Object.entries(sections)) {
    written.push(writeSection(`${key}.json`, _meta, { [key]: payload }));
  }
  written.push(writeSection('locale.json', _meta, { locale }));
  written.push(writeSection('_meta.json',  _meta, {}));

  // ── Compat-Shim src/data/gamedata.json ───────────────────────────────────
  // Icon.jsx ist laut CLAUDE.md unantastbar und importiert diese Datei
  // direkt. Sie darf daher nicht gelöscht werden, wird aber jetzt aus der
  // generierten Datenbank aufgebaut — nicht mehr aus dem alten Lua-Parser.
  const compat = {
    _meta: {
      ..._meta,
      compatShim: 'gamedata.json wird aus src/data/generated/* zusammengesetzt (Kompat für Icon.jsx). Nicht von Hand editieren.',
    },
    items:        data.items,
    recipes:      data.recipes,
    machines:     data.machines,
    technologies: data.technologies,
    qualities:    Object.fromEntries(Object.entries(data.quality).map(([id, q]) => [id, {
      level: q.level, color: q.color, next: q.next, multiplier: 1, // multiplier ist deprecated App-Kompat
    }])),
    modules:      data.modules,
    belts:        Object.fromEntries(Object.entries(data.belts).map(([id, b]) => [id, {
      id, name: b.name, speed_items_per_sec: b.items_per_second_per_lane,
    }])),
  };
  const compatPath = path.join(REPO, 'src', 'data', 'gamedata.json');
  const compatJson = JSON.stringify(compat, sortReplacer, 2) + '\n';
  fs.writeFileSync(compatPath, compatJson, 'utf8');
  written.push({ file: 'gamedata.json (compat)', bytes: Buffer.byteLength(compatJson, 'utf8') });

  return written;
}

// ─── Main ────────────────────────────────────────────────────────────────────

function main() {
  if (!WRITE_MODE) {
    console.error('Nur --write wird unterstützt: das Skript erzeugt src/data/generated/*.json.');
    console.error('Üblicher Aufruf:  npm run data:sync   (schreibt + verifiziert)');
    process.exit(1);
  }
  if (!fs.existsSync(DUMP_JSON)) {
    console.error(`Missing: ${DUMP_JSON}`);
    console.error('Run first:  "C:/Program Files (x86)/Steam/steamapps/common/Factorio/bin/x64/factorio.exe" --dump-data');
    process.exit(1);
  }
  const dump = JSON.parse(fs.readFileSync(DUMP_JSON, 'utf8'));
  const deLoc = loadLocale('de');
  const enLoc = loadLocale('en');

  console.log('Baue generierte Datenbank …');
  const data = buildAll(dump, deLoc, enLoc);
  const written = writeAll(data);
  let total = 0;
  for (const w of written) { console.log(`  wrote ${w.file.padEnd(22)} ${w.bytes.toLocaleString().padStart(12)} bytes`); total += w.bytes; }
  console.log(`  → ${written.length} Dateien, ${total.toLocaleString()} bytes gesamt`);
}

main();
