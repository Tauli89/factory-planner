import gamedata from './gamedata.json' with { type: 'json' };
import { CATEGORY_ZU_PLANETEN, REZEPT_PLANETEN_OVERRIDE } from './planets.js';

// ── Abstract machine types (same constants as before) ────────────────────────
export const MASCHINEN = {
  BERGBAU:      'bergbau',
  SCHMELZOFEN:  'schmelzofen',
  ASSEMBLER:    'assembler',
  CHEMIEANLAGE: 'chemieanlage',
  OELRAFFINERIE:'oelraffinerie',
  ZENTRIFUGE:   'zentrifuge',
  HOCHOFEN:     'hochofen',
  EM_ANLAGE:    'em-anlage',
  BIOKAMMER:    'biokammer',
  BEISSERNEST:  'beissernest',
  KRYOGENANLAGE:'kryogenanlage',
  RECYCLER:     'recycler',
  RAUMPLATTFORM:'raumplattform',
  CRUSHER:      'crusher',
};

// Recipe crafting-category → abstract machine type
const RECIPE_CAT_TO_MACHINE = {
  'crafting':                          MASCHINEN.ASSEMBLER,
  'advanced-crafting':                 MASCHINEN.ASSEMBLER,
  'crafting-with-fluid':               MASCHINEN.ASSEMBLER,
  'electronics':                       MASCHINEN.ASSEMBLER,
  'electronics-or-assembling':         MASCHINEN.ASSEMBLER,
  'smelting':                          MASCHINEN.SCHMELZOFEN,
  'chemistry':                         MASCHINEN.CHEMIEANLAGE,
  'chemistry-or-cryogenics':           MASCHINEN.CHEMIEANLAGE,
  'organic-or-chemistry':              MASCHINEN.CHEMIEANLAGE,
  'oil-processing':                    MASCHINEN.OELRAFFINERIE,
  'centrifuging':                      MASCHINEN.ZENTRIFUGE,
  'metallurgy':                        MASCHINEN.HOCHOFEN,
  'metallurgy-or-assembling':          MASCHINEN.HOCHOFEN,
  'crafting-with-fluid-or-metallurgy': MASCHINEN.HOCHOFEN,
  'electromagnetics':                  MASCHINEN.EM_ANLAGE,
  'organic':                           MASCHINEN.BIOKAMMER,
  'organic-or-hand-crafting':          MASCHINEN.BIOKAMMER,
  'organic-or-assembling':             MASCHINEN.BIOKAMMER,
  // Eigener Typ, nicht Biokammer: `captive-spawner-process` kann im Dump nur
  // das Gefangene Beisernest (made_in), die Biokammer kocht ausschliesslich
  // `organic`. Beide sind Verbrenner, aber mit verschiedenen Brennstoffen
  // (nutrients vs. food) und verschiedener Geschwindigkeit — als ein Typ
  // gerechnet kamen fuer Beisser-Eier Biokammern samt Naehrstoffbedarf heraus.
  'captive-spawner-process':           MASCHINEN.BEISSERNEST,
  'cryogenics':                        MASCHINEN.KRYOGENANLAGE,
  'cryogenics-or-assembling':          MASCHINEN.KRYOGENANLAGE,
  'recycling-or-hand-crafting':        MASCHINEN.RECYCLER,
  'crushing':                          MASCHINEN.CRUSHER,
  'rocket-building':                   MASCHINEN.RAUMPLATTFORM,
};

// ── Display categories (same German strings as before) ───────────────────────
export const KATEGORIEN = {
  ROHSTOFFE:       'Rohstoffe',
  ZWISCHENPRODUKTE:'Zwischenprodukte',
  LOGISTIK:        'Logistik',
  ENERGIE:         'Energie',
  MILITAER:        'Militär',
  MASCHINEN_BAU:   'Maschinen',
  MODULE:          'Module',
  SCIENCE:         'Wissenschaftspakete',
  OELVERARBEITUNG: 'Ölverarbeitung',
  NUKLEAR:         'Nuklear',
  RAKETE:          'Rakete & Orbit',
  SPACE_AGE:       'Space Age',
};

export const KATEGORIEN_EN_LABEL = {
  'Rohstoffe':           'Resources',
  'Zwischenprodukte':    'Intermediate Products',
  'Logistik':            'Logistics',
  'Energie':             'Energy',
  'Militär':             'Military',
  'Maschinen':           'Machines',
  'Module':              'Modules',
  'Wissenschaftspakete': 'Science Packs',
  'Ölverarbeitung':      'Oil Processing',
  'Nuklear':             'Nuclear',
  'Rakete & Orbit':      'Rocket & Orbit',
  'Space Age':           'Space Age',
};

// Item subgroup → display category
const SUBGROUP_TO_KAT = {
  'raw-resource':             KATEGORIEN.ROHSTOFFE,
  'fluid':                    KATEGORIEN.ROHSTOFFE,
  'raw-material':             KATEGORIEN.ZWISCHENPRODUKTE,
  'intermediate-product':     KATEGORIEN.ZWISCHENPRODUKTE,
  'other':                    KATEGORIEN.ZWISCHENPRODUKTE,
  'terrain':                  KATEGORIEN.ZWISCHENPRODUKTE,
  'science-pack':             KATEGORIEN.SCIENCE,
  'tool':                     KATEGORIEN.SCIENCE,
  'belt':                     KATEGORIEN.LOGISTIK,
  'inserter':                 KATEGORIEN.LOGISTIK,
  'transport':                KATEGORIEN.LOGISTIK,
  'train-transport':          KATEGORIEN.LOGISTIK,
  'circuit-network':          KATEGORIEN.LOGISTIK,
  'logistic-network':         KATEGORIEN.LOGISTIK,
  'storage':                  KATEGORIEN.LOGISTIK,
  'environmental-protection': KATEGORIEN.LOGISTIK,
  'energy':                   KATEGORIEN.ENERGIE,
  'energy-pipe-distribution': KATEGORIEN.ENERGIE,
  'smelting-machine':         KATEGORIEN.MASCHINEN_BAU,
  'extraction-machine':       KATEGORIEN.MASCHINEN_BAU,
  'production-machine':       KATEGORIEN.MASCHINEN_BAU,
  'module':                   KATEGORIEN.MODULE,
  'ammo':                     KATEGORIEN.MILITAER,
  'armor':                    KATEGORIEN.MILITAER,
  'gun':                      KATEGORIEN.MILITAER,
  'turret':                   KATEGORIEN.MILITAER,
  'military-equipment':       KATEGORIEN.MILITAER,
  'defensive-structure':      KATEGORIEN.MILITAER,
  'capsule':                  KATEGORIEN.MILITAER,
  'equipment':                KATEGORIEN.MILITAER,
  'utility-equipment':        KATEGORIEN.MILITAER,
  'uranium-processing':       KATEGORIEN.NUKLEAR,
  'space-rocket':             KATEGORIEN.RAKETE,
  'space-related':            KATEGORIEN.RAKETE,
  'space-platform':           KATEGORIEN.RAKETE,
  'space-material':           KATEGORIEN.SPACE_AGE,
  'agriculture':              KATEGORIEN.SPACE_AGE,
  'agriculture-processes':    KATEGORIEN.SPACE_AGE,
  'agriculture-products':     KATEGORIEN.SPACE_AGE,
  'nauvis-agriculture':       KATEGORIEN.SPACE_AGE,
  'aquilo-processes':         KATEGORIEN.SPACE_AGE,
  'fulgora-processes':        KATEGORIEN.SPACE_AGE,
  'vulcanus-processes':       KATEGORIEN.SPACE_AGE,
  'spawnables':               KATEGORIEN.SPACE_AGE,
};

// ── Build REZEPTE from gamedata.json ─────────────────────────────────────────
function buildRezepte() {
  const items = gamedata.items;
  return Object.values(gamedata.recipes).map(r => {
    const maschine = RECIPE_CAT_TO_MACHINE[r.category] ?? MASCHINEN.ASSEMBLER;

    // Display category: oil-processing and centrifuging override item subgroup
    let kategorie;
    if (r.category === 'oil-processing') {
      kategorie = KATEGORIEN.OELVERARBEITUNG;
    } else if (r.category === 'centrifuging') {
      kategorie = KATEGORIEN.NUKLEAR;
    } else if (r.category === 'crushing') {
      kategorie = KATEGORIEN.SPACE_AGE;
    } else {
      const firstResult = r.results[0];
      const resultItem = firstResult ? items[firstResult.item] : null;
      kategorie = (resultItem && SUBGROUP_TO_KAT[resultItem.subgroup])
        ?? KATEGORIEN.ZWISCHENPRODUKTE;
    }

    const mainResult = r.results[0];
    const zutaten = (r.ingredients ?? []).map(ing => ({
      id: ing.item,
      menge: ing.amount,
    }));

    // Alle Ausgänge, nicht nur results[0].
    //   menge       Prototyp-Menge je Zyklus — dieselbe Rohgröße wie zutaten[].menge.
    //   mengeNetto  Erwartungswert: (Menge − Katalysator) × Wahrscheinlichkeit.
    //               Kovarex gibt 41 U-235 aus und verlangt 40 → netto 1;
    //               Uranverarbeitung liefert 1 × 0,007 = 0,007 U-235 je Zyklus.
    // `mengeNetto` ist seit Stufe 1 der Teiler (siehe ergibtFuer): über viele
    // Zyklen ist der Erwartungswert der tatsächliche Durchsatz — dieselbe Logik,
    // die die App bei der Bergbau-Produktivität schon anwendet.
    const ausgaenge = (r.results ?? []).map(res => ({
      id:                 res.item,
      menge:              res.amount,
      mengeNetto:         (res.amount - (res.catalyst_amount ?? 0)) * (res.probability ?? 1),
      wahrscheinlichkeit: res.probability ?? 1,
      katalysator:        res.catalyst_amount ?? 0,
    }));

    const planeten = Object.prototype.hasOwnProperty.call(REZEPT_PLANETEN_OVERRIDE, r.id)
      ? REZEPT_PLANETEN_OVERRIDE[r.id]
      : (CATEGORY_ZU_PLANETEN[r.category] ?? null);

    return {
      id: r.id,
      name: r.name.de,
      nameEn: r.name.en,
      zeit: r.energy_required ?? 0,
      // `ergibt` bleibt der Hauptausgang — viele Stellen lesen es weiterhin.
      // Wer die Menge zu einem BESTIMMTEN Produkt braucht, nimmt ergibtFuer().
      ergibt: mainResult?.amount ?? 1,
      ausgaenge,
      zutaten,
      kategorie,
      maschine,
      planeten,
    };
  });
}

/**
 * Menge, die ein Zyklus dieses Rezepts von `produktId` NETTO liefert.
 *
 * Ohne diese Funktion war der Teiler immer `results[0]`: wer im Rezept-Dropdown
 * „Erweiterte Ölverarbeitung" für Flüssiggas wählte, bekam den Schweröl-Wert 25
 * als Teiler statt der 55 Flüssiggas — Rohöl und Maschinenzahl lagen damit um
 * den Faktor 2,2 zu hoch.
 *
 * Netto heißt: Katalysator-Anteil abgezogen, Wahrscheinlichkeit eingerechnet.
 *   Kovarex gibt 41 U-235 aus und verlangt 40 herein → 1 je Zyklus.
 *   Uranverarbeitung liefert 1 U-235 mit p = 0,007 → 0,007 je Zyklus.
 *   Fünfbein-Ei: 2 raus, 1 wieder hinein → 1 je Zyklus.
 * Das passt zum Selbstbezugs-Guard der BFS, der die Zutat desselben Items
 * überspringt: der Katalysator wird weder als Bedarf noch als Ertrag gezählt.
 *
 * `produktId` darf eine Item- ODER eine Rezept-ID sein: die Zielauswahl der App
 * arbeitet mit Rezept-IDs (ProduktAuswahl listet Rezepte), die BFS mit
 * Item-IDs. REZEPT_ZU_ITEM_ID übersetzt, wo nötig.
 *
 * Rückfälle, damit nie durch 0 geteilt wird:
 *   netto ≤ 0 (reiner Katalysator, z. B. heißes Fluorketon im Quantenprozessor)
 *     → Rohmenge. Der Wert ist dann zu optimistisch, aber endlich; als Vorgabe
 *       kommen diese Rezepte nicht vor (src/data/curated/rezeptVorgaben.js).
 *   Produkt gehört nicht zu diesem Rezept → `ergibt` wie bisher.
 */
export function ergibtFuer(rezept, produktId) {
  if (!rezept) return 1;
  const itemId  = REZEPT_ZU_ITEM_ID[produktId] ?? produktId;
  const treffer = rezept.ausgaenge?.find(a => a.id === itemId);
  if (treffer?.mengeNetto > 0) return treffer.mengeNetto;
  if (treffer?.menge > 0)      return treffer.menge;
  return rezept.ergibt || 1;
}

export const REZEPTE = buildRezepte();
export const REZEPTE_MAP = Object.fromEntries(REZEPTE.map(r => [r.id, r]));

// recipe ID → main result item ID
export const REZEPT_ZU_ITEM_ID = (() => {
  const map = {};
  for (const r of Object.values(gamedata.recipes)) {
    if (r.results?.[0]?.item) map[r.id] = r.results[0].item;
  }
  return map;
})();

// item ID → [recipe IDs in REZEPTE that produce it]
export const ITEM_TO_REZEPTE_IDS = (() => {
  const map = {};
  for (const r of Object.values(gamedata.recipes)) {
    if (!REZEPTE_MAP[r.id]) continue;
    for (const result of r.results ?? []) {
      if (!map[result.item]) map[result.item] = [];
      if (!map[result.item].includes(r.id)) map[result.item].push(r.id);
    }
  }
  return map;
})();

// ── Build ITEM_ICONS from gamedata.json ───────────────────────────────────────
function buildItemIcons() {
  const icons = {};
  // Item id → icon (covers both items and fluids)
  for (const item of Object.values(gamedata.items)) {
    if (item.icon) icons[item.id] = item.icon;
  }
  // Recipe id → icon (for recipes where id ≠ main result id, e.g. oil-processing)
  for (const recipe of Object.values(gamedata.recipes)) {
    if (!icons[recipe.id] && recipe.results[0]) {
      const resultIcon = gamedata.items[recipe.results[0].item]?.icon;
      if (resultIcon) icons[recipe.id] = resultIcon;
    }
  }
  return icons;
}

export const ITEM_ICONS = buildItemIcons();

// ── MACHINE_ICONS: abstract machine type → icon path ────────────────────────
// Maps the same abstract type strings as MASCHINEN values to machine icons.
export const ABSTRACT_TO_MACHINE_ID = {
  [MASCHINEN.BERGBAU]:      'electric-mining-drill',
  [MASCHINEN.SCHMELZOFEN]:  'electric-furnace',
  [MASCHINEN.ASSEMBLER]:    'assembling-machine-2',
  [MASCHINEN.CHEMIEANLAGE]: 'chemical-plant',
  [MASCHINEN.OELRAFFINERIE]:'oil-refinery',
  [MASCHINEN.ZENTRIFUGE]:   'centrifuge',
  [MASCHINEN.HOCHOFEN]:     'foundry',
  [MASCHINEN.EM_ANLAGE]:    'electromagnetic-plant',
  [MASCHINEN.BIOKAMMER]:    'biochamber',
  [MASCHINEN.BEISSERNEST]:  'captive-biter-spawner',
  [MASCHINEN.KRYOGENANLAGE]:'cryogenic-plant',
  [MASCHINEN.CRUSHER]:      'crusher',
  // recycler and space-platform-hub not in gamedata machines, use hardcoded paths
  [MASCHINEN.RECYCLER]:     null,
  [MASCHINEN.RAUMPLATTFORM]:null,
};

export const MACHINE_ICONS = (() => {
  const icons = {};
  for (const [abstractType, machineId] of Object.entries(ABSTRACT_TO_MACHINE_ID)) {
    if (machineId && gamedata.machines[machineId]?.icon) {
      icons[abstractType] = gamedata.machines[machineId].icon;
    }
  }
  // Hardcode missing machines
  icons[MASCHINEN.RECYCLER]     = '/images/icons/machines/recycler.png';
  icons[MASCHINEN.RAUMPLATTFORM]= '/images/icons/machines/space-platform-hub.png';
  return icons;
})();

// ── TECH_ICONS: tech ID → local icon path ────────────────────────────────────
// research.js uses level-suffixed IDs (mining-productivity-1..4); gamedata uses
// the base ID for infinite techs. We build the map for both forms.
export const TECH_ICONS = (() => {
  const icons = {};
  for (const tech of Object.values(gamedata.technologies)) {
    if (tech.icon) icons[tech.id] = tech.icon;
  }
  // Alias level-suffixed variants of infinite techs to the base tech icon
  for (let i = 1; i <= 10; i++) {
    if (!icons[`mining-productivity-${i}`] && icons['mining-productivity']) {
      icons[`mining-productivity-${i}`] = icons['mining-productivity'];
    }
  }
  return icons;
})();

// ── Build DURCH_TECH_GESPERRTE_REZEPTE from gamedata.json ────────────────────
function buildGesperrteRezepte() {
  const locked = new Set();
  for (const tech of Object.values(gamedata.technologies)) {
    for (const recipeId of tech.unlocks_recipes ?? []) {
      locked.add(recipeId);
    }
  }
  return locked;
}

export const DURCH_TECH_GESPERRTE_REZEPTE = buildGesperrteRezepte();

// ── Item- und Fluid-Namen aus gamedata.json ───────────────────────────────────
export function getItemName(id, lang = 'de') {
  const item = gamedata.items[id];
  if (item?.name?.[lang]) return item.name[lang];
  if (item?.name?.en)     return item.name.en;
  // Fallback: über Rezept-Hauptergebnis
  const recipe = gamedata.recipes?.[id];
  if (recipe?.name?.[lang]) return recipe.name[lang];
  if (recipe?.name?.en)     return recipe.name.en;
  return id;
}

export function istFluid(id) {
  return gamedata.items[id]?.subgroup === 'fluid';
}

// Maps abstract machine type → sorted list of concrete machines (asc by speed)
export const MASCHINEN_PER_TYPE = (() => {
  const result = {};
  for (const [machineId, machine] of Object.entries(gamedata.machines)) {
    for (const category of machine.crafting_categories ?? []) {
      const abstractType = RECIPE_CAT_TO_MACHINE[category];
      if (!abstractType) continue;
      if (!result[abstractType]) result[abstractType] = [];
      if (!result[abstractType].some(m => m.id === machineId)) {
        result[abstractType].push({
          id:     machineId,
          nameDe: machine.name.de,
          nameEn: machine.name.en,
          speed:  machine.crafting_speed,
        });
      }
    }
  }
  for (const list of Object.values(result)) list.sort((a, b) => a.speed - b.speed);
  return result;
})();

// Maschinen-ID → Anzeigeeintrag in derselben Form wie MASCHINEN_PER_TYPE.
// Für Selects, deren Auswahl ausserhalb der Typ-Liste liegen kann.
export const MASCHINEN_ANZEIGE = Object.fromEntries(
  Object.entries(gamedata.machines).map(([id, m]) => [id, {
    id, nameDe: m.name.de, nameEn: m.name.en, speed: m.crafting_speed,
  }]),
);
