#!/usr/bin/env node
/**
 * tools/verify-samples.mjs
 *
 * Regressions-Stichproben für den Factorio-2.1-Datenabgleich. Reproduziert
 * App-Rechnungen anhand der generierten Daten — ohne die React-App laden zu
 * müssen — und assertet die Invarianten hart (Exit-Code 1 bei Abweichung).
 * Welche Stichproben es gibt und was sie abfangen: tools/README.md.
 *
 * Läuft automatisch als zweiter Schritt von `npm run data:sync` und gehört
 * zusammen mit `npm run build` und `npm run lint` zu den Pflicht-Gates vor
 * jedem Push (siehe CLAUDE.md).
 *
 * Run:  node tools/verify-samples.mjs
 */

import fs   from 'fs';
import path from 'path';
import { execFileSync }   from 'child_process';
import { createHash }     from 'crypto';
import { fileURLToPath }  from 'url';
import {
  TECH, TECH_LAYOUT, LEVEL_GRUPPE_VON_TECH, LEVEL_GRUPPE_MAP,
  zaehleTechStats, migriereLevelAltlasten, berechneBoni,
} from '../src/data/research.js';
import { ALIAS_MAP } from '../src/data/curated/aliases.js';
import {
  berechneMiner, getExtraktorenFuer, fasseMinerZusammen, berechneMinerMitBrennstoff,
  hatAbbauQuelle,
} from '../src/utils/minerBerechnung.js';
import { energieFaktor, verschmutzungsFaktor } from '../src/utils/modulEffekte.js';
import {
  istVerbrenner, istElektrisch, getBrennstoffeFuer, getStandardBrennstoff,
  brennstoffRateProSekunde, brennstoffBedarfProSekunde,
} from '../src/utils/brennstoff.js';
import {
  getGlobaleMaschinenId, getEffektiveMaschinenId, baueMaschinenAuswahl,
} from '../src/utils/maschinenAuswahl.js';
import { berechneProduktion, berechneStromverbrauch, getBesteMaschineId, maschinenAnzahl, analysiereProduktion } from '../src/utils/berechnung.js';
import {
  getEffektiveRezeptId, getVorgabeRezeptId, getRezeptKandidaten, getRezeptWahlInfo,
  waehleRezept, baueRezeptAuswahl, REZEPT_TECH_TIEFE, VORGABE_ROHSTOFF,
} from '../src/utils/rezeptAuswahl.js';
import { REZEPT_VORGABEN } from '../src/data/curated/rezeptVorgaben.js';
import { REZEPTE_MAP as REZEPTE_MAP_APP, ITEM_TO_REZEPTE_IDS, ergibtFuer } from '../src/data/recipes.js';
import { berechnePlanKennzahlen } from '../src/utils/planErgebnis.js';
import { planZustand, encodePlan, decodePlan } from '../src/utils/planShare.js';
import { MASCHINEN_PER_TYPE } from '../src/data/gamedata-adapter.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO      = path.resolve(__dirname, '..');
const gd = JSON.parse(fs.readFileSync(path.join(REPO, 'src/data/gamedata.json'), 'utf8'));
const machinesGen = JSON.parse(fs.readFileSync(path.join(REPO, 'src/data/generated/machines.json'), 'utf8'));
const qualityGen  = JSON.parse(fs.readFileSync(path.join(REPO, 'src/data/generated/quality.json'), 'utf8'));

// App-Konvention (nicht Spielwert): welche Factorio-ID vertritt einen
// abstrakten App-Maschinentyp. Muss synchron zu src/data/machines.js
// ABSTRACT_STANDARD_ID sein — der Anti-Hardcode-Grep (Stichprobe 7) prüft
// keine Konventionen, nur Zahlen.
const ABSTRACT_STANDARD_ID = {
  assembler: 'assembling-machine-2', schmelzofen: 'electric-furnace',
  chemieanlage: 'chemical-plant',    oelraffinerie: 'oil-refinery',
  zentrifuge: 'centrifuge',          bergbau: 'electric-mining-drill',
  hochofen: 'foundry',               'em-anlage': 'electromagnetic-plant',
  biokammer: 'biochamber',           kryogenanlage: 'cryogenic-plant',
  beissernest: 'captive-biter-spawner',
  recycler: 'recycler',              raumplattform: 'space-platform-hub',
  crusher: 'crusher',
};

// SPEED_MACHINE und KW aus generated/ (keine hardcoded Werte hier).
// space-platform-hub ist im Dump kein Crafting-Prototyp — Fallback 1/0.
const SPEED_MACHINE = Object.fromEntries(
  Object.entries(ABSTRACT_STANDARD_ID).map(([abs, id]) => [abs, machinesGen.machines[id]?.crafting_speed ?? 1]),
);
const KW = Object.fromEntries(
  Object.entries(ABSTRACT_STANDARD_ID).map(([abs, id]) => [abs, machinesGen.machines[id]?.energy_usage_kw ?? 0]),
);

// Curated Quality-Multiplier-Formel (Wiki-Konvention).
function multiplierForLevel(level) {
  if (level === 0) return 1.0;
  if (level === 1) return 1.3;
  if (level === 2) return 1.6;
  if (level === 3) return 1.9;
  if (level >= 4) return 2.5;
  return 1.0;
}
const RECIPE_CAT_TO_ABSTRACT = {
  'crafting': 'assembler', 'advanced-crafting': 'assembler',
  'crafting-with-fluid': 'assembler', 'electronics': 'assembler',
  'smelting': 'schmelzofen', 'chemistry': 'chemieanlage',
  'oil-processing': 'oelraffinerie', 'centrifuging': 'zentrifuge',
  'metallurgy': 'hochofen', 'electromagnetics': 'em-anlage',
  'organic': 'biokammer', 'organic-or-assembling': 'biokammer',
  'captive-spawner-process': 'beissernest',
  'cryogenics': 'kryogenanlage', 'recycling-or-hand-crafting': 'recycler',
  'crushing': 'crusher', 'rocket-building': 'raumplattform',
};

// Quality-Formel (Factorio 2.1)
function qualityP(q, tier) {
  const c = Math.min(Math.max(q, 0), 1);
  if (tier <= 0) return 1 - c;
  if (tier >= 4) return c * 0.001;
  return c * 0.9 * Math.pow(0.1, tier - 1);
}

function findRecipe(id) { return gd.recipes[id]; }
function abstractFor(recipe) { return RECIPE_CAT_TO_ABSTRACT[recipe.category] ?? 'assembler'; }

// BFS über Rezeptkette; miningBonus + prodModulBonus optional.
// maschinenWahl überschreibt je abstraktem Typ die konkrete Factorio-Maschine
// (z. B. { schmelzofen: 'stone-furnace' }) — Geschwindigkeit, kW und
// Energiequelle kommen dann aus deren Prototyp. Ohne Angabe gilt
// ABSTRACT_STANDARD_ID wie bisher.
function berechne(rootId, rootRatePerSec, opts = {}) {
  const { miningBonus = 0, prodModulBonusPerMachine = {}, maschinenWahl = {} } = opts;
  const maschineFuer = (abs) => maschinenWahl[abs] ?? ABSTRACT_STANDARD_ID[abs];
  // per-item consumption rate in items/sec
  const consumption = {};
  let pending = { [rootId]: rootRatePerSec };
  while (Object.keys(pending).length) {
    const next = {};
    for (const [id, rate] of Object.entries(pending)) {
      consumption[id] = (consumption[id] ?? 0) + rate;
      const r = findRecipe(id);
      if (!r || r.energy_required === 0) continue;
      const abs = abstractFor(r);
      const prod = prodModulBonusPerMachine[abs] ?? 0;
      const ingrFactor = 1 / (1 + prod);
      const ergibt = r.results?.[0]?.amount ?? 1;
      for (const ing of r.ingredients ?? []) {
        if (ing.item === id) continue;
        const need = (ing.amount / ergibt) * rate * ingrFactor;
        next[ing.item] = (next[ing.item] ?? 0) + need;
      }
    }
    pending = next;
  }
  // machine counts per recipe id
  const rows = [];
  for (const [id, ratePerSec] of Object.entries(consumption)) {
    const r = findRecipe(id);
    if (!r || r.energy_required === 0) continue;
    const abs = abstractFor(r);
    const maschinenId = maschineFuer(abs);
    const proto = machinesGen.machines[maschinenId];
    let speed = proto?.crafting_speed ?? SPEED_MACHINE[abs] ?? 1;
    const prod = prodModulBonusPerMachine[abs] ?? 0;
    const ergibt = r.results?.[0]?.amount ?? 1;
    let basisRate = (ergibt * (1 + prod) / r.energy_required) * speed;
    if (abs === 'bergbau' && miningBonus > 0) basisRate *= (1 + miningBonus);
    const machines = Math.ceil(ratePerSec / basisRate);
    const kwPro = proto?.energy_usage_kw ?? KW[abs] ?? 0;
    rows.push({
      id, abs, maschinenId, ratePerSec, basisRatePerMachine: basisRate, machines,
      kw: kwPro * machines, kwProMaschine: kwPro,
      pollutionProMin: (proto?.emissions_per_minute?.pollution ?? 0) * machines,
    });
  }
  return { consumption, rows };
}

// Strom/Brennstoff-Weiche wie in berechneStromverbrauch: entscheidend ist
// energy_source.type der konkreten Maschine, geprüft mit derselben Funktion,
// die auch die App benutzt (istVerbrenner aus utils/brennstoff.js).
function teileStromUndBrennstoff(rows) {
  let stromKW = 0;
  const brennstoffTypen = {};
  for (const row of rows) {
    if (!istVerbrenner(row.maschinenId)) { stromKW += row.kw; continue; }
    const eintrag = brennstoffTypen[row.maschinenId] ??= {
      anzahl: 0, leistungKW: 0,
      effectivity: machinesGen.machines[row.maschinenId]?.energy_source?.effectivity ?? 1,
    };
    eintrag.anzahl     += row.machines;
    eintrag.leistungKW += row.kw;
  }
  return { stromKW, brennstoffTypen };
}

function line() { console.log('─'.repeat(78)); }
function fmt(n, d = 3) { return Number(n.toFixed(d)); }

// ═══════════════════════ Stichprobe 1: EC 60/min ═════════════════════════════
line();
console.log('STICHPROBE 1 — Elektronischer Schaltkreis 60/min, Bergbau-Prod +40 %');
console.log('  Setup: keine Module, Standard-Maschinen (Assembler 2 / E-Furnace / Miner)');
line();
const s1 = berechne('electronic-circuit', 60/60, { miningBonus: 0.40 });
for (const r of s1.rows) {
  console.log(`  ${r.id.padEnd(28)} rate=${fmt(r.ratePerSec*60,2)}/min → ${r.machines}× ${r.abs.padEnd(12)} @ ${fmt(r.basisRatePerMachine*60,2)}/min/M, kW=${fmt(r.kw,0)}`);
}
const s1kwTotal = s1.rows.reduce((s, r) => s + r.kw, 0);
console.log(`  Assembler/Furnace-kW: ${fmt(s1kwTotal,0)} kW`);
console.log();
console.log('  Bergbau (manuell, weil iron-ore/copper-ore in gamedata.json Rohstoffe sind):');
console.log('    electric-mining-drill: mining_speed 0.5 (Commit 1) → 30 Erz/min pro Miner');
const ironRateMin   = (s1.consumption['iron-ore']  ?? 0) * 60;
const copperRateMin = (s1.consumption['copper-ore']?? 0) * 60;
const baseMinerRatePerMin = 0.5 * 60; // 30 Erz/min
const boostedRate         = baseMinerRatePerMin * 1.4; // +40 %
console.log(`    iron-ore   ${fmt(ironRateMin,2)}/min → ohne Prod: ${Math.ceil(ironRateMin  /baseMinerRatePerMin)} Miner @ ${baseMinerRatePerMin}/min, mit +40%: ${Math.ceil(ironRateMin  /boostedRate)} Miner @ ${fmt(boostedRate,2)}/min`);
console.log(`    copper-ore ${fmt(copperRateMin,2)}/min → ohne Prod: ${Math.ceil(copperRateMin/baseMinerRatePerMin)} Miner @ ${baseMinerRatePerMin}/min, mit +40%: ${Math.ceil(copperRateMin/boostedRate)} Miner @ ${fmt(boostedRate,2)}/min`);
console.log();
console.log('  Referenz mit hoher Rate (300 EC/min) damit +40 % Aufrundungs-sichtbar wird:');
const s1big = berechne('electronic-circuit', 300/60, { miningBonus: 0.40 });
const ironBig   = (s1big.consumption['iron-ore']  ?? 0) * 60;
const copperBig = (s1big.consumption['copper-ore']?? 0) * 60;
console.log(`    iron-ore   ${fmt(ironBig,2)}/min → ohne Prod: ${Math.ceil(ironBig  /baseMinerRatePerMin)} Miner, mit +40%: ${Math.ceil(ironBig  /boostedRate)} Miner (Einsparung ${Math.ceil(ironBig  /baseMinerRatePerMin) - Math.ceil(ironBig  /boostedRate)})`);
console.log(`    copper-ore ${fmt(copperBig,2)}/min → ohne Prod: ${Math.ceil(copperBig/baseMinerRatePerMin)} Miner, mit +40%: ${Math.ceil(copperBig/boostedRate)} Miner (Einsparung ${Math.ceil(copperBig/baseMinerRatePerMin) - Math.ceil(copperBig/boostedRate)})`);

// ═══════════════════════ Stichprobe 2: Quality-Kette ══════════════════════════
line();
console.log('STICHPROBE 2 — 4× Quality-Modul-3 in Normal-Assembler (q = 4*0.025*1.0 = 0.10)');
line();

const failures = [];
function assertClose(label, actual, expected, tolerance = 1e-9) {
  const ok = Math.abs(actual - expected) < tolerance;
  if (!ok) failures.push(`${label}: expected ${expected}, got ${actual}`);
  return ok;
}

const q = 4 * 0.025 * 1.0;
const labels    = ['Normal', 'Uncommon', 'Rare', 'Epic', 'Legendary'];
const invariant = [0.90, 0.09, 0.009, 0.0009, 0.0001];
let sum = 0;
for (let t = 0; t <= 4; t++) {
  const p = qualityP(q, t);
  sum += p;
  const ok = assertClose(`Tier ${t} (${labels[t]}) @ q=0.10`, p, invariant[t]);
  console.log(`  P(Tier ${t} = ${labels[t].padEnd(10)}) = ${(p*100).toFixed(4).padStart(9)} %  ${ok ? '✓' : '✗ FAIL'}`);
}
assertClose('Summe @ q=0.10', sum, 1);
console.log(`  Summe = ${sum}`);
console.log(`  Ziel  = 90 / 9 / 0.9 / 0.09 / 0.01 %  ← Invariante aus Freigabe`);

// Bonus: Legendary-EM-Anlage (5 Slots, Q3-legendary, machine legendary)
line();
console.log('  Bonus: 5× Legendary-Q3 in Legendary-EM-Anlage');
console.log('  q = 5 * 0.025 * 2.5 (qualityModulMulti legendary) = 0.3125');
const qL = 5 * 0.025 * 2.5;
const invariantL = [1 - qL, qL * 0.9, qL * 0.9 * 0.1, qL * 0.9 * 0.01, qL * 0.001];
let sumL = 0;
for (let t = 0; t <= 4; t++) {
  const p = qualityP(qL, t);
  sumL += p;
  const ok = assertClose(`Tier ${t} (${labels[t]}) @ q=0.3125`, p, invariantL[t]);
  console.log(`  P(Tier ${t} = ${labels[t].padEnd(10)}) = ${(p*100).toFixed(4).padStart(9)} %  ${ok ? '✓' : '✗ FAIL'}`);
}
assertClose('Summe @ q=0.3125', sumL, 1);
console.log(`  Summe = ${sumL}`);

// ═══════════════════════ Stichprobe 3: EC mit Prod-Modulen ════════════════════
line();
console.log('STICHPROBE 3 — Elektronischer Schaltkreis 60/min mit 2× Prod-Modul-1 im Assembler');
console.log('  Prod-1: produktivitaet +0.04, speed -0.05, consumption +0.40');
console.log('  2× Prod-1 stacked additiv → prod +0.08 (Assembler-Modultyp)');
line();
const s3 = berechne('electronic-circuit', 60/60, {
  miningBonus: 0,
  prodModulBonusPerMachine: { assembler: 0.08 },
});
for (const r of s3.rows) {
  console.log(`  ${r.id.padEnd(28)} rate=${fmt(r.ratePerSec*60,2)}/min → ${r.machines}× ${r.abs.padEnd(12)}`);
}
console.log(`  Rohstoffe (rate/min): iron-ore=${fmt((s3.consumption['iron-ore']||0)*60,2)}, copper-ore=${fmt((s3.consumption['copper-ore']||0)*60,2)}`);
console.log(`  ↳ 8 % weniger Rohstoffe an Stellen wo Prod aktiv ist (nur EC-Assembler hier).`);
console.log(`  ↳ EC-Rate der Assembler unverändert 1/sec (Prod erhöht Output pro Zyklus,`);
console.log(`     nicht Zyklen/sec).`);
line();

// ═══════════════════════ Stichprobe 3b: Rotes Rezept (Advanced Circuit) ═══════
line();
console.log('STICHPROBE 3b — Rotes Rezept (advanced-circuit) 60/min');
console.log('  Erwartet: 2 EC + 2 Kunststoff + 4 Kabel, 6s in Assembler.');
line();
const s3b = berechne('advanced-circuit', 60/60, {});
for (const r of s3b.rows) {
  console.log(`  ${r.id.padEnd(28)} rate=${fmt(r.ratePerSec*60,2)}/min → ${r.machines}× ${r.abs.padEnd(12)} @ ${fmt(r.basisRatePerMachine*60,2)}/min/M`);
}
const acRec = gd.recipes['advanced-circuit'];
const acIng = (acRec?.ingredients ?? []).map(i => `${i.item}=${i.amount}`).sort().join(', ');
const acExp = 'copper-cable=4, electronic-circuit=2, plastic-bar=2';
assertEq('advanced-circuit ingredients', acIng, acExp);
assertEq('advanced-circuit energy',      acRec?.energy_required, 6);
console.log(`  ingredients=${acIng}   ${acIng===acExp ? '✓' : '✗ FAIL'}`);
console.log(`  energy_required=${acRec?.energy_required}s   ${acRec?.energy_required===6 ? '✓' : '✗ FAIL'}`);

// ═══════════════════════ Stichprobe 4: Tech-Zähl-Invariante ═══════════════════
line();
console.log('STICHPROBE 4 — zaehleTechStats: einzige Zählquelle für Header-Badge,');
console.log('  Baum-Toolbar und Filterleiste. Jede Änderung an dieser Funktion muss');
console.log('  in ALLEN drei Anzeigen ankommen.');
line();

function assertEq(label, actual, expected) {
  const ok = actual === expected;
  if (!ok) failures.push(`${label}: expected ${expected}, got ${actual}`);
  return ok;
}

// Anti-Regressions-Grep: keine Datei außer research.js darf noch eine eigene
// Filter-Zählung auf erforscht ausführen (IMMER_ERFORSCHT_IDS / IMMER_SICHTBAR
// waren die zwei Kopien, die auseinandergelaufen sind).
const CONSUMERS = ['src/App.jsx', 'src/components/ForschungsBaum.jsx', 'src/components/ForschungsGrid.jsx'];
for (const rel of CONSUMERS) {
  const src = fs.readFileSync(path.join(__dirname, '..', rel), 'utf8');
  const importsFn = /zaehleTechStats\b/.test(src);
  const eigeneFilterCopie = /IMMER_ERFORSCHT_IDS|IMMER_SICHTBAR/.test(src);
  const eigenerLengthFilter = /\[\.\.\.erforscht\]\.filter/.test(src);
  const ok = importsFn && !eigeneFilterCopie && !eigenerLengthFilter;
  console.log(`  ${rel.padEnd(42)} zaehleTechStats:${importsFn ? '✓' : '✗'}  eigene-copy:${eigeneFilterCopie ? '✗' : '✓'}  ${ok ? '✓' : '✗ FAIL'}`);
  if (!ok) failures.push(`${rel}: Konsument darf nur zaehleTechStats nutzen (keine Ad-hoc-Zählung)`);
}

// Numerische Invariante: verfuegbar + erforscht + gesperrt === gesamt
console.log();
console.log('  Summen-Invariante (verfuegbar + erforscht + gesperrt === gesamt):');
for (const [label, erforschtSet, infMap] of [
  ['leeres Set',            new Set(),                                                         new Map()],
  ['Init (IMMER_ERFORSCHT)', new Set(['automation-science-pack', 'steam-power', 'military']), new Map()],
  ['alle TECH-IDs',          new Set(TECH.map(t => t.id)),                                     new Map()],
]) {
  const s = zaehleTechStats(erforschtSet, infMap);
  const sum = s.verfuegbar + s.erforscht + s.gesperrt;
  const ok = assertEq(`Summe (${label})`, sum, s.gesamt);
  console.log(`    ${label.padEnd(24)} verf=${String(s.verfuegbar).padStart(3)} erf=${String(s.erforscht).padStart(3)} gesp=${String(s.gesperrt).padStart(3)} gesamt=${s.gesamt}  ${ok ? '✓' : '✗ FAIL'}`);
}

// Level-Gruppen-Semantik: Sub-Level einer Gruppe darf erforscht-Zähler nicht
// mehrfach hochzählen (das war die 117-vs-115-Ursache).
console.log();
console.log('  Level-Gruppe zählt als 1 Einheit, unabhängig vom erforschten Level:');
const gruppe = Object.values(LEVEL_GRUPPE_VON_TECH).find(g => g.gruppe.ids.length >= 3)?.gruppe;
if (gruppe) {
  const nurLevel1 = zaehleTechStats(new Set([gruppe.ids[0]]), new Map());
  const bisLevel3 = zaehleTechStats(new Set(gruppe.ids.slice(0, 3)), new Map());
  const okLvl = assertEq(`Level-1 vs Level-3 (${gruppe.id})`, nurLevel1.erforscht, bisLevel3.erforscht);
  console.log(`    Level 1 erforscht → erforscht=${nurLevel1.erforscht}`);
  console.log(`    Level 3 erforscht → erforscht=${bisLevel3.erforscht}   ${okLvl ? '✓ identisch' : '✗ FAIL (Level dürfen nicht extra zählen)'}`);
} else {
  console.log('    (keine Level-Gruppe mit >=3 Stufen gefunden — skipped)');
}

line();

// ═══════════════════════ Stichprobe 5: Quality-Multiplier Cross-Check ════════
line();
console.log('STICHPROBE 5 — Quality-Multiplier (curated) vs. Dump-Level');
console.log('  Multiplier 1.0/1.3/1.6/1.9/2.5 stehen nicht direkt im Prototyp;');
console.log('  Wiki-Konvention: level → multiplier. Bricht bei einem 2.1.x-Patch,');
console.log('  der die Level-Reihenfolge ändert, hier sofort auf.');
line();
const QUALITY_ORDER = ['normal','uncommon','rare','epic','legendary'];
const EXPECTED_MULT = { normal: 1.0, uncommon: 1.3, rare: 1.6, epic: 1.9, legendary: 2.5 };
for (const id of QUALITY_ORDER) {
  const proto = qualityGen.quality[id];
  const level = proto?.level;
  const mult  = multiplierForLevel(level);
  const exp   = EXPECTED_MULT[id];
  const ok    = assertClose(`Quality '${id}' level=${level} → multiplier`, mult, exp, 1e-9);
  console.log(`  ${id.padEnd(11)} dump-level=${level}  multiplier=${mult}   ${ok ? '✓' : '✗ FAIL (Wiki-Werte + Dump-Level driften)'}`);
}

// ═══════════════════════ Stichprobe 6: Idempotenz data:sync ═══════════════════
line();
console.log('STICHPROBE 6 — Idempotenz: extract-data.mjs --write zweimal → gleicher Hash');
line();

function hashDir(dir) {
  if (!fs.existsSync(dir)) return null;
  const files = fs.readdirSync(dir).filter(f => f.endsWith('.json')).sort();
  const h = createHash('sha256');
  for (const f of files) {
    const buf = fs.readFileSync(path.join(dir, f));
    // _meta.generatedAt ist Zeitstempel und ändert sich pro Lauf — ausblenden.
    const cleaned = buf.toString('utf8').replace(/"generatedAt": *"[^"]*"/g, '"generatedAt": "<ts>"');
    h.update(f);
    h.update(cleaned);
  }
  return h.digest('hex');
}

const genDir = path.join(REPO, 'src/data/generated');
const extract = path.join(REPO, 'tools/extract-data.mjs');

const hash1 = hashDir(genDir);
console.log(`  1. hash (bereits generiert):    ${hash1?.slice(0, 16)}…`);
execFileSync(process.execPath, [extract, '--write'], { cwd: REPO, stdio: 'pipe' });
const hash2 = hashDir(genDir);
console.log(`  2. hash (nach 1× data:sync):    ${hash2?.slice(0, 16)}…`);
execFileSync(process.execPath, [extract, '--write'], { cwd: REPO, stdio: 'pipe' });
const hash3 = hashDir(genDir);
console.log(`  3. hash (nach 2× data:sync):    ${hash3?.slice(0, 16)}…`);
assertEq('Idempotenz Lauf 2 vs 3', hash2, hash3);
console.log(`  Lauf 2 == Lauf 3 (bytegleich außer generatedAt):   ${hash2===hash3 ? '✓' : '✗ FAIL'}`);

// ═══════════════════════ Stichprobe 7: Anti-Hardcode-Grep ═════════════════════
line();
console.log('STICHPROBE 7 — Anti-Hardcode: keine Spielwert-Muster in src/*.js');
console.log('  außer src/data/generated/ und src/data/curated/. Regel-Setup:');
console.log('  → verbotenes Muster: [MASCHINEN.<KEY>]: <Zahl>');
console.log('  → verbotenes Muster: durchsatz: <Zahl>');
console.log('  → verbotenes Muster: Objekt-Literal { id: "…", speedBonus: <Zahl>, produktivitaet: <Zahl>, … }');
line();

function walkJs(dir, out) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      // Ausnahme-Ordner: generated (Pipeline-Output) + curated (bewusst kuratiert).
      if (full.includes(path.join('data', 'generated')) || full.includes(path.join('data', 'curated'))) continue;
      walkJs(full, out);
    } else if (/\.(js|jsx)$/.test(entry.name)) {
      out.push(full);
    }
  }
}

const FORBIDDEN_PATTERNS = [
  { name: '[MASCHINEN.X]: <Zahl>', re: /\[MASCHINEN\.\w+\]\s*:\s*-?\d[\d.]*\s*[,}]/ },
  { name: 'durchsatz: <Zahl>',     re: /durchsatz\s*:\s*\d+\s*[,}]/ },
  { name: 'Modul-Effekt-Literal',  re: /id:\s*['"](geschwindigkeit|produktivitaet|effizienz|qualitaet)-\d['"]\s*,[^}]*speedBonus\s*:\s*-?\d/ },
];

const jsFiles = [];
walkJs(path.join(REPO, 'src'), jsFiles);
let hardcodeHits = 0;
for (const f of jsFiles) {
  const src = fs.readFileSync(f, 'utf8');
  const rel = path.relative(REPO, f).replace(/\\/g, '/');
  for (const { name, re } of FORBIDDEN_PATTERNS) {
    const m = src.match(re);
    if (m) {
      console.log(`  ✗ ${rel}: ${name}  ← "${m[0].replace(/\n/g, ' ').slice(0, 60)}"`);
      failures.push(`hardcode in ${rel}: ${name}`);
      hardcodeHits++;
    }
  }
}
if (hardcodeHits === 0) {
  console.log(`  ✓ keine hartkodierten Spielwerte in ${jsFiles.length} src/**.js gefunden`);
}

// ════════════ Stichprobe 8: Forschungsstand → Bergbau-Produktivitätsbonus ═════
line();
console.log('STICHPROBE 8 — Forschungsstand → Bergbau-Produktivitätsbonus.');
console.log('  Prüft berechneBoni()/migriereLevelAltlasten() aus src/data/research.js —');
console.log('  denselben Pfad, den ForschungContext.boni nutzt (keine Kopie).');
console.log('  Der Dump kennt mining-productivity-1..3, wobei -3 unendlich ist:');
console.log('  Level 1–3 sind diskret, Level 4+ sind Extra-Level der Infinite-Gruppe.');
line();

const BERGBAU_FAELLE = [
  { titel: 'nichts erforscht',                    ids: [],                                     extra: null,                          erwartet: 0.0 },
  { titel: 'Level 1',                             ids: ['mining-productivity-1'],              extra: null,                          erwartet: 0.1 },
  { titel: 'Level 3 (diskretes Maximum)',         ids: ['mining-productivity-1', 'mining-productivity-2', 'mining-productivity-3'], extra: null, erwartet: 0.3 },
  { titel: 'Level 4 via Infinite-Extra',          ids: ['mining-productivity-1', 'mining-productivity-2', 'mining-productivity-3'], extra: ['mining-productivity', 1], erwartet: 0.4 },
  { titel: 'Level 8 via Infinite-Extra',          ids: ['mining-productivity-1', 'mining-productivity-2', 'mining-productivity-3'], extra: ['mining-productivity', 5], erwartet: 0.8 },
  // Regression R1: Altstand aus der Vor-Pipeline-Zeit (vier diskrete Techs).
  // Ohne Migration fiele "-4" durch das TECH_MAP-Lookup → still nur +30 %.
  { titel: 'Altstand mining-productivity-1..4',   ids: ['mining-productivity-1', 'mining-productivity-2', 'mining-productivity-3', 'mining-productivity-4'], extra: null, erwartet: 0.4 },
  { titel: 'Altstand nur mining-productivity-4',  ids: ['mining-productivity-4'],              extra: null,                          erwartet: 0.4 },
];

for (const fall of BERGBAU_FAELLE) {
  const erforscht = new Set(fall.ids);
  const infinite  = new Map(fall.extra ? [fall.extra] : []);
  migriereLevelAltlasten(erforscht, infinite);
  const { miningBonus } = berechneBoni(erforscht, infinite);
  const ok = Math.abs(miningBonus - fall.erwartet) < 1e-9;
  const pct = (v) => `+${(v * 100).toFixed(0).padStart(3)} %`;
  console.log(`  ${fall.titel.padEnd(34)} → ${pct(miningBonus)} (erwartet ${pct(fall.erwartet)})   ${ok ? '✓' : '✗ FAIL'}`);
  if (!ok) failures.push(`Bergbau-Bonus "${fall.titel}": ${miningBonus} statt ${fall.erwartet}`);
}

// Die Zahl der Levels darf nicht hartkodiert sein — sie folgt aus dem Dump.
const MP_GRUPPE = LEVEL_GRUPPE_MAP['mining-productivity'];
if (!MP_GRUPPE) {
  console.log('  ✗ Level-Gruppe "mining-productivity" fehlt');
  failures.push('Level-Gruppe mining-productivity fehlt');
} else {
  const letzteInfinit = TECH.find(t => t.id === MP_GRUPPE.ids[MP_GRUPPE.ids.length - 1])?.is_infinite;
  console.log(`\n  Gruppe aus Dump: ids=[${MP_GRUPPE.ids.join(', ')}]  isInfinite=${MP_GRUPPE.isInfinite}`);
  const ok = MP_GRUPPE.isInfinite && letzteInfinit;
  console.log(`  letzte Tech der Gruppe ist die unendliche:   ${ok ? '✓' : '✗ FAIL'}`);
  if (!ok) failures.push('mining-productivity: letzte Tech ist nicht unendlich');
}

// ═══════════ Stichprobe 9: Icon-Referenzen existieren UND sind versioniert ════
line();
console.log('STICHPROBE 9 — Jedes von der App referenzierte Icon muss existieren');
console.log('  UND von git versioniert sein. Nur-lokal vorhandene Icons (vom');
console.log('  Icon-Extractor erzeugt, nie committet) liefern im Deploy 404 und');
console.log('  hinterlassen leere Slots — lokal faellt das nicht auf.');
line();

const iconRefs = new Map(); // url → [Herkunft]
const merke = (url, herkunft) => {
  if (!url) return;
  if (!iconRefs.has(url)) iconRefs.set(url, []);
  iconRefs.get(url).push(herkunft);
};
for (const it of Object.values(gd.items))        merke(it.icon, `item:${it.id}`);
for (const m  of Object.values(gd.machines))     merke(m.icon,  `machine:${m.id}`);
for (const t  of Object.values(gd.technologies)) merke(t.icon,  `tech:${t.id}`);

// Zusaetzlich: Icons, die nicht aus gamedata stammen, sondern in src/ fest
// referenziert werden (z. B. Planeten-Auswahl, Recycler/Raumplattform-Pfade).
const srcIconPfade = new Set();
for (const f of jsFiles) {
  const src = fs.readFileSync(f, 'utf8');
  for (const m of src.matchAll(/['"](\/images\/icons\/[^'"]+\.png)['"]/g)) {
    srcIconPfade.add(m[1]);
    merke(m[1], path.relative(REPO, f).replace(/\\/g, '/'));
  }
}

let gitTracked = null;
try {
  gitTracked = new Set(
    execFileSync('git', ['ls-files', 'public/images/icons'], { cwd: REPO, maxBuffer: 1 << 28 })
      .toString().split(/\r?\n/).filter(Boolean),
  );
} catch {
  console.log('  ⚠ git nicht verfuegbar — nur Existenz auf der Platte wird geprueft');
}

let fehltAufPlatte = 0, fehltInGit = 0;
for (const [url, herkunft] of iconRefs) {
  const rel  = 'public' + url;
  const disk = path.join(REPO, rel);
  if (!fs.existsSync(disk)) {
    console.log(`  ✗ fehlt auf der Platte: ${url}   ← ${herkunft.slice(0, 3).join(', ')}`);
    failures.push(`Icon fehlt: ${url}`);
    fehltAufPlatte++;
  } else if (gitTracked && !gitTracked.has(rel.replace(/\\/g, '/'))) {
    console.log(`  ✗ nicht in git (404 im Deploy): ${url}   ← ${herkunft.slice(0, 3).join(', ')}`);
    failures.push(`Icon nicht versioniert: ${url}`);
    fehltInGit++;
  }
}
console.log(`  referenzierte Icon-Pfade: ${iconRefs.size}  (davon ${srcIconPfade.size} direkt aus src/)`);
if (fehltAufPlatte === 0 && fehltInGit === 0) {
  console.log(`  ✓ alle ${iconRefs.size} referenzierten Icons existieren und sind versioniert`);
} else {
  console.log(`  ✗ ${fehltAufPlatte} fehlen auf der Platte, ${fehltInGit} sind nicht versioniert`);
}

// ═════════ Stichprobe 10: Alias-Ziele sind auf Rezepte auflösbar ══════════════
line();
console.log('STICHPROBE 10 — Jedes Ziel in src/data/curated/aliases.js muss ein');
console.log('  existierendes Rezept in den generierten Daten sein. Die Suche in');
console.log('  ProduktAuswahl vergleicht Alias-Ziele gegen Rezept-IDs (r.id ===');
console.log('  aliasId) — ein nicht auflösbares Ziel ist ein stiller Blindgänger:');
console.log('  der Alias existiert, findet aber nie etwas.');
line();

const recipesGen = JSON.parse(fs.readFileSync(path.join(REPO, 'src/data/generated/recipes.json'), 'utf8'));
const REZEPT_IDS = new Set(Object.keys(recipesGen.recipes ?? recipesGen));
const itemsGen   = JSON.parse(fs.readFileSync(path.join(REPO, 'src/data/generated/items.json'), 'utf8'));
const ITEM_IDS   = new Set(Object.keys(itemsGen.items ?? itemsGen));

// Ziel → Alias-Schlüssel, die darauf zeigen (für aussagekräftige Fehlermeldung)
const zielZuSchluessel = new Map();
for (const [schluessel, ziel] of Object.entries(ALIAS_MAP)) {
  if (!zielZuSchluessel.has(ziel)) zielZuSchluessel.set(ziel, []);
  zielZuSchluessel.get(ziel).push(schluessel);
}

let aliasKaputt = 0;
for (const [ziel, schluessel] of zielZuSchluessel) {
  if (REZEPT_IDS.has(ziel)) continue;
  aliasKaputt++;
  // Nur-Item-Treffer separat melden: das ist der haeufigste Tippfehler-Fall
  // (Item existiert, gleichnamiges Rezept nicht).
  const zusatz = ITEM_IDS.has(ziel)
    ? 'existiert nur als Item, nicht als Rezept'
    : 'weder Rezept noch Item';
  console.log(`  ✗ "${ziel}" → ${zusatz}`);
  console.log(`      betroffene Aliase: ${schluessel.map(k => `"${k}"`).join(', ')}`);
  failures.push(`Alias-Ziel nicht auflösbar: ${ziel} (${schluessel.join(', ')})`);
}
if (aliasKaputt === 0) {
  console.log(`  ✓ alle ${zielZuSchluessel.size} Alias-Ziele aus ${Object.keys(ALIAS_MAP).length} Schlüsseln sind gültige Rezepte`);
}

// ════════════ Stichprobe 11: Miner-Zahlen je Rohstoff und Bonus ═══════════════
line();
console.log('STICHPROBE 11 — Abbaumaschinen je Rohstoff. Prueft berechneMiner()');
console.log('  aus src/utils/minerBerechnung.js — denselben Pfad, den die');
console.log('  Rohstoff-Tabelle nutzt (keine Kopie). Die Rohstoff-Raten kommen');
console.log('  aus der BFS-Nachbildung oben, die Maschinenzahl ist nachgelagert.');
line();

// Rohstoff-Raten aus der Kette holen, statt sie hinzuschreiben.
function rohstoffRate(rootId, ratePerSec, itemId) {
  const { consumption } = berechne(rootId, ratePerSec);
  return consumption[itemId] ?? 0;
}

const MINER_FAELLE = [
  { titel: 'EC  60/min, ohne Bonus',   ecProMin:  60, bonus: 0,   drill: 'electric-mining-drill', eisen:  2, kupfer:  3 },
  { titel: 'EC  60/min, +40 %',        ecProMin:  60, bonus: 0.4, drill: 'electric-mining-drill', eisen:  2, kupfer:  3 },
  { titel: 'EC 300/min, ohne Bonus',   ecProMin: 300, bonus: 0,   drill: 'electric-mining-drill', eisen: 10, kupfer: 15 },
  { titel: 'EC 300/min, +40 %',        ecProMin: 300, bonus: 0.4, drill: 'electric-mining-drill', eisen:  8, kupfer: 11 },
  // Grosser Erzfoerderer: mining_speed 2.5 statt 0.5 → 2.5 / 1 s x 1 Erz
  // x 1.4 = 3.50/s je Maschine. Eisen 5/s → 2, Kupfer 7.5/s → 3.
  { titel: 'EC 300/min, +40 %, Grosser Erzfoerderer',
    ecProMin: 300, bonus: 0.4, drill: 'big-mining-drill',      eisen:  2, kupfer:  3 },
];

for (const f of MINER_FAELLE) {
  const rateSek = f.ecProMin / 60;
  const eisenRate  = rohstoffRate('electronic-circuit', rateSek, 'iron-ore');
  const kupferRate = rohstoffRate('electronic-circuit', rateSek, 'copper-ore');
  const fe = berechneMiner('iron-ore',   eisenRate,  { miningBonus: f.bonus, extraktorId: f.drill });
  const cu = berechneMiner('copper-ore', kupferRate, { miningBonus: f.bonus, extraktorId: f.drill });
  const ok = fe.anzahl === f.eisen && cu.anzahl === f.kupfer;
  console.log(`  ${f.titel.padEnd(38)} Erz/s je Maschine ${fmt(fe.ratePerMaschine, 2)}`);
  console.log(`  ${''.padEnd(38)} Eisen ${String(fe.anzahl).padStart(2)} (erwartet ${String(f.eisen).padStart(2)}), ` +
              `Kupfer ${String(cu.anzahl).padStart(2)} (erwartet ${String(f.kupfer).padStart(2)})   ${ok ? '✓' : '✗ FAIL'}`);
  if (!ok) failures.push(`Miner "${f.titel}": Eisen ${fe.anzahl}/${f.eisen}, Kupfer ${cu.anzahl}/${f.kupfer}`);
}

// Kategorie-Regeln: welcher Extraktor darf welchen Rohstoff foerdern.
console.log('');
const KATEGORIE_FAELLE = [
  { item: 'iron-ore',     erwartet: ['big-mining-drill', 'burner-mining-drill', 'electric-mining-drill'] },
  { item: 'tungsten-ore', erwartet: ['big-mining-drill'] },
  { item: 'crude-oil',    erwartet: ['pumpjack'] },
  { item: 'water',        erwartet: ['offshore-pump'] },
  { item: 'petroleum-gas', erwartet: [] },
];
for (const f of KATEGORIE_FAELLE) {
  const ist = getExtraktorenFuer(f.item).map(m => m.id).sort();
  const ok  = JSON.stringify(ist) === JSON.stringify([...f.erwartet].sort());
  console.log(`  zulaessig fuer ${f.item.padEnd(15)} ${(ist.join(', ') || '—').padEnd(58)} ${ok ? '✓' : '✗ FAIL'}`);
  if (!ok) failures.push(`Extraktoren fuer ${f.item}: ${ist.join(',')} statt ${f.erwartet.join(',')}`);
}

// Uranerz meldet den Schwefelsaeure-Bedarf unveraendert aus dem Dump.
const uran = berechneMiner('uranium-ore', 1, { miningBonus: 0 });
const uranOk = uran?.benoetigtesFluid?.item === 'sulfuric-acid' && uran.benoetigtesFluid.amount === 10;
console.log(`\n  Uranerz meldet Abbau-Input ${uran?.benoetigtesFluid?.item} x${uran?.benoetigtesFluid?.amount}   ${uranOk ? '✓' : '✗ FAIL'}`);
if (!uranOk) failures.push('Uranerz: required_fluid fehlt oder weicht ab');

// Ergiebigkeit wirkt nur auf Fluide, nicht auf feste Erze.
const oel50  = berechneMiner('crude-oil', 100, { ergiebigkeit: 0.5 });
const oel100 = berechneMiner('crude-oil', 100, { ergiebigkeit: 1 });
const fe50   = berechneMiner('iron-ore',  100, { ergiebigkeit: 0.5 });
const fe100  = berechneMiner('iron-ore',  100, { ergiebigkeit: 1 });
const ergOk  = oel50.ratePerMaschine === oel100.ratePerMaschine / 2
            && fe50.ratePerMaschine === fe100.ratePerMaschine;
console.log(`  Ergiebigkeit 50 %: Rohoel ${fmt(oel100.ratePerMaschine, 2)} → ${fmt(oel50.ratePerMaschine, 2)}/s, ` +
            `Eisen unveraendert ${fmt(fe50.ratePerMaschine, 2)}/s   ${ergOk ? '✓' : '✗ FAIL'}`);
if (!ergOk) failures.push('Ergiebigkeit wirkt nicht nur auf Fluide');

// ═══════ Stichprobe 12: Frei-Modus rechnet ohne jeden Techtree-Einfluss ═══════
line();
console.log('STICHPROBE 12 — Frei-Modus vs. Techtree-Modus im selben Lauf.');
console.log('  Frei heisst: keine Forschungsboni, keine gesperrten Rezepte.');
console.log('  Geprueft wird die Modus-Weiche aus ForschungContext nachgebildet');
console.log('  (effektiveBoni = Frei ? 0 : Forschungsstand) plus ihre Wirkung auf');
console.log('  Miner-Zahlen und Maschinen-Rechnung — beide Modi nebeneinander,');
console.log('  damit ein Regress in genau einem Modus sofort auffaellt.');
line();

// Forschungsstand mit Bergbau-Produktivitaet Level 4 (= +40 %).
const FREI_ERFORSCHT = new Set([
  'mining-productivity-1', 'mining-productivity-2', 'mining-productivity-3', 'mining-productivity-4',
]);
const freiInfinite = new Map();
migriereLevelAltlasten(FREI_ERFORSCHT, freiInfinite);
const boniForscht = berechneBoni(FREI_ERFORSCHT, freiInfinite);

// Die Weiche selbst — identisch zu effektiveBoni in ForschungContext.
const KEINE_BONI_REF = { miningBonus: 0, assemblerBonus: 0 };
const effektiveBoniFuer = (techtreeModus) => (techtreeModus ? boniForscht : KEINE_BONI_REF);

const MODI = [
  { modus: 'Techtree', techtreeModus: true,  bonus: 0.4, eisen:  8, kupfer: 11 },
  { modus: 'Frei',     techtreeModus: false, bonus: 0,   eisen: 10, kupfer: 15 },
];

const ecRateSek = 300 / 60;
const eisenRateFrei  = berechne('electronic-circuit', ecRateSek).consumption['iron-ore']   ?? 0;
const kupferRateFrei = berechne('electronic-circuit', ecRateSek).consumption['copper-ore'] ?? 0;

for (const m of MODI) {
  const eff = effektiveBoniFuer(m.techtreeModus);
  const bonusOk = Math.abs(eff.miningBonus - m.bonus) < 1e-9;
  const fe = berechneMiner('iron-ore',   eisenRateFrei,  { miningBonus: eff.miningBonus });
  const cu = berechneMiner('copper-ore', kupferRateFrei, { miningBonus: eff.miningBonus });
  const minerOk = fe.anzahl === m.eisen && cu.anzahl === m.kupfer;
  console.log(`  ${m.modus.padEnd(9)} Bergbau-Bonus ${String((eff.miningBonus * 100).toFixed(0)).padStart(3)} % (erwartet ${(m.bonus * 100).toFixed(0)} %)   ${bonusOk ? '✓' : '✗ FAIL'}`);
  console.log(`  ${''.padEnd(9)} EC 300/min → Eisen ${String(fe.anzahl).padStart(2)}, Kupfer ${String(cu.anzahl).padStart(2)} ` +
              `(erwartet ${m.eisen}/${m.kupfer})   ${minerOk ? '✓' : '✗ FAIL'}`);
  if (!bonusOk)  failures.push(`Frei/Techtree: Bonus im Modus ${m.modus} ist ${eff.miningBonus} statt ${m.bonus}`);
  if (!minerOk)  failures.push(`Frei/Techtree: Miner im Modus ${m.modus} ${fe.anzahl}/${cu.anzahl} statt ${m.eisen}/${m.kupfer}`);
}

// Die beiden Modi muessen sich unterscheiden — sonst greift die Weiche nicht.
const unterschied = effektiveBoniFuer(true).miningBonus !== effektiveBoniFuer(false).miningBonus;
console.log(`\n  Beide Modi liefern verschiedene Boni   ${unterschied ? '✓' : '✗ FAIL'}`);
if (!unterschied) failures.push('Frei- und Techtree-Modus liefern denselben Bonus');

// Rezept-Freischaltung: im Frei-Modus ist nichts gesperrt.
const gesperrt = new Set();
for (const tech of Object.values(gd.technologies)) {
  for (const rid of tech.unlocks_recipes ?? []) gesperrt.add(rid);
}
const istRezeptFreigeschaltetFuer = (techtreeModus, freigeschaltet) =>
  (rid) => !techtreeModus || freigeschaltet.has(rid);

const nichtsErforscht = new Set();
const freiOffen     = [...gesperrt].filter(rid => istRezeptFreigeschaltetFuer(false, nichtsErforscht)(rid)).length;
const techtreeOffen = [...gesperrt].filter(rid => istRezeptFreigeschaltetFuer(true,  nichtsErforscht)(rid)).length;
const rezepteOk = freiOffen === gesperrt.size && techtreeOffen === 0;
console.log(`  Tech-gesperrte Rezepte gesamt: ${gesperrt.size}`);
console.log(`  davon waehlbar — Frei ${freiOffen}, Techtree ohne Forschung ${techtreeOffen}   ${rezepteOk ? '✓' : '✗ FAIL'}`);
if (!rezepteOk) failures.push(`Rezept-Freischaltung: Frei ${freiOffen}/${gesperrt.size}, Techtree ${techtreeOffen}/0`);

// ═══════ Stichprobe 13: Module in Abbaumaschinen ══════════════════════════════
line();
console.log('STICHPROBE 13 — Module in Abbaumaschinen. Prueft berechneMiner()');
console.log('  mit modulBoni und die geteilten Faktoren aus utils/modulEffekte.js,');
console.log('  die seit dieser Aenderung auch die Haupttabelle nutzt.');
console.log('  Modul-Effekte kommen aus generated/modules.json; die App-ID-');
console.log('  Zuordnung in src/data/modules.js ist nicht Node-ladbar und hier');
console.log('  nicht mit abgedeckt — der Rechenweg dahinter schon.');
line();

const modulesGen13 = JSON.parse(fs.readFileSync(path.join(REPO, 'src/data/generated/modules.json'), 'utf8')).modules;
const modulBonusVon = (factorioId, anzahl) => {
  const e = modulesGen13[factorioId]?.effect ?? {};
  return {
    speedBonus:     (e.speed        ?? 0) * anzahl,
    produktivitaet: (e.productivity ?? 0) * anzahl,
    energyBonus:    (e.consumption  ?? 0) * anzahl,
    pollutionBonus: (e.pollution    ?? 0) * anzahl,
  };
};

const DRILL13 = 'electric-mining-drill';
const ecRate13    = 300 / 60;
const eisenRate13  = berechne('electronic-circuit', ecRate13).consumption['iron-ore']   ?? 0;
const kupferRate13 = berechne('electronic-circuit', ecRate13).consumption['copper-ore'] ?? 0;

const MODUL_FAELLE = [
  { titel: '(a) ohne Module',              modul: null,                   anzahl: 0,
    rate: 0.7,    eisen:  8, kupfer: 11, kw:  90, verschmutzung:  80 },
  { titel: '(b) 3x Geschwindigkeitsmodul 3', modul: 'speed-module-3',       anzahl: 3,
    rate: 1.75,   eisen:  3, kupfer:  5, kw: 279, verschmutzung:  93 },
  { titel: '(c) 3x Produktivitaetsmodul 3',  modul: 'productivity-module-3', anzahl: 3,
    rate: 0.4675, eisen: 11, kupfer: 17, kw: 306, verschmutzung: 486.2 },
  // Kappe: -150 % Verbrauch wird auf Faktor 0.2 begrenzt (-80 %).
  { titel: '(d) 3x Effizienzmodul 3',        modul: 'efficiency-module-3',   anzahl: 3,
    rate: 0.7,    eisen:  8, kupfer: 11, kw:  18, verschmutzung:  16 },
];

for (const f of MODUL_FAELLE) {
  const mb = f.modul ? { [DRILL13]: modulBonusVon(f.modul, f.anzahl) } : {};
  const opts = { miningBonus: 0.4, extraktorId: DRILL13, modulBoni: mb };
  const fe = berechneMiner('iron-ore',   eisenRate13,  opts);
  const cu = berechneMiner('copper-ore', kupferRate13, opts);

  const nah = (a, b) => Math.abs(a - b) < 1e-6;
  const ok = nah(fe.ratePerMaschine, f.rate)
          && fe.anzahl === f.eisen && cu.anzahl === f.kupfer
          && nah(fe.kwProMaschine, f.kw)
          && nah(fe.pollutionProMin, f.verschmutzung);

  console.log(`  ${f.titel.padEnd(30)} ${fmt(fe.ratePerMaschine, 4).toString().padStart(6)}/s  ` +
              `Eisen ${String(fe.anzahl).padStart(2)}, Kupfer ${String(cu.anzahl).padStart(2)}  ` +
              `${String(fmt(fe.kwProMaschine, 1)).padStart(5)} kW  ` +
              `${String(fmt(fe.pollutionProMin, 1)).padStart(6)}/min   ${ok ? '✓' : '✗ FAIL'}`);
  if (!ok) {
    failures.push(`Miner-Module "${f.titel}": rate ${fe.ratePerMaschine} (soll ${f.rate}), ` +
      `${fe.anzahl}/${cu.anzahl} (soll ${f.eisen}/${f.kupfer}), ` +
      `${fe.kwProMaschine} kW (soll ${f.kw}), ${fe.pollutionProMin}/min (soll ${f.verschmutzung})`);
  }
}

console.log('\n  Fall (a) muss dem Bestand aus Stichprobe 11 entsprechen (8/11).');
console.log('  Produktivitaetsmodule kosten im Erzfoerderer Durchsatz: -45 % Tempo');
console.log('  gegen +30 % Produktivitaet, die Maschinenzahl steigt also von 8 auf 11.');

// Die geteilten Faktoren einzeln.
const kappeOk   = energieFaktor(-1.5) === 0.2 && energieFaktor(-0.1) === 0.9 && energieFaktor(2.4) === 3.4;
const verschmOk = Math.abs(verschmutzungsFaktor(0.3, 2.4) - 4.42) < 1e-9;
console.log(`\n  energieFaktor: -150 % → ${energieFaktor(-1.5)} (Kappe), -10 % → ${energieFaktor(-0.1)}, +240 % → ${energieFaktor(2.4)}   ${kappeOk ? '✓' : '✗ FAIL'}`);
console.log(`  verschmutzungsFaktor(pollution +30 %, energie +240 %) = ${fmt(verschmutzungsFaktor(0.3, 2.4), 3)}   ${verschmOk ? '✓' : '✗ FAIL'}`);
if (!kappeOk)   failures.push('energieFaktor: Kappe oder Skalierung falsch');
if (!verschmOk) failures.push('verschmutzungsFaktor falsch');

line();

// ══════════════ Stichprobe 14: Verbrenner ziehen Brennstoff, keinen Strom ═════
line();
console.log('STICHPROBE 14 — Verbrenner-Maschinen. Prueft die Weiche ueber');
console.log('  energy_source.type (istVerbrenner) und die Brennstoff-Formel aus');
console.log('  utils/brennstoff.js — denselben Rechenweg, den Stromtabelle und');
console.log('  Rohstoffzeilen benutzen.');
console.log('');
console.log('    Items/s je Maschine = energy_usage_kw / (fuel_value_mj x 1000 x effectivity)');
line();

const KOHLE = getStandardBrennstoff('stone-furnace');
const kohleOk = KOHLE?.id === 'coal' && KOHLE.fuel_value_mj === 4;
console.log(`  Vorauswahl Steinofen: ${KOHLE?.id} (${KOHLE?.fuel_value_mj} MJ)   ${kohleOk ? '✓' : '✗ FAIL'}`);
if (!kohleOk) failures.push(`Standard-Brennstoff Steinofen ist ${KOHLE?.id}, erwartet coal mit 4 MJ`);

// Auswahl kommt ausschliesslich aus den Daten: fuel_category muss passen.
const kategorienOk = getBrennstoffeFuer('stone-furnace').every(b => b.fuel_category === 'chemical')
  && getBrennstoffeFuer('biochamber').every(b => b.fuel_category === 'nutrients')
  && getBrennstoffeFuer('electric-furnace').length === 0;
console.log(`  Brennstoffliste folgt fuel_categories (Ofen chemical, Biokammer nutrients,`);
console.log(`  Elektro-Ofen leer)   ${kategorienOk ? '✓' : '✗ FAIL'}`);
if (!kategorienOk) failures.push('getBrennstoffeFuer respektiert fuel_categories nicht');

// ── (a) Elektro-Schmelze: Regressionsschutz ──────────────────────────────────
const s14a = berechne('electronic-circuit', 60 / 60, {});
const a14   = teileStromUndBrennstoff(s14a.rows);
const s14aOefen = s14a.rows.filter(r => r.abs === 'schmelzofen').reduce((s, r) => s + r.machines, 0);
// Erwartung wie Stichprobe 1: 2 Assembler a 150 kW + 5 Elektro-Oefen a 180 kW.
const a14Soll = 2 * 150 + 5 * 180;
const a14Ok = a14.stromKW === a14Soll
  && Object.keys(a14.brennstoffTypen).length === 0
  && s14aOefen === 5;
console.log(`\n  (a) Elektro-Schmelze  ${s14aOefen} Oefen, Strom ${a14.stromKW} kW (erwartet ${a14Soll}), ` +
            `Brennstoff-Typen ${Object.keys(a14.brennstoffTypen).length} (erwartet 0)   ${a14Ok ? '✓' : '✗ FAIL'}`);
console.log('      Regressionsschutz: identisch zu Stichprobe 1 (1200 kW Assembler+Oefen).');
if (!a14Ok) failures.push(`Elektro-Schmelze: ${a14.stromKW} kW statt ${a14Soll}, Verbrenner ${Object.keys(a14.brennstoffTypen).length}`);

// ── (b) Derselbe Plan mit Steinofen ──────────────────────────────────────────
const s14b = berechne('electronic-circuit', 60 / 60, { maschinenWahl: { schmelzofen: 'stone-furnace' } });
const b14  = teileStromUndBrennstoff(s14b.rows);
const b14Bedarf = brennstoffBedarfProSekunde(b14.brennstoffTypen, {});
const s14bOefen = b14.brennstoffTypen['stone-furnace']?.anzahl ?? 0;

// Longhand-Erwartung, unabhaengig vom Util gerechnet:
//   Steinofen speed 1, iron-plate/copper-plate energy_required 3.2 s
//   -> 1/3.2 = 0.3125 Platten/s je Ofen
//   Eisen  60/min = 1.0/s   -> ceil(1.0 / 0.3125) = ceil(3.2) = 4 Oefen
//   Kupfer 90/min = 1.5/s   -> ceil(1.5 / 0.3125) = ceil(4.8) = 5 Oefen
const b14OefenSoll = Math.ceil(1.0 / (1 / 3.2)) + Math.ceil(1.5 / (1 / 3.2));
//   9 Oefen x 90 kW = 810 kW Brennstoffleistung
//   810 / (4 MJ x 1000 x 1) = 0.2025 Kohle/s = 12.15 Kohle/min
const b14KohleSoll = (b14OefenSoll * 90) / (4 * 1000 * 1);
const b14PollSoll  = b14OefenSoll * 2;   // stone-furnace emissions_per_minute 2
const b14Poll = s14b.rows.filter(r => r.maschinenId === 'stone-furnace').reduce((s, r) => s + r.pollutionProMin, 0);

const b14Ok = s14bOefen === b14OefenSoll
  && Math.abs((b14Bedarf.coal ?? 0) - b14KohleSoll) < 1e-9
  && b14.stromKW === 2 * 150
  && Math.abs(b14Poll - b14PollSoll) < 1e-9;
console.log(`\n  (b) Steinofen         ${s14bOefen} Oefen (erwartet ${b14OefenSoll}), ` +
            `Strom ${b14.stromKW} kW (erwartet ${2 * 150}, nur Assembler)`);
console.log(`      Kohle ${fmt((b14Bedarf.coal ?? 0) * 60, 3)}/min (erwartet ${fmt(b14KohleSoll * 60, 3)}), ` +
            `Verschmutzung ${fmt(b14Poll, 1)}/min (erwartet ${b14PollSoll})   ${b14Ok ? '✓' : '✗ FAIL'}`);
console.log('      Die 810 kW der Oefen verschwinden nicht — sie werden zu Kohle.');
if (!b14Ok) {
  failures.push(`Steinofen-Plan: ${s14bOefen} Oefen (soll ${b14OefenSoll}), ` +
    `Kohle ${b14Bedarf.coal} (soll ${b14KohleSoll}), Strom ${b14.stromKW} (soll ${2 * 150}), ` +
    `Verschmutzung ${b14Poll} (soll ${b14PollSoll})`);
}

// Kohle wird wie jeder andere Rohstoff abgebaut: der Bedarf aus (b) landet in
// der Miner-Rechnung und bringt Strom fuer den Elektrischen Erzfoerderer zurueck.
const b14Miner = berechneMinerMitBrennstoff(
  Object.entries(s14b.consumption)
    .filter(([id]) => !findRecipe(id) || findRecipe(id).energy_required === 0)
    .map(([id, rateProSek]) => ({ id, rateProSek })),
  b14Bedarf,
  {},
);
const b14KohleMiner = b14Miner.minerZeilen.coal;
const b14KohleMinerSoll = Math.ceil(b14KohleSoll / 0.5);  // electric-mining-drill 0.5 Erz/s
const b14MinerOk = !!b14KohleMiner
  && b14KohleMiner.anzahl === b14KohleMinerSoll
  && b14KohleMiner.extraktor.id === 'electric-mining-drill'
  && b14Miner.konvergiert;
console.log(`      Kohle-Abbau: ${b14KohleMiner?.anzahl} x ${b14KohleMiner?.extraktor.id} ` +
            `(erwartet ${b14KohleMinerSoll})   ${b14MinerOk ? '✓' : '✗ FAIL'}`);
if (!b14MinerOk) failures.push(`Kohlebedarf erreicht die Miner-Rechnung nicht: ${b14KohleMiner?.anzahl} statt ${b14KohleMinerSoll}`);

// ── (c) Befeuerter Erzfoerderer als Abbau-Maschine ───────────────────────────
// Eisenerz-Rate aus (a): 60/min = 1.0/s.
const c14Rate  = s14a.consumption['iron-ore'] ?? 0;
const c14Zeile = berechneMiner('iron-ore', c14Rate, { extraktorId: 'burner-mining-drill' });
const c14Summe = fasseMinerZusammen({ 'iron-ore': c14Zeile });
const c14Bedarf = brennstoffBedarfProSekunde(c14Summe.brennstoffTypen, {});

//   burner-mining-drill: mining_speed 0.25 / mining_time 1 = 0.25 Erz/s
//   1.0 / 0.25 = 4 Foerderer
//   4 x 150 kW / (4 MJ x 1000) = 0.15 Kohle/s = 9 Kohle/min
//   Verschmutzung 4 x 12 = 48/min — sie entfaellt NICHT mit dem Strom
const c14AnzahlSoll = Math.ceil(c14Rate / 0.25);
const c14KohleSoll  = (c14AnzahlSoll * 150) / (4 * 1000);
const c14PollSoll   = c14AnzahlSoll * 12;
const c14Ok = c14Zeile.anzahl === c14AnzahlSoll
  && Object.keys(c14Summe.perTyp).length === 0
  && c14Summe.gesamtKW === 0
  && Math.abs((c14Bedarf.coal ?? 0) - c14KohleSoll) < 1e-9
  && Math.abs(c14Summe.gesamtPollutionProMin - c14PollSoll) < 1e-9;
console.log(`\n  (c) Befeuerter Erzfoerderer  ${c14Zeile.anzahl} Stueck (erwartet ${c14AnzahlSoll}), ` +
            `Strom ${c14Summe.gesamtKW} kW (erwartet 0)`);
console.log(`      Kohle ${fmt((c14Bedarf.coal ?? 0) * 60, 3)}/min (erwartet ${fmt(c14KohleSoll * 60, 3)}), ` +
            `Verschmutzung ${fmt(c14Summe.gesamtPollutionProMin, 1)}/min (erwartet ${c14PollSoll})   ${c14Ok ? '✓' : '✗ FAIL'}`);
if (!c14Ok) {
  failures.push(`Befeuerter Erzfoerderer: ${c14Zeile.anzahl} Stueck (soll ${c14AnzahlSoll}), ` +
    `Strom ${c14Summe.gesamtKW} (soll 0), Kohle ${c14Bedarf.coal} (soll ${c14KohleSoll}), ` +
    `Verschmutzung ${c14Summe.gesamtPollutionProMin} (soll ${c14PollSoll})`);
}

// Selbstversorger: Kohle mit dem Befeuerten Erzfoerderer foerdern.
// 10 Kohle/s Bedarf, 0.25 Erz/s je Maschine, 0.0375 Kohle/s Eigenbedarf.
// Fixpunkt: 48 Maschinen, 1.8/s Eigenbedarf, 11.8/s Gesamtrate
// (11.8 / 0.25 = 47.2 -> 48; 48 x 0.0375 = 1.8).
const selbst = berechneMinerMitBrennstoff(
  [{ id: 'coal', rateProSek: 10 }], {},
  { extraktorIds: { coal: 'burner-mining-drill' } },
);
const selbstOk = selbst.konvergiert
  && selbst.minerZeilen.coal.anzahl === 48
  && Math.abs(selbst.brennstoffBedarf.coal - 1.8) < 1e-9
  && Math.abs(selbst.rohstoffRaten.coal - 11.8) < 1e-9;
console.log(`\n  Selbstversorger-Fixpunkt: Kohle 10/s -> ${selbst.minerZeilen.coal.anzahl} Foerderer, ` +
            `Eigenbedarf ${fmt(selbst.brennstoffBedarf.coal, 4)}/s, Gesamtrate ${fmt(selbst.rohstoffRaten.coal, 4)}/s`);
console.log(`  (erwartet 48 / 1.8 / 11.8, konvergiert)   ${selbstOk ? '✓' : '✗ FAIL'}`);
if (!selbstOk) {
  failures.push(`Selbstversorger-Fixpunkt: ${selbst.minerZeilen.coal.anzahl} Foerderer, ` +
    `Eigenbedarf ${selbst.brennstoffBedarf.coal}, Rate ${selbst.rohstoffRaten.coal}, ` +
    `konvergiert=${selbst.konvergiert}`);
}

// Ob eine Brennstoffzeile "Herstellungskette nicht mitberechnet" traegt,
// entscheidet der Abbauweg — NICHT "hat ein Rezept". Kohle hat auf Vulcanus
// eines (coal-synthesis) und ist trotzdem der Paradefall eines Rohstoffs;
// eine Rezept-Pruefung haette die Kohlezeile faelschlich markiert. Umgekehrt
// gibt es kein Rezept namens `solid-fuel` (nur solid-fuel-from-*), eine
// Item-ID-Pruefung haette den Feststoffbrennstoff also gar nicht erkannt.
const kohleRezepte  = Object.values(gd.recipes).filter(r => (r.results ?? []).some(x => x.item === 'coal'));
const solidRezeptId = !!gd.recipes['solid-fuel'];
const klassifikationOk = hatAbbauQuelle('coal')
  && !hatAbbauQuelle('solid-fuel')
  && !hatAbbauQuelle('wood');
console.log(`\n  Abbauweg entscheidet ueber die Kette-Markierung, nicht das Rezept:`);
console.log(`    coal       abbaubar=${hatAbbauQuelle('coal')}  (hat trotzdem ${kohleRezepte.length} Rezept(e), u. a. coal-synthesis)`);
console.log(`    solid-fuel abbaubar=${hatAbbauQuelle('solid-fuel')} (Rezept-ID "solid-fuel" existiert: ${solidRezeptId})`);
console.log(`    wood       abbaubar=${hatAbbauQuelle('wood')}   ${klassifikationOk ? '✓' : '✗ FAIL'}`);
if (!klassifikationOk) {
  failures.push(`Brennstoff-Klassifikation: coal=${hatAbbauQuelle('coal')}, ` +
    `solid-fuel=${hatAbbauQuelle('solid-fuel')}, wood=${hatAbbauQuelle('wood')} ` +
    `(erwartet true/false/false)`);
}

// Modul-Effekte auf den Energieverbrauch wirken auf den Brennstoff mit:
// halbe Leistung -> halber Brennstoff. Prueft, dass gerechnet wird und nicht
// der Prototyp-kW blind eingesetzt wird.
const halbeLeistung = brennstoffRateProSekunde(45, KOHLE, 1);
const vollLeistung  = brennstoffRateProSekunde(90, KOHLE, 1);
const skalaOk = Math.abs(vollLeistung - 0.0225) < 1e-12 && Math.abs(halbeLeistung * 2 - vollLeistung) < 1e-12;
console.log(`\n  1 Steinofen 90 kW mit Kohle: ${fmt(vollLeistung, 4)}/s = ${fmt(vollLeistung * 60, 3)}/min ` +
            `(90 / (4 x 1000 x 1))   ${skalaOk ? '✓' : '✗ FAIL'}`);
console.log('  Halbe Leistung (Effizienzmodule) -> halber Brennstoff   ' + (skalaOk ? '✓' : '✗ FAIL'));
if (!skalaOk) failures.push(`brennstoffRateProSekunde falsch: 90 kW -> ${vollLeistung} statt 0.0225`);

// ═════════ Stichprobe 15: Anzeige-Auswahl == Rechen-Auswahl ══════════════════
line();
console.log('STICHPROBE 15 — Maschinen-Auswahl: Anzeige und Rechnung, beide Modi');
console.log('  Prueft die App-Funktionen aus src/utils/maschinenAuswahl.js direkt:');
console.log('  was die Selects zeigen, ist was berechneStromverbrauch rechnet.');
line();

// Frei-Modus, nichts eingestellt: frueher zeigte das globale Dropdown die erste
// Option der Liste (Schmelzofen/stone-furnace), gerechnet wurde mit dem
// Standard-Vertreter (Lichtbogenofen/electric-furnace).
const s15Typen = Object.entries(MASCHINEN_PER_TYPE).filter(([, l]) => l.length > 1);
let s15AnzeigeOk = true;
let s15ErsteOptionFall = 0;
for (const [typ, liste] of s15Typen) {
  const angezeigt = getGlobaleMaschinenId(typ, {});                 // was der Select zeigt
  // Ein Rezept dieses Typs — was die Zeile (und damit die Rechnung) benutzt.
  const rezeptId  = Object.values(gd.recipes)
    .map(r => r.id)
    .find(id => abstractFor(gd.recipes[id]) === typ && gd.recipes[id].energy_required > 0);
  const gerechnet = rezeptId ? getEffektiveMaschinenId(rezeptId, {}) : angezeigt;
  const gleich    = angezeigt === gerechnet;
  if (!gleich) s15AnzeigeOk = false;
  if (liste[0].id !== angezeigt) s15ErsteOptionFall++;
  console.log(`  Frei     ${typ.padEnd(12)} Anzeige ${String(angezeigt).padEnd(20)} ` +
              `Rechnung ${String(gerechnet).padEnd(20)} (erste Option waere ${liste[0].id})   ${gleich ? '✓' : '✗ FAIL'}`);
  if (!gleich) failures.push(`Frei-Modus ${typ}: Anzeige ${angezeigt}, Rechnung ${gerechnet}`);
}
// Ohne mindestens einen Typ, bei dem die erste Option NICHT der Standard-
// Vertreter ist, wuerde die Stichprobe den alten Fehler gar nicht sehen.
if (s15ErsteOptionFall === 0) {
  failures.push('Stichprobe 15 ist blind: bei keinem Typ weicht die erste Option vom Standard-Vertreter ab');
}
console.log(`  ${s15ErsteOptionFall} von ${s15Typen.length} Typen wuerden mit "erste Option" falsch anzeigen ` +
            `— genau der behobene Fehler.   ${s15AnzeigeOk ? '✓' : '✗ FAIL'}`);

// Modus-Trennung: die globale Wahl ist eine Frei-Modus-Einstellung und darf im
// Techtree-Modus nicht durchschlagen. Dort zaehlen Einstellung bzw. Forschungsstand.
const alleRezepte15 = new Set(Object.keys(gd.recipes));
const globalOfen15  = { globaleMaschinen: { schmelzofen: 'stone-furnace' } };
const s15Frei = getEffektiveMaschinenId('iron-plate', globalOfen15);
const s15TechtreeOhneEinstellung = getEffektiveMaschinenId('iron-plate', {
  ...globalOfen15, techtreeModus: true, freigeschalteteRezepte: alleRezepte15,
});
const s15TechtreeMitEinstellung = getEffektiveMaschinenId('iron-plate', {
  ...globalOfen15, techtreeModus: true, freigeschalteteRezepte: alleRezepte15,
  defaultMaschinenPerType: { schmelzofen: 'electric-furnace' },
});
const s15BesteSoll = getBesteMaschineId('iron-plate', alleRezepte15);
const s15ModusOk = s15Frei === 'stone-furnace'
  && s15TechtreeOhneEinstellung === s15BesteSoll
  && s15TechtreeOhneEinstellung !== 'stone-furnace'
  && s15TechtreeMitEinstellung === 'electric-furnace';
console.log(`\n  Frei     iron-plate + globale Wahl stone-furnace -> ${s15Frei} (erwartet stone-furnace)`);
console.log(`  Techtree dieselbe globale Wahl, keine Einstellung -> ${s15TechtreeOhneEinstellung} ` +
            `(erwartet ${s15BesteSoll} = bester Forschungsstand, NICHT stone-furnace)`);
console.log(`  Techtree dieselbe globale Wahl, Einstellung Lichtbogenofen -> ${s15TechtreeMitEinstellung} ` +
            `(erwartet electric-furnace)   ${s15ModusOk ? '✓' : '✗ FAIL'}`);
if (!s15ModusOk) {
  failures.push(`Modus-Trennung: Frei ${s15Frei} (soll stone-furnace), ` +
    `Techtree ohne Einstellung ${s15TechtreeOhneEinstellung} (soll ${s15BesteSoll}), ` +
    `Techtree mit Einstellung ${s15TechtreeMitEinstellung} (soll electric-furnace)`);
}

// Der Zahlenbeweis: dieselbe Auswahl in berechneStromverbrauch. Mit dem
// Steinofen (Verbrenner) darf kein Ofen-Strom mehr in perTyp stehen.
const p15   = berechneProduktion('electronic-circuit', 1, {}, {});
const a15std = baueMaschinenAuswahl(Object.keys(p15), {});
const a15ofen = baueMaschinenAuswahl(Object.keys(p15), { globaleMaschinen: { schmelzofen: 'stone-furnace' } });
const st15std  = berechneStromverbrauch(p15, {}, {}, 1, a15std,  {});
const st15ofen = berechneStromverbrauch(p15, {}, {}, 1, a15ofen, {});
const s15StromOk = st15std.gesamtKW === 1200
  && Object.keys(st15std.brennstoffTypen).length === 0
  && st15ofen.gesamtKW === 300
  && st15ofen.brennstoffTypen['stone-furnace']?.anzahl === 9
  && Object.keys(st15std.perTyp).every(k => a15std[Object.keys(a15std).find(r => a15std[r] === k)] === k);
console.log(`\n  Standard-Auswahl  -> ${st15std.gesamtKW} kW Strom (erwartet 1200), ` +
            `Verbrenner ${Object.keys(st15std.brennstoffTypen).length} (erwartet 0)`);
console.log(`  Global Steinofen  -> ${st15ofen.gesamtKW} kW Strom (erwartet 300, nur Assembler), ` +
            `${st15ofen.brennstoffTypen['stone-furnace']?.anzahl} Steinoefen (erwartet 9)   ${s15StromOk ? '✓' : '✗ FAIL'}`);
console.log('  Die Stromtabelle ist nach konkreten Maschinen gruppiert — jeder');
console.log('  Schluessel ist eine Maschine aus der angezeigten Auswahl.');
if (!s15StromOk) {
  failures.push(`Auswahl schlaegt nicht auf die Stromrechnung durch: Standard ${st15std.gesamtKW} kW, ` +
    `Steinofen ${st15ofen.gesamtKW} kW / ${st15ofen.brennstoffTypen['stone-furnace']?.anzahl} Oefen`);
}

// ═════════ Stichprobe 16: Energiequellen-Typen, "void" zieht keinen Strom ════
line();
console.log('STICHPROBE 16 — energy_source.type: nur "electric" zaehlt als Strom');
console.log('  Inventur ueber alle Maschinen im Dump plus der Nachweis, dass die');
console.log('  Offshore-Pumpe (void, 60 kW) nichts zum Stromverbrauch beitraegt.');
line();

// Inventur: was steht ueberhaupt im Dump? Faellt auf, wenn ein Patch einen
// neuen Nicht-Elektro-Typ nachliefert, den die App nicht kennt.
const BEHANDELTE_TYPEN = new Set(['electric', 'burner', 'void']);
const s16Gruppen = {};
for (const [id, m] of Object.entries(machinesGen.machines)) {
  const typ = m.energy_source?.type ?? '(ohne)';
  (s16Gruppen[typ] ??= []).push(id);
}
let s16TypenOk = true;
for (const [typ, ids] of Object.entries(s16Gruppen).sort()) {
  const bekannt = typ === '(ohne)' || BEHANDELTE_TYPEN.has(typ);
  if (!bekannt) s16TypenOk = false;
  const rolle = typ === 'electric' ? 'Stromtabelle'
              : typ === 'burner'   ? 'Brennstoffzeilen'
              : typ === '(ohne)'   ? 'Strompfad, 0 kW'
              : 'kein Strombeitrag';
  console.log(`  ${typ.padEnd(9)} ${String(ids.length).padStart(2)} Maschine(n) -> ${rolle.padEnd(18)} ` +
              `${ids.join(', ').slice(0, 70)}   ${bekannt ? '✓' : '✗ FAIL'}`);
  if (!bekannt) failures.push(`Unbekannter energy_source.type "${typ}" (${ids.join(', ')}) — App behandelt ihn nicht`);
}

// Offshore-Pumpe: Wasser foerdern und pruefen, dass nichts in den Summen landet.
const s16Pumpe = berechneMiner('water', 1200, {});
const s16Summe = fasseMinerZusammen({ water: s16Pumpe });
const s16PumpeOk = s16Pumpe.extraktor.id === 'offshore-pump'
  && machinesGen.machines['offshore-pump'].energy_usage_kw === 60
  && s16Summe.gesamtKW === 0
  && Object.keys(s16Summe.perTyp).length === 0
  && Object.keys(s16Summe.brennstoffTypen).length === 0;
console.log(`\n  Wasser 1200/s -> ${s16Pumpe.anzahl} x ${s16Pumpe.extraktor.id} ` +
            `(Prototyp ${machinesGen.machines['offshore-pump'].energy_usage_kw} kW, type "void")`);
console.log(`  Strom ${s16Summe.gesamtKW} kW (erwartet 0), Stromzeilen ${Object.keys(s16Summe.perTyp).length} (erwartet 0), ` +
            `Brennstoffzeilen ${Object.keys(s16Summe.brennstoffTypen).length} (erwartet 0)   ${s16PumpeOk ? '✓' : '✗ FAIL'}`);
if (!s16PumpeOk) {
  failures.push(`Offshore-Pumpe zaehlt weiter Strom: ${s16Summe.gesamtKW} kW, ` +
    `${Object.keys(s16Summe.perTyp).length} Stromzeilen`);
}

// Gegenprobe: ein elektrischer Extraktor auf denselben Zeilen zaehlt weiter.
const s16Drill = fasseMinerZusammen({ 'iron-ore': berechneMiner('iron-ore', 1, {}) });
const s16GegenOk = s16Drill.gesamtKW > 0 && Object.keys(s16Drill.perTyp).length === 1;
console.log(`  Gegenprobe Eisenerz 1/s -> ${s16Drill.gesamtKW} kW ueber ${Object.keys(s16Drill.perTyp).length} Stromzeile ` +
            `(elektrische Foerderer zaehlen unveraendert)   ${s16GegenOk ? '✓' : '✗ FAIL'}`);
if (!s16GegenOk) failures.push(`Elektrische Miner zaehlen nicht mehr: ${s16Drill.gesamtKW} kW`);

// Auch der Produktionspfad kennt die Weiche — dieselbe Funktion, eine Regel.
const s16ElektrischOk = istElektrisch('electric-furnace')
  && !istElektrisch('offshore-pump')
  && !istElektrisch('stone-furnace')
  && istElektrisch('space-platform-hub');   // ohne energy_source: unveraendert
console.log(`  istElektrisch: Lichtbogenofen=${istElektrisch('electric-furnace')}, ` +
            `Pumpwerk=${istElektrisch('offshore-pump')}, Schmelzofen=${istElektrisch('stone-furnace')}, ` +
            `Raumplattform=${istElektrisch('space-platform-hub')}   ${s16ElektrischOk ? '✓' : '✗ FAIL'}`);
if (!s16ElektrischOk) failures.push('istElektrisch klassifiziert die Energiequellen-Typen falsch');
if (!s16TypenOk) console.log('  ACHTUNG: unbekannter Energiequellen-Typ im Dump (s. o.).');

// ═════════ Stichprobe 17: Export == App, JSON-Roundtrip ══════════════════════
line();
console.log('STICHPROBE 17 — Export-Vollstaendigkeit und Plan-Roundtrip');
console.log('  Plan mit Verbrennern UND Minern: Steinofen-Schmelze plus');
console.log('  Befeuerter Erzfoerderer fuer Kohle. Geprueft wird, dass die');
console.log('  gemeinsame Rechnung (utils/planErgebnis.js) Abbaumaschinen und');
console.log('  Brennstoff-Eigenbedarf enthaelt — der Export hat keine eigene mehr.');
line();

const s17Produktion = berechneProduktion('electronic-circuit', 1, {}, {});
const s17Auswahl    = baueMaschinenAuswahl(Object.keys(s17Produktion), {
  globaleMaschinen: { schmelzofen: 'stone-furnace' },
});
const s17Opts = {
  produktion:       s17Produktion,
  zielIds:          new Set(['electronic-circuit']),
  maschinenAuswahl: s17Auswahl,
  minerOverrides:   { coal: 'burner-mining-drill' },
};
const s17 = berechnePlanKennzahlen(s17Opts);

// (a) Abbaumaschinen sind da — vorher kannte der Export sie gar nicht.
const s17Miner = Object.keys(s17.minerZeilen).sort();
const s17MinerOk = s17Miner.includes('iron-ore') && s17Miner.includes('copper-ore') && s17Miner.includes('coal');
console.log(`  (a) Abbaumaschinen: ${s17Miner.map(id => `${id} ${s17.minerZeilen[id].anzahl}x ${s17.minerZeilen[id].extraktor.id}`).join(', ')}`);
console.log(`      Eisen-, Kupfererz und Kohle vorhanden   ${s17MinerOk ? '✓' : '✗ FAIL'}`);
if (!s17MinerOk) failures.push(`Abbaumaschinen fehlen in den Kennzahlen: ${s17Miner.join(', ')}`);

// (b) Eigenbedarf des befeuerten Erzfoerderers steckt in der Kohlezeile:
//     Kohlerate = Ofenbedarf + Eigenbedarf der Foerderer.
const s17OfenBedarf = brennstoffBedarfProSekunde(s17.stromProduktion.brennstoffTypen, {}).coal ?? 0;
const s17KohleGesamt = s17.rohstoffRaten.coal ?? 0;
const s17Eigen = s17KohleGesamt - s17OfenBedarf;
const s17FoerdererLeistung = s17.strom.brennstoffTypen['burner-mining-drill']?.leistungKW ?? 0;
const s17EigenSoll = s17FoerdererLeistung / (4 * 1000);   // Kohle 4 MJ, effectivity 1
const s17EigenOk = s17Eigen > 0 && Math.abs(s17Eigen - s17EigenSoll) < 1e-9;
console.log(`\n  (b) Kohle gesamt ${fmt(s17KohleGesamt * 60, 3)}/min = Oefen ${fmt(s17OfenBedarf * 60, 3)} ` +
            `+ Eigenbedarf Foerderer ${fmt(s17Eigen * 60, 3)} (erwartet ${fmt(s17EigenSoll * 60, 3)})   ${s17EigenOk ? '✓' : '✗ FAIL'}`);
if (!s17EigenOk) failures.push(`Eigenbedarf der befeuerten Foerderer fehlt: ${s17Eigen} statt ${s17EigenSoll}`);

// (c) Strom- und Verschmutzungssumme: Produktion + Abbau, Verbrenner draussen.
const s17StromSoll = Object.values(s17.strom.perTyp).reduce((s, v) => s + v.totalKW, 0);
const s17MinerStrom = Object.values(s17.minerSummen.perTyp).reduce((s, v) => s + v.totalKW, 0);
const s17VerschmutzungSoll =
  Object.values(s17.proRezept).reduce((s, e) => s + e.pollutionProMin, 0)
  + s17.minerSummen.gesamtPollutionProMin;
const s17VerbrennerImStrom = Object.keys(s17.strom.perTyp).filter(id => istVerbrenner(id));
const s17SummenOk = Math.abs(s17.strom.gesamtKW - s17StromSoll) < 1e-9
  && s17MinerStrom > 0
  && Math.abs(s17.gesamtVerschmutzung - s17VerschmutzungSoll) < 1e-9
  && s17.gesamtVerschmutzung > 0
  && s17VerbrennerImStrom.length === 0;
console.log(`\n  (c) Strom ${fmt(s17.strom.gesamtKW, 2)} kW (davon Abbau ${fmt(s17MinerStrom, 2)} kW), ` +
            `Verschmutzung ${fmt(s17.gesamtVerschmutzung, 2)}/min`);
console.log(`      Verbrenner in der Stromtabelle: ${s17VerbrennerImStrom.length} (erwartet 0)   ${s17SummenOk ? '✓' : '✗ FAIL'}`);
console.log('      Beide Summen kommen aus derselben Funktion wie die der Tabelle.');
if (!s17SummenOk) {
  failures.push(`Export-Summen weichen ab: Strom ${s17.strom.gesamtKW}/${s17StromSoll}, ` +
    `Verschmutzung ${s17.gesamtVerschmutzung}/${s17VerschmutzungSoll}, ` +
    `Verbrenner im Strom ${s17VerbrennerImStrom.join(',')}`);
}

// (d) Roundtrip: Zustand -> Link -> Zustand, und die Kennzahlen danach gleich.
const s17Zustand = planZustand({
  items: [{ id: 'electronic-circuit', mengeProMin: 60, rezeptOverride: null }],
  maschinenOverrides: { 'iron-plate': 'stone-furnace' },
  globaleMaschinen:   { schmelzofen: 'steel-furnace' },
  beaconConfigs:      { 'electronic-circuit': { anzahlBeacons: 2, modulTyp: 'speed-module-3', moduleProBeacon: 2 } },
  minerOverrides:     { coal: 'burner-mining-drill' },
  ergiebigkeiten:     { 'crude-oil': 1.5 },
  brennstoffWahl:     { 'stone-furnace': 'wood' },
  modulConfig:        { bergbau: { modulId: 'produktivitaet-3', anzahl: 3 } },
  ignorierteItems:    ['copper-cable'],
  bandId:             'rot',
});
const s17Zurueck = decodePlan(encodePlan(s17Zustand));
const s17FelderGleich = s17Zurueck && ['maschinenOverrides', 'globaleMaschinen', 'beaconConfigs',
  'minerOverrides', 'ergiebigkeiten', 'brennstoffWahl', 'modulConfig', 'ignorierteItems', 'bandId']
  .every(f => JSON.stringify(s17Zurueck[f]) === JSON.stringify(s17Zustand[f]))
  && s17Zurueck.items.length === 1
  && s17Zurueck.items[0].id === 'electronic-circuit';

// Derselbe Plan zweimal gerechnet — einmal aus dem Original, einmal aus dem
// zurueckgelesenen Zustand. Gleiche Zahlen heisst: der Link traegt alles.
const kennzahlenFuer = (z) => {
  const produktion = berechneProduktion('electronic-circuit', 1, {}, {}, {}, new Set(z.ignorierteItems));
  return berechnePlanKennzahlen({
    produktion,
    zielIds:          new Set(z.items.map(i => i.id)),
    ignorierteItems:  new Set(z.ignorierteItems),
    maschinenAuswahl: baueMaschinenAuswahl(Object.keys(produktion), {
      maschinenOverrides: z.maschinenOverrides, globaleMaschinen: z.globaleMaschinen,
    }),
    beaconConfigs:    z.beaconConfigs,
    minerOverrides:   z.minerOverrides,
    ergiebigkeiten:   z.ergiebigkeiten,
    brennstoffWahl:   z.brennstoffWahl,
  });
};
const kzA = kennzahlenFuer(s17Zustand);
const kzB = kennzahlenFuer(s17Zurueck ?? s17Zustand);
const s17RundeOk = s17FelderGleich
  && kzA.strom.gesamtKW === kzB.strom.gesamtKW
  && Math.abs(kzA.gesamtVerschmutzung - kzB.gesamtVerschmutzung) < 1e-9
  && JSON.stringify(kzA.rohstoffRaten) === JSON.stringify(kzB.rohstoffRaten);
console.log(`\n  (d) Roundtrip Zustand -> Link -> Zustand: alle Felder gleich ${s17FelderGleich ? 'ja' : 'NEIN'}`);
console.log(`      Kennzahlen danach: ${fmt(kzA.strom.gesamtKW, 2)} kW / ${fmt(kzA.gesamtVerschmutzung, 2)} Verschmutzung ` +
            `vs. ${fmt(kzB.strom.gesamtKW, 2)} kW / ${fmt(kzB.gesamtVerschmutzung, 2)}   ${s17RundeOk ? '✓' : '✗ FAIL'}`);
if (!s17RundeOk) failures.push('JSON/Link-Roundtrip stellt den Zustand nicht identisch wieder her');

// (e) Alte v1-Links (blankes Item-Array) bleiben lesbar.
const s17Alt = decodePlan(btoa(JSON.stringify([{ id: 'iron-plate', mengeProMin: 120, rezeptOverride: null }]))
  .replace(/\+/g, '-').replace(/\//g, '_').replace(/=/g, ''));
const s17AltOk = s17Alt?.items?.length === 1
  && s17Alt.items[0].id === 'iron-plate'
  && s17Alt.items[0].mengeProMin === 120
  && Object.keys(s17Alt.maschinenOverrides).length === 0;
console.log(`\n  (e) Alter v1-Link (nur Produkte) liest sich weiter: ` +
            `${s17Alt?.items?.[0]?.id} ${s17Alt?.items?.[0]?.mengeProMin}/min   ${s17AltOk ? '✓' : '✗ FAIL'}`);
if (!s17AltOk) failures.push('v1-Teilen-Links sind nicht mehr lesbar');

// ═════════ Stichprobe 18: Gleba/Organik — zwei Verbrenner, zwei Brennstoffe ══
line();
console.log('STICHPROBE 18 — Gleba: Biokammer und Gefangenes Beisernest');
console.log('  Beide sind Verbrenner, aber mit verschiedenen Brennstoffen');
console.log('  (nutrients bzw. food) und verschiedener Geschwindigkeit. Prueft,');
console.log('  dass jedes Rezept in der Maschine landet, die es im Dump bauen kann.');
line();

// Der Dump ist die Referenz: made_in sagt, welche Maschine ein Rezept baut.
const s18MadeIn = (id) => gd.recipes[id]?.made_in ?? [];
const s18Plan = (ziel) => {
  const produktion = berechneProduktion(ziel, 1, {}, {});
  const auswahl    = baueMaschinenAuswahl(Object.keys(produktion), {});
  return { auswahl, k: berechnePlanKennzahlen({ produktion, zielIds: new Set([ziel]), maschinenAuswahl: auswahl }) };
};

// (a) Beisser-Ei: made_in ist ausschliesslich das Gefangene Beisernest.
const s18Egg = s18Plan('biter-egg');
const s18EggMaschine = s18Egg.auswahl['biter-egg'];
const s18EggZeile = s18Egg.k.proRezept['biter-egg'];
const s18EggBedarf = s18Egg.k.brennstoffBedarf;
// captive-biter-spawner: speed 1, Rezept 10 s fuer 5 Eier -> 0.5 Eier/s je Maschine
const s18EggAnzahlSoll = Math.ceil(1 / (5 / 10 * 1));
// 2 x 100 kW / (bioflux 6 MJ x 1000) = 0.0333/s = 2/min
const s18BiofluxSoll = (s18EggAnzahlSoll * 100) / (6 * 1000);
const s18EggOk = s18MadeIn('biter-egg').includes(s18EggMaschine)
  && s18EggMaschine === 'captive-biter-spawner'
  && s18EggZeile.anzahl === s18EggAnzahlSoll
  && Math.abs((s18EggBedarf.bioflux ?? 0) - s18BiofluxSoll) < 1e-9
  && s18Egg.k.strom.gesamtKW === 0
  && Object.keys(s18Egg.k.strom.perTyp).length === 0;
console.log(`  (a) Beisser-Ei 60/min -> ${s18EggZeile.anzahl}x ${s18EggMaschine} ` +
            `(made_in im Dump: ${s18MadeIn('biter-egg').join(', ')})`);
console.log(`      Strom ${s18Egg.k.strom.gesamtKW} kW (erwartet 0), Bioflux ` +
            `${fmt((s18EggBedarf.bioflux ?? 0) * 60, 3)}/min (erwartet ${fmt(s18BiofluxSoll * 60, 3)})   ${s18EggOk ? '✓' : '✗ FAIL'}`);
if (!s18EggOk) {
  failures.push(`Beisser-Ei: ${s18EggZeile.anzahl}x ${s18EggMaschine} (soll ${s18EggAnzahlSoll}x captive-biter-spawner), ` +
    `Bioflux ${s18EggBedarf.bioflux} (soll ${s18BiofluxSoll}), Strom ${s18Egg.k.strom.gesamtKW}`);
}

// (b) Landwirtschafts-Wissenschaft: reine Biokammer-Kette, Brennstoff nutrients.
const s18Sci = s18Plan('agricultural-science-pack');
const s18SciMaschinen = new Set(Object.values(s18Sci.k.proRezept).map(e => e.maschinenId));
const s18SciBiokammern = s18Sci.k.strom.brennstoffTypen['biochamber']?.anzahl ?? 0;
// Biokammern x 500 kW / (nutrients 2 MJ x 1000). Seit Stufe 1 rechnet der
// Teiler netto: das Fuenfbein-Ei gibt 2 aus und verlangt 1 herein, also 1 je
// Zyklus statt 2 — aus 7 Biokammern und 105 Naehrstoffen/min wurden 11 und 165.
const s18NutrientsSoll = (s18SciBiokammern * 500) / (2 * 1000);
const s18SciOk = s18SciMaschinen.size === 1 && s18SciMaschinen.has('biochamber')
  && s18SciBiokammern > 0
  && Math.abs((s18Sci.k.brennstoffBedarf.nutrients ?? 0) - s18NutrientsSoll) < 1e-9
  && s18Sci.k.strom.gesamtKW === 0
  && Object.values(s18Sci.k.proRezept).every(e => s18MadeIn(e.id).includes(e.maschinenId));
console.log(`\n  (b) Landwirtschaftspaket 60/min -> ${s18SciBiokammern} Biokammern, Strom ` +
            `${s18Sci.k.strom.gesamtKW} kW (erwartet 0)`);
console.log(`      Naehrstoffe ${fmt((s18Sci.k.brennstoffBedarf.nutrients ?? 0) * 60, 2)}/min ` +
            `(erwartet ${fmt(s18NutrientsSoll * 60, 2)}), jede Zeile in einer Maschine aus made_in   ${s18SciOk ? '✓' : '✗ FAIL'}`);
if (!s18SciOk) {
  failures.push(`Landwirtschaftspaket: Maschinen ${[...s18SciMaschinen].join(',')}, ` +
    `Naehrstoffe ${s18Sci.k.brennstoffBedarf.nutrients} (soll ${s18NutrientsSoll}), Strom ${s18Sci.k.strom.gesamtKW}`);
}

// (c) Negative Emission: beide Organik-Maschinen reinigen Verschmutzung.
const s18NegativOk = machinesGen.machines['biochamber'].emissions_per_minute.pollution < 0
  && machinesGen.machines['captive-biter-spawner'].emissions_per_minute.pollution < 0
  && s18Sci.k.gesamtVerschmutzung < 0
  && s18Egg.k.gesamtVerschmutzung < 0;
console.log(`\n  (c) Verschmutzung Landwirtschaft ${fmt(s18Sci.k.gesamtVerschmutzung, 2)}/min, ` +
            `Beisser-Ei ${fmt(s18Egg.k.gesamtVerschmutzung, 2)}/min`);
console.log(`      Organik-Maschinen haben im Dump eine negative Emission — die Summe darf` +
            ` negativ sein   ${s18NegativOk ? '✓' : '✗ FAIL'}`);
if (!s18NegativOk) failures.push('Negative Emissionen der Organik-Maschinen kommen nicht in der Summe an');

// (d) Kein Brennstoff-Kreislauf: Naehrstoffe haben keinen Abbauweg und kein
//     Rezept, das so heisst wie das Item — die Kette wird bewusst nicht
//     verfolgt (BFS unangetastet), die Zeile weist das aus.
const s18KetteOk = !hatAbbauQuelle('nutrients')
  && !gd.recipes['nutrients']
  && Object.values(gd.recipes).some(r => (r.results ?? []).some(x => x.item === 'nutrients'))
  && (s18Egg.k.neueBrennstoffZeilen.find(z => z.id === 'nutrients')?.ohneKette ?? true);
console.log(`\n  (d) Naehrstoffe: abbaubar=${hatAbbauQuelle('nutrients')}, Rezept-ID "nutrients" ` +
            `existiert=${!!gd.recipes['nutrients']} (Rezepte heissen nutrients-from-*)`);
console.log(`      -> Bedarf wird ausgewiesen, die Herstellungskette bewusst nicht ` +
            `mitgerechnet   ${s18KetteOk ? '✓' : '✗ FAIL'}`);
if (!s18KetteOk) failures.push('Naehrstoff-Brennstoffzeile ist nicht als "Kette nicht mitgerechnet" gekennzeichnet');

// ═════════ Stichprobe 19: Wahrscheinlichkeiten und Katalysator-Anteile ══════
line();
console.log('STICHPROBE 19 — Wahrscheinlichkeiten je Rezept-Ausgang');
console.log('  Factorio 2.1 schreibt sie als shared_probability {min,max} bzw.');
console.log('  independent_probability — NICHT als "probability". Prueft, dass die');
console.log('  Pipeline beide liest und den Katalysator-Anteil mitfuehrt.');
line();

// Gegen den Rohdump rechnen, nicht gegen die generierte Datei: sonst prueft
// die Stichprobe nur, dass die Pipeline mit sich selbst uebereinstimmt.
const dumpPfad19 = path.join(REPO, 'tools/factorio-data/data-raw-dump.json');
const dump19 = fs.existsSync(dumpPfad19) ? JSON.parse(fs.readFileSync(dumpPfad19, 'utf8')) : null;
const rez19 = JSON.parse(fs.readFileSync(path.join(REPO, 'src/data/generated/recipes.json'), 'utf8')).recipes;

// (a) Uran: das Paradebeispiel fuer shared_probability.
//     235 zieht das Los 0..0.007, 238 den Rest 0.007..1.
const uranRez = rez19['uranium-processing'];
const u235 = uranRez?.results.find(r => r.item === 'uranium-235');
const u238 = uranRez?.results.find(r => r.item === 'uranium-238');
const u235Soll = 0.007, u238Soll = 0.993;
const uranRezOk = u235 && u238
  && Math.abs(u235.probability - u235Soll) < 1e-9
  && Math.abs(u238.probability - u238Soll) < 1e-9
  && u235.amount === 1 && u238.amount === 1;
console.log(`  (a) Uranverarbeitung (12 s, 10 Uranerz):`);
console.log(`      U-235 ×${u235?.amount} p=${fmt(u235?.probability ?? 0, 6)} (erwartet ${u235Soll})`);
console.log(`      U-238 ×${u238?.amount} p=${fmt(u238?.probability ?? 0, 6)} (erwartet ${u238Soll})`);
console.log(`      Summe der Wahrscheinlichkeiten = ${fmt((u235?.probability ?? 0) + (u238?.probability ?? 0), 6)}   ${uranRezOk ? '✓' : '✗ FAIL'}`);
if (!uranRezOk) failures.push(`Uran-Wahrscheinlichkeiten falsch: 235=${u235?.probability}, 238=${u238?.probability}`);

// Erwartungswert je Zyklus und daraus die Zentrifugenzahl fuer 1 U-235/min.
// 12 s Rezeptzeit, Zentrifuge speed 1 → 5 Zyklen/min je Maschine.
const zentrifuge = machinesGen.machines['centrifuge'];
const zyklenProMin19 = 60 / uranRez.energy_required * zentrifuge.crafting_speed;
const u235ProZyklus = (u235?.amount ?? 0) * (u235?.probability ?? 0);
const zentrifugenFuer1 = 1 / (u235ProZyklus * zyklenProMin19);
const erwartungOk = Math.abs(u235ProZyklus - 0.007) < 1e-9
  && Math.abs(zyklenProMin19 - 5) < 1e-9
  && Math.abs(zentrifugenFuer1 - 1 / 0.035) < 1e-6;
console.log(`\n      Erwartungswert U-235 je Zyklus: ${fmt(u235ProZyklus, 6)}`);
console.log(`      Zentrifuge (${uranRez.energy_required} s, speed ${zentrifuge.crafting_speed}): ${zyklenProMin19} Zyklen/min`);
console.log(`      → fuer 1 U-235/min: ${fmt(zentrifugenFuer1, 3)} Zentrifugen (1 / (0.007 × 5))   ${erwartungOk ? '✓' : '✗ FAIL'}`);
if (!erwartungOk) failures.push(`Uran-Erwartungswert falsch: ${u235ProZyklus}/Zyklus, ${zentrifugenFuer1} Zentrifugen`);

// (b) independent_probability: Yumako-Samen 2 %, Asteroiden-Brocken 30 %.
const yumako = rez19['yumako-processing']?.results.find(r => r.item === 'yumako-seed');
const brocken = rez19['metallic-asteroid-crushing']?.results.find(r => r.item === 'metallic-asteroid-chunk');
const indepOk = Math.abs((yumako?.probability ?? 0) - 0.02) < 1e-9
  && Math.abs((brocken?.probability ?? 0) - 0.3) < 1e-9;
console.log(`\n  (b) independent_probability: Yumako-Samen p=${yumako?.probability} (erwartet 0.02), ` +
            `Asteroiden-Brocken p=${brocken?.probability} (erwartet 0.3)   ${indepOk ? '✓' : '✗ FAIL'}`);
if (!indepOk) failures.push(`independent_probability nicht gelesen: yumako=${yumako?.probability}, brocken=${brocken?.probability}`);

// (c) Katalysator: Kovarex gibt 41 U-235 aus, 40 gehen wieder hinein.
const kovarex = rez19['kovarex-enrichment-process'];
const kov235 = kovarex?.results.find(r => r.item === 'uranium-235');
const kovZutat = kovarex?.ingredients.find(i => i.item === 'uranium-235');
const kovNetto = (kov235?.amount ?? 0) - (kov235?.catalyst_amount ?? 0);
const kovOk = kov235?.amount === 41 && kov235?.catalyst_amount === 40 && kovNetto === 1
  && kovZutat?.amount === 40;
console.log(`\n  (c) Kovarex: ${kov235?.amount} U-235 raus, Katalysator ${kov235?.catalyst_amount}, ` +
            `Zutat ${kovZutat?.amount} → netto ${kovNetto}   ${kovOk ? '✓' : '✗ FAIL'}`);
console.log(`      Der Katalysator-Anteil ist KEIN Ertrag — ohne ihn waere die Bilanz 41 statt 1.`);
if (!kovOk) failures.push(`Kovarex-Katalysator falsch: amount=${kov235?.amount}, catalyst=${kov235?.catalyst_amount}`);

// Kohleverfluessigung: derselbe Mechanismus bei einem Fluid.
const kohleVerfl19 = rez19['coal-liquefaction']?.results.find(r => r.item === 'heavy-oil');
const kohleZutat19 = rez19['coal-liquefaction']?.ingredients.find(i => i.item === 'heavy-oil');
const kohleOk19 = kohleVerfl19?.amount === 90 && kohleVerfl19?.catalyst_amount === 25 && kohleZutat19?.amount === 25;
console.log(`      Kohleverfluessigung: ${kohleVerfl19?.amount} Schweroel raus, Katalysator ` +
            `${kohleVerfl19?.catalyst_amount}, Zutat ${kohleZutat19?.amount} → netto ` +
            `${(kohleVerfl19?.amount ?? 0) - (kohleVerfl19?.catalyst_amount ?? 0)}   ${kohleOk19 ? '✓' : '✗ FAIL'}`);
if (!kohleOk19) failures.push(`Kohleverfluessigung-Katalysator falsch: ${JSON.stringify(kohleVerfl19)}`);

// (d) Vollstaendigkeit gegen den Rohdump: JEDES Ergebnis mit einem
//     Wahrscheinlichkeitsfeld im Dump muss in generated eine Wahrscheinlichkeit
//     tragen. Faengt ab, dass ein Patch ein drittes Feld einfuehrt.
if (dump19) {
  const arr19 = (l) => Array.isArray(l) ? l : [];
  let geprueft = 0, fehlend = [];
  for (const [rid, proto] of Object.entries(dump19.recipe ?? {})) {
    if (!rez19[rid]) continue;
    for (const res of arr19(proto.results)) {
      const hatFeld = res.independent_probability != null || res.shared_probability != null || res.probability != null;
      if (!hatFeld) continue;
      geprueft++;
      const genRes = rez19[rid].results.find(x => x.item === (res.name ?? res[0]));
      const soll = res.independent_probability ?? (res.shared_probability
        ? (res.shared_probability.max ?? 1) - (res.shared_probability.min ?? 0)
        : res.probability);
      if (!genRes || genRes.probability == null || Math.abs(genRes.probability - soll) > 1e-9) {
        fehlend.push(`${rid}/${res.name}: Dump ${soll}, generated ${genRes?.probability}`);
      }
    }
    // Katalysator-Gegenprobe
    for (const res of arr19(proto.results)) {
      if (res.ignored_by_productivity == null) continue;
      const genRes = rez19[rid].results.find(x => x.item === (res.name ?? res[0]));
      if (genRes?.catalyst_amount !== res.ignored_by_productivity) {
        fehlend.push(`${rid}/${res.name}: Katalysator Dump ${res.ignored_by_productivity}, generated ${genRes?.catalyst_amount}`);
      }
    }
  }
  const vollOk = fehlend.length === 0 && geprueft > 0;
  console.log(`\n  (d) Gegenprobe Rohdump → generated: ${geprueft} Ergebnisse mit Wahrscheinlichkeit geprueft, ` +
              `${fehlend.length} Abweichung(en)   ${vollOk ? '✓' : '✗ FAIL'}`);
  for (const f of fehlend.slice(0, 5)) console.log(`      ${f}`);
  if (!vollOk) failures.push(`Wahrscheinlichkeiten unvollstaendig gelesen: ${fehlend.length} Abweichungen`);
} else {
  console.log('\n  (d) Rohdump nicht vorhanden — Gegenprobe uebersprungen (gitignored).');
}

// ═════════ Stichprobe 20: Teiler ist die Menge des angeforderten Produkts ═══
line();
console.log('STICHPROBE 20 — Teiler bei Mehrfach-Ausgang-Rezepten');
console.log('  Der Teiler war immer results[0]. Wer "Erweiterte Oelverarbeitung"');
console.log('  fuer Fluessiggas waehlte, bekam den Schweroel-Wert 25 statt der');
console.log('  55 Fluessiggas — Rohoel und Maschinenzahl um Faktor 2,2 zu hoch.');
line();

// (a) ergibtFuer trifft den richtigen Ausgang.
const aop = REZEPTE_MAP_APP['advanced-oil-processing'];
const teilerGas    = ergibtFuer(aop, 'petroleum-gas');
const teilerSchwer = ergibtFuer(aop, 'heavy-oil');
const teilerLeicht = ergibtFuer(aop, 'light-oil');
const s20aOk = teilerGas === 55 && teilerSchwer === 25 && teilerLeicht === 45 && aop.ergibt === 25;
console.log(`  (a) Erweiterte Oelverarbeitung liefert je Zyklus:`);
console.log(`      Fluessiggas ${teilerGas} (erwartet 55), Schweroel ${teilerSchwer} (25), Leichtoel ${teilerLeicht} (45)`);
console.log(`      rezept.ergibt (results[0]) = ${aop.ergibt} — der alte, produktblinde Teiler   ${s20aOk ? '✓' : '✗ FAIL'}`);
if (!s20aOk) failures.push(`ergibtFuer falsch: Gas ${teilerGas}, Schwer ${teilerSchwer}, Leicht ${teilerLeicht}`);

// (b) Der erreichbare UI-Pfad: Ziel "Grundlegende Oelverarbeitung"
//     (Hauptprodukt Fluessiggas), im Dropdown "Erweiterte Oelverarbeitung".
const s20Plan = berechneProduktion('basic-oil-processing', 100 / 60, {}, {},
  { 'basic-oil-processing': 'advanced-oil-processing' });
const rohoel = (s20Plan['crude-oil'] ?? 0) * 60;
const wasser = (s20Plan['water'] ?? 0) * 60;
// 100 Fluessiggas/min / 55 je Zyklus = 1.8182 Zyklen/min
//   -> Rohoel 100 je Zyklus = 181.82, Wasser 50 je Zyklus = 90.91
const zyklen20  = 100 / 55;
const rohoelSoll = zyklen20 * 100, wasserSoll = zyklen20 * 50;
const s20bOk = Math.abs(rohoel - rohoelSoll) < 1e-6 && Math.abs(wasser - wasserSoll) < 1e-6;
console.log(`\n  (b) Ziel 100 Fluessiggas/min ueber Erweiterte Oelverarbeitung:`);
console.log(`      Zyklen/min ${fmt(zyklen20, 4)} → Rohoel ${fmt(rohoel, 2)}/min (erwartet ${fmt(rohoelSoll, 2)}), ` +
            `Wasser ${fmt(wasser, 2)}/min (erwartet ${fmt(wasserSoll, 2)})   ${s20bOk ? '✓' : '✗ FAIL'}`);
console.log(`      Mit dem alten Teiler 25 waeren es 400,00 bzw. 200,00 gewesen.`);
if (!s20bOk) failures.push(`Teiler-Fix wirkt nicht: Rohoel ${rohoel} statt ${rohoelSoll}`);

// (c) Regressionsschutz: bei Ein-Ausgang-Rezepten aendert sich NICHTS.
//     Wenn hier etwas kippt, hat der Fix die normale Kette beschaedigt.
const s20Ref = berechneProduktion('electronic-circuit', 1, {}, {});
const s20RefOk = Math.abs((s20Ref['iron-plate'] ?? 0) * 60 - 60) < 1e-9
  && Math.abs((s20Ref['copper-cable'] ?? 0) * 60 - 180) < 1e-9
  && Math.abs((s20Ref['copper-plate'] ?? 0) * 60 - 90) < 1e-9;
console.log(`\n  (c) Regressionsschutz Ein-Ausgang: EC 60/min → Eisenplatte ` +
            `${fmt((s20Ref['iron-plate'] ?? 0) * 60, 2)}/min, Kupferkabel ` +
            `${fmt((s20Ref['copper-cable'] ?? 0) * 60, 2)}/min, Kupferplatte ` +
            `${fmt((s20Ref['copper-plate'] ?? 0) * 60, 2)}/min   ${s20RefOk ? '✓' : '✗ FAIL'}`);
console.log(`      Identisch zu Stichprobe 1 — ergibtFuer liefert dort denselben Wert wie ergibt.`);
if (!s20RefOk) failures.push('Teiler-Fix hat die Ein-Ausgang-Kette veraendert');

// (d) Seit Stufe 1 ist mengeNetto der Teiler: Katalysator abgezogen,
//     Wahrscheinlichkeit eingerechnet. Das ist der Erwartungswert je Zyklus
//     und damit der tatsaechliche Durchsatz ueber viele Zyklen.
const kovarex20 = REZEPTE_MAP_APP['kovarex-enrichment-process'];
const kov20 = kovarex20?.ausgaenge.find(a => a.id === 'uranium-235');
const uran20 = REZEPTE_MAP_APP['uranium-processing']?.ausgaenge.find(a => a.id === 'uranium-235');
const s20TeilerKov  = ergibtFuer(kovarex20, 'uranium-235');
const s20TeilerUran = ergibtFuer(REZEPTE_MAP_APP['uranium-processing'], 'uranium-235');
const s20TeilerEi   = ergibtFuer(REZEPTE_MAP_APP['pentapod-egg'], 'pentapod-egg');
const s20dOk = kov20?.menge === 41 && kov20?.mengeNetto === 1
  && uran20?.menge === 1 && Math.abs(uran20?.mengeNetto - 0.007) < 1e-9
  && s20TeilerKov === 1 && Math.abs(s20TeilerUran - 0.007) < 1e-9 && s20TeilerEi === 1;
console.log(`\n  (d) Teiler ist der Nettoertrag je Zyklus:`);
console.log(`      Kovarex U-235      menge ${kov20?.menge}, Teiler ${s20TeilerKov} (40 Katalysator abgezogen)`);
console.log(`      Uranverarbeitung   menge ${uran20?.menge}, Teiler ${fmt(s20TeilerUran, 4)} (p = 0,007)`);
console.log(`      Fuenfbein-Ei       menge 2, Teiler ${s20TeilerEi} (1 geht wieder hinein)   ${s20dOk ? '✓' : '✗ FAIL'}`);
if (!s20dOk) failures.push(`mengeNetto nicht als Teiler wirksam: ${s20TeilerKov}/${s20TeilerUran}/${s20TeilerEi}`);

// ═════════ Stichprobe 21: Rezeptwahl je Item ════════════════════════════════
line();
console.log('STICHPROBE 21 — Rezeptwahl je Item (utils/rezeptAuswahl.js)');
console.log('  Die BFS fand ein Rezept nur ueber die Gleichheit von Rezept- und');
console.log('  Item-ID. 29 Items haben kein gleichnamiges Rezept und endeten');
console.log('  deshalb als Rohstoff. Prueft die Vorgabe-Regel und ihre Grenzen.');
line();

// (a) Regressionsschutz: solange ein Item ein gleichnamiges Rezept hat, ist
//     die Vorgabe genau dieses Rezept. Damit aendert sich fuer bestehende
//     Plaene NICHTS — das ist die Bedingung, unter der Stufe 1 sicher ist.
const s21Alle = Object.keys(ITEM_TO_REZEPTE_IDS);
const s21MitGleichnamig = s21Alle.filter(id => REZEPTE_MAP_APP[id]);
const s21Abweichungen = s21MitGleichnamig.filter(id => {
  const soll = REZEPTE_MAP_APP[id].zeit > 0 ? id : null;
  return getVorgabeRezeptId(id) !== soll;
});
const s21aOk = s21Abweichungen.length === 0 && s21MitGleichnamig.length > 200;
console.log(`  (a) ${s21MitGleichnamig.length} Items mit gleichnamigem Rezept: Vorgabe == heutiges`);
console.log(`      Verhalten, ${s21Abweichungen.length} Abweichung(en)   ${s21aOk ? '✓' : '✗ FAIL'}`);
if (!s21aOk) failures.push(`Rezept-Vorgabe aendert bestehendes Verhalten: ${s21Abweichungen.slice(0, 5).join(', ')}`);

// (b) Gruppe A aus der Analyse: Items MIT Abbauweg bleiben ohne Nutzerwahl
//     Rohstoff. Daran haengt die gesamte Miner-Rechnung (Stichproben 11/13).
const s21GruppeA = ['water', 'iron-ore', 'copper-ore', 'coal', 'stone', 'calcite', 'heavy-oil'];
const s21bFehler = s21GruppeA.filter(id => !hatAbbauQuelle(id) || getVorgabeRezeptId(id) !== null);
const s21bOk = s21bFehler.length === 0;
console.log(`\n  (b) Items mit Abbauweg bleiben Rohstoff: ${s21GruppeA.join(', ')}`);
console.log(`      ${s21bFehler.length} Abweichung(en)   ${s21bOk ? '✓' : '✗ FAIL'}`);
if (!s21bOk) failures.push(`Abbaubare Items nicht mehr Rohstoff: ${s21bFehler.join(', ')}`);

// (c) Die Regel am Paradefall: Flüssiggas. Vier Kandidaten, Hauptausgang bei
//     dreien, spaeteste Technologie entscheidet, bei Gleichstand die Menge.
const s21GasKandidaten = getRezeptKandidaten('petroleum-gas').map(r => r.id).sort();
const s21GasVorgabe    = getVorgabeRezeptId('petroleum-gas');
const s21GasMenge      = ergibtFuer(REZEPTE_MAP_APP['advanced-oil-processing'], 'petroleum-gas');
const s21cOk = s21GasVorgabe === 'advanced-oil-processing'
  && s21GasKandidaten.length === 4
  && s21GasMenge === 55
  && REZEPT_TECH_TIEFE['advanced-oil-processing'] > REZEPT_TECH_TIEFE['basic-oil-processing'];
console.log(`\n  (c) Fluessiggas: Kandidaten ${s21GasKandidaten.join(', ')}`);
console.log(`      Vorgabe ${s21GasVorgabe} (erwartet advanced-oil-processing), ${s21GasMenge} je Zyklus`);
console.log(`      Tech-Tiefe erweitert=${REZEPT_TECH_TIEFE['advanced-oil-processing']} > ` +
            `grundlegend=${REZEPT_TECH_TIEFE['basic-oil-processing']}   ${s21cOk ? '✓' : '✗ FAIL'}`);
if (!s21cOk) failures.push(`Fluessiggas-Vorgabe ist ${s21GasVorgabe} statt advanced-oil-processing`);

// (d) Die kuratierte Liste ist eine Bedien-Vorgabe und darf das Bestehende
//     nicht ueberschreiben: kein Eintrag fuer ein Item mit gleichnamigem
//     Rezept, jeder Eintrag mit Begruendung, jedes Ziel existiert.
const s21KurFehler = [];
for (const [itemId, eintrag] of Object.entries(REZEPT_VORGABEN)) {
  if (REZEPTE_MAP_APP[itemId])          s21KurFehler.push(`${itemId}: hat ein gleichnamiges Rezept`);
  if (!eintrag.begruendung?.length)     s21KurFehler.push(`${itemId}: ohne Begruendung`);
  if (eintrag.rezeptId !== null && !REZEPTE_MAP_APP[eintrag.rezeptId]) {
    s21KurFehler.push(`${itemId}: Ziel ${eintrag.rezeptId} existiert nicht`);
  }
  if (eintrag.rezeptId !== null && !(ITEM_TO_REZEPTE_IDS[itemId] ?? []).includes(eintrag.rezeptId)) {
    s21KurFehler.push(`${itemId}: ${eintrag.rezeptId} liefert dieses Item gar nicht`);
  }
  if (getVorgabeRezeptId(itemId) !== eintrag.rezeptId) {
    s21KurFehler.push(`${itemId}: kuratierte Vorgabe greift nicht`);
  }
}
const s21dOk = s21KurFehler.length === 0 && Object.keys(REZEPT_VORGABEN).length > 0;
console.log(`\n  (d) Kuratierte Vorgaben: ${Object.keys(REZEPT_VORGABEN).length} Eintraege, jeder mit`);
console.log(`      Begruendung und existierendem Ziel, keiner ueberschreibt ein gleichnamiges`);
console.log(`      Rezept — ${s21KurFehler.length} Abweichung(en)   ${s21dOk ? '✓' : '✗ FAIL'}`);
for (const f of s21KurFehler.slice(0, 5)) console.log(`      ${f}`);
if (!s21dOk) failures.push(`Kuratierte Rezept-Vorgaben fehlerhaft: ${s21KurFehler.length}`);

// (e) Nutzerwahl schlaegt die Vorgabe — in beide Richtungen.
const s21WahlGas   = getEffektiveRezeptId('petroleum-gas', { rezeptWahl: { 'petroleum-gas': 'coal-liquefaction' } });
const s21WahlRoh   = getEffektiveRezeptId('petroleum-gas', { rezeptWahl: { 'petroleum-gas': VORGABE_ROHSTOFF } });
const s21WahlPlast = getEffektiveRezeptId('plastic-bar',   { rezeptWahl: { 'plastic-bar': VORGABE_ROHSTOFF } });
const s21WahlMuell = getEffektiveRezeptId('petroleum-gas', { rezeptWahl: { 'petroleum-gas': 'gibt-es-nicht' } });
const s21eOk = s21WahlGas === 'coal-liquefaction' && s21WahlRoh === null
  && s21WahlPlast === null && s21WahlMuell === 'advanced-oil-processing';
console.log(`\n  (e) Nutzerwahl: Fluessiggas→Kohleverfluessigung=${s21WahlGas}, →Rohstoff=${s21WahlRoh},`);
console.log(`      Kunststoff→Rohstoff=${s21WahlPlast}, unbekanntes Rezept faellt auf die Vorgabe` +
            ` zurueck=${s21WahlMuell}   ${s21eOk ? '✓' : '✗ FAIL'}`);
if (!s21eOk) failures.push(`Rezept-Nutzerwahl greift nicht: ${s21WahlGas}/${s21WahlRoh}/${s21WahlPlast}/${s21WahlMuell}`);

// (f) Techtree-Modus: gesperrte Rezepte sind keine Kandidaten. Ohne jede
//     Forschung bleibt fuer Fluessiggas nichts uebrig → Rohstoff wie bisher.
const s21TechLeer = { techtreeModus: true, freigeschalteteRezepte: new Set() };
const s21TechBasic = { techtreeModus: true, freigeschalteteRezepte: new Set(['basic-oil-processing']) };
const s21fOk = getRezeptKandidaten('petroleum-gas', s21TechLeer).length === 0
  && getVorgabeRezeptId('petroleum-gas', s21TechLeer) === null
  && getVorgabeRezeptId('petroleum-gas', s21TechBasic) === 'basic-oil-processing';
console.log(`\n  (f) Techtree-Modus ohne Forschung: ${getRezeptKandidaten('petroleum-gas', s21TechLeer).length} Kandidaten` +
            ` → Rohstoff; nur "Grundlegende Oelverarbeitung" erforscht → ` +
            `${getVorgabeRezeptId('petroleum-gas', s21TechBasic)}   ${s21fOk ? '✓' : '✗ FAIL'}`);
if (!s21fOk) failures.push('Techtree-Gate der Rezeptwahl greift nicht');

// (g) Anzeige und Rechnung lesen dieselbe Quelle: getRezeptWahlInfo zeigt
//     genau das Rezept, mit dem getEffektiveRezeptId rechnet. Und die Auswahl
//     erscheint nur, wo es wirklich etwas zu waehlen gibt.
const s21gFehler = s21Alle.filter(id => {
  const info = getRezeptWahlInfo(id);
  return info.effektivId !== getEffektiveRezeptId(id);
});
const s21EC = getRezeptWahlInfo('electronic-circuit');
const s21Gas = getRezeptWahlInfo('petroleum-gas');
const s21gOk = s21gFehler.length === 0 && s21EC.zeigen === false && s21Gas.zeigen === true;
console.log(`\n  (g) Anzeige == Rechnung fuer alle ${s21Alle.length} Items: ${s21gFehler.length} Abweichung(en).`);
console.log(`      Auswahl sichtbar bei Fluessiggas=${s21Gas.zeigen}, ` +
            `nicht bei Elektronischem Schaltkreis=${s21EC.zeigen}   ${s21gOk ? '✓' : '✗ FAIL'}`);
if (!s21gOk) failures.push(`Rezept-Anzeige weicht von der Rechnung ab: ${s21gFehler.slice(0, 5).join(', ')}`);

// (h) Plan-Link v3 traegt die Rezeptwahl; ein v2-Link ohne sie bleibt lesbar
//     und ergibt die leere Map — also die Vorgabe und damit altes Verhalten.
const s21Zustand = planZustand({
  items: [{ id: 'processing-unit', mengeProMin: 60, rezeptOverride: null }],
  rezeptWahl: { 'petroleum-gas': 'advanced-oil-processing', 'light-oil': VORGABE_ROHSTOFF },
});
const s21Rund = decodePlan(encodePlan(s21Zustand));
const s21V2 = decodePlan(encodePlan({ ...s21Zustand, v: 2, rezeptWahl: undefined }));
const s21hOk = s21Zustand.v === 3
  && s21Rund?.rezeptWahl?.['petroleum-gas'] === 'advanced-oil-processing'
  && s21Rund?.rezeptWahl?.['light-oil'] === VORGABE_ROHSTOFF
  && s21V2 !== null && Object.keys(s21V2.rezeptWahl).length === 0;
console.log(`\n  (h) Plan-Version ${s21Zustand.v}: Roundtrip traegt ` +
            `${Object.keys(s21Rund?.rezeptWahl ?? {}).length} Eintraege; ein Link ohne rezeptWahl ` +
            `bleibt lesbar (leere Map = Vorgabe)   ${s21hOk ? '✓' : '✗ FAIL'}`);
if (!s21hOk) failures.push('planShare v3 traegt die Rezeptwahl nicht oder bricht alte Links');

// (i) Eine gespeicherte Tabellenwahl, die im Techtree-Modus gar nicht mehr
//     waehlbar ist (Moduswechsel, geteilter Link, zurueckgesetzte Forschung),
//     darf nicht weitergerechnet werden. Sonst stand im Select "Grundlegende
//     Oelverarbeitung" und die Zeile zeigte die 4 Chemiefabriken von
//     light-oil-cracking — Anzeige und Rechnung liefen auseinander.
//     Die Wahl der ZIELzeile bleibt ungated: ihr Dropdown bietet in beiden
//     Modi alle Rezepte an.
const s21Gesperrt = { techtreeModus: true, freigeschalteteRezepte: new Set(['basic-oil-processing']) };
const s21TabGesperrt = getEffektiveRezeptId('petroleum-gas', {
  ...s21Gesperrt, rezeptWahl: { 'petroleum-gas': 'light-oil-cracking' },
});
const s21TabFrei = getEffektiveRezeptId('petroleum-gas', {
  rezeptWahl: { 'petroleum-gas': 'light-oil-cracking' },
});
const s21TabErlaubt = getEffektiveRezeptId('petroleum-gas', {
  techtreeModus: true, freigeschalteteRezepte: new Set(['basic-oil-processing', 'light-oil-cracking']),
  rezeptWahl: { 'petroleum-gas': 'light-oil-cracking' },
});
const s21ZielGesperrt = getEffektiveRezeptId('basic-oil-processing', {
  ...s21Gesperrt, zielRezepte: { 'basic-oil-processing': 'advanced-oil-processing' },
});
// Und die Kernaussage: die Anzeige zeigt genau das Rezept, mit dem gerechnet wird.
const s21InfoGesperrt = getRezeptWahlInfo('petroleum-gas', {
  ...s21Gesperrt, rezeptWahl: { 'petroleum-gas': 'light-oil-cracking' },
});
const s21iOk = s21TabGesperrt === 'basic-oil-processing'
  && s21TabFrei === 'light-oil-cracking'
  && s21TabErlaubt === 'light-oil-cracking'
  && s21ZielGesperrt === 'advanced-oil-processing'
  && s21InfoGesperrt.effektivId === s21TabGesperrt
  && s21InfoGesperrt.kandidaten.some(r => r.id === s21InfoGesperrt.effektivId);
console.log(`\n  (i) Gesperrte Tabellenwahl: Techtree ohne light-oil-cracking → ${s21TabGesperrt} ` +
            `(erwartet basic-oil-processing), Frei-Modus → ${s21TabFrei}, mit Forschung → ${s21TabErlaubt}`);
console.log(`      Zielzeilen-Wahl bleibt ungated → ${s21ZielGesperrt}; das angezeigte Rezept steht in` +
            ` den Optionen: ${s21InfoGesperrt.kandidaten.some(r => r.id === s21InfoGesperrt.effektivId)}   ${s21iOk ? '✓' : '✗ FAIL'}`);
if (!s21iOk) {
  failures.push(`Gesperrte Rezeptwahl wird weitergerechnet: gesperrt=${s21TabGesperrt}, ` +
    `frei=${s21TabFrei}, erlaubt=${s21TabErlaubt}, ziel=${s21ZielGesperrt}`);
}

// ═════════ Stichprobe 22: Ketten ueber Mehrfach-Ausgang-Rezepte ═════════════
line();
console.log('STICHPROBE 22 — Aufloesung, Zyklenschutz und Ueberschuss');
console.log('  Die BFS benutzt jetzt die Rezeptwahl statt REZEPTE_MAP[itemId].');
console.log('  Damit werden Ketten laenger — und Kreislaeufe erreichbar. Prueft');
console.log('  Zahlen, Terminierung und die Nebenausgaenge.');
line();

// (a) Der Abschluss-Fall aus dem Auftrag: Integrierter Schaltkreis 60/min.
//     Fluessiggas ist keine Rohstoffzeile mehr, die Kette laeuft bis zum Rohoel.
//     2850 Fluessiggas/min / 55 je Zyklus = 51,818 Zyklen/min
//       → Rohoel 100 je Zyklus = 5181,82   Wasser 50 je Zyklus = 2590,91
//     Dazu die 1050 Wasser/min der Schwefelsaeure → 3640,91 gesamt.
const s22Ueberschuss = {};
const s22Zyklen = [];
const s22 = berechneProduktion('processing-unit', 1, {}, {}, {}, null,
  { ueberschuss: s22Ueberschuss, zyklen: s22Zyklen });
const s22Gas    = (s22['petroleum-gas'] ?? 0) * 60;
const s22Rohoel = (s22['crude-oil'] ?? 0) * 60;
const s22Wasser = (s22['water'] ?? 0) * 60;
const s22Zyk    = s22Gas / 55;
const s22RohoelSoll = s22Zyk * 100;
const s22WasserSoll = s22Zyk * 50 + 1050;
const s22aOk = Math.abs(s22Gas - 2850) < 1e-6
  && Math.abs(s22Rohoel - s22RohoelSoll) < 1e-6
  && Math.abs(s22Wasser - s22WasserSoll) < 1e-6
  && waehleRezept('petroleum-gas', {})?.id === 'advanced-oil-processing';
console.log(`  (a) Integrierter Schaltkreis 60/min:`);
console.log(`      Fluessiggas ${fmt(s22Gas, 2)}/min ueber ${waehleRezept('petroleum-gas', {})?.id} ` +
            `(${fmt(s22Zyk, 3)} Zyklen/min)`);
console.log(`      Rohoel ${fmt(s22Rohoel, 2)}/min (erwartet ${fmt(s22RohoelSoll, 2)}), ` +
            `Wasser ${fmt(s22Wasser, 2)}/min (erwartet ${fmt(s22WasserSoll, 2)})`);
console.log(`      Vorher endete die Kette bei Fluessiggas — Rohoel kam gar nicht vor.   ${s22aOk ? '✓' : '✗ FAIL'}`);
if (!s22aOk) failures.push(`Oelkette nicht aufgeloest: Rohoel ${s22Rohoel} statt ${s22RohoelSoll}`);

// (b) Nebenausgaenge stehen als Ueberschuss da, nicht bei den Rohstoffen.
const s22Schwer = (s22Ueberschuss['heavy-oil'] ?? 0) * 60;
const s22Leicht = (s22Ueberschuss['light-oil'] ?? 0) * 60;
const s22bOk = Math.abs(s22Schwer - s22Zyk * 25) < 1e-6
  && Math.abs(s22Leicht - s22Zyk * 45) < 1e-6
  && s22['heavy-oil'] == null && s22['light-oil'] == null;
console.log(`\n  (b) Ueberschuss: Schweroel +${fmt(s22Schwer, 2)}/min (erwartet ${fmt(s22Zyk * 25, 2)}), ` +
            `Leichtoel +${fmt(s22Leicht, 2)}/min (erwartet ${fmt(s22Zyk * 45, 2)})`);
console.log(`      Getrennt vom Produktions-Akkumulator — kein Rohstoff, kein Bedarf.   ${s22bOk ? '✓' : '✗ FAIL'}`);
if (!s22bOk) failures.push(`Ueberschuss falsch: Schweroel ${s22Schwer}, Leichtoel ${s22Leicht}`);

// (c) Regressionsschutz Gruppe A: die sieben Items mit Abbauweg bleiben in
//     einem echten Plan Rohstoff. Ohne das brechen die Stichproben 11 und 13.
const s22RohSoll = ['water', 'iron-ore', 'copper-ore', 'coal'];
const s22cFehler = s22RohSoll.filter(id => s22[id] == null || waehleRezept(id, {}) !== null);
const s22cOk = s22cFehler.length === 0;
console.log(`\n  (c) Im selben Plan bleiben Rohstoffe: ${s22RohSoll.join(', ')} — ` +
            `${s22cFehler.length} Abweichung(en)   ${s22cOk ? '✓' : '✗ FAIL'}`);
if (!s22cOk) failures.push(`Gruppe A nicht mehr Rohstoff: ${s22cFehler.join(', ')}`);

// (d) Terminierung. Ohne Pfad-Schutz friert die App bei diesen Plaenen ein —
//     die Analyse hat 107 Zyklen bei Suchtiefe 6 gezaehlt.
const s22Faelle = [
  ['Kohleverfluessigung (Selbstbezug Schweroel)', 'coal-liquefaction', {}],
  ['Wasser→Dampf→Schwefelsaeure→Wasser', 'sulfuric-acid',
    { water: 'steam-condensation', steam: 'acid-neutralisation' }],
  ['Asteroiden-Reprocessing, echter 3er-Kreis', 'metallic-asteroid-chunk',
    { 'metallic-asteroid-chunk': 'carbonic-asteroid-reprocessing',
      'carbonic-asteroid-chunk': 'oxide-asteroid-reprocessing',
      'oxide-asteroid-chunk':    'metallic-asteroid-reprocessing' }],
];
let s22dOk = true;
console.log('');
for (const [name, ziel, wahl] of s22Faelle) {
  const zyk = [];
  const start = Date.now();
  const plan = berechneProduktion(ziel, 1, {}, {}, {}, null,
    { rezeptWahlKontext: { rezeptWahl: wahl }, zyklen: zyk });
  const dauer = Date.now() - start;
  const grenzeErreicht = zyk.some(z => z.grund === 'iterationsgrenze');
  const ok = dauer < 2000 && Object.keys(plan).length > 0 && !grenzeErreicht;
  s22dOk = s22dOk && ok;
  console.log(`  (d) ${name}: ${dauer} ms, ${Object.keys(plan).length} Zeilen, ` +
              `${zyk.length} Zweig(e) am Kreislauf beendet   ${ok ? '✓' : '✗ FAIL'}`);
  if (!ok) failures.push(`Kreislauf terminiert nicht sauber: ${name} (${dauer} ms, Grenze=${grenzeErreicht})`);
}
console.log(`      Abgeschnittene Zweige werden protokolliert, nicht still verworfen.`);

// (e) Ignorierte Zeilen werden nicht expandiert und erzeugen deshalb auch
//     keinen Ueberschuss — sie werden ja gar nicht produziert.
const s22IgnUeber = {};
const s22Ign = berechneProduktion('processing-unit', 1, {}, {}, {},
  new Set(['petroleum-gas']), { ueberschuss: s22IgnUeber });
const s22eOk = s22Ign['crude-oil'] == null
  && Math.abs((s22Ign['petroleum-gas'] ?? 0) * 60 - 2850) < 1e-6
  && s22IgnUeber['heavy-oil'] == null && s22IgnUeber['light-oil'] == null;
console.log(`\n  (e) Fluessiggas ignoriert: Rohoel ${s22Ign['crude-oil'] == null ? 'faellt weg' : 'bleibt'}, ` +
            `Fluessiggas ${fmt((s22Ign['petroleum-gas'] ?? 0) * 60, 2)}/min als Rohstoff, ` +
            `${Object.keys(s22IgnUeber).length} Ueberschuss-Eintraege   ${s22eOk ? '✓' : '✗ FAIL'}`);
if (!s22eOk) failures.push('Ignorieren schaltet die Aufloesung nicht ab');

// (f) Ein-Ausgang-Regression: die klassische EC-Kette rechnet unveraendert.
const s22Ref = berechneProduktion('electronic-circuit', 1, {}, {});
const s22fOk = Math.abs((s22Ref['iron-plate'] ?? 0) * 60 - 60) < 1e-9
  && Math.abs((s22Ref['copper-cable'] ?? 0) * 60 - 180) < 1e-9
  && Math.abs((s22Ref['copper-plate'] ?? 0) * 60 - 90) < 1e-9
  && Object.keys(s22Ref).length === 6;
console.log(`\n  (f) Regressionsschutz: EC 60/min → ${Object.keys(s22Ref).length} Zeilen, Eisenplatte ` +
            `${fmt((s22Ref['iron-plate'] ?? 0) * 60, 2)}/min, Kupferkabel ` +
            `${fmt((s22Ref['copper-cable'] ?? 0) * 60, 2)}/min   ${s22fOk ? '✓' : '✗ FAIL'}`);
console.log(`      Identisch zu Stichprobe 1 — die Aufloesung fasst diese Kette nicht an.`);
if (!s22fOk) failures.push('Aufloesung hat die EC-Kette veraendert');

// ═════════ Stichprobe 23: Maschinenzahl folgt dem gewaehlten Rezept ═════════
line();
console.log('STICHPROBE 23 — Maschinenzahl, Strom und Zeilen folgen der Rezeptwahl');
console.log('  maschinenAnzahl() bekam den Produktions-Schluessel und schlug ihn');
console.log('  in REZEPTE_MAP nach. Bei gesetzter Rezeptwahl rechnete sie damit');
console.log('  weiter mit dem ZIELrezept, waehrend die Zutaten aus dem gewaehlten');
console.log('  kamen — und Fluessiggas blieb eine Rohstoffzeile trotz Aufloesung.');
line();

// (a) Der Beleg aus dem Nachtrag der Analyse.
//     10.000 Fluessiggas/min ueber Erweiterte Oelverarbeitung:
//     10.000 / 55 = 181,8 Zyklen/min; Oelraffinerie 5 s, speed 1 → 12 Zyklen/min
//     → 181,8 / 12 = 15,15 → 16 Raffinerien.
//     Mit dem Zielrezept (basic-oil-processing, 45 je Zyklus) waeren es 19.
const s23Wahl = { 'basic-oil-processing': 'advanced-oil-processing' };
const s23Rate = 10000 / 60;
const s23Auswahl = baueRezeptAuswahl(['basic-oil-processing'], { rezeptWahl: s23Wahl });
const s23Neu = maschinenAnzahl('basic-oil-processing', s23Rate, {}, {}, 1, 'oil-refinery', null, s23Auswahl);
const s23Alt = maschinenAnzahl('basic-oil-processing', s23Rate, {}, {}, 1, 'oil-refinery', null, {});
const s23Raffinerie = machinesGen.machines['oil-refinery'];
const s23ZyklenProMin = 60 / REZEPTE_MAP_APP['advanced-oil-processing'].zeit * s23Raffinerie.crafting_speed;
const s23Soll = Math.ceil((10000 / 55) / s23ZyklenProMin);
const s23aOk = s23Neu === s23Soll && s23Neu === 16 && s23Alt === 19;
console.log(`  (a) 10.000 Fluessiggas/min ueber Erweiterte Oelverarbeitung:`);
console.log(`      ${fmt(10000 / 55, 1)} Zyklen/min / ${s23ZyklenProMin} je Raffinerie = ` +
            `${fmt((10000 / 55) / s23ZyklenProMin, 2)} → ${s23Neu} Raffinerien (erwartet ${s23Soll})`);
console.log(`      Ohne die Wahl im Aufruf: ${s23Alt} — genau die Abweichung aus dem Nachtrag.   ${s23aOk ? '✓' : '✗ FAIL'}`);
if (!s23aOk) failures.push(`Maschinenzahl folgt nicht der Rezeptwahl: ${s23Neu} statt ${s23Soll} (alt ${s23Alt})`);

// (b) Ein voller Plan: Fluessiggas ist Herstellungszeile mit Raffinerien und
//     Strom, nicht mehr Rohstoff. Das ist das Abschluss-Kriterium in Zahlen.
const s23Prod    = berechneProduktion('processing-unit', 1, {}, {});
const s23PlanAus = baueRezeptAuswahl(Object.keys(s23Prod), {});
const s23Masch   = baueMaschinenAuswahl(Object.keys(s23Prod), {
  defaultMaschinenPerType: {}, rezeptAuswahl: s23PlanAus,
});
const s23K = berechnePlanKennzahlen({
  produktion: s23Prod, zielIds: new Set(['processing-unit']),
  rezeptAuswahl: s23PlanAus, maschinenAuswahl: s23Masch,
});
const s23Gas = s23K.proRezept['petroleum-gas'];
const s23GasZyklen = (s23Prod['petroleum-gas'] * 60) / 55;
const s23GasSoll = Math.ceil(s23GasZyklen / s23ZyklenProMin);
const s23bOk = s23Gas != null
  && s23Gas.rezeptId === 'advanced-oil-processing'
  && s23Gas.maschinenId === 'oil-refinery'
  && s23Gas.anzahl === s23GasSoll
  && s23K.rohstoffBasis['petroleum-gas'] == null
  && s23K.rohstoffBasis['crude-oil'] > 0;
console.log(`\n  (b) Integrierter Schaltkreis 60/min im vollen Plan:`);
console.log(`      Fluessiggas: ${s23Gas?.anzahl}× ${s23Gas?.maschinenId} ueber ${s23Gas?.rezeptId} ` +
            `(erwartet ${s23GasSoll}× oil-refinery)`);
console.log(`      Rohstoffzeilen: Fluessiggas ${s23K.rohstoffBasis['petroleum-gas'] == null ? 'weg' : 'noch da'}, ` +
            `Rohoel ${fmt((s23K.rohstoffBasis['crude-oil'] ?? 0) * 60, 2)}/min   ${s23bOk ? '✓' : '✗ FAIL'}`);
if (!s23bOk) failures.push(`Fluessiggas ist keine Herstellungszeile: ${JSON.stringify(s23Gas)}`);

// (c) Der Strom der Raffinerien landet in der Summe. oil-refinery ist
//     elektrisch, also in perTyp und damit in gesamtKW.
const s23Raff = s23K.strom.perTyp['oil-refinery'];
const s23RaffKW = (s23Raff?.anzahl ?? 0) * s23Raffinerie.energy_usage_kw;
const s23cOk = s23Raff != null && s23Raff.anzahl >= s23GasSoll
  && Math.abs(s23Raff.totalKW - s23RaffKW) < 1e-6 && s23K.strom.gesamtKW > s23RaffKW;
console.log(`\n  (c) Strom: ${s23Raff?.anzahl}× Oelraffinerie à ${s23Raffinerie.energy_usage_kw} kW = ` +
            `${fmt(s23Raff?.totalKW ?? 0, 1)} kW, Plansumme ${fmt(s23K.strom.gesamtKW, 1)} kW   ${s23cOk ? '✓' : '✗ FAIL'}`);
if (!s23cOk) failures.push('Raffinerie-Strom kommt nicht in der Summe an');

// (d) Regressionsschutz: ohne Rezeptwahl faellt alles auf das gleichnamige
//     Rezept zurueck — Stichprobe 1 rechnet unveraendert.
const s23Ref = maschinenAnzahl('electronic-circuit', 1, {}, {}, 1, 'assembling-machine-2', null, {});
const s23RefMitAuswahl = maschinenAnzahl('electronic-circuit', 1, {}, {}, 1, 'assembling-machine-2', null,
  baueRezeptAuswahl(['electronic-circuit'], {}));
const s23dOk = s23Ref === s23RefMitAuswahl && s23Ref === 1;
console.log(`\n  (d) Regressionsschutz: EC 60/min → ${s23Ref} Assembler ohne Auswahl, ` +
            `${s23RefMitAuswahl} mit Auswahl   ${s23dOk ? '✓' : '✗ FAIL'}`);
if (!s23dOk) failures.push(`Maschinenzahl weicht mit/ohne Auswahl ab: ${s23Ref} vs ${s23RefMitAuswahl}`);

// ═════════ Stichprobe 24: Ueberschuss-Zeilen ════════════════════════════════
line();
console.log('STICHPROBE 24 — Ueberschuss als eigene Zeilen');
console.log('  Nebenausgaenge ohne Abnehmer sind weder Herstellung noch');
console.log('  Rohstoff. Sie bekommen eigene Zeilen mit Vorzeichen und duerfen');
console.log('  die Produktionsanalyse nicht als Engpass erreichen.');
line();

const s24Ueber = {};
const s24Prod  = berechneProduktion('processing-unit', 1, {}, {}, {}, null, { ueberschuss: s24Ueber });
const s24Aus   = baueRezeptAuswahl(Object.keys(s24Prod), {});
const s24K = berechnePlanKennzahlen({
  produktion: s24Prod, ueberschuss: s24Ueber, zielIds: new Set(['processing-unit']),
  rezeptAuswahl: s24Aus,
  maschinenAuswahl: baueMaschinenAuswahl(Object.keys(s24Prod), { defaultMaschinenPerType: {}, rezeptAuswahl: s24Aus }),
});

// (a) Die Zeilen stehen da, mit den Mengen aus dem Worked Example.
const s24Zeilen = Object.fromEntries(s24K.ueberschussZeilen.map(z => [z.id, z.rateProSek * 60]));
const s24Zyklen = (s24Prod['petroleum-gas'] * 60) / 55;
const s24aOk = Math.abs((s24Zeilen['heavy-oil'] ?? 0) - s24Zyklen * 25) < 1e-6
  && Math.abs((s24Zeilen['light-oil'] ?? 0) - s24Zyklen * 45) < 1e-6
  && s24K.ueberschussZeilen.length === 2;
console.log(`  (a) Integrierter Schaltkreis 60/min → ${s24K.ueberschussZeilen.length} Ueberschuss-Zeilen:`);
for (const z of s24K.ueberschussZeilen) {
  console.log(`      ${z.id.padEnd(14)} +${fmt(z.rateProSek * 60, 2)}/min` +
              (z.auchBedarf ? '   (wird auch gebraucht)' : ''));
}
console.log(`      Erwartet Schweroel ${fmt(s24Zyklen * 25, 2)}, Leichtoel ${fmt(s24Zyklen * 45, 2)}   ${s24aOk ? '✓' : '✗ FAIL'}`);
if (!s24aOk) failures.push(`Ueberschuss-Zeilen falsch: ${JSON.stringify(s24Zeilen)}`);

// (b) Nicht mit den Rohstoffen vermischt: Schweroel und Leichtoel tauchen weder
//     in rohstoffRaten noch in proRezept auf.
const s24bOk = s24K.rohstoffRaten['heavy-oil'] == null && s24K.rohstoffRaten['light-oil'] == null
  && s24K.proRezept['heavy-oil'] == null && s24K.proRezept['light-oil'] == null;
console.log(`\n  (b) Getrennt gefuehrt: Schweroel/Leichtoel weder in rohstoffRaten noch in` +
            ` proRezept   ${s24bOk ? '✓' : '✗ FAIL'}`);
if (!s24bOk) failures.push('Ueberschuss ist mit Rohstoffen oder Herstellung vermischt');

// (c) Kein Engpass: analysiereProduktion bekommt nur die Herstellungszeilen.
//     Ein Ueberschuss darf niemals als Engpass oder schlechte Auslastung
//     gemeldet werden — die Raffinerie laeuft zu 100 %, auch wenn was uebrig bleibt.
const s24Herstellung = Object.values(s24K.proRezept).map(e => ({
  id: e.id, name: e.id, anzahl: e.anzahl, craftingRate: e.rateProSek,
  selectedMaschinenId: e.maschinenId, beaconCfg: e.beaconCfg, verfuegbareMaschinen: [],
}));
const s24Analyse = analysiereProduktion(s24Herstellung, {}, {}, 1, 'de', s24Aus);
const s24UeberIds = new Set(s24K.ueberschussZeilen.map(z => z.id));
const s24cOk = !s24UeberIds.has(s24Analyse.bottleneck?.rezeptId)
  && !s24Analyse.vorschlaege.some(v => s24UeberIds.has(v.itemId));
console.log(`\n  (c) Produktionsanalyse: Engpass ist ${s24Analyse.bottleneck?.rezeptId ?? 'keiner'}, ` +
            `${s24Analyse.vorschlaege.length} Vorschlaege — kein Ueberschuss-Item darunter   ${s24cOk ? '✓' : '✗ FAIL'}`);
if (!s24cOk) failures.push('Ueberschuss taucht in der Produktionsanalyse auf');

// (d) Ohne Mehrfach-Ausgang kein Ueberschuss: die EC-Kette bleibt leer.
const s24RefUeber = {};
const s24RefProd  = berechneProduktion('electronic-circuit', 1, {}, {}, {}, null, { ueberschuss: s24RefUeber });
const s24RefK = berechnePlanKennzahlen({
  produktion: s24RefProd, ueberschuss: s24RefUeber, zielIds: new Set(['electronic-circuit']),
  rezeptAuswahl: baueRezeptAuswahl(Object.keys(s24RefProd), {}),
});
const s24dOk = s24RefK.ueberschussZeilen.length === 0;
console.log(`\n  (d) EC 60/min → ${s24RefK.ueberschussZeilen.length} Ueberschuss-Zeilen (erwartet 0)   ${s24dOk ? '✓' : '✗ FAIL'}`);
if (!s24dOk) failures.push('Ein-Ausgang-Kette erzeugt Ueberschuss');

line();

if (failures.length) {
  console.error(`\nFAILED (${failures.length} assertion${failures.length > 1 ? 's' : ''}):`);
  for (const f of failures) console.error(`  - ${f}`);
  process.exit(1);
} else {
  console.log('\nAlle Invarianten bestanden (Quality + Tech + Rotes Rezept + Multiplier + Idempotenz + Anti-Hardcode + Bergbau-Bonus + Icon-Referenzen + Alias-Ziele + Miner + Frei-Modus + Miner-Module + Verbrenner + Maschinen-Auswahl + Energiequellen-Typen + Export/Roundtrip + Gleba + Wahrscheinlichkeiten + Teiler + Rezeptwahl + Aufloesung + Maschinenzahl + Ueberschuss).');
}
