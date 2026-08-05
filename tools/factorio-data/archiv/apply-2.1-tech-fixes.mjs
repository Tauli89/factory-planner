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
 * Hinweis: der Kopf unten beschreibt mining-productivity-4 noch nach dem
 * alten Modell (diskrete Levels). Seit R1 gilt: Dump kennt -1..-3, -3 ist
 * unendlich, ab Level 4 Extra-Level der Infinite-Gruppe.
 *
 * Bleibt nur als Beleg für die damalige Migration erhalten.
 *
 * ---
 * tools/apply-2.1-tech-fixes.mjs (historischer Kopf)
 *
 * Synchronises tech costs in src/data/gamedata.json with data-raw-dump.json
 * for every technology that both files know about. For each shared tech we
 * copy `unit.count`, `unit.count_formula`, `unit.time` and `unit.ingredients`
 * verbatim from the dump.
 *
 * Techs that exist in the app but not the dump (e.g. mining-productivity-4
 * — the app models infinite techs as discrete levels, Factorio 2.1 uses a
 * `count_formula`) are left untouched.
 *
 * Techs where the dump has no `unit` (research-trigger techs like `recycling`)
 * are also left untouched to avoid nulling out playable data.
 *
 * Run:  node tools/apply-2.1-tech-fixes.mjs
 */

import fs   from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO      = path.resolve(__dirname, '..');
const DUMP_JSON = path.join(__dirname, 'factorio-data', 'data-raw-dump.json');
const APP_JSON  = path.join(REPO, 'src', 'data', 'gamedata.json');

const dump = JSON.parse(fs.readFileSync(DUMP_JSON, 'utf8'));
const app  = JSON.parse(fs.readFileSync(APP_JSON,  'utf8'));

function normIngredients(list) {
  return (Array.isArray(list) ? list : []).map(i => ({
    item:   i.name ?? i[0],
    amount: i.amount ?? i[1] ?? 1,
    type:   i.type ?? 'item',
  }));
}

let synced = 0, skippedNoDump = 0, skippedNoUnit = 0, unchanged = 0;

for (const [id, appTech] of Object.entries(app.technologies ?? {})) {
  const dumpTech = dump.technology?.[id];
  if (!dumpTech) { skippedNoDump++; continue; }
  if (!dumpTech.unit) { skippedNoUnit++; continue; }

  const cost = appTech.cost ?? {};
  const dCount        = dumpTech.unit.count         ?? null;
  const dCountFormula = dumpTech.unit.count_formula ?? null;
  const dTime         = dumpTech.unit.time          ?? 30;
  const dIng          = normIngredients(dumpTech.unit.ingredients);

  const before = JSON.stringify(cost);
  cost.count         = dCount;
  cost.count_formula = dCountFormula;
  cost.time          = dTime;
  cost.ingredients   = dIng;
  appTech.cost       = cost;
  const after = JSON.stringify(cost);

  if (before !== after) synced++; else unchanged++;
}

fs.writeFileSync(APP_JSON, JSON.stringify(app, null, 2) + '\n', 'utf8');

console.log(`Techs updated:      ${synced}`);
console.log(`Techs unchanged:    ${unchanged}`);
console.log(`Skipped (no dump):  ${skippedNoDump}`);
console.log(`Skipped (no unit):  ${skippedNoUnit}`);
console.log(`Wrote: ${APP_JSON}`);
