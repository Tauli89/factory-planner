/**
 * Factorio Fließbänder — abgeleitet aus src/data/generated/belts.json.
 * App-interne IDs (gelb/rot/blau/turbo) und Farb-Klassen bleiben kuratiert.
 */

import beltsGen from './generated/belts.json' with { type: 'json' };

// App-ID → Factorio-ID
const APP_ID_TO_FACTORIO_ID = {
  gelb:  'transport-belt',
  rot:   'fast-transport-belt',
  blau:  'express-transport-belt',
  turbo: 'turbo-transport-belt',
};

function buildFoerderbaender() {
  const rows = [{ id: 'keins', name: 'Kein Band', nameEn: 'No Belt', durchsatz: null }];
  for (const [appId, factorioId] of Object.entries(APP_ID_TO_FACTORIO_ID)) {
    const b = beltsGen.belts[factorioId];
    if (!b) continue;
    // App-Konvention: das Label enthält "(15/s)" im Kurztext.
    const dur = Math.round(b.items_per_second_per_lane);
    rows.push({
      id:        appId,
      name:      `${b.name.de} (${dur}/s)`,
      nameEn:    `${b.name.en} (${dur}/s)`,
      durchsatz: dur,
    });
  }
  return rows;
}

export const FOERDERBAENDER     = buildFoerderbaender();
export const FOERDERBAENDER_MAP = Object.fromEntries(FOERDERBAENDER.map(b => [b.id, b]));

export const BELT_FARBE = {
  gelb:  'text-yellow-400',
  rot:   'text-red-400',
  blau:  'text-blue-400',
  turbo: 'text-purple-400',
};
