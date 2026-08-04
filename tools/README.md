# tools/ — Datenabgleich mit Factorio

Dieser Ordner enthält Werkzeuge, um die App-Daten (`src/data/gamedata.json`
plus hardcodierte Konstanten in `src/data/*.js` und `src/utils/berechnung.js`)
gegen den Live-Zustand einer Factorio-Installation zu verifizieren.

Neben diesem Werkzeug existiert weiterhin `scripts/extract-game-data.js`, das
`src/data/gamedata.json` aus den Lua-Prototypen regeneriert. Der Ablauf hier
ist **nur Verifikation** (Diff-Report), nicht Regeneration.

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

3. **Diff-Report generieren:**
   ```
   node tools/extract-data.mjs
   ```
   Schreibt `tools/factorio-data/diff-2.1.md`. Nur Abweichungen zu App-Werten
   werden gelistet — leere Tabelle = alles konsistent.

4. **Abweichungen durchsehen und in die App übernehmen.** Es gibt zwei
   einmalige Patch-Skripte, die für den Sprung von 2.0 auf 2.1 geschrieben
   wurden — sie können bei zukünftigen Patches wiederverwendet werden, um
   Rezept- und Tech-Werte automatisch aus dem Dump nachzuziehen:
   ```
   node tools/apply-2.1-recipe-fixes.mjs   # 16 gemeinsame Rezepte re-syncen
   node tools/apply-2.1-tech-fixes.mjs     # alle Techs mit unit re-syncen
   ```

5. **Verifizieren:**
   ```
   node tools/extract-data.mjs      # Diff-Report neu erzeugen
   node tools/verify-samples.mjs    # 3 Rechen-Stichproben + harte Quality-Assert
   npm run build
   ```
   `verify-samples.mjs` prüft die Quality-Verteilung
   (90 / 9 / 0.9 / 0.09 / 0.01 % @ q=0.10) als hartes Assert — Exit-Code 1
   bei jeder Abweichung. Bei einem 2.1.x-Patch, der die Quality-Konstanten
   oder die Formel bricht, meldet das Skript sofort.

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
- **`space-platform-hub`** ist in Factorio kein Crafting-Type — das Diff-
  Skript findet ihn nicht in `assembling-machine`/`furnace`/`mining-drill`.
  App-seitig als eigenständiger Maschinen-Typ modelliert.

## Verzeichnisstruktur

```
tools/
├── README.md                    (diese Datei)
├── extract-data.mjs             Diff-Generator (App ↔ Dump)
├── apply-2.1-recipe-fixes.mjs   Rezept-Sync aus Dump (einmalig 2.0→2.1)
├── apply-2.1-tech-fixes.mjs     Tech-Sync aus Dump (einmalig 2.0→2.1)
├── verify-samples.mjs           3 Rechen-Stichproben, harte Quality-Assert
└── factorio-data/
    ├── data-raw-dump.json       (gitignored, ~29 MB)
    ├── locale/                  (gitignored, ~150 KB)
    │   ├── de/{base,space-age,quality}.cfg
    │   └── en/{base,space-age,quality}.cfg
    └── diff-2.1.md              Aktueller Abgleich-Snapshot
```
