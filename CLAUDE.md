# FactoryPlanner — Projektregeln (gelten in JEDER Session, immer zuerst lesen)

## Datenprinzip (oberste Regel)
- Einzige zulässige Quelle für ALLE Spieldaten ist die lokale
  Factorio-Installation: data-raw-dump.json (via factorio.exe
  --dump-data) für Werte, base.cfg/space-age.cfg (DE + EN) für Namen.
- "Spieldaten" heißt: Rezepte (Zutaten, Ergebnisse, Zeiten), Maschinen
  (Geschwindigkeit, Strom, Verschmutzung, Modulslots, erlaubte Effekte),
  Module (alle Effekte), Quality-Wahrscheinlichkeiten, Bänder,
  Technologien (Kosten, Voraussetzungen, Effekte), Item- und
  Rezeptnamen in DE und EN.
- NIEMALS Spielwerte aus Gedächtnis, Wiki, Foren oder Schätzung
  eintragen — auch nicht "vorläufig" oder als Platzhalter.
- Dateien unter src/data/generated/ werden ausschließlich durch
  npm run data:sync erzeugt und NIE von Hand editiert.
- Neue Features, die Spieldaten brauchen: ZUERST die Pipeline
  (tools/extract-data.mjs) erweitern, DANN das Feature aus den
  generierten Daten speisen. Hardcoden von Spielwerten in src/ ist
  verboten und gilt als Fehler.

## Unantastbar
- Icon.jsx wird nicht verändert.
- Die BFS-Struktur in berechnung.js bleibt erhalten; Umbauten daran
  nur nach expliziter Rücksprache mit Robin.

## Konventionen
- App-eigene UI-Texte zweisprachig (DE/EN) über SprachContext.
  Spiel-Namen (Items, Rezepte, Maschinen, Techs) kommen aus den
  generierten Locale-Daten, nie aus eigenen Übersetzungen.
- Kein Python. Kein PowerShell mit -First.
- Vor jedem Push müssen ALLE DREI Gates grün sein:
  1. npm run build
  2. npm run lint                 (0 Errors; Warnungen sind erlaubt)
  3. node tools/verify-samples.mjs (Exit 0)
  Kein eslint-disable, um Gate 2 zu erfüllen — entweder der Befund wird
  behoben oder die Regel wird in eslint.config.js begründet angepasst.
- Bei Mehrdeutigkeiten in den Spieldaten: Robin fragen statt raten.
