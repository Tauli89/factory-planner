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

## Ablauf bei jedem Factorio-Patch

```
1. factorio.exe --dump-data      Dump + Locale nach tools/factorio-data/ kopieren
2. npm run data:sync             schreibt src/data/generated/ + laeuft verify-samples
3. npm run build                 danach `git diff src/data/generated/` durchsehen
```

Schlägt Schritt 2 fehl, meldet `verify-samples.mjs` mit Exit-Code 1 genau,
welche Invariante gebrochen ist — Liste unten. Einen eigenen Markdown-Diff-
Report gibt es seit der Pipeline-Migration nicht mehr; was der Patch geändert
hat, zeigt `git diff` auf den generierten Dateien.

## Pflicht-Gates vor jedem Push

Alle drei müssen grün sein (verbindlich in `CLAUDE.md`):

```
npm run build                    Produktionsbuild
npm run lint                     0 Errors — Warnungen sind erlaubt
node tools/verify-samples.mjs    Exit 0 (laeuft auch in npm run data:sync)
```

`npm run lint` kam als Gate dazu, nachdem 49 vorbestehende ESLint-Fehler
monatelang unbemerkt bleiben konnten — darunter sechs echte React-Hook-Bugs
derselben Familie wie die Render-Schleife aus R4. Ein Befund wird behoben
oder die Regel in `eslint.config.js` begründet angepasst; `eslint-disable`
im Code ist keine zulässige Art, das Gate zu erfüllen.

Bewusst als Warnung konfiguriert: `react-refresh/only-export-components`.
Jede Context-Datei exportiert absichtlich Provider und `useX`-Hook
nebeneinander; das in je zwei Dateien zu zerlegen brächte nur einen
Fast-Refresh-Komfortgewinn.

<details>
<summary>Details zu Schritt 1 (Pfade)</summary>

Factorio darf beim Dump nicht laufen:

```
"C:\Program Files (x86)\Steam\steamapps\common\Factorio\bin\x64\factorio.exe" --dump-data
```

Ergebnis liegt in `%APPDATA%\Factorio\script-output\data-raw-dump.json`.
Dump und Locales sind `.gitignore`d und müssen lokal kopiert werden:

```
copy "%APPDATA%\Factorio\script-output\data-raw-dump.json" tools\factorio-data\
copy "<Factorio>\data\base\locale\de\base.cfg"           tools\factorio-data\locale\de\
copy "<Factorio>\data\base\locale\en\base.cfg"           tools\factorio-data\locale\en\
copy "<Factorio>\data\space-age\locale\de\space-age.cfg" tools\factorio-data\locale\de\
copy "<Factorio>\data\space-age\locale\en\space-age.cfg" tools\factorio-data\locale\en\
copy "<Factorio>\data\quality\locale\de\quality.cfg"     tools\factorio-data\locale\de\
copy "<Factorio>\data\quality\locale\en\quality.cfg"     tools\factorio-data\locale\en\
```

Vor dem Dump `mod-list.json` sichern (Base + Space Age + Quality +
Elevated Rails aktiv) und danach exakt wiederherstellen.
</details>

## Aktive Asserts in verify-samples.mjs

Jeder Verstoß beendet das Skript mit Exit-Code 1. `npm run data:sync` ruft es
mit auf, es ist also nicht optional.

| # | Prüft | Fängt ab |
|---|---|---|
| 1 | Elektronischer Schaltkreis 60/min, Bergbau-Prod +40 % | Rechenkette Rate → Maschinenzahl |
| 2 | 4× Quality-Modul-3 im Normal-Assembler (q = 0.10) | Quality-Verteilung 90/9/0.9/0.09/0.01 % |
| 3 | Elektronischer Schaltkreis mit 2× Prod-Modul-1 | Produktivitäts-Rechnung |
| 3b | Rotes Rezept `advanced-circuit` (2 EC + 2 Plastik + 4 Kabel, 6 s) | Rezeptdaten aus dem Dump |
| 4 | `zaehleTechStats` ist einzige Zählquelle für alle drei Anzeigen | auseinanderlaufende Tech-Zähler |
| 5 | Quality-Multiplier (curated) gegen Dump-Level | Level-Reihenfolge-Änderung im Patch |
| 6 | Idempotenz: `--write` zweimal → gleicher Hash | nicht-deterministische Generierung |
| 7 | Anti-Hardcode-Grep über `src/**.js` | zurückkehrende hardcodierte Spielwerte |
| 8 | Forschungsstand → Bergbau-Produktivitätsbonus | Level-Zählung der Infinite-Techs (R1) |
| 9 | Jedes referenzierte Icon existiert **und** ist versioniert | 404-Icons im Deploy (R2) |
| 10 | Jedes Alias-Ziel ist ein existierendes Rezept | ins Leere zeigende Suchaliase (R3) |
| 11 | Abbaumaschinen je Rohstoff, Kategorie-Regeln, Ergiebigkeit | Miner-Rechnung inkl. Bergbau-Produktivität |
| 12 | Frei- und Techtree-Modus im selben Lauf | Techtree-Einflüsse, die in den Frei-Modus zurückwandern |
| 13 | Module in Abbaumaschinen, Energie-/Verschmutzungsfaktoren | Modul-Effekte und die −80 %-Kappe |
| 14 | Verbrenner: Strom-Weiche, Brennstoff-Formel, Fixpunkt | Verbrenner in der Stromtabelle, fehlender Brennstoffbedarf |
| 15 | Maschinen-Auswahl: Anzeige == Rechnung in beiden Modi | Selects, die eine andere Maschine zeigen als gerechnet wird |
| 16 | `energy_source.type`-Inventur, „void" ohne Strombeitrag | Maschinen, die Strom zählen, den sie nicht ziehen |
| 17 | Export-Kennzahlen (Miner, Brennstoff, Summen), Plan-Roundtrip | Export, der weniger kennt als die App; Links, die den Zustand verlieren |
| 18 | Gleba: Rezept landet in der Maschine aus `made_in`, zwei Brennstoffe | Organik-Rezepte in der falschen Verbrenner-Maschine |
| 19 | Wahrscheinlichkeiten je Ausgang + Katalysator-Anteil, gegen den Rohdump | still verworfene `shared_`/`independent_probability` |
| 20 | Teiler = Menge des angeforderten Produkts, nicht `results[0]` | Mehrfach-Ausgang-Rezepte, die die Zutaten um den falschen Faktor rechnen |
| 21 | Rezeptwahl je Item: Vorgabe-Regel, kuratierte Liste, Techtree-Gate, Link v3 | Vorgaben, die bestehende Pläne still umrechnen; Anzeige ≠ Rechnung |
| 22 | Kette bis zum Rohöl, Überschuss-Mengen, Terminierung bei Kreisläufen | eingefrorene App bei zyklischen Rezeptwahlen; verlorene Nebenausgänge |
| 23 | Maschinenzahl, Strom und Zeilentyp folgen der Rezeptwahl | Zutaten aus dem gewählten, Maschinen aus dem Zielrezept |
| 24 | Überschuss-Zeilen: Mengen, Trennung von Rohstoffen, nicht in der Analyse | Nebenausgänge, die als Rohstoffbedarf oder Engpass durchschlagen |

Stichprobe 23 hält den Nachtrag aus der Analyse fest: 10.000 Flüssiggas/min über
die Erweiterte Ölverarbeitung sind **16** Ölraffinerien (181,8 Zyklen/min ÷ 12 je
Raffinerie), nicht 19. Teil (a) rechnet beide Wege nebeneinander, damit die
Abweichung sichtbar bleibt, falls die Wahl irgendwann wieder verlorengeht.

Stichprobe 22 sichert die Auflösung selbst. Teil (a) ist der Abschluss-Fall aus
dem Auftrag (Integrierter Schaltkreis 60/min → Rohöl 5181,82/min), Teil (d) die
Terminierung: drei Pläne mit echten Kreisläufen — Kohleverflüssigung
(Selbstbezug), Wasser→Dampf→Schwefelsäure→Wasser und der 3er-Kreis der
Asteroiden-Wiederaufbereitung — müssen in endlicher Zeit fertig werden. Ohne
den Pfad-Schutz friert die App bei allen dreien ein; die Analyse hat bei
Suchtiefe 6 bereits 107 verschiedene Zyklen gezählt.

Stichprobe 21 sichert `utils/rezeptAuswahl.js` — die eine Quelle für „über
welches Rezept wird dieses Item hergestellt". Teil (a) ist der eigentliche
Regressionsschutz: für alle 259 Items **mit** gleichnamigem Rezept ist die
Vorgabe genau dieses Rezept, bestehende Pläne rechnen also unverändert. Teil (b)
nagelt die sieben Items mit Abbauweg (Wasser, Eisenerz, Kohle …) als Rohstoff
fest, an denen die gesamte Miner-Rechnung hängt. Teil (c) belegt die Regel am
Paradefall Flüssiggas: unter den vier Kandidaten gewinnt die Erweiterte
Ölverarbeitung, weil das Item dort Hauptausgang ist (55 von 25/45/55) und ihre
Technologie tiefer im Baum steht als die der Grundlegenden Ölverarbeitung.

Stichproben 8–10 kamen aus der Regressions-Session 3; 8 und 9 decken
Fehler ab, die live aufgefallen sind, 10 die Fehlerklasse dazu.
Stichprobe 11 kam mit der Miner-Berechnung und prüft `berechneMiner()`
gegen die Referenzwerte aus dem Auftrag (EC 300/min ohne Bonus 10/15
Erzförderer, mit +40 % 8/11).

Stichprobe 20 sichert `ergibtFuer()` (`src/data/gamedata-adapter.js`): der Teiler
einer Rezeptzeile ist die Menge **des angeforderten Produkts**, nicht die von
`results[0]`. Vorher bekam „Erweiterte Ölverarbeitung" für Flüssiggas den
Schweröl-Wert 25 als Teiler statt der 55 — Rohöl und Maschinenzahl lagen um den
Faktor 2,2 zu hoch. Teil (c) hält fest, dass Ein-Ausgang-Rezepte unverändert
rechnen.

Stichprobe 19 kam mit der Vorarbeit zu den Mehrfach-Ausgang-Rezepten
(`tools/analyse-mehrfachausgaenge.md`). Factorio 2.1 schreibt Wahrscheinlichkeiten
nicht als `probability`, sondern als `shared_probability {min,max}` bzw.
`independent_probability`; die Pipeline las nur das erste Feld und verwarf damit
still alle Wahrscheinlichkeiten von 21 erreichbaren Rezepten. Die Stichprobe
rechnet gegen den **Rohdump**, nicht gegen die generierte Datei, und prüft
zusätzlich den Katalysator-Anteil (`ignored_by_productivity`).

Stichprobe 18 kam mit der Gleba-Gegenprüfung. Sie hält fest, dass ein Rezept in
einer Maschine landet, die es laut `made_in` bauen kann: `captive-spawner-process`
gehört dem Gefangenen Beißernest (Brennstoff `food`), nicht der Biokammer
(Brennstoff `nutrients`). Ausserdem: negative Emissionen der Organik-Maschinen
kommen in der Summe an, und die Nährstoff-Zeile bleibt als „Herstellungskette
nicht mitberechnet" markiert — es gibt kein Rezept mit der ID `nutrients`,
die BFS erreicht diese Kette also nicht (bewusst, siehe unten).

Stichprobe 17 prüft `src/utils/planErgebnis.js` — die gemeinsame Rechnung
hinter Tabelle und Export — an einem Plan mit Steinöfen und Befeuerten
Erzförderern, plus den Roundtrip `planZustand → encodePlan → decodePlan`
(inklusive alter v1-Links, die nur die Produktliste trugen).

Stichprobe 16 zählt die `energy_source.type`-Werte aller Maschinen im Dump auf
und schlägt an, sobald ein Patch einen Typ nachliefert, den die App nicht
kennt. Stand 2.1.12: 16× `electric` (Stromtabelle), 5× `burner`
(Brennstoffzeilen), 1× `void` (Offshore-Pumpe, kein Strombeitrag).

Stichprobe 15 prüft `src/utils/maschinenAuswahl.js` — die einzige Stelle, die
entscheidet, welche konkrete Maschine hinter einer Rezeptzeile steckt. Sie
vergleicht den Wert der globalen Selects mit dem, was die Zeile rechnet, in
beiden Modi, und zeigt für jeden Typ mit, welche Maschine die frühere
„erste Option der Liste" gewesen wäre.

Stichprobe 14 kam mit der Verbrenner-Session. Sie prüft denselben Plan
zweimal — mit Elektro-Ofen (Regressionsschutz: unverändert 1200 kW) und
mit Steinofen (9 Öfen, 0 kW Strom, 12,15 Kohle/min, 18 Verschmutzung/min)
— plus den Befeuerten Erzförderer als Abbaumaschine und den Fixpunkt für
einen Verbrenner, der seinen eigenen Brennstoff fördert.

## Weiterführend

- `CLAUDE.md` (Repo-Wurzel) — verbindliche Projektregeln, allen voran das
  Datenprinzip: Spieldaten ausschließlich aus Dump + Locale.
- `migrationsplan.md` (dieser Ordner) — warum die Architektur so aussieht,
  inklusive Status und bekannter offener Punkte.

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
- **Bergbau-Grundgeschwindigkeit** (`MASCHINENGESCHWINDIGKEIT[BERGBAU]` in
  `src/utils/berechnung.js`). Der Wert wird seit der Pipeline-Migration nicht
  mehr hardcodiert, sondern aus `generated/machines.json` gezogen
  (`crafting_speed` des `electric-mining-drill`, im Dump das Feld
  `mining_speed`). Er ist aber weiterhin **ungenutzt**: die App modelliert Erze
  (iron-ore, copper-ore, coal, stone, uranium-ore, calcite …) als reine
  **Rohstoffe** — es gibt keine Rezepte mit `maschine = BERGBAU`, die BFS
  erreicht diesen Codepfad daher nie. Miner-Berechnung ist **geplantes Future
  Feature** (synthetische Mining-Rezepte pro Erz einführen, dann greift der
  Wert automatisch).
- **`mining-productivity` ab Level 4** ist im Dump keine eigene Tech: der Dump
  kennt nur `mining-productivity-1..3`, wobei `-3` die unendliche Tech ist
  (`max_level: "infinite"`, `count_formula`). Die App bildet das entsprechend
  ab — Level 1–3 diskret, ab Level 4 als Extra-Level der Infinite-Gruppe
  (`infiniteLevels` in `ForschungContext`). Alte Forschungsstände mit
  `mining-productivity-4` werden beim Laden übersetzt, siehe Stichprobe 8.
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
├── verify-samples.mjs           Stichproben + harte Asserts (s. o.)
└── factorio-data/
    ├── data-raw-dump.json       (gitignored, ~29 MB)
    ├── locale/                  (gitignored, ~150 KB)
    │   ├── de/{base,space-age,quality}.cfg
    │   └── en/{base,space-age,quality}.cfg
    └── archiv/                  Historie — NICHTS davon ausführen
        ├── diff-2.1-historisch.md      ausgemusterter Diff-Report
        ├── apply-2.1-recipe-fixes.mjs  einmaliger 2.0→2.1-Patch
        └── apply-2.1-tech-fixes.mjs    einmaliger 2.0→2.1-Patch
```
