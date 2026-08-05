#!/usr/bin/env node
/**
 * ARCHIVIERT — NICHT AUSFÜHREN.
 *
 * Einmaliger 2.0→2.1-Patch. Das Skript schreibt src/data/gamedata.json
 * direkt; diese Datei ist seit der Pipeline-Migration ein generierter
 * Kompat-Shim und wird beim nächsten `npm run data:sync` neu aus
 * src/data/generated/ aufgebaut. Änderungen von hier gingen also verloren
 * und würden zwischenzeitlich das Datenprinzip aus CLAUDE.md verletzen
 * (Spieldaten ausschließlich über tools/extract-data.mjs aus Dump + Locale).
 *
 * Bleibt nur als Beleg für die damalige Migration erhalten.
 *
 * ---
 * tools/apply-2.1-recipe-fixes.mjs (historischer Kopf)
 *
 * One-shot patch that brings src/data/gamedata.json in line with Factorio 2.1
 * for the 16 recipes that changed between 2.0 and 2.1, plus renames three
 * Space-Age recipes to their canonical 2.1 IDs and drops the removed
 * `satellite` recipe.
 *
 * All recipe values are read from the fresh dump (tools/factorio-data/
 * data-raw-dump.json), so re-running with a newer dump also re-syncs values.
 * ID renames and the satellite-removal are one-time migrations — running the
 * script twice is a no-op.
 *
 * Run:  node tools/apply-2.1-recipe-fixes.mjs
 */

import fs   from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO      = path.resolve(__dirname, '..');
const DUMP_JSON = path.join(__dirname, 'factorio-data', 'data-raw-dump.json');
const APP_JSON  = path.join(REPO, 'src', 'data', 'gamedata.json');

const RENAMES = {
  'molten-iron':     'iron-ore-melting',
  'molten-copper':   'copper-ore-melting',
  'wood-processing': 'tree-seed',
};

const REMOVE = ['satellite'];

// Recipes to re-sync from dump (id → dump-id, same for straight copies)
const RESYNC_RECIPES = [
  'speed-module-3',
  'productivity-module-3',
  'efficiency-module-3',
  'personal-roboport-mk2-equipment',
  'artillery-turret',
  'destroyer-capsule',
  'cliff-explosives',
  'atomic-bomb',
  'piercing-shotgun-shell',
  'artillery-shell',
  'spidertron',
  'artillery-wagon',
  'power-armor-mk2',
  'rocket-part',
  'acid-neutralisation',
  'quality-module-3',
];

const dump = JSON.parse(fs.readFileSync(DUMP_JSON, 'utf8'));
const app  = JSON.parse(fs.readFileSync(APP_JSON,  'utf8'));

function normIngredients(list) {
  return (Array.isArray(list) ? list : []).map(i => ({
    item:   i.name ?? i[0],
    amount: i.amount ?? i[1] ?? 1,
    type:   i.type ?? 'item',
  }));
}

function normResults(list) {
  return (Array.isArray(list) ? list : []).map(r => ({
    item:   r.name ?? r[0],
    amount: r.amount ?? r[1] ?? 1,
    type:   r.type ?? 'item',
  }));
}

function pull(dumpRecipe) {
  return {
    energy_required: dumpRecipe.energy_required ?? 0.5,
    ingredients:     normIngredients(dumpRecipe.ingredients),
    results:         normResults(dumpRecipe.results),
  };
}

let renameCount = 0, removeCount = 0, resyncCount = 0, techRefFix = 0;

// ── 1. ID renames on recipes ──────────────────────────────────────────────────
for (const [oldId, newId] of Object.entries(RENAMES)) {
  if (app.recipes[oldId] && !app.recipes[newId]) {
    const rec = app.recipes[oldId];
    rec.id = newId;
    app.recipes[newId] = rec;
    delete app.recipes[oldId];
    renameCount++;
    console.log(`renamed recipe: ${oldId} → ${newId}`);
  } else if (app.recipes[newId]) {
    console.log(`skip rename (target ${newId} already present): ${oldId}`);
  }
}

// ── 2. Remove obsolete recipes ────────────────────────────────────────────────
for (const id of REMOVE) {
  if (app.recipes[id]) {
    delete app.recipes[id];
    removeCount++;
    console.log(`removed recipe: ${id}`);
  }
}

// ── 3. Fix tech references (unlocks_recipes + effects[].recipe) ───────────────
const referenceMap = { ...RENAMES }; // oldId → newId
for (const tech of Object.values(app.technologies ?? {})) {
  if (Array.isArray(tech.unlocks_recipes)) {
    tech.unlocks_recipes = tech.unlocks_recipes
      .map(r => referenceMap[r] ?? r)
      .filter(r => !REMOVE.includes(r));
  }
  if (Array.isArray(tech.effects)) {
    tech.effects = tech.effects.filter(e => {
      if (e.type !== 'unlock-recipe') return true;
      if (REMOVE.includes(e.recipe)) { techRefFix++; return false; }
      if (referenceMap[e.recipe]) { e.recipe = referenceMap[e.recipe]; techRefFix++; }
      return true;
    });
  }
}

// ── 4. Re-sync ingredients/results/energy for the 16 changed recipes ──────────
for (const id of RESYNC_RECIPES) {
  const dumpRec = dump.recipe?.[id];
  const appRec  = app.recipes[id];
  if (!dumpRec) { console.log(`WARN: no dump entry for ${id}`); continue; }
  if (!appRec)  { console.log(`WARN: no app entry for ${id}`);  continue; }
  const pulled = pull(dumpRec);
  appRec.energy_required = pulled.energy_required;
  appRec.ingredients     = pulled.ingredients;
  appRec.results         = pulled.results;
  resyncCount++;
}

// ── 5. Write back ─────────────────────────────────────────────────────────────
fs.writeFileSync(APP_JSON, JSON.stringify(app, null, 2) + '\n', 'utf8');

console.log('\nSummary:');
console.log(`  renamed:   ${renameCount}`);
console.log(`  removed:   ${removeCount}`);
console.log(`  tech refs: ${techRefFix}`);
console.log(`  resynced:  ${resyncCount}`);
console.log(`\nWrote: ${APP_JSON}`);
