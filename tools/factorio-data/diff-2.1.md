# Datenabgleich: App vs. Factorio 2.1 Experimental

**Dump-Version:** Factorio 2.1.12 (mods: base, elevated-rails, quality, recycler, space-age)  
**Generated:** 2026-08-04T19:04:32.704Z  
**Regeneration:** `node tools/extract-data.mjs` (Diff) bzw. `npm run data:sync` (Diff + Generate).

## Zusammenfassung

- Maschinen-Werte:            **1** Abweichungen
- Maschinen-Anzeigenamen:     **0** Abweichungen
- Module (Effekte):           **3** Abweichungen
- Fließbänder:                **0** Abweichungen
- Rezepte (gemeinsame):       **0** Abweichungen
- Rezepte nur App / nur Dump: **0** / **344**
- Technologien:               **2** Abweichungen

> Nur **Abweichungen** werden gelistet.

---

## Maschinen (1 Abweichungen)

| Abstract | Factorio-ID | Name DE | Name EN | Änderung |
| --- | --- | --- | --- | --- |
| RAUMPLATTFORM | space-platform-hub | — | (nicht im Dump) |  |

## Maschinen-Anzeigenamen (0 Abweichungen)

_Keine Abweichungen._

## Module (3 Abweichungen)

| App-ID | Factorio-ID | Name DE | Name EN | Änderung |
| --- | --- | --- | --- | --- |
| produktivitaet-1 | productivity-module | Produktivitätsmodul | Productivity module | pollution 0→0.05 |
| produktivitaet-2 | productivity-module-2 | Produktivitätsmodul 2 | Productivity module 2 | pollution 0→0.07 |
| produktivitaet-3 | productivity-module-3 | Produktivitätsmodul 3 | Productivity module 3 | pollution 0→0.1 |

## Qualitätsstufen (Referenz)

| ID | Level (2.1) | tierIndex (App) | maschinenMulti (App) | Status |
| --- | --- | --- | --- | --- |
| normal | 0 | 0 | 1 | ok |
| uncommon | 1 | 1 | 1.3 | ok |
| rare | 2 | 2 | 1.6 | ok |
| epic | 3 | 3 | 1.9 | ok |
| legendary | 5 | 4 | 2.5 | level/tierIndex 4→5 |

## Fließbänder (0 Abweichungen)

| App-ID | Factorio-ID | Name DE | Name EN | App items/s | Dump items/s (1 Lane) | Status |
| --- | --- | --- | --- | --- | --- | --- |
| gelb | transport-belt | Fließband | Transport belt | 15 | 15 | ok |
| rot | fast-transport-belt | Schnelles Fließband | Fast transport belt | 30 | 30 | ok |
| blau | express-transport-belt | Express-Fließband | Express transport belt | 45 | 45 | ok |
| turbo | turbo-transport-belt | Turbo-Fließband | Turbo transport belt | 60 | 60 | ok |

## Rezepte (0 Abweichungen; 0 nur in App; 344 nur in Dump)

_Keine Abweichungen bei gemeinsamen Rezepten._

## Technologien (2 Abweichungen)

| Tech-ID | Änderung |
| --- | --- |
| mining-productivity-4 | (nicht im Dump) |
| recycling | count 5000→– \| time 15→– \| ingredients "automation-science-pack=1,chemical-science-pack=1,logistic-science-pack=1,production-science-pack=1"→"" |
