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
 * MODES:
 *   node tools/extract-data.mjs            → DIFF-only (nur Report, ohne Schreiben)
 *   node tools/extract-data.mjs --write    → GENERATE  (schreibt src/data/generated/*.json)
 *                                            und DIFF (Report am Ende).
 *
 * OUTPUT im Write-Modus:
 *   src/data/generated/{items,recipes,machines,modules,quality,belts,
 *                       technologies,energy_sources,planets,locale,_meta}.json
 *   tools/factorio-data/diff-2.1.md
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
const OUT_MD     = path.join(DUMP_DIR, 'diff-2.1.md');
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

function emissionsOf(proto) {
  return proto.energy_source?.emissions_per_minute ?? {};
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

function normResults(list) {
  return (Array.isArray(list) ? list : []).map(r => ({
    type:   r.type ?? 'item',
    item:   r.name ?? r[0],
    amount: r.amount ?? r[1] ?? 1,
    ...(r.probability != null && r.probability !== 1 ? { probability: r.probability } : {}),
  }));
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

const MACHINE_PROTO_TYPES = ['assembling-machine', 'furnace', 'mining-drill', 'rocket-silo'];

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

function buildMachines(dump, deLoc, enLoc) {
  const out = {};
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
        module_slots:        proto.module_slots ?? 0,
        emissions_per_minute: emis,
        crafting_categories: proto.crafting_categories ?? [],
        allowed_effects:     proto.allowed_effects ?? [],
        icon:                iconPath('machines', id),
      };
    }
  }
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

// ─── Diff-Modus: App-seitiges Parsen und Vergleichen (unverändert) ───────────
//
// Der Diff-Modus vergleicht den frischen Dump mit den kommittierten Werten
// (gamedata.json + hardcodierte Konstanten in machines.js / modules.js / …).
// Nach Schritt 3 der Session-2-Migration werden App-Werte aus generated/
// gezogen — der Diff läuft dann trivial auf 0, was der gewünschte Zustand ist.

function readSrc(rel) {
  return fs.readFileSync(path.join(REPO, rel), 'utf8');
}

function parseMaschinenNumMap(text, name) {
  const start = text.indexOf(`export const ${name}`);
  if (start === -1) return {};
  const open = text.indexOf('{', start);
  const close = text.indexOf('};', open);
  if (open === -1 || close === -1) return {};
  const body = text.slice(open + 1, close);
  const map = {};
  const re = /\[MASCHINEN\.(\w+)\]\s*:\s*(-?[\d.]+)/g;
  let m;
  while ((m = re.exec(body)) !== null) map[m[1]] = parseFloat(m[2]);
  return map;
}

function parseStringNumMap(text, name) {
  const start = text.indexOf(`export const ${name}`);
  if (start === -1) return {};
  const open = text.indexOf('{', start);
  const close = text.indexOf('};', open);
  if (open === -1 || close === -1) return {};
  const body = text.slice(open + 1, close);
  const map = {};
  const re = /['"]([\w-]+)['"]\s*:\s*(-?[\d.]+)/g;
  let m;
  while ((m = re.exec(body)) !== null) map[m[1]] = parseFloat(m[2]);
  return map;
}

function parseLocalMaschinenNumMap(text, name) {
  const start = text.indexOf(`const ${name}`);
  if (start === -1) return {};
  const open = text.indexOf('{', start);
  const close = text.indexOf('};', open);
  if (open === -1 || close === -1) return {};
  const body = text.slice(open + 1, close);
  const map = {};
  const re = /\[MASCHINEN\.(\w+)\]\s*:\s*(-?[\d.]+)/g;
  let m;
  while ((m = re.exec(body)) !== null) map[m[1]] = parseFloat(m[2]);
  return map;
}

function parseModuleTypen(text) {
  const start = text.indexOf('MODULE_TYPEN');
  const open  = text.indexOf('[', start);
  const close = text.indexOf('];', open);
  if (start === -1 || open === -1 || close === -1) return [];
  const body = text.slice(open + 1, close);
  const modules = [];
  for (const line of body.split('\n')) {
    if (!line.trim().startsWith('{')) continue;
    const idM = line.match(/id:\s*'([^']+)'/);
    if (!idM) continue;
    const num = key => {
      const m = line.match(new RegExp(`${key}\\s*:\\s*(-?[\\d.]+)`));
      return m ? parseFloat(m[1]) : 0;
    };
    modules.push({
      id: idM[1],
      speedBonus:     num('speedBonus'),
      produktivitaet: num('produktivitaet'),
      qualityBonus:   num('qualityBonus'),
      energyBonus:    num('energyBonus'),
    });
  }
  return modules;
}

function parseQualitaeten(text) {
  const start = text.indexOf('QUALITAETEN');
  const open  = text.indexOf('[', start);
  const close = text.indexOf('];', open);
  if (start === -1 || open === -1 || close === -1) return [];
  const body = text.slice(open + 1, close);
  const items = [];
  const blockRe = /\{([^{}]*)\}/g;
  let m;
  while ((m = blockRe.exec(body)) !== null) {
    const blk = m[1];
    const idM = blk.match(/id:\s*'([^']+)'/);
    if (!idM) continue;
    const num = key => {
      const mm = blk.match(new RegExp(`${key}\\s*:\\s*(-?[\\d.]+)`));
      return mm ? parseFloat(mm[1]) : null;
    };
    items.push({
      id:                idM[1],
      maschinenMulti:    num('maschinenMulti'),
      qualityModulMulti: num('qualityModulMulti'),
      tierIndex:         num('tierIndex'),
    });
  }
  return items;
}

function parseFoerderbaender(text) {
  const start = text.indexOf('FOERDERBAENDER');
  const open  = text.indexOf('[', start);
  const close = text.indexOf('];', open);
  if (start === -1 || open === -1 || close === -1) return [];
  const body = text.slice(open + 1, close);
  const items = [];
  const blockRe = /\{([^{}]*)\}/g;
  let m;
  while ((m = blockRe.exec(body)) !== null) {
    const blk = m[1];
    const idM = blk.match(/id:\s*'([^']+)'/);
    if (!idM || idM[1] === 'keins') continue;
    const durchM = blk.match(/durchsatz\s*:\s*(\d+)/);
    items.push({ id: idM[1], durchsatz: durchM ? parseInt(durchM[1]) : null });
  }
  return items;
}

const ABSTRACT_TO_ID = {
  BERGBAU:      'electric-mining-drill',
  SCHMELZOFEN:  'electric-furnace',
  ASSEMBLER:    'assembling-machine-2',
  CHEMIEANLAGE: 'chemical-plant',
  OELRAFFINERIE:'oil-refinery',
  ZENTRIFUGE:   'centrifuge',
  HOCHOFEN:     'foundry',
  EM_ANLAGE:    'electromagnetic-plant',
  BIOKAMMER:    'biochamber',
  KRYOGENANLAGE:'cryogenic-plant',
  RECYCLER:     'recycler',
  RAUMPLATTFORM:'space-platform-hub',
  CRUSHER:      'crusher',
};

function findMachine(dump, id) {
  for (const t of MACHINE_PROTO_TYPES) if (dump[t]?.[id]) return { type: t, proto: dump[t][id] };
  return null;
}

function num(v, digits = 3) {
  if (v == null || Number.isNaN(v)) return '–';
  if (Number.isInteger(v))          return String(v);
  return Number(v.toFixed(digits)).toString();
}

function eq(a, b, tol = 1e-6) {
  if (a == null && b == null) return true;
  if (a == null || b == null) return false;
  return Math.abs(a - b) < tol;
}

function diffMachines(dump, localeDE, localeEN, app) {
  const rows = [];
  for (const [abs, id] of Object.entries(ABSTRACT_TO_ID)) {
    const hit = findMachine(dump, id);
    if (!hit) { rows.push([abs, id, '—', '(nicht im Dump)', '']); continue; }
    const p = hit.proto;
    const dSpeed   = p.crafting_speed ?? p.mining_speed ?? null;
    const dEnergy  = parseEnergyKw(p.energy_usage);
    const dSlots   = p.module_slots ?? 0;
    const emis     = emissionsOf(p);
    const dPoll    = emis.pollution;
    const dSpores  = emis.spores;
    const diffs = [];
    if (!eq(app.speed[abs], dSpeed))            diffs.push(`speed ${num(app.speed[abs])}→${num(dSpeed)}`);
    if (!eq(app.strom[abs], dEnergy))           diffs.push(`kW ${num(app.strom[abs])}→${num(dEnergy)}`);
    if (!eq(app.slots[abs], dSlots))            diffs.push(`slots ${num(app.slots[abs])}→${num(dSlots)}`);
    if (dPoll != null && !eq(app.pollution[abs], dPoll))          diffs.push(`pollution ${num(app.pollution[abs])}→${num(dPoll)}`);
    if (dPoll != null && !eq(app.pollutionById[id], dPoll))      diffs.push(`pollution(byId) ${num(app.pollutionById[id])}→${num(dPoll)}`);
    if (dSpores != null)                                          diffs.push(`spores ${num(dSpores)} (app: keins)`);
    if (diffs.length === 0) continue;
    rows.push([abs, id, locName(localeDE, ['entity-name','item-name'], id) ?? id, locName(localeEN, ['entity-name','item-name'], id) ?? id, diffs.join('; ')]);
  }
  return rows;
}

function diffModules(dump, localeDE, localeEN, appModules) {
  const rows = [];
  const APP_ID_TO_DUMP = {
    'geschwindigkeit-1': 'speed-module', 'geschwindigkeit-2': 'speed-module-2', 'geschwindigkeit-3': 'speed-module-3',
    'produktivitaet-1':  'productivity-module', 'produktivitaet-2':  'productivity-module-2', 'produktivitaet-3':  'productivity-module-3',
    'effizienz-1':       'efficiency-module', 'effizienz-2':       'efficiency-module-2', 'effizienz-3':       'efficiency-module-3',
    'qualitaet-1':       'quality-module', 'qualitaet-2':       'quality-module-2', 'qualitaet-3':       'quality-module-3',
  };
  for (const app of appModules) {
    const dumpId = APP_ID_TO_DUMP[app.id];
    if (!dumpId) continue;
    const proto = dump.module?.[dumpId];
    if (!proto) { rows.push([app.id, dumpId, '(nicht im Dump)', '', '']); continue; }
    const e = proto.effect ?? {};
    const diffs = [];
    if (!eq(app.speedBonus,     e.speed        ?? 0)) diffs.push(`speed ${num(app.speedBonus)}→${num(e.speed ?? 0)}`);
    if (!eq(app.energyBonus,    e.consumption  ?? 0)) diffs.push(`consumption ${num(app.energyBonus)}→${num(e.consumption ?? 0)}`);
    if (!eq(app.produktivitaet, e.productivity ?? 0)) diffs.push(`productivity ${num(app.produktivitaet)}→${num(e.productivity ?? 0)}`);
    if (!eq(app.qualityBonus,   e.quality      ?? 0)) diffs.push(`quality ${num(app.qualityBonus)}→${num(e.quality ?? 0)}`);
    if ((e.pollution ?? 0) !== 0)                    diffs.push(`pollution 0→${num(e.pollution)}`);
    if (!diffs.length) continue;
    rows.push([app.id, dumpId, locName(localeDE, ['item-name'], dumpId) ?? dumpId, locName(localeEN, ['item-name'], dumpId) ?? dumpId, diffs.join('; ')]);
  }
  return rows;
}

function diffQuality(dump, appQual) {
  const rows = [];
  for (const q of appQual) {
    const proto = dump.quality?.[q.id];
    if (!proto) { rows.push([q.id, '(nicht im Dump)', '', '', '']); continue; }
    const diffs = [];
    if (proto.level != null && q.tierIndex != null && !eq(q.tierIndex, proto.level))
      diffs.push(`level/tierIndex ${num(q.tierIndex)}→${num(proto.level)}`);
    rows.push([q.id, proto.level, q.tierIndex, q.maschinenMulti, diffs.join('; ') || 'ok']);
  }
  return rows;
}

function diffBelts(dump, localeDE, localeEN, appBelts) {
  const APP_ID_TO_DUMP = { gelb: 'transport-belt', rot: 'fast-transport-belt', blau: 'express-transport-belt', turbo: 'turbo-transport-belt' };
  const rows = [];
  for (const b of appBelts) {
    const dumpId = APP_ID_TO_DUMP[b.id];
    if (!dumpId) continue;
    const proto = dump['transport-belt']?.[dumpId];
    if (!proto) { rows.push([b.id, dumpId, '(nicht im Dump)', '', '', '', '']); continue; }
    const itemsPerLane = proto.speed * 60 * 8;
    const diffStr = eq(b.durchsatz, itemsPerLane) ? 'ok' : `items/s ${num(b.durchsatz)}→${num(itemsPerLane)}`;
    rows.push([b.id, dumpId, locName(localeDE, ['entity-name','item-name'], dumpId) ?? dumpId, locName(localeEN, ['entity-name','item-name'], dumpId) ?? dumpId, b.durchsatz, itemsPerLane, diffStr]);
  }
  return rows;
}

function diffRecipes(dump, gamedata) {
  const rows = [];
  const dumpRecipes = dump.recipe ?? {};
  const appRecipes  = gamedata.recipes ?? {};
  const missingInDump = [];
  const missingInApp  = [];
  for (const [id, appRec] of Object.entries(appRecipes)) {
    const dRec = dumpRecipes[id];
    if (!dRec) { missingInDump.push(id); continue; }
    const dEnergy = dRec.energy_required ?? 0.5;
    const dIngredients = normIngredients(dRec.ingredients);
    const dResults     = normResults(dRec.results);
    const diffs = [];
    if (!eq(appRec.energy_required ?? 0.5, dEnergy))
      diffs.push(`energy ${num(appRec.energy_required)}→${num(dEnergy)}`);
    const appIng = (appRec.ingredients ?? []).map(i => `${i.item}=${i.amount}`).sort().join(',');
    const dIng   = dIngredients.map(i => `${i.item}=${i.amount}`).sort().join(',');
    if (appIng !== dIng) diffs.push(`ingredients "${appIng}"→"${dIng}"`);
    const appRes = (appRec.results ?? []).map(r => `${r.item}=${r.amount}`).sort().join(',');
    const dRes   = dResults.map(r => `${r.item}=${r.amount}`).sort().join(',');
    if (appRes !== dRes) diffs.push(`results "${appRes}"→"${dRes}"`);
    if (diffs.length) rows.push([id, diffs.join(' | ')]);
  }
  for (const id of Object.keys(dumpRecipes)) if (!appRecipes[id]) missingInApp.push(id);
  return { rows, missingInDump, missingInApp };
}

function diffTechnologies(dump, gamedata) {
  const rows = [];
  const dumpTechs = dump.technology ?? {};
  const appTechs  = gamedata.technologies ?? {};
  for (const [id, appTech] of Object.entries(appTechs)) {
    const dTech = dumpTechs[id];
    if (!dTech) { rows.push([id, '(nicht im Dump)']); continue; }
    const diffs = [];
    const dUnit = dTech.unit ?? {};
    const aUnit = appTech.cost ?? {};
    if (!eq(aUnit.count, dUnit.count))                    diffs.push(`count ${num(aUnit.count)}→${num(dUnit.count)}`);
    if (!eq(aUnit.time, dUnit.time))                      diffs.push(`time ${num(aUnit.time)}→${num(dUnit.time)}`);
    const dIngStr = (dUnit.ingredients ?? []).map(i => `${i[0] ?? i.name}=${i[1] ?? i.amount ?? 1}`).sort().join(',');
    const aIngStr = (aUnit.ingredients ?? []).map(i => `${i.item}=${i.amount}`).sort().join(',');
    if (dIngStr !== aIngStr) diffs.push(`ingredients "${aIngStr}"→"${dIngStr}"`);
    if (diffs.length) rows.push([id, diffs.join(' | ')]);
  }
  return rows;
}

function tableMd(header, rows) {
  const esc = c => String(c ?? '').replaceAll('|', '\\|');
  const line = arr => `| ${arr.map(esc).join(' | ')} |`;
  return [line(header), line(header.map(() => '---')), ...rows.map(line)].join('\n');
}

function writeDiff({ machineRows, machineNameRows, moduleRows, qualityRows, beltRows, recipeRes, techRows }) {
  const meta = [
    `**Dump-Version:** Factorio 2.1.12 (mods: base, elevated-rails, quality, recycler, space-age)`,
    `**Generated:** ${new Date().toISOString()}`,
    `**Regeneration:** \`node tools/extract-data.mjs\` (Diff) bzw. \`npm run data:sync\` (Diff + Generate).`,
  ].join('  \n');
  const beltDiffs = beltRows.filter(r => r[6] !== 'ok').length;
  const md = [
    '# Datenabgleich: App vs. Factorio 2.1 Experimental', '',
    meta, '',
    '## Zusammenfassung', '',
    `- Maschinen-Werte:            **${machineRows.length}** Abweichungen`,
    `- Maschinen-Anzeigenamen:     **${machineNameRows.length}** Abweichungen`,
    `- Module (Effekte):           **${moduleRows.length}** Abweichungen`,
    `- Fließbänder:                **${beltDiffs}** Abweichungen`,
    `- Rezepte (gemeinsame):       **${recipeRes.rows.length}** Abweichungen`,
    `- Rezepte nur App / nur Dump: **${recipeRes.missingInDump.length}** / **${recipeRes.missingInApp.length}**`,
    `- Technologien:               **${techRows.length}** Abweichungen`,
    '',
    '> Nur **Abweichungen** werden gelistet.',
    '', '---', '',
    `## Maschinen (${machineRows.length} Abweichungen)`, '',
    machineRows.length ? tableMd(['Abstract','Factorio-ID','Name DE','Name EN','Änderung'], machineRows) : '_Keine Abweichungen._',
    '',
    `## Maschinen-Anzeigenamen (${machineNameRows.length} Abweichungen)`, '',
    machineNameRows.length ? tableMd(['Abstract','Factorio-ID','Änderung'], machineNameRows) : '_Keine Abweichungen._',
    '',
    `## Module (${moduleRows.length} Abweichungen)`, '',
    moduleRows.length ? tableMd(['App-ID','Factorio-ID','Name DE','Name EN','Änderung'], moduleRows) : '_Keine Abweichungen._',
    '',
    '## Qualitätsstufen (Referenz)', '',
    tableMd(['ID','Level (2.1)','tierIndex (App)','maschinenMulti (App)','Status'], qualityRows),
    '',
    `## Fließbänder (${beltDiffs} Abweichungen)`, '',
    tableMd(['App-ID','Factorio-ID','Name DE','Name EN','App items/s','Dump items/s (1 Lane)','Status'], beltRows),
    '',
    `## Rezepte (${recipeRes.rows.length} Abweichungen; ${recipeRes.missingInDump.length} nur in App; ${recipeRes.missingInApp.length} nur in Dump)`, '',
    recipeRes.rows.length ? tableMd(['Recipe-ID','Änderung'], recipeRes.rows) : '_Keine Abweichungen bei gemeinsamen Rezepten._',
    '',
    `## Technologien (${techRows.length} Abweichungen)`, '',
    techRows.length ? tableMd(['Tech-ID','Änderung'], techRows) : '_Keine Abweichungen._',
    '',
  ];
  fs.writeFileSync(OUT_MD, md.join('\n'), 'utf8');
}

// ─── Main ────────────────────────────────────────────────────────────────────

function main() {
  if (!fs.existsSync(DUMP_JSON)) {
    console.error(`Missing: ${DUMP_JSON}`);
    console.error('Run first:  "C:/Program Files (x86)/Steam/steamapps/common/Factorio/bin/x64/factorio.exe" --dump-data');
    process.exit(1);
  }
  const dump = JSON.parse(fs.readFileSync(DUMP_JSON, 'utf8'));
  const deLoc = loadLocale('de');
  const enLoc = loadLocale('en');

  if (WRITE_MODE) {
    console.log('Baue generierte Datenbank …');
    const data = buildAll(dump, deLoc, enLoc);
    const written = writeAll(data);
    let total = 0;
    for (const w of written) { console.log(`  wrote ${w.file.padEnd(22)} ${w.bytes.toLocaleString().padStart(12)} bytes`); total += w.bytes; }
    console.log(`  → ${written.length} Dateien, ${total.toLocaleString()} bytes gesamt`);
  }

  // Diff (immer)
  console.log('\nBuilding diff …');
  // gamedata.json existiert noch bis Schritt 2 der Migration.
  let gamedata = null;
  try {
    gamedata = JSON.parse(readSrc('src/data/gamedata.json'));
  } catch {
    console.log('  (gamedata.json nicht mehr vorhanden — Diff für Rezepte/Techs übersprungen)');
  }

  const machinesJS   = readSrc('src/data/machines.js');
  const modulesJS    = readSrc('src/data/modules.js');
  const qualityJS    = readSrc('src/data/quality.js');
  const beltsJS      = readSrc('src/data/belts.js');
  const berechnungJS = readSrc('src/utils/berechnung.js');

  const app = {
    strom:         parseMaschinenNumMap(machinesJS, 'MASCHINEN_STROMVERBRAUCH'),
    pollution:     parseMaschinenNumMap(machinesJS, 'MASCHINEN_VERSCHMUTZUNG'),
    pollutionById: parseStringNumMap(machinesJS, 'MACHINE_ID_VERSCHMUTZUNG'),
    slots:         parseMaschinenNumMap(modulesJS, 'MODUL_SLOTS'),
    speed:         parseLocalMaschinenNumMap(berechnungJS, 'MASCHINENGESCHWINDIGKEIT'),
    modules:       parseModuleTypen(modulesJS),
    qualities:     parseQualitaeten(qualityJS),
    belts:         parseFoerderbaender(beltsJS),
  };

  const machineRows = diffMachines(dump, deLoc, enLoc, app);
  const moduleRows  = diffModules(dump, deLoc, enLoc, app.modules);
  const qualityRows = diffQuality(dump, app.qualities);
  const beltRows    = diffBelts(dump, deLoc, enLoc, app.belts);
  const recipeRes   = gamedata ? diffRecipes(dump, gamedata) : { rows: [], missingInDump: [], missingInApp: [] };
  const techRows    = gamedata ? diffTechnologies(dump, gamedata) : [];

  const machineNameRows = [];
  const detailNameMatch = machinesJS.match(/MASCHINEN_DETAIL_NAME\s*=\s*\{([\s\S]*?)\};/);
  if (detailNameMatch) {
    const body = detailNameMatch[1];
    const re = /\[MASCHINEN\.(\w+)\]\s*:\s*\{\s*de:\s*'([^']+)'\s*,\s*en:\s*'([^']+)'/g;
    let m;
    while ((m = re.exec(body)) !== null) {
      const abs = m[1], appDE = m[2], appEN = m[3];
      const dumpId = ABSTRACT_TO_ID[abs];
      if (!dumpId) continue;
      const locDE = locName(deLoc, ['entity-name','item-name'], dumpId);
      const locEN = locName(enLoc, ['entity-name','item-name'], dumpId);
      const diffs = [];
      if (locDE && locDE !== appDE) diffs.push(`de "${appDE}"→"${locDE}"`);
      if (locEN && locEN !== appEN) diffs.push(`en "${appEN}"→"${locEN}"`);
      if (diffs.length) machineNameRows.push([abs, dumpId, diffs.join('; ')]);
    }
  }

  writeDiff({ machineRows, machineNameRows, moduleRows, qualityRows, beltRows, recipeRes, techRows });
  console.log(`Wrote: ${OUT_MD}`);
  console.log(`  ${machineRows.length} machine diffs, ${machineNameRows.length} name diffs`);
  console.log(`  ${moduleRows.length} module diffs, ${beltRows.filter(r => r[6] !== 'ok').length} belt diffs`);
  console.log(`  ${recipeRes.rows.length} recipe diffs, ${recipeRes.missingInDump.length} app-only, ${recipeRes.missingInApp.length} dump-only`);
  console.log(`  ${techRows.length} tech diffs`);
}

main();
