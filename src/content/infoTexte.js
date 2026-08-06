/**
 * Texte der Info-Seite ("Was ist anders").
 *
 * Diese Datei ist zum Anfassen da: Reihenfolge, Formulierung und Punkte
 * hier ändern, das Modal (src/components/InfoModal.jsx) rendert stumpf,
 * was hier steht. Neue Abschnitte einfach in `abschnitte` ergänzen.
 *
 * Regeln, damit es nicht auseinanderläuft:
 * - Jeder Eintrag braucht `de` und `en`.
 * - Der Factorio-Datenstand steht NICHT hier, sondern kommt aus
 *   src/data/generated/_meta.json (`generatedFrom`). Sonst gäbe es zwei
 *   Versionsangaben, die sich beim nächsten `npm run data:sync` widersprechen.
 * - Keine Werbesprache. Was das Tool nicht kann, steht genauso drin wie das,
 *   was es kann.
 */

export const INFO_TEXTE = {
  titel: {
    de: 'Was ist anders',
    en: 'What is different',
  },

  einleitung: {
    de: 'Produktionsrechner für Factorio — Vanilla und Space Age.',
    en: 'Production calculator for Factorio — vanilla and Space Age.',
  },

  abschnitte: [
    {
      id: 'daten',
      titel: { de: 'Datenstand', en: 'Data' },
      // {version} wird vom Modal durch generatedFrom aus _meta.json ersetzt.
      text: {
        de: 'Alle Werte und Namen werden direkt aus der Factorio-Installation generiert ({version}) — Rezepte, Maschinen, Module, Verschmutzung, Übersetzungen. Nichts ist abgetippt oder geschätzt.',
        en: 'All values and names are generated straight from the Factorio installation ({version}) — recipes, machines, modules, pollution, translations. Nothing is typed in by hand or estimated.',
      },
    },
    {
      id: 'forschung',
      titel: { de: 'Forschung zählt mit', en: 'Research counts' },
      text: {
        de: 'Bergbau-Produktivität und freigeschaltete Maschinen ändern die Maschinenzahl. Oben auf „Frei" umschalten rechnet ohne Forschungsstand: alle Maschinen wählbar, keine Boni.',
        en: 'Mining productivity and unlocked machines change the machine count. Switching to "Free" at the top calculates without a research state: every machine selectable, no bonuses.',
      },
    },
    {
      id: 'module',
      titel: { de: 'Modul-Empfehlungen', en: 'Module recommendations' },
      text: {
        de: 'Module werden nicht nur konfiguriert, sondern vorgeschlagen: ein eigener Tab vergleicht Bestückungen und zeigt, was sie an Maschinen, Strom und Verschmutzung kosten oder sparen.',
        en: 'Modules are not just configured but suggested: a separate tab compares setups and what they cost or save in machines, power and pollution.',
      },
    },
    {
      id: 'analyse',
      titel: { de: 'Produktionsanalyse', en: 'Production analysis' },
      text: {
        de: 'Die Ergebnistabelle markiert Engpässe und Auslastung: welche Zeile bremst, wo Maschinen durch Aufrunden leerlaufen, welcher Zieldurchsatz eine glatte Maschinenzahl ergibt.',
        en: 'The result table flags bottlenecks and utilisation: which row is the constraint, where machines idle from rounding, which target throughput yields a whole machine count.',
      },
    },
  ],

  nichtEnthaltenTitel: {
    de: 'Bewusst (noch) nicht enthalten',
    en: 'Deliberately not included (yet)',
  },

  nichtEnthalten: [
    {
      de: 'Ölverarbeitung als Kette — Raffinerie-Rezepte sind wählbar, Cracking und Rückführung werden nicht als Kreislauf gerechnet.',
      en: 'Oil processing as a chain — refinery recipes are selectable, cracking and loop-back are not calculated as a cycle.',
    },
    {
      de: 'Recycling-Rezepte.',
      en: 'Recycling recipes.',
    },
    {
      de: 'Mod-Unterstützung — die Daten stammen aus Base, Space Age, Quality und Elevated Rails.',
      en: 'Mod support — the data comes from base, Space Age, Quality and Elevated Rails.',
    },
    {
      de: 'Fabrikplaner (Layout auf dem Raster) — in Neuentwicklung.',
      en: 'Factory layout planner — being rebuilt.',
    },
  ],

  footer: {
    kofi:      { de: 'Unterstützen', en: 'Support' },
    github:    { de: 'Quellcode', en: 'Source code' },
    disclaimer:{
      de: 'Kein offizielles Factorio-Produkt. Factorio ist eine Marke von Wube Software.',
      en: 'Not an official Factorio product. Factorio is a trademark of Wube Software.',
    },
  },
};

export const INFO_LINKS = {
  github: 'https://github.com/Tauli89/factory-planner',
  kofi:   'https://ko-fi.com',
};
