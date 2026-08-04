# Datenabgleich: App vs. Factorio 2.1 Experimental

**Dump-Version:** Factorio 2.1 (mods: base, elevated-rails, quality, recycler, space-age)  
**Generated:** 2026-08-04T12:39:10.474Z  
**Regeneration:** run this script after re-running `factorio.exe --dump-data`.

## Zusammenfassung

- Maschinen-Werte:            **1** Abweichungen
- Maschinen-Anzeigenamen:     **10** Abweichungen
- Module (Effekte):           **3** Abweichungen
- Fließbänder:                **0** Abweichungen
- Rezepte (gemeinsame):       **0** Abweichungen
- Rezepte nur App / nur Dump: **0** / **344**
- Technologien:               **2** Abweichungen


> Nur **Abweichungen** werden gelistet. Leere Tabellen = keine Diffs.

---

## Maschinen (1 Abweichungen)

| Abstract | Factorio-ID | Name DE | Name EN | Änderung |
| --- | --- | --- | --- | --- |
| RAUMPLATTFORM | space-platform-hub | — | (nicht im Dump) |  |  |  |

## Maschinen-Anzeigenamen (10 Abweichungen)

| Abstract | Factorio-ID | Änderung |
| --- | --- | --- |
| ASSEMBLER | assembling-machine-2 | de "Montageautomat 2"→"Montagemaschine 2"; en "Assembling Machine 2"→"Assembling machine 2" |
| SCHMELZOFEN | electric-furnace | de "Elektrischer Ofen"→"Lichtbogenofen"; en "Electric Furnace"→"Electric furnace" |
| CHEMIEANLAGE | chemical-plant | de "Chemieanlage"→"Chemiefabrik"; en "Chemical Plant"→"Chemical plant" |
| OELRAFFINERIE | oil-refinery | en "Oil Refinery"→"Oil refinery" |
| BERGBAU | electric-mining-drill | de "Elektrischer Bergbaubohrer"→"Elektrischer Erzförderer"; en "Electric Mining Drill"→"Electric mining drill" |
| HOCHOFEN | foundry | de "Hochofen"→"Gießerei" |
| EM_ANLAGE | electromagnetic-plant | de "Elektromagnetische Anlage"→"Elektromagnetische Fabrik"; en "EM Plant"→"Electromagnetic plant" |
| KRYOGENANLAGE | cryogenic-plant | de "Kryogenanlage"→"Tieftemperaturanlage"; en "Cryogenic Plant"→"Cryogenic plant" |
| RAUMPLATTFORM | space-platform-hub | de "Raumplattform-Hub"→"Raumplattform-Zentrale"; en "Space Platform Hub"→"Space platform hub" |
| CRUSHER | crusher | de "Asteroid-Zerkleinerer"→"Zerkleinerer" |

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

> Hinweis: Legendary hat in 2.1 `level: 5` (vermutlich Platzhalter für eine zukünftige 6. Stufe, die dann `level: 4` hätte). Die App verwendet `tierIndex: 4`. Der Berechnungscode nutzt tierIndex 0–4 — der Sprung auf level=5 in 2.1 ist rein interner Prototyp-Wert, hat aber Auswirkung falls jemand direkt auf die Dump-Level rechnet.

## Fließbänder (0 Abweichungen)

| App-ID | Factorio-ID | Name DE | Name EN | App items/s | Dump items/s (1 Lane) | Status |
| --- | --- | --- | --- | --- | --- | --- |
| gelb | transport-belt | Fließband | Transport belt | 15 | 15 | ok |
| rot | fast-transport-belt | Schnelles Fließband | Fast transport belt | 30 | 30 | ok |
| blau | express-transport-belt | Express-Fließband | Express transport belt | 45 | 45 | ok |
| turbo | turbo-transport-belt | Turbo-Fließband | Turbo transport belt | 60 | 60 | ok |

> Umrechnung: `items/s pro Lane = speed_tiles_per_tick × 60 × 8`. Der App-Wert bezeichnet einen Lane-Durchsatz.

## Rezepte (0 Abweichungen; 0 nur in App; 344 nur in Dump)

_Keine Abweichungen bei gemeinsamen Rezepten._

### Rezepte NUR in Dump (nicht in App)

```
recipe-unknown
parameter-0
parameter-1
parameter-2
parameter-3
parameter-4
parameter-5
parameter-6
parameter-7
parameter-8
parameter-9
rail-support
rail-ramp
landing-pad-unloading-bay
water-barrel
empty-water-barrel
sulfuric-acid-barrel
empty-sulfuric-acid-barrel
crude-oil-barrel
empty-crude-oil-barrel
heavy-oil-barrel
empty-heavy-oil-barrel
light-oil-barrel
empty-light-oil-barrel
petroleum-gas-barrel
empty-petroleum-gas-barrel
lubricant-barrel
empty-lubricant-barrel
fluoroketone-cold-barrel
empty-fluoroketone-cold-barrel
fluoroketone-hot-barrel
empty-fluoroketone-hot-barrel
speed-module-recycling
speed-module-2-recycling
speed-module-3-recycling
productivity-module-recycling
productivity-module-2-recycling
productivity-module-3-recycling
efficiency-module-recycling
efficiency-module-2-recycling
efficiency-module-3-recycling
bulk-inserter-recycling
barrel-recycling
night-vision-equipment-recycling
belt-immunity-equipment-recycling
energy-shield-equipment-recycling
energy-shield-mk2-equipment-recycling
battery-equipment-recycling
battery-mk2-equipment-recycling
solar-panel-equipment-recycling
fission-reactor-equipment-recycling
personal-laser-defense-equipment-recycling
discharge-defense-equipment-recycling
exoskeleton-equipment-recycling
personal-roboport-equipment-recycling
personal-roboport-mk2-equipment-recycling
laser-turret-recycling
flamethrower-turret-recycling
artillery-turret-recycling
gun-turret-recycling
wooden-chest-recycling
display-panel-recycling
iron-stick-recycling
stone-furnace-recycling
boiler-recycling
steam-engine-recycling
iron-gear-wheel-recycling
electronic-circuit-recycling
transport-belt-recycling
electric-mining-drill-recycling
burner-mining-drill-recycling
inserter-recycling
fast-inserter-recycling
long-handed-inserter-recycling
burner-inserter-recycling
pipe-recycling
offshore-pump-recycling
copper-cable-recycling
small-electric-pole-recycling
submachine-gun-recycling
firearm-magazine-recycling
light-armor-recycling
radar-recycling
small-lamp-recycling
pipe-to-ground-recycling
assembling-machine-1-recycling
repair-pack-recycling
lab-recycling
stone-wall-recycling
assembling-machine-2-recycling
splitter-recycling
underground-belt-recycling
loader-recycling
car-recycling
engine-unit-recycling
iron-chest-recycling
big-electric-pole-recycling
medium-electric-pole-recycling
shotgun-recycling
shotgun-shell-recycling
... +244 weitere
```

## Technologien (2 Abweichungen)

| Tech-ID | Änderung |
| --- | --- |
| mining-productivity-4 | (nicht im Dump) |
| recycling | count 5000→– \| time 15→– \| ingredients "automation-science-pack=1,chemical-science-pack=1,logistic-science-pack=1,production-science-pack=1"→"" |
