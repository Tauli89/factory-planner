# Migrationsplan — Datenquelle strikt auf data-raw-dump.json + Locale-Dateien

## Status

**Umgesetzt in Sessions 2+3, 2026-08-05, Commits `54a4330..8d3148a`.**

Der Plan ist damit abgearbeitet; dieses Dokument bleibt als Begründung
erhalten, *warum* die Architektur so aussieht (generierte Daten in
`src/data/generated/`, kuratierte Ausnahmen in `src/data/curated/`,
Anti-Hardcode-Assert in `tools/verify-samples.mjs`). Die verbindlichen
Regeln stehen in `CLAUDE.md`, der aktuelle Arbeitsablauf in
`tools/README.md`.

**Bekannte offene Punkte:**
- 10 Icons außerhalb des 120×64-Rasters (`copper-wire`, `green-wire`,
  `red-wire` je 84×56; `item-unknown`, `fluid-unknown`,
  `asteroid-chunk-unknown`, `one-way-valve`, `overflow-valve`,
  `top-up-valve` je 64×64; `empty-module-slot` 112×64). `Icon.jsx` rechnet
  fest mit 120/64 und zeigt sie verzerrt — kosmetisch, Backlog.
- Prod-Modul-Pollution als App-Feature offen (`productivity-module`
  +0.05/0.07/0.10; steht in den generierten Daten, wird von der Berechnung
  nicht konsumiert).

---

## Historischer Plan (Stand Session 1)

**Session 1:** Bestandsaufnahme. Kein Code-Change an `src/`.
**Session 2 (nach Robins Freigabe):** Umsetzung nach dem Commit-Plan unten.

**Datenstand für die Analyse:**
- Dump: Factorio **2.1.12** (build 87038, win64, steam), mods
  base + elevated-rails + quality + recycler + space-age.
- Kopiert nach `tools/factorio-data/data-raw-dump.json` und
  `tools/factorio-data/locale/{de,en}/{base,space-age,quality}.cfg`.
- `mod-list.json` vor dem Dump gesichert und unverändert wiederverwendet.

---

## Abschnitt A — Wo Spieldaten im Repo definiert sind

Klassifikation der Herkunft:
- **DUMP** — bereits aus Dump/Locale synchronisiert bzw. trivial zu synchronisieren.
- **LUA-PARSER** — indirekt aus `scripts/extract-game-data.js` in
  `src/data/gamedata.json`. Alter Weg (regex-basiertes Lesen der
  Lua-Prototypen), soll auf Dump-Pipeline abgelöst werden.
- **HARDCODIERT** — Konstante in `.js`, nicht aus Spiel gepflegt.
  Muss migriert werden.
- **MAPPING** — Zuordnung App-Konzept ↔ Factorio-ID. Kein Spielwert,
  aber gegen Dump validierbar (Existenz-Check).
- **APP-KONZEPT** — nicht 1:1 im Spiel, bleibt kuratiert (Abschnitt B).

### Rezepte
| Datei | Symbol | Herkunft | Dump-Abdeckung |
|---|---|---|---|
| `src/data/gamedata.json` (`recipes.*`) | id, name.de, name.en, category, energy_required, ingredients, results, enabled_by, made_in | LUA-PARSER (`scripts/extract-game-data.js`) | **Ja** — `dump.recipe.*` liefert alle Felder direkt und sauber. |
| `src/data/gamedata-adapter.js` — `RECIPE_CAT_TO_MACHINE` | recipe-category → abstract machine | HARDCODIERT (MAPPING) | Existenz der categories aus Dump validierbar; Zuordnung selbst App-Konzept (siehe B). |
| `src/data/gamedata-adapter.js` — `SUBGROUP_TO_KAT`, `KATEGORIEN`, `KATEGORIEN_EN_LABEL` | subgroup → App-Kategorie, DE/EN-Labels | HARDCODIERT (MAPPING + APP-TEXT) | Existenz der subgroups aus Dump validierbar; Kategorie-Namen sind App-UI-Texte (Abschnitt B). |
| `src/data/planets.js` — `REZEPT_PLANETEN_OVERRIDE`, `CATEGORY_ZU_PLANETEN` | Rezept-ID → Planeten-Set | HARDCODIERT (APP-KONZEPT) | Nein (siehe B). |
| `src/fabrikplaner/blueprintExport.js` — `FACTORIO_ENTITY_NAME` | abstract machine → Factorio entity | HARDCODIERT (MAPPING) | Existenz-Check per Dump. Fabrikplaner ist deaktiviert (FEATURES.fabrikplaner=false), Datei nicht kritisch. |

### Maschinen (Basiswerte)
| Datei | Symbol | Herkunft | Dump-Abdeckung |
|---|---|---|---|
| `src/data/gamedata.json` (`machines.*`) | id, name.{de,en}, icon, type, crafting_speed, energy_usage_kw, drain_kw, module_slots, size, crafting_categories, allowed_effects | LUA-PARSER | **Ja** — `dump.{assembling-machine,furnace,mining-drill,rocket-silo}.*` liefert alles. Ausnahme: `space-platform-hub` ist im Dump kein Crafting-Prototyp (siehe B). Der aktuelle Lua-Parser lässt zudem `recycler` (Typ furnace) ohne Name durchflutschen. |
| `src/data/machines.js` — `MASCHINEN_STROMVERBRAUCH` | abstract machine → kW | DUMP (Session 2026-08-04 gefixt, Wert kommt aus energy_usage). Werte identisch zu Dump. | Ja, aus Dump ableitbar. |
| `src/data/machines.js` — `MASCHINEN_VERSCHMUTZUNG` | abstract machine → pollution/min | DUMP (Session 2026-08-04 gefixt, aus energy_source.emissions_per_minute.pollution). | Ja. |
| `src/data/machines.js` — `MACHINE_ID_VERSCHMUTZUNG` | Factorio-ID → pollution/min | DUMP (Session 2026-08-04 gefixt). | Ja. |
| `src/data/machines.js` — `MASCHINEN_DETAIL_NAME` | abstract machine → {de, en} | DUMP (Session 2026-08-04 aus base.cfg/space-age.cfg). Aktuell konsistent (0 Diffs im letzten Extract-Lauf). | Ja. |
| `src/data/machines.js` — `ENERGIEQUELLEN` (solarPanel, dampfmaschine) | Empfehlungs-Kapazitäten kW | HARDCODIERT | Werte lassen sich aus Dump ableiten (solar-panel `production=60kW` Tagesdurchschnitt, steam-engine `900kW`), aber sind aggregierte Werte (Nauvis-Zyklus). Muss geprüft/dokumentiert werden. |
| `src/utils/berechnung.js` — `MASCHINENGESCHWINDIGKEIT` | abstract machine → speed | DUMP (Session 2026-08-04 gefixt). Werte identisch zu Dump. `BERGBAU=0.5` aktuell tote Daten (App modelliert Erze als Rohstoffe). | Ja. |
| `src/utils/berechnung.js` — `MASCHINEN_LABEL`, `MASCHINEN_LABEL_EN` | abstract machine → Anzeigename | DUMP (Session 2026-08-04 gefixt aus Locale). | Ja. |
| `src/App.jsx` — `MASCHINEN_TYP_LABEL` | abstract machine → kurzer UI-Chip-Text | APP-TEXT (Kurzform, z. B. "Chemie" statt "Chemiefabrik") | Nein (siehe B — App-UI-Kürzung, keine Spieldaten). |
| `src/fabrikplaner/MaschinenNode.jsx` — `MASCHINEN_STYLES` | abstract machine → {color, icon, label} | HARDCODIERT (visuelles Design) | Nein — Fabrikplaner deaktiviert, außerdem UI-Design. |

### Module
| Datei | Symbol | Herkunft | Dump-Abdeckung |
|---|---|---|---|
| `src/data/modules.js` — `MODULE_TYPEN` | id, name, nameEn, speedBonus, produktivitaet, qualityBonus, energyBonus | DUMP (Session 2026-08-04 gefixt aus `dump.module.*.effect`). | **Fast** — `pollutionBonus` (Prod-Module +5/7/10 %) fehlt noch als Feld und Konsumer (bewusst offen, s. tools/README). |
| `src/data/modules.js` — `MODUL_SLOTS` | abstract machine → Anzahl Slots | HARDCODIERT | Ja — aus `dump.<machine>.module_slots` direkt ableitbar. Migrieren. |
| `src/data/modules.js` — `MODUL_ICON_PATH` | id → Icon-URL | HARDCODIERT (Pfade auf gebündelte Icons) | Bedingt (siehe B — Icon-Assets werden von `scripts/extract-game-data.js` kopiert, Pfad-Konvention ist App-Sache). |
| `src/data/modules.js` — `MODUL_RECIPE_ID` | App-ID → Factorio-Rezept-ID | HARDCODIERT (MAPPING) | Nein — App-Namenskonvention (Recipe-IDs existieren im Dump und sind über Existenz-Check validierbar). |

### Quality
| Datei | Symbol | Herkunft | Dump-Abdeckung |
|---|---|---|---|
| `src/data/quality.js` — `QUALITAETEN` (id, name, nameEn, farbe, badge, maschinenMulti, qualityModulMulti, icon, tierIndex) | Quality-Tiers | HARDCODIERT — `maschinenMulti`/`qualityModulMulti` sind Wiki-Werte (Multipliers 1.0/1.3/1.6/1.9/2.5). | **Teilweise** — Dump hat `dump.quality.*.level` und `next_probability`. Multiplier-Werte stehen aber nicht direkt im Prototyp-Dump; sie kommen aus Recipe-Modifier-Berechnungen (Legendary-Maschine hat `crafting_speed = base * 2.5`). Muss gegen tatsächliche Recipe-Instanzen validiert werden. |
| `src/data/quality.js` — `qualityWahrscheinlichkeit`, `qualityZutatFaktor` | Formeln | ALGORITHMUS (Session 2026-08-04 auf 2.1-Kettenregel `next_probability=1` umgestellt). | Formel-Verhalten unabhängig von Dump; nur bestätigt durch `next_probability`-Feld im Dump. |
| Farbige Badge/Farbe/Icon | UI | APP-DESIGN | Nein (siehe B). |

### Fließbänder
| Datei | Symbol | Herkunft | Dump-Abdeckung |
|---|---|---|---|
| `src/data/belts.js` — `FOERDERBAENDER` | id (gelb/rot/blau/turbo), name.de, name.en, durchsatz | HARDCODIERT — `durchsatz` (15/30/45/60 Items/s pro Lane) aus Session 2026-08-04 validiert (Dump-`speed * 60 * 8`). Namen sind App-Text. | **Ja** für `durchsatz` — aus `dump.transport-belt.*.speed` ableitbar. Namen aus Locale (`entity-name.*`). |
| `src/data/belts.js` — `BELT_FARBE` | UI-Farbklasse pro Belt | APP-DESIGN | Nein (siehe B). |

### Technologien
| Datei | Symbol | Herkunft | Dump-Abdeckung |
|---|---|---|---|
| `src/data/gamedata.json` (`technologies.*`) | id, name.{de,en}, icon, max_level, is_infinite, prerequisites, unlocks_recipes, cost {count, count_formula, ingredients, time}, effects | LUA-PARSER + Session-Fixes aus Dump | **Ja** — `dump.technology.*` liefert alles inkl. `unit.count_formula`. Aktuelle App-Version modelliert `mining-productivity-N` als diskrete Levels; das ist eine App-Konvention über den Dump-`count_formula` (siehe B). |
| `src/data/research.js` — `PACK_ID_TO_KEY`, `PACK_META`, `KNOWN_GROUP_LABELS` | Wissenschaftspaket-Metadaten (Farben, Kurzlabels) | HARDCODIERT (APP-DESIGN) | Nein (Farben, Sortierreihenfolge, deutsche Kurzlabels für infinite-tech-Gruppen — App-Konzept, s. B). |
| `src/data/research.js` — `KATEGORIEN`, `TECH_KATEGORIEN`, `PRESETS` | App-Techkategorien (Icon, Farbe, Label DE/EN) + Presets (Vanilla-Startphasen) | HARDCODIERT (APP-KONZEPT) | Nein (s. B). |
| `src/data/research.js` — `LEVEL_GRUPPEN`, `TECH_LAYOUT`, `zaehleTechStats` | Ableitungen aus TECH | GENERIERT aus gamedata.json | — |

### Namen (DE + EN) — Aktueller Zustand
| Kategorie | Total | Match Locale | DE-Abweichungen | EN-Abweichungen | Ohne Locale (App-Fallback: ID roh) |
|---|---|---|---|---|---|
| Items + Fluids | 329 | 204 | **105** | **105** | 20 |
| Rezepte       | 318 | 299 | **3**   | **3**   | 16 |
| Technologien  | 271 | 163 | **1**   | **0**   | 107 (Level-Instanzen ohne eigenen Locale-Eintrag — erwartet) |

**Details Items + Fluids (105 Diffs — identisch DE und EN, alle folgen demselben Muster):**
Die App zeigt für 105 Items die rohe ID (z. B. `wooden-chest` statt `Holzkiste` / `Wooden chest`).
Ursache: `scripts/extract-game-data.js` liest `[item-name]` aus base.cfg, aber nicht `[entity-name]`
(wo z. B. Maschinen, Belts, Poles registriert sind) und nicht `[equipment-name]` (wo alle
`*-equipment` liegen, 20 Stück in der "no-locale"-Liste). Die 105 DE + 105 EN sind exakt
dieselben IDs, keine Übersetzungslücke der Community. Auszug (vollständige Liste beim
Session-2-Lauf):
`wooden-chest, stone-furnace, burner-mining-drill, electric-mining-drill, burner-inserter,
inserter, fast-inserter, long-handed-inserter, offshore-pump, pipe, boiler, steam-engine,
small-electric-pole, radar, small-lamp, …` + 90 weitere.

**Details Rezepte (3 Diffs — Session-2-Overhang):**
Die drei in Session 2 umbenannten Rezepte tragen App-seitig noch die alten Namen des
Vorgänger-Rezepts (aus `molten-iron` → `iron-ore-melting` etc. wurde die ID getauscht,
aber `name.de/name.en` blieb). Automatisch heilbar sobald `gamedata.json` aus Dump neu
gebaut wird.
- `iron-ore-melting`     app="Geschmolzenes Eisen" → loc="Schmelzen von Eisenerz" (en: "Molten iron" → "Iron ore melting")
- `copper-ore-melting`   app="Geschmolzenes Kupfer" → loc="Schmelzen von Kupfererz" (en: "Molten copper" → "Copper ore melting")
- `tree-seed`            app="Holzverarbeitung" → loc="Baumsamen" (en: "Wood processing" → "Tree seed")

**Details Technologien (1 DE-Diff):**
- `bioflux-processing` app="Bioflux-Verarbeitung" → loc="Verarbeitung von Bioflux".
Die 107 "no-locale" Techs sind fast durchgehend numerierte Level-Instanzen wie
`mining-productivity-4`, `physical-projectile-damage-5` — Factorio speichert nur die
Basis-ID im Locale; die App generiert die Level-Suffixe selbst.

---

## Abschnitt B — Was NICHT aus dem Dump generierbar ist (bleibt kuratiert)

Diese Einträge dürfen laut Datenprinzip NICHT aus dem Dump kommen, weil sie
App-eigene Konzepte oder Design sind. Sie bleiben in `src/data/` bzw. `src/`
gepflegt.

| Symbol / Bereich | Warum kuratiert |
|---|---|
| `MASCHINEN` (abstract types wie `assembler`, `hochofen`, `em-anlage`) in `gamedata-adapter.js` | App-Abstraktion. Kein Factorio-Konzept — bündelt mehrere konkrete Maschinen-IDs (Assembler-1/2/3, Furnace-1/2/3, Foundry) unter einer Kategorie für Vergleich und Auswahl. Existenz einer zugehörigen Factorio-ID prüfbar. |
| `RECIPE_CAT_TO_MACHINE`, `ABSTRACT_TO_MACHINE_ID`, `MASCHINEN_PER_TYPE` | App-Zuordnung Kategorie → abstrakter Typ. Kein Spieldatum. |
| `KATEGORIEN`, `KATEGORIEN_EN_LABEL`, `SUBGROUP_TO_KAT` (`gamedata-adapter.js`) | App-Anzeige-Kategorien für die Produkt-Auswahl (Rohstoffe / Zwischenprodukte / Militär / …). Factorio's `item-group` wäre nutzbar, aber die App gruppiert bewusst gröber. |
| `MASCHINEN_TYP_LABEL` (`App.jsx`) | Kurzform-Chips ("Chemie" statt "Chemiefabrik"). App-UI-Verkürzung, nicht das Spielname. |
| `MASCHINEN_STYLES` (`fabrikplaner/MaschinenNode.jsx`) | Farbe, Emoji-Icon, englisches Kurzlabel für React-Flow-Nodes. Rein visuell. |
| `FACTORIO_ENTITY_NAME` (`fabrikplaner/blueprintExport.js`) | Mapping App-Typ → Factorio-Entity-Name für Blueprint-String. Nur Existenz aus Dump validierbar, Auswahl (welcher konkrete Assembler) bleibt App-Entscheidung. Fabrikplaner ist derzeit deaktiviert. |
| `QUALITAETEN.farbe`, `badge`, `icon` in `quality.js` | Tailwind-Klassen + Zeichen (◈/★). Kein Spielwert. |
| `BELT_FARBE` (`belts.js`) | Tailwind-Klassen pro Belt. |
| `PLANETEN`, `PLANETEN_MAP`, `DEFAULT_PLANETEN`, `CATEGORY_ZU_PLANETEN`, `REZEPT_PLANETEN_OVERRIDE` (`planets.js`) | Planeten-Namen selbst sind kurz genug App-seitig zu pflegen (6 Einträge). `CATEGORY_ZU_PLANETEN` und Rezept-Overrides sind Wissen "welches Rezept ist auf welchem Planeten baubar", das im Dump nicht als solches steht — Factorio nutzt `surface_conditions` je Rezept, das müsste erst umgerechnet werden. Migration möglich, aber App-Konzept-Overlay bleibt. |
| `MODUL_ICON_PATH` (`modules.js`) | Zeigt auf gebündelte PNGs in `public/images/icons/modules/`. Die PNGs werden von `scripts/extract-game-data.js` mit-extrahiert — der Pfad ist eine App-Konvention. Icon-Mapping bleibt kuratiert; die Pfade müssen weiter mit dem Icon-Extraktions-Schritt synchron gehen. |
| `MODUL_RECIPE_ID` (`modules.js`) | Mapping App-interne Modul-ID (`geschwindigkeit-1`) → Factorio-Rezept-ID (`speed-module`). App-Namenskonvention. |
| `PACK_ID_TO_KEY`, `PACK_META`, `PACK_REIHENFOLGE` (`research.js`, `ForschungsGrid.jsx`) | Kurze DE/EN-Labels für Wissenschaftspakete, Sortier-Reihenfolge, Anzeige-Farben. App-UI. |
| `KNOWN_GROUP_LABELS` (`research.js`) | Deutsche Kurzlabels für Infinite-Tech-Gruppen (z. B. "Bergbau-Produktivität" statt der Locale "Verbesserte Bergbau-Produktivität"). App-Ergonomie — Locale-Namen sind länger. |
| `KATEGORIEN`, `TECH_KATEGORIEN`, `PRESETS` (`research.js`) | App-Baum-Kategorisierung + Reset-Presets (Bronze/Silber/Gold). Nicht im Spiel. |
| `IMMER_ERFORSCHT` (`ForschungContext.jsx`) | Liste der Techs, die als Startbedingung als erforscht gelten (automation-science-pack, steam-power, military). Keine Spielangabe — App-UX-Entscheidung. |
| App-UI-Texte in allen `TX = { de: {...}, en: {...} }` (App.jsx, ErgebnisTabelle, …) | Eigene Übersetzungen für Buttons, Header, Fehlermeldungen. |
| `Icon.jsx` | Unantastbar laut Regeln. |
| `berechnung.js` BFS-Struktur | Unantastbar laut Regeln. |

### Bewusst offene Anti-Fälle (aus tools/README.md dokumentiert)
- **347 Dump-only Rezepte** (`*-recycling`, `*-barrel`, `parameter-N`, `recipe-unknown`) — bewusst nicht integriert (Rezept-Auswahl-UI würde unbrauchbar).
- **`space-platform-hub`** — im Dump kein Crafting-Prototyp, App modelliert ihn eigenständig.
- **`mining-productivity-4+`** — im Dump nur `count_formula`, App modelliert als diskrete Level.
- **`recycling`-Tech** — im Dump `research_trigger`, ohne `unit`. App-Fallback bleibt.
- **Modul-`pollution`-Bonus** — im Dump vorhanden (+5/7/10 %), App-Berechnung konsumiert es (noch) nicht.
- **Bergbau-Grundgeschwindigkeit 0.5** — korrekt aus Dump, aber ungenutzt (Erze als Rohstoffe ohne Bergbau-Rezepte).
- **Vulcanus-Lava-Alternativrezepte** — brauchen erst Auswahl-Logik in BFS.

---

## Abschnitt C — Migrations-Reihenfolge für Session 2 (Commit-Plan)

Prinzip: **Erst Pipeline, dann Konsumer.** Jeder Schritt = ein Commit, in der
Reihenfolge unten. Nach jedem Commit `npm run build` und `node tools/verify-samples.mjs`
(Exit 0) prüfen; erst am Ende Push.

### Schritt 0 — Pipeline umbauen: `tools/extract-data.mjs` schreibt jetzt `src/data/generated/*.json`
- **Was**: Neue Datei-Struktur `src/data/generated/{recipes,machines,modules,quality,belts,technologies,items,locale}.json`, gefüllt direkt aus `data-raw-dump.json` + Locale (jetzt inkl. `equipment-name`, `entity-name`, `fluid-name`). Skript `tools/apply-2.1-*-fixes.mjs` obsolet, entfällt. `scripts/extract-game-data.js` bleibt bis Schritt 2 als Icon-Extractor.
- **npm-Script**: `"data:sync": "node tools/extract-data.mjs --write"` (der bisherige Diff-Modus bleibt Default ohne `--write`).
- **Risiko**: Groß, weil das Datenformat sich ändert. Isoliert durch: neue Dateien parallel zu `gamedata.json`, alter Adapter bleibt eine Iteration bestehen.
- **verify-samples**: Neuer Assert (a) alle 329 Items haben `name.de` + `name.en`, keine rohen IDs; (b) alle 318 Rezepte haben Locale-Name; (c) Rezept-Ingredient- und Result-Summen stimmen exemplarisch für 3 Rezepte (electronic-circuit, iron-plate, molten-iron-from-lava).

### Schritt 1 — Adapter (`src/data/gamedata-adapter.js`) auf generierte Dateien umschalten
- **Was**: Adapter liest statt `gamedata.json` die neuen `generated/{recipes,machines,items}.json`. Item-, Rezept- und Tech-Namen kommen direkt aus generiertem Locale-Katalog, nicht mehr aus `gamedata.json.<...>.name`.
- **Risiko**: Alle Komponenten, die `REZEPTE_MAP` / `getItemName` nutzen. Punkt-für-Punkt gegen Session-1-Diff prüfen: die **105 Item-Diffs** und die **3 Rezept-Diffs** müssen verschwinden.
- **verify-samples**: Neuer Assert: der Diff (`extract-data.mjs` Diff-Mode) gegen App-Zustand liefert **0** Item-Namen-Abweichungen und **0** Rezept-Namen-Abweichungen.

### Schritt 2 — `scripts/extract-game-data.js` durch reinen Icon-Extractor ersetzen
- **Was**: Das alte Lua-Parser-Skript hat nur noch **einen** Job: die PNG-Icon-Dateien aus dem Factorio-Installationsordner nach `public/images/icons/{items,machines,modules,fluids,technologies}/` kopieren. Alle Daten-Extraktion entfällt. `gamedata.json` wird gelöscht (Referenzen sind in Schritt 1 auf `generated/` umgestellt).
- **Risiko**: mittel. `MACHINE_ICONS`, `TECH_ICONS`, `ITEM_ICONS` (Adapter-Zeilen 199-264) müssen aus dem neuen generierten Icon-Manifest gespeist werden.
- **verify-samples**: Assert (a) `public/images/icons/**` ist nach dem Icon-Sync nicht leer; (b) Stichprobe: 10 hartkodierte Icon-Referenzen (foundry, biochamber, quality-module-3, …) existieren als Dateien.

### Schritt 3 — Hardcodierte Konstanten in `src/data/*.js` und `src/utils/berechnung.js` durch Pipeline speisen
- **Betrifft (in dieser Reihenfolge)**:
  1. `machines.js`: `MASCHINEN_STROMVERBRAUCH`, `MASCHINEN_VERSCHMUTZUNG`, `MACHINE_ID_VERSCHMUTZUNG`, `MASCHINEN_DETAIL_NAME` → aus `generated/machines.json` ableiten (per Abstract-Type-Lookup).
  2. `modules.js`: `MODULE_TYPEN` (Effekte) → aus `generated/modules.json`. `MODUL_SLOTS` → aus `generated/machines.json`. Icons/Namen bleiben lokal, kommen aber aus generierten Locale-Namen.
  3. `belts.js`: `FOERDERBAENDER.durchsatz` und `.name` → aus `generated/belts.json`.
  4. `berechnung.js`: `MASCHINENGESCHWINDIGKEIT`, `MASCHINEN_LABEL`, `MASCHINEN_LABEL_EN`, `BEACON_MODUL_EFFEKTE` → aus generierten Files.
- **Risiko**: mittel. Alle bestehenden Werte müssen exakt identisch bleiben (Session-2026-08-04-Fixes waren schon korrekt); Wechsel ist rein struktureller Natur.
- **verify-samples**: bestehende Quality-Invariante + neue Assert: `MASCHINEN_STROMVERBRAUCH[foundry] === generated.machines.foundry.energy_usage_kw`, gleiche Prüfung für 5 weitere Maschinen. Wenn dies bricht, ist die Pipeline falsch.

### Schritt 4 — Quality-Multiplier aus Dump validieren (nicht ersetzen)
- **Was**: Die Werte 1.0/1.3/1.6/1.9/2.5 in `quality.js` bleiben Konstante, weil sie aus dem Prototyp `quality.<tier>.next_probability` nicht direkt ableitbar sind. Aber der Wert lässt sich per Recipe-Modifier ableiten (`legendary-foundry.crafting_speed / normal-foundry.crafting_speed`). Wir bauen einen **Cross-Check-Assert** in verify-samples der genau das prüft. Bei Divergenz mit einem 2.1.x-Patch → Meldung.
- **Risiko**: klein. Nur ein Assert, kein Wert-Change.
- **verify-samples**: Neuer Assert `qualityMulti(legendary) ≈ recipe_execution_time(normal)/recipe_execution_time(legendary)` für 3 Sample-Rezepte.

### Schritt 5 — Alle Item-/Rezept-Namen (DE+EN) endgültig auf Locale zwingen
- **Was**: Nach Schritt 1 sind die Namen konsistent — dieser Schritt ist die formale Verankerung: `getItemName()` liefert **ausschließlich** aus generiertem Locale-Katalog; wenn ein Item keinen Locale-Eintrag hat (aktuell 20 `*-equipment`), fällt die Extract-Pipeline auf `equipment-name.<id>` zurück, und wenn auch das fehlt, wird ein Warning geloggt (nicht ID rendern).
- **Bekannte 108 zu erwartende Änderungen nach Umstellung** (aus Session-1-Analyse):
  - 105 Items: rohe IDs → korrekter DE/EN-Name aus Locale (`wooden-chest` → `Holzkiste` / `Wooden chest`, `stone-furnace` → `Schmelzofen` / `Stone furnace`, alle Inserter, Poles, Belts, Boiler, Steam-Engine, Lampen etc.).
  - 3 Rezepte: alter Session-2-Overhang wird geheilt (`iron-ore-melting` → `Schmelzen von Eisenerz` / `Iron ore melting`, analog für `copper-ore-melting` und `tree-seed`).
  - 1 Tech: `bioflux-processing` → `Verarbeitung von Bioflux`.
- **Risiko**: nur Anzeige. Berechnungen unberührt.
- **verify-samples**: Neuer Assert `getItemName('wooden-chest', 'de') === 'Holzkiste'` (Sample-basierte Prüfung von 10 IDs quer über die Kategorien).

### Schritt 6 — CLAUDE.md-Regel aktiv durchsetzen
- **Was**: `tools/verify-samples.mjs` bekommt einen finalen Grep-Assert: **keine Datei unter `src/data/*.js` und `src/utils/berechnung.js` enthält numerische Literale, die nach Spielwerten aussehen** (crafting_speed-Werte, kW-Angaben, pollution-Werte, quality-Werte). Weißes Rauschen (Layout-Konstanten, Grid-Größen etc.) über eine Allowlist ausgeschlossen. Ziel: Regression, die einen Wert wieder hartkodiert, schlägt sofort auf.
- **Risiko**: klein — pure Test-Ergänzung.
- **verify-samples**: Meta-Assert (der Assert selbst).

### Nicht Teil dieser Migration (bleibt für später)
- Modul-Pollution-Bonus in Berechnung integrieren (Datenfeld existiert dann; Konsumer-Änderung ist Feature-Arbeit).
- Miner-Berechnung für Erze (synthetische Bergbau-Rezepte in gamedata einführen).
- Vulcanus-Lava-Alternativrezepte in BFS-Auswahl-Logik.
- Fabrikplaner-Rewrite (separater Zweig `fabrikplaner-legacy` als Vollsicherung).

---

## Zusammenfassung / offene Fragen für Robin vor Session 2

1. **`ENERGIEQUELLEN` (solarPanel 60 kW, dampfmaschine 900 kW)** — soll dieser aggregierte Wert aus dem Dump abgeleitet werden (dann brauchen wir eine Konvention für Solar-Zyklus-Mittel), oder bleibt er kuratiert in `machines.js`?
2. **`PLANETEN`-Namen** — DE-Namen sind aktuell `Nauvis/Vulcanus/Fulgora/Gleba/Aquilo/Raumstation`. Der Dump-Locale-Eintrag für `space-platform` ist `Raumplattform`. Angleichen oder App-Kurzform behalten?
3. **`KNOWN_GROUP_LABELS`** (App-Kurzlabels für infinite-tech-Gruppen) — behalten als bewusste Kürzung oder auf Locale-Volltext migrieren (dann wird das UI breiter)?
4. **`gamedata.json`-Löschung in Schritt 2** — willst du eine Transition-Iteration ("legacy-copy" behalten), oder direkt weg?
