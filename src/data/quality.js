/**
 * Factorio 2.1 Space Age – Quality System.
 *
 * Namen und Level: aus src/data/generated/quality.json (Pipeline).
 * Multiplier (1.0/1.3/1.6/1.9/2.5): aus src/data/curated/quality.js —
 *   Wiki-Werte, im Dump nicht als Prototyp-Feld enthalten (verify-samples
 *   führt einen Cross-Check-Assert dafür).
 * UI-Design (Farben, Badge, Icon): src/data/curated/quality.js.
 *
 * Wahrscheinlichkeitsmodell (Factorio 2.1, next_probability=1 → 10 % Weiter-Roll):
 *   P(Tier 0 = normal)    = 1 - q
 *   P(Tier k, k=1..3)     = q * 0.9 * 0.1^(k-1)
 *   P(Tier 4 = legendary) = q * 0.001
 *   q = Summe Modul-qualityBonus × qualityModulMulti der Maschine (0..1 clamped).
 *
 * Kontrolle: 4× Quality-Modul-3 in Normal-Maschine → q = 4 * 0.025 * 1.0 = 0.10
 *   → P(normal/uncommon/rare/epic/legendary) = 90 / 9 / 0.9 / 0.09 / 0.01 %
 */

import qualityGen                  from './generated/quality.json' with { type: 'json' };
import { multiplierForLevel, QUALITY_UI, QUALITY_REIHENFOLGE } from './curated/quality.js';

function buildQualitaeten() {
  // Sortierung: nach App-Reihenfolge (nicht nach Dump-level, weil legendary
  // level=5 hat — der tierIndex bleibt 0..4).
  const rows = [];
  QUALITY_REIHENFOLGE.forEach((id, tierIndex) => {
    const proto = qualityGen.quality[id];
    if (!proto) return;
    const ui   = QUALITY_UI[id] ?? {};
    const mult = multiplierForLevel(proto.level);
    rows.push({
      id,
      name:              proto.name.de,
      nameEn:            proto.name.en,
      farbe:             ui.farbe ?? 'text-gray-400',
      badge:             ui.badge ?? '',
      icon:              ui.icon  ?? '◈',
      maschinenMulti:    mult,
      qualityModulMulti: mult,
      tierIndex,
      level:             proto.level,
    });
  });
  return rows;
}

export const QUALITAETEN     = buildQualitaeten();
export const QUALITAETEN_MAP = Object.fromEntries(QUALITAETEN.map(q => [q.id, q]));

/**
 * Gibt die Wahrscheinlichkeit zurück, bei einem Crafting-Vorgang genau
 * Qualitätsstufe `tierIndex` (0=Normal … 4=Legendary) zu erhalten.
 */
export function qualityWahrscheinlichkeit(gesamtChance, tierIndex) {
  const q = Math.min(Math.max(gesamtChance, 0), 1);
  if (tierIndex <= 0) return 1 - q;
  if (tierIndex >= 4) return q * 0.001;
  return q * 0.9 * Math.pow(0.1, tierIndex - 1);
}

/**
 * Wie viele Crafting-Vorgänge werden im Schnitt benötigt, um 1 Item der
 * Zielstufe zu erhalten (= Zutaten-Multiplikator für Qualitätscrafting).
 */
export function qualityZutatFaktor(gesamtChance, tierIndex) {
  if (tierIndex === 0) return 1;
  const p = qualityWahrscheinlichkeit(gesamtChance, tierIndex);
  return p > 0 ? 1 / p : 1e9;
}

/**
 * Formatiert den Qualitätsfaktor lesbar (z. B. "×250" oder "×12.5").
 */
export function formatQualityFaktor(faktor) {
  if (faktor >= 10000) return `×${Math.round(faktor / 1000)}k`;
  if (faktor >= 100)   return `×${Math.round(faktor)}`;
  if (faktor > 1)      return `×${faktor.toFixed(1)}`;
  return '×1';
}
