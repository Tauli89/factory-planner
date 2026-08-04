#!/usr/bin/env node
/**
 * tools/extract-data.mjs
 *
 * Reads Factorio 2.1's --dump-data output plus the base/space-age/quality
 * locale files, then compares against the app's current data.
 *
 * INPUT (must exist before running):
 *   tools/factorio-data/data-raw-dump.json
 *   tools/factorio-data/locale/{de,en}/{base,space-age,quality}.cfg
 *
 * OUTPUT:
 *   tools/factorio-data/diff-2.1.md
 *
 * DOES NOT modify any src/ files. Verification tool only.
 *
 * Run:  node tools/extract-data.mjs
 */

import fs   from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO      = path.resolve(__dirname, '..');
const DUMP_DIR  = path.join(__dirname, 'factorio-data');

const DUMP_JSON  = path.join(DUMP_DIR, 'data-raw-dump.json');
const OUT_MD     = path.join(DUMP_DIR, 'diff-2.1.md');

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

function locName(locale, sections, id) {
  for (const sec of sections) {
    if (locale[sec]?.[id] !== undefined) return locale[sec][id];
  }
  return null;
}

// ─── Dump parsing helpers ────────────────────────────────────────────────────

function parseEnergyKw(str) {
  if (str == null) return 0;
  const s = String(str);
  const m = s.match(/([\d.]+)\s*(k|K|m|M|g|G|t|T)?[Ww]/);
  if (!m) return 0;
  const val = parseFloat(m[1]);
  const unit = (m[2] || '').toLowerCase();
  return val * ({ k: 1, m: 1000, g: 1e6, t: 1e9 }[unit] ?? 1);
}

function emissionsOf(proto) {
  const src = proto.energy_source;
  if (!src?.emissions_per_minute) return {};
  return src.emissions_per_minute;
}

// ─── App-side parsers (regex over JS source) ─────────────────────────────────
//
// The app keeps some values hard-coded in JS constants that use bracket-keys
// like `[MASCHINEN.HOCHOFEN]: 2500`. We extract those numbers with a targeted
// regex per constant. Deliberately narrow — no attempt at a JS parser.

function readSrc(rel) {
  return fs.readFileSync(path.join(REPO, rel), 'utf8');
}

/** Parse `export const NAME = { [MASCHINEN.X]: NUMBER, ... };` */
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

/** Parse a plain-key numeric map like `export const MACHINE_ID_VERSCHMUTZUNG` */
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

/** Parse `const NAME = { [MASCHINEN.X]: NUMBER, ... };` (no export) */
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

/** Parse the MODULE_TYPEN array (id + effect fields) */
function parseModuleTypen(text) {
  const start = text.indexOf('MODULE_TYPEN');
  const open  = text.indexOf('[', start);
  const close = text.indexOf('];', open);
  if (start === -1 || open === -1 || close === -1) return [];
  const body = text.slice(open + 1, close);
  const modules = [];
  // one entry per line, easier than trying to balance braces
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

/** Parse the QUALITAETEN array (id + multipliers) */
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

/** Parse the FOERDERBAENDER array */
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

// ─── Mapping abstract machine type → concrete Factorio ID ────────────────────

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

/** Find a machine prototype across all machine-like types */
function findMachine(dump, id) {
  const types = ['assembling-machine', 'furnace', 'mining-drill', 'rocket-silo'];
  for (const t of types) if (dump[t]?.[id]) return { type: t, proto: dump[t][id] };
  return null;
}

// ─── Comparator utilities ────────────────────────────────────────────────────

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

// ─── Diff builders ───────────────────────────────────────────────────────────

function diffMachines(dump, localeDE, localeEN, app) {
  const rows = [];
  for (const [abs, id] of Object.entries(ABSTRACT_TO_ID)) {
    const hit = findMachine(dump, id);
    if (!hit) {
      rows.push([abs, id, '—', '(nicht im Dump)', '', '', '']);
      continue;
    }
    const p = hit.proto;
    const dSpeed   = p.crafting_speed ?? p.mining_speed ?? null;
    const dEnergy  = parseEnergyKw(p.energy_usage);
    const dSlots   = p.module_slots ?? 0;
    const emis     = emissionsOf(p);
    const dPoll    = emis.pollution;
    const dSpores  = emis.spores;

    const aSpeed = app.speed[abs];
    const aEnergy = app.strom[abs];
    const aSlots = app.slots[abs];
    const aPoll  = app.pollution[abs];
    const aPollById = app.pollutionById[id];

    const diffs = [];
    if (!eq(aSpeed, dSpeed))       diffs.push(`speed ${num(aSpeed)}→${num(dSpeed)}`);
    if (!eq(aEnergy, dEnergy))     diffs.push(`kW ${num(aEnergy)}→${num(dEnergy)}`);
    if (!eq(aSlots, dSlots))       diffs.push(`slots ${num(aSlots)}→${num(dSlots)}`);
    if (dPoll != null && !eq(aPoll, dPoll))          diffs.push(`pollution ${num(aPoll)}→${num(dPoll)}`);
    if (dPoll != null && !eq(aPollById, dPoll))      diffs.push(`pollution(byId) ${num(aPollById)}→${num(dPoll)}`);
    if (dSpores != null)                             diffs.push(`spores ${num(dSpores)} (app: keins)`);

    if (diffs.length === 0) continue;
    const nameDE = locName(localeDE, ['entity-name','item-name'], id) ?? id;
    const nameEN = locName(localeEN, ['entity-name','item-name'], id) ?? id;
    rows.push([abs, id, nameDE, nameEN, diffs.join('; ')]);
  }
  return rows;
}

function diffModules(dump, localeDE, localeEN, appModules) {
  const rows = [];
  const APP_ID_TO_DUMP = {
    'geschwindigkeit-1': 'speed-module',
    'geschwindigkeit-2': 'speed-module-2',
    'geschwindigkeit-3': 'speed-module-3',
    'produktivitaet-1':  'productivity-module',
    'produktivitaet-2':  'productivity-module-2',
    'produktivitaet-3':  'productivity-module-3',
    'effizienz-1':       'efficiency-module',
    'effizienz-2':       'efficiency-module-2',
    'effizienz-3':       'efficiency-module-3',
    'qualitaet-1':       'quality-module',
    'qualitaet-2':       'quality-module-2',
    'qualitaet-3':       'quality-module-3',
  };
  for (const app of appModules) {
    const dumpId = APP_ID_TO_DUMP[app.id];
    if (!dumpId) continue;
    const proto = dump.module?.[dumpId];
    if (!proto) { rows.push([app.id, dumpId, '(nicht im Dump)', '']); continue; }
    const e = proto.effect ?? {};
    const dSpeed = e.speed ?? 0;
    const dCons  = e.consumption ?? 0;
    const dProd  = e.productivity ?? 0;
    const dQual  = e.quality ?? 0;
    const dPoll  = e.pollution ?? 0;

    const diffs = [];
    if (!eq(app.speedBonus, dSpeed))     diffs.push(`speed ${num(app.speedBonus)}→${num(dSpeed)}`);
    if (!eq(app.energyBonus, dCons))     diffs.push(`consumption ${num(app.energyBonus)}→${num(dCons)}`);
    if (!eq(app.produktivitaet, dProd))  diffs.push(`productivity ${num(app.produktivitaet)}→${num(dProd)}`);
    if (!eq(app.qualityBonus, dQual))    diffs.push(`quality ${num(app.qualityBonus)}→${num(dQual)}`);
    if (dPoll !== 0)                     diffs.push(`pollution 0→${num(dPoll)}`);

    if (!diffs.length) continue;
    const nameDE = locName(localeDE, ['item-name'], dumpId) ?? dumpId;
    const nameEN = locName(localeEN, ['item-name'], dumpId) ?? dumpId;
    rows.push([app.id, dumpId, nameDE, nameEN, diffs.join('; ')]);
  }
  return rows;
}

function diffQuality(dump, appQual) {
  const rows = [];
  for (const q of appQual) {
    const proto = dump.quality?.[q.id];
    if (!proto) { rows.push([q.id, '(nicht im Dump)', '']); continue; }
    const diffs = [];
    if (proto.level != null && q.tierIndex != null && !eq(q.tierIndex, proto.level))
      diffs.push(`level/tierIndex ${num(q.tierIndex)}→${num(proto.level)}`);
    // next_probability = 1 in 2.1 → relative weight; app uses maschinenMulti scaled 1.0/1.3/1.6/1.9/2.5
    // These are wiki-derived and Factorio doesn't store them 1:1 in prototypes; note but don't flag as diff
    rows.push([q.id, proto.level, q.tierIndex, q.maschinenMulti, diffs.join('; ') || 'ok']);
  }
  return rows;
}

function diffBelts(dump, localeDE, localeEN, appBelts) {
  const APP_ID_TO_DUMP = {
    gelb:  'transport-belt',
    rot:   'fast-transport-belt',
    blau:  'express-transport-belt',
    turbo: 'turbo-transport-belt',
  };
  const rows = [];
  for (const b of appBelts) {
    const dumpId = APP_ID_TO_DUMP[b.id];
    if (!dumpId) continue;
    const proto = dump['transport-belt']?.[dumpId];
    if (!proto) { rows.push([b.id, dumpId, '(nicht im Dump)', '', '', '']); continue; }
    // Factorio speed: tiles/tick. Items/sec per lane = speed * 60 * 8
    const itemsPerLane = proto.speed * 60 * 8;
    const nameDE = locName(localeDE, ['entity-name','item-name'], dumpId) ?? dumpId;
    const nameEN = locName(localeEN, ['entity-name','item-name'], dumpId) ?? dumpId;
    const diffStr = eq(b.durchsatz, itemsPerLane) ? 'ok' : `items/s ${num(b.durchsatz)}→${num(itemsPerLane)}`;
    rows.push([b.id, dumpId, nameDE, nameEN, b.durchsatz, itemsPerLane, diffStr]);
  }
  return rows;
}

function diffRecipes(dump, gamedata) {
  // Compare recipes present in gamedata vs. dump for: energy_required, ingredients count/amounts, results count/amounts.
  const rows = [];
  const dumpRecipes = dump.recipe ?? {};
  const appRecipes  = gamedata.recipes ?? {};
  const missingInDump = [];
  const missingInApp  = [];

  for (const [id, appRec] of Object.entries(appRecipes)) {
    const dRec = dumpRecipes[id];
    if (!dRec) { missingInDump.push(id); continue; }

    const dEnergy = dRec.energy_required ?? 0.5;
    const rawIng = Array.isArray(dRec.ingredients) ? dRec.ingredients : [];
    const rawRes = Array.isArray(dRec.results)     ? dRec.results     : [];
    const dIngredients = rawIng.map(i => ({
      item:   i.name ?? i[0],
      amount: i.amount ?? i[1] ?? 1,
    }));
    const dResults = rawRes.map(r => ({
      item:   r.name ?? r[0],
      amount: r.amount ?? r[1] ?? 1,
      probability: r.probability ?? 1,
    }));

    const diffs = [];
    if (!eq(appRec.energy_required ?? 0.5, dEnergy))
      diffs.push(`energy ${num(appRec.energy_required)}→${num(dEnergy)}`);

    // ingredients
    const appIng = (appRec.ingredients ?? []).map(i => `${i.item}=${i.amount}`).sort().join(',');
    const dIng   = dIngredients.map(i => `${i.item}=${i.amount}`).sort().join(',');
    if (appIng !== dIng) diffs.push(`ingredients "${appIng}"→"${dIng}"`);

    // results
    const appRes = (appRec.results ?? []).map(r => `${r.item}=${r.amount}`).sort().join(',');
    const dRes   = dResults.map(r => `${r.item}=${r.amount}`).sort().join(',');
    if (appRes !== dRes) diffs.push(`results "${appRes}"→"${dRes}"`);

    if (diffs.length) rows.push([id, diffs.join(' | ')]);
  }

  for (const id of Object.keys(dumpRecipes)) {
    if (!appRecipes[id]) missingInApp.push(id);
  }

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

    const dIngStr = (dUnit.ingredients ?? [])
      .map(i => `${i[0] ?? i.name}=${i[1] ?? i.amount ?? 1}`).sort().join(',');
    const aIngStr = (aUnit.ingredients ?? [])
      .map(i => `${i.item}=${i.amount}`).sort().join(',');
    if (dIngStr !== aIngStr) diffs.push(`ingredients "${aIngStr}"→"${dIngStr}"`);

    if (diffs.length) rows.push([id, diffs.join(' | ')]);
  }
  return rows;
}

// ─── Markdown writer ─────────────────────────────────────────────────────────

function table(header, rows) {
  const sep = header.map(() => '---');
  const esc = c => String(c ?? '').replaceAll('|', '\\|');
  const line = arr => `| ${arr.map(esc).join(' | ')} |`;
  return [line(header), line(sep), ...rows.map(line)].join('\n');
}

function h(level, text) { return `${'#'.repeat(level)} ${text}\n`; }

// ─── Main ─────────────────────────────────────────────────────────────────────

function main() {
  if (!fs.existsSync(DUMP_JSON)) {
    console.error(`Missing: ${DUMP_JSON}`);
    console.error('Run first:  "C:/Program Files (x86)/Steam/steamapps/common/Factorio/bin/x64/factorio.exe" --dump-data');
    console.error('Then copy %APPDATA%/Factorio/script-output/data-raw-dump.json here.');
    process.exit(1);
  }

  console.log('Loading dump …');
  const dump = JSON.parse(fs.readFileSync(DUMP_JSON, 'utf8'));

  console.log('Loading locale …');
  const localeDE = loadLocale('de');
  const localeEN = loadLocale('en');

  console.log('Loading app data …');
  const gamedata     = JSON.parse(readSrc('src/data/gamedata.json'));
  const machinesJS   = readSrc('src/data/machines.js');
  const modulesJS    = readSrc('src/data/modules.js');
  const qualityJS    = readSrc('src/data/quality.js');
  const beltsJS      = readSrc('src/data/belts.js');
  const berechnungJS = readSrc('src/utils/berechnung.js');

  const app = {
    strom:        parseMaschinenNumMap(machinesJS,   'MASCHINEN_STROMVERBRAUCH'),
    pollution:    parseMaschinenNumMap(machinesJS,   'MASCHINEN_VERSCHMUTZUNG'),
    pollutionById:parseStringNumMap  (machinesJS,   'MACHINE_ID_VERSCHMUTZUNG'),
    slots:        parseMaschinenNumMap(modulesJS,    'MODUL_SLOTS'),
    speed:        parseLocalMaschinenNumMap(berechnungJS, 'MASCHINENGESCHWINDIGKEIT'),
    modules:      parseModuleTypen(modulesJS),
    qualities:    parseQualitaeten(qualityJS),
    belts:        parseFoerderbaender(beltsJS),
  };

  console.log('Building diffs …');
  const machineRows = diffMachines(dump, localeDE, localeEN, app);
  const moduleRows  = diffModules(dump, localeDE, localeEN, app.modules);
  const qualityRows = diffQuality(dump, app.qualities);
  const beltRows    = diffBelts(dump, localeDE, localeEN, app.belts);
  const recipeRes   = diffRecipes(dump, gamedata);
  const techRows    = diffTechnologies(dump, gamedata);

  // ── Locale name diffs for machine detail names ─────────────────────────────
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
      const locDE = locName(localeDE, ['entity-name','item-name'], dumpId);
      const locEN = locName(localeEN, ['entity-name','item-name'], dumpId);
      const diffs = [];
      if (locDE && locDE !== appDE) diffs.push(`de "${appDE}"→"${locDE}"`);
      if (locEN && locEN !== appEN) diffs.push(`en "${appEN}"→"${locEN}"`);
      if (diffs.length) machineNameRows.push([abs, dumpId, diffs.join('; ')]);
    }
  }

  // ── Compose markdown ───────────────────────────────────────────────────────
  const meta = [
    `**Dump-Version:** Factorio 2.1 (mods: base, elevated-rails, quality, recycler, space-age)`,
    `**Generated:** ${new Date().toISOString()}`,
    `**Regeneration:** run this script after re-running \`factorio.exe --dump-data\`.`,
  ].join('  \n');

  const md = [
    h(1, 'Datenabgleich: App vs. Factorio 2.1 Experimental'),
    meta, '',
    '> Nur **Abweichungen** werden gelistet. Leere Tabellen = keine Diffs.',
    '', '---', '',

    h(2, `Maschinen (${machineRows.length} Abweichungen)`),
    machineRows.length
      ? table(['Abstract','Factorio-ID','Name DE','Name EN','Änderung'], machineRows)
      : '_Keine Abweichungen._',
    '',

    h(2, `Maschinen-Anzeigenamen (${machineNameRows.length} Abweichungen)`),
    machineNameRows.length
      ? table(['Abstract','Factorio-ID','Änderung'], machineNameRows)
      : '_Keine Abweichungen._',
    '',

    h(2, `Module (${moduleRows.length} Abweichungen)`),
    moduleRows.length
      ? table(['App-ID','Factorio-ID','Name DE','Name EN','Änderung'], moduleRows)
      : '_Keine Abweichungen._',
    '',

    h(2, 'Qualitätsstufen (Referenz)'),
    table(
      ['ID','Level (2.1)','tierIndex (App)','maschinenMulti (App)','Status'],
      qualityRows,
    ),
    '',
    '> Hinweis: Legendary hat in 2.1 `level: 5` (vermutlich Platzhalter für eine zukünftige 6. Stufe, die dann `level: 4` hätte). Die App verwendet `tierIndex: 4`. Der Berechnungscode nutzt tierIndex 0–4 — der Sprung auf level=5 in 2.1 ist rein interner Prototyp-Wert, hat aber Auswirkung falls jemand direkt auf die Dump-Level rechnet.',
    '',

    h(2, `Fließbänder (${beltRows.filter(r => r[6] !== 'ok').length} Abweichungen)`),
    table(['App-ID','Factorio-ID','Name DE','Name EN','App items/s','Dump items/s (1 Lane)','Status'], beltRows),
    '',
    '> Umrechnung: `items/s pro Lane = speed_tiles_per_tick × 60 × 8`. Der App-Wert bezeichnet einen Lane-Durchsatz.',
    '',

    h(2, `Rezepte (${recipeRes.rows.length} Abweichungen; ${recipeRes.missingInDump.length} nur in App; ${recipeRes.missingInApp.length} nur in Dump)`),
    recipeRes.rows.length
      ? table(['Recipe-ID','Änderung'], recipeRes.rows)
      : '_Keine Abweichungen bei gemeinsamen Rezepten._',
    '',
  ];

  if (recipeRes.missingInDump.length) {
    md.push(h(3, 'Rezepte NUR in App (nicht in Dump)'));
    md.push('```');
    md.push(recipeRes.missingInDump.slice(0, 100).join('\n'));
    if (recipeRes.missingInDump.length > 100) md.push(`... +${recipeRes.missingInDump.length - 100} weitere`);
    md.push('```');
    md.push('');
  }
  if (recipeRes.missingInApp.length) {
    md.push(h(3, 'Rezepte NUR in Dump (nicht in App)'));
    md.push('```');
    md.push(recipeRes.missingInApp.slice(0, 100).join('\n'));
    if (recipeRes.missingInApp.length > 100) md.push(`... +${recipeRes.missingInApp.length - 100} weitere`);
    md.push('```');
    md.push('');
  }

  md.push(h(2, `Technologien (${techRows.length} Abweichungen)`));
  md.push(techRows.length
    ? table(['Tech-ID','Änderung'], techRows)
    : '_Keine Abweichungen._');
  md.push('');

  // ── Summary counts at top ──────────────────────────────────────────────────
  const summary = [
    h(2, 'Zusammenfassung'),
    `- Maschinen-Werte:            **${machineRows.length}** Abweichungen`,
    `- Maschinen-Anzeigenamen:     **${machineNameRows.length}** Abweichungen`,
    `- Module (Effekte):           **${moduleRows.length}** Abweichungen`,
    `- Fließbänder:                **${beltRows.filter(r => r[6] !== 'ok').length}** Abweichungen`,
    `- Rezepte (gemeinsame):       **${recipeRes.rows.length}** Abweichungen`,
    `- Rezepte nur App / nur Dump: **${recipeRes.missingInDump.length}** / **${recipeRes.missingInApp.length}**`,
    `- Technologien:               **${techRows.length}** Abweichungen`,
  ];
  const finalMd = [md[0], meta, '', ...summary, '', ...md.slice(2)].join('\n');

  fs.writeFileSync(OUT_MD, finalMd, 'utf8');
  console.log(`\nWrote: ${OUT_MD}`);
  console.log(`  ${machineRows.length} machine diffs`);
  console.log(`  ${machineNameRows.length} machine-name diffs`);
  console.log(`  ${moduleRows.length} module diffs`);
  console.log(`  ${beltRows.filter(r => r[6] !== 'ok').length} belt diffs`);
  console.log(`  ${recipeRes.rows.length} recipe diffs, ${recipeRes.missingInDump.length} app-only, ${recipeRes.missingInApp.length} dump-only`);
  console.log(`  ${techRows.length} tech diffs`);
}

main();
