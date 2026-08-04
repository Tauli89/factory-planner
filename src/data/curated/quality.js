/**
 * Kuratierte Quality-Multiplier — Factorio-Engine-Konvention.
 *
 * Werte NICHT im data-raw-dump.json enthalten. Die Prototypen liefern nur
 * `level` (0/1/2/3/5) und `next_probability` (1). Die
 * Geschwindigkeits-/Modul-Multiplier sind engineseitig hardcoded und
 * werden zur Laufzeit auf Rezepte angewendet. Wiki-Quelle:
 * https://wiki.factorio.com/Quality
 *
 * Formel-Konvention (Wiki):
 *   level 0 (normal)    → 1.0
 *   level 1 (uncommon)  → 1.3
 *   level 2 (rare)      → 1.6
 *   level 3 (epic)      → 1.9
 *   level 5 (legendary) → 2.5     (Sprung, weil level 4 aktuell ungenutzt)
 *
 * Der verify-samples.mjs Cross-Check-Assert prüft diese Werte gegen die
 * generierten Level-Werte — bei einem 2.1.x-Patch, der die Konvention
 * bricht, meldet er sich sofort.
 */
export function multiplierForLevel(level) {
  if (level === 0) return 1.0;
  if (level === 1) return 1.3;
  if (level === 2) return 1.6;
  if (level === 3) return 1.9;
  if (level >= 4) return 2.5;
  return 1.0;
}

// UI-Design (Tailwind-Klassen, Symbole) — App-Design, kein Spielwert.
export const QUALITY_UI = {
  normal:    { farbe: 'text-gray-400',   badge: 'bg-gray-700/60 text-gray-300 border-gray-600',           icon: '◈' },
  uncommon:  { farbe: 'text-green-400',  badge: 'bg-green-900/40 text-green-300 border-green-600/50',      icon: '◈' },
  rare:      { farbe: 'text-blue-400',   badge: 'bg-blue-900/40 text-blue-300 border-blue-600/50',         icon: '◈' },
  epic:      { farbe: 'text-purple-400', badge: 'bg-purple-900/40 text-purple-300 border-purple-600/50',   icon: '◈' },
  legendary: { farbe: 'text-amber-400',  badge: 'bg-amber-900/40 text-amber-300 border-amber-600/50',      icon: '★' },
};

// App-interne Reihenfolge (tierIndex 0..4) — folgt der level-Sortierung.
export const QUALITY_REIHENFOLGE = ['normal', 'uncommon', 'rare', 'epic', 'legendary'];
