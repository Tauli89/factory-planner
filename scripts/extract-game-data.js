#!/usr/bin/env node
/**
 * scripts/extract-game-data.js
 *
 * REINER ICON-EXTRACTOR (Session 2, Migrationsplan Schritt 2).
 *
 * Früher: regex-basierter Lua-Parser, der gamedata.json aus den
 *   Factorio-Prototypen aufgebaut hat. Diese Aufgabe hat jetzt
 *   tools/extract-data.mjs (aus data-raw-dump.json + Locale).
 *
 * Aktueller Auftrag: PNG-Icons aus dem Factorio-Installationsordner nach
 *   public/images/icons/{items,machines,modules,fluids,technologies,
 *   planets}/ kopieren. Ausgangsdaten sind die icon-Pfade aus dem Dump —
 *   damit brauchen wir keinen eigenen Lua-Parser mehr.
 *
 * Voraussetzungen:
 *   - Factorio-Installation am Standardpfad (siehe FACTORIO_ROOT).
 *   - tools/factorio-data/data-raw-dump.json existiert (npm run data:sync
 *     ausführen falls nicht).
 *
 * Run:  node scripts/extract-game-data.js
 */

import fs   from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname  = path.dirname(__filename);

const FACTORIO_ROOT = 'C:/Program Files (x86)/Steam/steamapps/common/Factorio/data';
const DUMP_JSON     = path.join(__dirname, '..', 'tools', 'factorio-data', 'data-raw-dump.json');
const OUT_ICONS     = path.join(__dirname, '..', 'public', 'images', 'icons');

// Zuordnung Prototyp-Type → Unterordner in public/images/icons/
const TYPE_TO_KIND = {
  // Items
  'item': 'items', 'ammo': 'items', 'tool': 'items', 'armor': 'items',
  'gun': 'items', 'capsule': 'items', 'rail-planner': 'items',
  'spidertron-remote': 'items', 'selection-tool': 'items',
  'copy-paste-tool': 'items', 'deconstruction-item': 'items',
  'upgrade-item': 'items', 'blueprint': 'items', 'blueprint-book': 'items',
  'repair-tool': 'items', 'asteroid-chunk': 'items',
  'space-platform-starter-pack': 'items', 'item-with-entity-data': 'items',
  'module': 'modules',
  // Fluids
  'fluid': 'fluids',
  // Machines
  'assembling-machine': 'machines', 'furnace': 'machines',
  'mining-drill': 'machines', 'rocket-silo': 'machines',
  'solar-panel': 'machines', 'generator': 'machines',
  'offshore-pump': 'machines',
  // Techs
  'technology': 'technologies',
  // Planets
  'planet': 'planets',
};

function ensureDir(dir) {
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
}

function resolveIconPath(iconStr) {
  if (!iconStr) return null;
  return iconStr
    .replace('__base__',      path.join(FACTORIO_ROOT, 'base'))
    .replace('__space-age__', path.join(FACTORIO_ROOT, 'space-age'))
    .replace('__quality__',   path.join(FACTORIO_ROOT, 'quality'))
    .replace('__core__',      path.join(FACTORIO_ROOT, 'core'))
    .replace('__elevated-rails__', path.join(FACTORIO_ROOT, 'elevated-rails'))
    .replace('__recycler__',  path.join(FACTORIO_ROOT, 'recycler'))
    .replace(/\//g, path.sep);
}

function firstIconOfProto(proto) {
  if (typeof proto.icon === 'string') return proto.icon;
  if (Array.isArray(proto.icons) && proto.icons[0]?.icon) return proto.icons[0].icon;
  return null;
}

async function main() {
  if (!fs.existsSync(DUMP_JSON)) {
    console.error(`Missing: ${DUMP_JSON}`);
    console.error('Erst `npm run data:sync` ausführen (schreibt src/data/generated/ + Dump-Location).');
    process.exit(1);
  }

  console.log('=== Icon-Extractor (Prototyp-basiert aus data-raw-dump.json) ===\n');
  const dump = JSON.parse(fs.readFileSync(DUMP_JSON, 'utf8'));

  ensureDir(OUT_ICONS);
  for (const kind of new Set(Object.values(TYPE_TO_KIND))) ensureDir(path.join(OUT_ICONS, kind));

  const stats = { copied: 0, skipped: 0, missing: 0 };
  const copiedByKind = {};

  for (const [type, kind] of Object.entries(TYPE_TO_KIND)) {
    const bucket = dump[type];
    if (!bucket) continue;
    for (const [id, proto] of Object.entries(bucket)) {
      const iconExpr = firstIconOfProto(proto);
      if (!iconExpr) continue;
      const src = resolveIconPath(iconExpr);
      if (!src) { stats.skipped++; continue; }
      if (!fs.existsSync(src)) { stats.missing++; continue; }
      const dest = path.join(OUT_ICONS, kind, `${id}.png`);
      try {
        fs.copyFileSync(src, dest);
        stats.copied++;
        copiedByKind[kind] = (copiedByKind[kind] ?? 0) + 1;
      } catch (e) {
        console.warn(`  Failed to copy ${id}: ${e.message}`);
        stats.skipped++;
      }
    }
  }

  console.log('Copied per kind:');
  for (const [kind, n] of Object.entries(copiedByKind).sort()) {
    console.log(`  ${kind.padEnd(14)} ${n}`);
  }
  console.log(`\nTotal: ${stats.copied} copied, ${stats.skipped} skipped, ${stats.missing} missing source`);
  console.log(`Output: ${OUT_ICONS}`);
}

main().catch(e => { console.error('Fatal:', e); process.exit(1); });
