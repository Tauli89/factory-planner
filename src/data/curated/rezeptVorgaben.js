/**
 * Kuratierte Vorgabe-Rezepte — eine BEDIEN-Vorgabe, kein Spielwert.
 *
 * Die Regel in utils/rezeptAuswahl.js sucht das Vorgabe-Rezept eines Items
 * selbst aus den generierten Daten: unter allen Rezepten, die das Item
 * liefern, bevorzugt sie die, in denen es Hauptausgang ist, und darunter das
 * von der spätesten Technologie freigeschaltete.
 *
 * Für die meisten Items trifft sie damit das Erwartete (Flüssiggas →
 * Erweiterte Ölverarbeitung, Geschmolzenes Eisen → Eisenerz schmelzen). Bei
 * den Einträgen hier liefert sie ein überraschendes Ergebnis, weil das
 * "späteste" Rezept ein Entsorgungs-, Anreicherungs- oder Umwandlungsweg ist
 * statt der Herstellung. Jeder Eintrag steht deshalb mit einer Begründung da.
 *
 * `rezeptId: null` heißt "Vorgabe bleibt Rohstoff". Das ist nur die VORGABE —
 * der Nutzer kann in der Ergebnistabelle jederzeit ein Rezept wählen und die
 * Kette damit auflösen. Umgekehrt kann er jede Vorgabe wieder auf Rohstoff
 * stellen.
 *
 * Die Werte selbst (Mengen, Zeiten, Zutaten) kommen unverändert aus
 * src/data/generated/ — hier steht ausschließlich, WELCHES Rezept als
 * Vorauswahl erscheint.
 */

/** Sentinel für die Nutzerwahl "dieses Item als Rohstoff führen". */
export const VORGABE_ROHSTOFF = '__rohstoff__';

export const REZEPT_VORGABEN = Object.freeze({
  // ── Vorgabe Rohstoff ──────────────────────────────────────────────────────
  steam: {
    rezeptId: null,
    begruendung: 'Dampf entsteht im Spiel in Kesseln und Wärmetauschern, also ohne Rezept; '
      + 'die Säureneutralisation ist ein Entsorgungsweg für Schwefelsäure und würde den '
      + 'Dampfbedarf rückwärts in die Säurekette drehen.',
  },
  spoilage: {
    rezeptId: null,
    begruendung: 'Verderb fällt beim Verrotten von Waren an; in den Bakterien-Rezepten ist '
      + 'er ein Nebenausgang, kein Herstellungsziel.',
  },
  nutrients: {
    rezeptId: null,
    begruendung: 'Bleibt Bedarfszeile mit dem bestehenden Hinweis (Entscheidung Robin, '
      + 'Verbrenner-Session); wer die Kette will, wählt eines der fünf nutrients-from-*-Rezepte selbst.',
  },
  'solid-fuel': {
    rezeptId: null,
    begruendung: 'Wie Nährstoffe eine bewusste Bedarfszeile; automatisch wird die '
      + 'Feststoffbrennstoff-Kette nicht mitgerechnet.',
  },
  'metallic-asteroid-chunk': {
    rezeptId: null,
    begruendung: 'Brocken sammelt der Asteroidensammler ein; die Reprocessing-Rezepte tauschen '
      + 'nur Brockentypen gegeneinander und bilden untereinander einen Kreis.',
  },
  'carbonic-asteroid-chunk': {
    rezeptId: null,
    begruendung: 'Wie der metallische Brocken: eingesammelt, nicht hergestellt.',
  },
  'oxide-asteroid-chunk': {
    rezeptId: null,
    begruendung: 'Wie der metallische Brocken: eingesammelt, nicht hergestellt.',
  },

  // ── Vorgabe: ein anderes als das "späteste" Rezept ─────────────────────────
  'light-oil': {
    rezeptId: 'advanced-oil-processing',
    begruendung: 'Leichtöl ist ein Ausgang der Ölkette; Schweröl-Cracking wandelt nur um und '
      + 'würde stattdessen Schweröl als Rohstoff einfordern.',
  },
  'uranium-235': {
    rezeptId: 'uranium-processing',
    begruendung: 'Kovarex ist eine Anreicherung mit 40 U-235 als Katalysator und liefert netto 1 — '
      + 'als Vorgabe hinge die Kette am Anreicherer statt an der Uranverarbeitung.',
  },
  'uranium-238': {
    rezeptId: 'uranium-processing',
    begruendung: 'Die Wiederaufbereitung verwertet abgebrannte Brennstoffzellen; U-238 kommt '
      + 'im Normalfall aus der Uranverarbeitung.',
  },
  'fluoroketone-hot': {
    rezeptId: 'fluoroketone',
    begruendung: 'In Kryo-Wissenschaftspaket und Quantenprozessor ist heißes Fluorketon reiner '
      + 'Katalysator (netto 0); hergestellt wird es vom Rezept Fluorketon.',
  },
});

/** Kuratierte Vorgabe für ein Item oder null, wenn keine hinterlegt ist. */
export function kuratierteRezeptVorgabe(itemId) {
  return Object.prototype.hasOwnProperty.call(REZEPT_VORGABEN, itemId)
    ? REZEPT_VORGABEN[itemId]
    : null;
}
