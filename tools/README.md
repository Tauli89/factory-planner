# tools/ — Datenabgleich mit Factorio

Dieser Ordner enthält die Daten-Pipeline: `extract-data.mjs` erzeugt
`src/data/generated/*.json` (plus den Kompat-Shim `src/data/gamedata.json`)
aus dem Factorio-Dump und den Locale-Dateien, `verify-samples.mjs` prüft das
Ergebnis mit harten Asserts.

`scripts/extract-game-data.js` ist daneben auf einen reinen **Icon-Extractor**
reduziert (kopiert die PNGs nach `public/images/icons/`) und liefert keine
Spielwerte mehr.

## Bestätigter Datenstand

**Factorio 2.1.12 (Experimental)** mit Mods `base + elevated-rails + quality +
recycler + space-age`. Die App bildet den **Space-Age-Datenstand** ab —
Vanilla-2.1 ohne DLC wird nicht unterstützt.

## Ablauf bei jedem 2.1.x-Patch

1. **Dump erzeugen** — Factorio darf dabei nicht laufen:
   ```
   "C:\Program Files (x86)\Steam\steamapps\common\Factorio\bin\x64\factorio.exe" --dump-data
   ```
   Ergebnis: `%APPDATA%\Factorio\script-output\data-raw-dump.json`.

2. **In den Arbeitsordner kopieren** (Dump + Locales — beides ist `.gitignore`d):
   ```
   copy "%APPDATA%\Factorio\script-output\data-raw-dump.json" tools\factorio-data\
   copy "<Factorio>\data\base\locale\de\base.cfg"           tools\factorio-data\locale\de\
   copy "<Factorio>\data\base\locale\en\base.cfg"           tools\factorio-data\locale\en\
   copy "<Factorio>\data\space-age\locale\de\space-age.cfg" tools\factorio-data\locale\de\
   copy "<Factorio>\data\space-age\locale\en\space-age.cfg" tools\factorio-data\locale\en\
   copy "<Factorio>\data\quality\locale\de\quality.cfg"     tools\factorio-data\locale\de\
   copy "<Factorio>\data\quality\locale\en\quality.cfg"     tools\factorio-data\locale\en\
   ```

3. **Regenerieren und verifizieren:**
   ```
   npm run data:sync    # extract-data.mjs --write + verify-samples.mjs
   npm run build
   ```

4. **Änderungen durchsehen:** `git diff src/data/generated/` zeigt, was der
   Patch am Datenstand geändert hat. Einen eigenen Markdown-Diff-Report gibt
   es seit der Pipeline-Migration nicht mehr — siehe
   `factorio-data/archiv/diff-2.1-historisch.md`.

## Bewusst nicht integriert

- **347 Dump-only Rezepte** (`*-recycling`, `*-barrel`, `parameter-N`,
  `recipe-unknown`). Sie sind maschinen-generiert (Recycling-Auto-Recipes und
  Barrel-Pärchen) bzw. Editor-Platzhalter. Sie im UI zu zeigen würde die
  Rezept-Auswahl unbrauchbar aufblähen. Bei Bedarf: gezielt hinzufügen.
- **`molten-iron-from-lava` / `molten-copper-from-lava`** (Vulcanus-Lava-
  Rezepte, nicht Fulgora). Sie sind bereits in `gamedata.json`, aber die BFS
  wählt derzeit implizit das Erz-Melting-Rezept. Alternative Rezepte pro
  Produkt via UI-Auswahl wäre ein eigenes Feature.
- **Modul-`pollution`-Bonus** (`productivity-module`: +0.05/0.07/0.10).
  Wird von der App-Berechnung derzeit nicht konsumiert; wenn Pollution als
  Metric wichtiger wird, hier nachziehen (Berechnung in
  `ErgebnisTabelle.jsx` und `ExportModal.jsx`).
- **Bergbau-Grundgeschwindigkeit** (`MASCHINENGESCHWINDIGKEIT[BERGBAU] = 0.5`
  in `src/utils/berechnung.js`). Der Wert ist **korrekt aus dem 2.1-Dump
  übernommen** (`mining_speed` des `electric-mining-drill`), aber aktuell
  **ungenutzt**: die App modelliert Erze (iron-ore, copper-ore, coal, stone,
  uranium-ore, calcite …) als reine **Rohstoffe** — es gibt keine Rezepte
  mit `maschine = BERGBAU` in `src/data/gamedata.json`, die BFS erreicht
  diesen Codepfad daher nie. Miner-Berechnung ist **geplantes Future Feature**
  (synthetische Mining-Rezepte pro Erz in gamedata einführen, dann greift der
  Wert automatisch).
- **`mining-productivity-4+`** existiert im Dump nicht als eigenständige Tech
  (Factorio nutzt `count_formula`); die App modelliert sie als diskrete Levels.
- **`recycling`-Tech** hat im Dump keine `unit` (research-trigger). App-Fallback
  bleibt aktiv.
- **`space-platform-hub`** ist in Factorio kein Crafting-Type (weder
  `assembling-machine` noch `furnace`/`mining-drill`). App-seitig als
  eigenständiger Maschinen-Typ modelliert, siehe `src/data/curated/machines.js`.

## Verzeichnisstruktur

```
tools/
├── README.md                    (diese Datei)
├── migrationsplan.md            Warum die Architektur so ist (Historie)
├── extract-data.mjs             Generator: Dump + Locale → src/data/generated/
├── apply-2.1-recipe-fixes.mjs   Rezept-Sync aus Dump (einmalig 2.0→2.1)
├── apply-2.1-tech-fixes.mjs     Tech-Sync aus Dump (einmalig 2.0→2.1)
├── verify-samples.mjs           Stichproben + harte Asserts (s. o.)
└── factorio-data/
    ├── data-raw-dump.json       (gitignored, ~29 MB)
    ├── locale/                  (gitignored, ~150 KB)
    │   ├── de/{base,space-age,quality}.cfg
    │   └── en/{base,space-age,quality}.cfg
    └── archiv/
        └── diff-2.1-historisch.md   ausgemusterter Diff-Report (Historie)
```
