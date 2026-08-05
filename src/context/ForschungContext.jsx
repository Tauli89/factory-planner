import { createContext, useContext, useState, useCallback, useMemo } from 'react';
import { TECH_MAP, PRESETS, migriereLevelAltlasten, berechneBoni } from '../data/research';
import { useTechtree } from './TechtreeContext';
import gamedata from '../data/gamedata.json';

const ForschungContext = createContext(null);

// Frei-Modus kennt keine Forschungsboni. Stabile Modul-Konstante, damit
// nachgelagerte useMemos nicht bei jedem Render invalidiert werden.
const KEINE_BONI = { miningBonus: 0, assemblerBonus: 0 };

const LS_KEY          = 'factoryplanner_research_v1';
const LS_KEY_INFINITE = 'factoryplanner_infinite_v1';

const IMMER_ERFORSCHT = ['automation-science-pack', 'steam-power', 'military'];

// Alle transitiven Voraussetzungen einer Tech sammeln.
// Rekursiv und nur von TECH_MAP abhängig, daher auf Modulebene: eine
// Rekursion innerhalb von useCallback würde sich selbst vor der eigenen
// Deklaration referenzieren und wäre nicht stabil.
function sammleVoraussetzungen(id, besucht = new Set()) {
  if (besucht.has(id)) return besucht;
  besucht.add(id);
  const tech = TECH_MAP[id];
  if (!tech) return besucht;
  for (const pre of tech.prerequisites) sammleVoraussetzungen(pre, besucht);
  return besucht;
}

function ladeAusStorage() {
  let gespeichert = [];
  try {
    const raw = localStorage.getItem(LS_KEY);
    if (raw) gespeichert = JSON.parse(raw);
  } catch { /* ignore */ }
  let infinite = new Map();
  try {
    const raw = localStorage.getItem(LS_KEY_INFINITE);
    if (raw) infinite = new Map(JSON.parse(raw));
  } catch { /* ignore */ }
  return migriereLevelAltlasten(new Set([...IMMER_ERFORSCHT, ...gespeichert]), infinite);
}

export function ForschungProvider({ children }) {
  const [initial] = useState(ladeAusStorage);
  const [erforscht,      setErforscht]      = useState(initial.erforscht);
  // infiniteLevels: Map<gruppeId, extraLevels> – Levels über den diskreten Max hinaus
  const [infiniteLevels, setInfiniteLevels] = useState(initial.infiniteLevels);

  const speichern = useCallback((neuSet) => {
    setErforscht(neuSet);
    try { localStorage.setItem(LS_KEY, JSON.stringify([...neuSet])); } catch { /* ignore */ }
  }, []);

  const speichernInfinite = useCallback((neuMap) => {
    setInfiniteLevels(neuMap);
    try { localStorage.setItem(LS_KEY_INFINITE, JSON.stringify([...neuMap.entries()])); } catch { /* ignore */ }
  }, []);

  const toggle = useCallback((id) => {
    const neu = new Set(erforscht);
    if (neu.has(id)) {
      neu.delete(id);
    } else {
      for (const pre of sammleVoraussetzungen(id)) neu.add(pre);
    }
    speichern(neu);
  }, [erforscht, speichern]);

  const setzePreset = useCallback((presetKey) => {
    const preset = PRESETS[presetKey];
    if (!preset) return;
    const neu = new Set();
    for (const id of preset.ids) {
      for (const dep of sammleVoraussetzungen(id)) neu.add(dep);
    }
    // Presets nennen Level-IDs (z. B. mining-productivity-4) als Ausdruck des
    // gemeinten Levels; dieselbe Übersetzung wie beim Laden aus dem Storage.
    const { erforscht: migriert, infiniteLevels: neuInfinite } =
      migriereLevelAltlasten(neu, new Map());
    speichern(migriert);
    speichernInfinite(neuInfinite);
  }, [speichern, speichernInfinite]);

  const allesZuruecksetzen = useCallback(() => {
    speichern(new Set(IMMER_ERFORSCHT));
    speichernInfinite(new Map());
  }, [speichern, speichernInfinite]);

  // Setzt diskrete Levels (innerhalb der gruppe.ids) und extra Infinite-Levels
  const setzeLevel = useCallback((gruppe, level) => {
    const { ids, isInfinite } = gruppe;
    const discreteLevel = Math.min(level, ids.length);
    const extraLevel    = isInfinite ? Math.max(0, level - ids.length) : 0;

    const neu = new Set(erforscht);
    for (const id of ids) neu.delete(id);
    if (discreteLevel > 0) {
      for (const dep of sammleVoraussetzungen(ids[discreteLevel - 1])) neu.add(dep);
    }
    speichern(neu);

    if (isInfinite) {
      const neuInfinite = new Map(infiniteLevels);
      if (extraLevel <= 0) neuInfinite.delete(gruppe.id);
      else neuInfinite.set(gruppe.id, extraLevel);
      speichernInfinite(neuInfinite);
    }
  }, [erforscht, infiniteLevels, speichern, speichernInfinite]);

  // Kumulierte Boni aus allen erforschten Technologien.
  // Rechenweg liegt in research.js, damit tools/verify-samples.mjs exakt
  // denselben Pfad prüft (Stichprobe 8) statt einer Kopie.
  const boni = useMemo(
    () => berechneBoni(erforscht, infiniteLevels),
    [erforscht, infiniteLevels],
  );

  // Menge aller freigeschalteten Rezept-IDs
  const freigeschalteteRezepte = useMemo(() => {
    const ids = new Set();
    for (const id of erforscht) {
      const tech = gamedata.technologies[id];
      if (!tech) continue;
      for (const recipeId of tech.unlocks_recipes ?? []) ids.add(recipeId);
    }
    return ids;
  }, [erforscht]);

  // ── Modusabhängige Sicht: EINE Quelle für "was gilt gerade?" ──────────────
  // Alles, was RECHNET oder Produkte anbietet, nutzt diese beiden Werte statt
  // boni/freigeschalteteRezepte direkt. Sonst wandert der Techtree-Zustand
  // über Einzelabfragen in den Frei-Modus zurück.
  // boni und freigeschalteteRezepte bleiben roh erhalten — der Forschungs-Tab
  // zeigt den Forschungsstand, unabhängig vom Rechner-Modus.
  const { techtreeModus } = useTechtree();

  const effektiveBoni = useMemo(
    () => (techtreeModus ? boni : KEINE_BONI),
    [techtreeModus, boni],
  );

  // Im Frei-Modus ist nichts durch Forschung gesperrt.
  const istRezeptFreigeschaltet = useCallback(
    (rezeptId) => !techtreeModus || freigeschalteteRezepte.has(rezeptId),
    [techtreeModus, freigeschalteteRezepte],
  );

  return (
    <ForschungContext.Provider value={{
      erforscht,
      infiniteLevels,
      toggle,
      setzePreset,
      allesZuruecksetzen,
      setzeLevel,
      boni,
      freigeschalteteRezepte,
      sammleVoraussetzungen,
      effektiveBoni,
      istRezeptFreigeschaltet,
    }}>
      {children}
    </ForschungContext.Provider>
  );
}

export function useForschung() {
  const ctx = useContext(ForschungContext);
  if (!ctx) throw new Error('useForschung muss innerhalb von ForschungProvider verwendet werden');
  return ctx;
}
