/**
 * Kuratierte Such-Aliase für die Produkt-Auswahl.
 *
 * Motivation: die App zeigt IMMER die aktuellen Factorio-2.1-Locale-Namen.
 * Manche Community- oder Vor-2.1-Bezeichnungen finden sich damit nicht mehr
 * per Freitext — z. B. "roter Schaltkreis" (advanced-circuit, Locale-Name
 * "Integrierter Schaltkreis") oder "geschmolzenes Eisen" (früher molten-iron,
 * jetzt iron-ore-melting).
 * Dieser Alias-Layer sorgt dafür, dass Suche BEIDES findet: Locale-Namen
 * UND diese kuratierten Aliase. Reine Additiv-Erweiterung, kein Ersatz.
 *
 * Erweitern bei jedem Rename in einer neuen Factorio-Version, damit User-
 * Muskelgedächtnis nicht ins Leere läuft.
 *
 * Schlüssel: kleingeschrieben, keine Sonderzeichen jenseits Umlauten.
 * Wert: Factorio-Rezept-ID.
 */
export const ALIAS_MAP = {
  // ── Farb-Aliase für Schaltkreise (Community-Slang) ────────────────────────
  // Farbzuordnung an den Icon-Pixeln belegt (dominante gesättigte Farbe des
  // 64er-Frames): electronic-circuit rgb(98,139,39) grün,
  // advanced-circuit rgb(172,68,41) rot, processing-unit rgb(85,106,170) blau.
  'verarbeitungseinheit':          'processing-unit',
  'roter schaltkreis':             'advanced-circuit',
  'grüner schaltkreis':            'electronic-circuit',
  'gruener schaltkreis':           'electronic-circuit',
  'blauer schaltkreis':            'processing-unit',
  'fortgeschrittener schaltkreis': 'advanced-circuit',
  'red circuit':                   'advanced-circuit',
  'green circuit':                 'electronic-circuit',
  'blue circuit':                  'processing-unit',
  'red chip':                      'advanced-circuit',
  'green chip':                    'electronic-circuit',
  'blue chip':                     'processing-unit',

  // ── Wissenschaftspakete nach Farbe (App-Kurzform) ─────────────────────────
  'rote wissenschaft':             'automation-science-pack',
  'grüne wissenschaft':            'logistic-science-pack',
  'grune wissenschaft':            'logistic-science-pack',
  'blaue wissenschaft':            'chemical-science-pack',
  // Militär ist das graue/schwarze Paket, Produktion das violette
  // (Icon-Pixel: military rein neutral, production rgb(148,72,188)).
  'schwarze wissenschaft':         'military-science-pack',
  'lila wissenschaft':             'production-science-pack',
  'gelbe wissenschaft':            'utility-science-pack',
  'weisse wissenschaft':           'space-science-pack',
  'weiße wissenschaft':            'space-science-pack',
  'red science':                   'automation-science-pack',
  'green science':                 'logistic-science-pack',
  'blue science':                  'chemical-science-pack',
  'black science':                 'military-science-pack',
  'purple science':                'production-science-pack',
  'yellow science':                'utility-science-pack',
  'white science':                 'space-science-pack',

  // ── Session-2-Rezept-Renames — alte App-Namen bleiben suchbar ─────────────
  // molten-iron → iron-ore-melting (2.1-Locale: "Schmelzen von Eisenerz")
  'geschmolzenes eisen':           'iron-ore-melting',
  'molten iron':                   'iron-ore-melting',
  // molten-copper → copper-ore-melting
  'geschmolzenes kupfer':          'copper-ore-melting',
  'molten copper':                 'copper-ore-melting',
  // wood-processing → tree-seed
  'holzverarbeitung':              'tree-seed',
  'wood processing':               'tree-seed',
};
