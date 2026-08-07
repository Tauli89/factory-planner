import { useState, useMemo } from 'react';
import { REZEPTE_MAP } from '../data/recipes';
import { MASCHINEN_LABEL, MASCHINEN_LABEL_EN } from '../utils/berechnung';
import { berechnePlanKennzahlen } from '../utils/planErgebnis';
import { getBrennstoffFuer, brennstoffRateProSekunde } from '../utils/brennstoff';
import { hatAbbauQuelle } from '../utils/minerBerechnung';
import { planZustand, encodePlan } from '../utils/planShare';
import { MODULE_MAP } from '../data/modules';
import { getItemName, istFluid, MASCHINEN_ANZEIGE } from '../data/gamedata-adapter';
import { useForschung } from '../context/ForschungContext';
import { useModul } from '../context/ModulContext';
import { useQuality } from '../context/QualityContext';

// ── Spalten-Config aus localStorage (gleicher Key wie ErgebnisTabelle) ────────

const LS_SPALTEN = 'factoryplanner_spalten_v1';
const DEFAULT_SPALTEN = { zeigeSek: true, zeigeBaender: true, zeigeWagons: false, zeigePollution: false };

function ladeSpaltenConfig() {
  try {
    const raw = localStorage.getItem(LS_SPALTEN);
    if (!raw) return DEFAULT_SPALTEN;
    return { ...DEFAULT_SPALTEN, ...JSON.parse(raw) };
  } catch { return DEFAULT_SPALTEN; }
}

// ── Localization ──────────────────────────────────────────────────────────────

const TX = {
  de: {
    titel:           '📤 Exportieren',
    tabText:         '📝 Text',
    tabCSV:          '📊 CSV',
    tabJSON:         '{ } JSON',
    kopieren:        '📋 Kopieren',
    kopiert:         '✓ Kopiert!',
    herunterladen:   '⬇ Herunterladen',
    mitEmojis:       'Emojis ein',
    ohneEmojis:      'Emojis aus',
    maschinen:       'MASCHINEN:',
    abbau:           'ABBAUMASCHINEN:',
    brennstoff:      'BRENNSTOFF:',
    rohstoffe:       'ROHSTOFFE (pro Minute):',
    ueberschuss:     'UEBERSCHUSS (pro Minute, ohne Abnehmer):',
    ueberschussAuchBedarf: '(wird oben auch gebraucht — nicht verrechnet)',
    strom:           'STROM:',
    solar:           'Solarpanel',
    dampf:           'Dampfmaschine',
    beacons:         'Beacons',
    ergiebigkeit:    'Ergiebigkeit',
    ohneKette:       '(Herstellungskette nicht mitberechnet)',
    brennstoffHinweis: 'enthaelt Brennstoffbedarf der Verbrenner-Maschinen',
    footer:          'Erstellt mit factory-planner-nine.vercel.app',
    csvColProdukt:   'Produkt',
    csvColProMin:    'Menge_pro_Min',
    csvColProSek:    'Menge_pro_Sek',
    csvColMaschine:  'Maschine',
    csvColAnzahl:    'Anzahl_Maschinen',
    csvColBaender:   'Foerderbaender',
    csvColWagons:    'Wagons_pro_Min',
    csvColPollution: 'Pollution_pro_Min',
    csvHinweis:      'Spalten entsprechen der aktuellen Tabellenkonfiguration.',
    jsonHinweis:     'Vollständiger Plan-Zustand inkl. aller Einstellungen.',
  },
  en: {
    titel:           '📤 Export',
    tabText:         '📝 Text',
    tabCSV:          '📊 CSV',
    tabJSON:         '{ } JSON',
    kopieren:        '📋 Copy',
    kopiert:         '✓ Copied!',
    herunterladen:   '⬇ Download',
    mitEmojis:       'Emojis on',
    ohneEmojis:      'Emojis off',
    maschinen:       'MACHINES:',
    abbau:           'MINING MACHINES:',
    brennstoff:      'FUEL:',
    rohstoffe:       'RESOURCES (per minute):',
    ueberschuss:     'SURPLUS (per minute, no consumer):',
    ueberschussAuchBedarf: '(also needed above — not netted)',
    strom:           'POWER:',
    solar:           'Solar Panel',
    dampf:           'Steam Engine',
    beacons:         'beacons',
    ergiebigkeit:    'yield',
    ohneKette:       '(production chain not included)',
    brennstoffHinweis: 'includes fuel demand of burner machines',
    footer:          'Created with factory-planner-nine.vercel.app',
    csvColProdukt:   'Product',
    csvColProMin:    'Amount_per_Min',
    csvColProSek:    'Amount_per_Sec',
    csvColMaschine:  'Machine',
    csvColAnzahl:    'Machine_count',
    csvColBaender:   'Belts',
    csvColWagons:    'Wagons_per_Min',
    csvColPollution: 'Pollution_per_Min',
    csvHinweis:      'Columns match the current table configuration.',
    jsonHinweis:     'Full plan state including all settings.',
  },
};

// ── Data builder ──────────────────────────────────────────────────────────────

/** Maschinen-Anzeigename aus der Locale; Fallback auf das abstrakte Label. */
function maschinenName(maschinenId, maschinenTyp, isDE) {
  const m = MASCHINEN_ANZEIGE[maschinenId];
  if (m) return isDE ? m.nameDe : m.nameEn;
  const labels = isDE ? MASCHINEN_LABEL : MASCHINEN_LABEL_EN;
  return labels[maschinenTyp] ?? maschinenTyp ?? '—';
}

/** "Produktivitätsmodul 3 × 3" — oder null, wenn keine Module konfiguriert sind. */
function modulText(schluessel, modulConfig, isDE) {
  const cfg = modulConfig?.[schluessel];
  if (!cfg || cfg.modulId === 'keins' || !(cfg.anzahl > 0)) return null;
  const modul = MODULE_MAP[cfg.modulId];
  if (!modul) return null;
  return `${isDE ? modul.name : modul.nameEn} × ${cfg.anzahl}`;
}

function transport(rateProSek, foerderband, isFluidItem) {
  const rateProMin = rateProSek * 60;
  return {
    baender: foerderband?.durchsatz ? Math.ceil(rateProSek / foerderband.durchsatz) : null,
    wagons:  isFluidItem ? Math.ceil(rateProMin / 25000) : Math.ceil(rateProMin / 2400),
  };
}

/**
 * Der Export baut auf denselben Kennzahlen auf wie die Tabelle
 * (utils/planErgebnis.js). Abbaumaschinen, Brennstoffwahl und der Eigenbedarf
 * befeuerter Erzförderer sind damit enthalten, und Strom- wie
 * Verschmutzungssumme sind dieselben Zahlen, die die App anzeigt.
 */
function buildExportData({
  combined, rezeptAuswahl = {}, ueberschuss = {}, maschinenAuswahl, beaconConfigs, items, ignorierteItems,
  minerOverrides, ergiebigkeiten, brennstoffWahl = {},
  boni, modulBoni, modulConfig, mQMulti, sprache, foerderband,
}) {
  const isDE = sprache === 'de';

  const planName = items
    .filter(i => i.id)
    .map(i => {
      const r = REZEPTE_MAP[i.id];
      const name = isDE ? (r?.name ?? i.id) : (r?.nameEn ?? i.id);
      return `${name} × ${i.mengeProMin}/min`;
    })
    .join(' + ') || 'Plan';

  const kennzahlen = berechnePlanKennzahlen({
    produktion: combined,
    ueberschuss,
    zielIds:    new Set(items.map(i => i.id).filter(Boolean)),
    ignorierteItems,
    rezeptAuswahl, maschinenAuswahl, beaconConfigs, minerOverrides, ergiebigkeiten, brennstoffWahl,
    boni, modulBoni, mQMulti,
  });

  const itemName = (id) => {
    const r = REZEPTE_MAP[id];
    return isDE ? (r?.name ?? getItemName(id, 'de')) : (r?.nameEn ?? getItemName(id, 'en'));
  };

  // ── Produktionsmaschinen ──────────────────────────────────────────────────
  const herstellung = Object.values(kennzahlen.proRezept).map(e => {
    const eintragStrom = kennzahlen.strom.perTyp[e.maschinenId];
    const anzahl = e.anzahl ?? 0;
    return {
      id:              e.id,
      name:            itemName(e.id),
      rateProMin:      e.rateProSek * 60,
      rateProSek:      e.rateProSek,
      maschinenId:     e.maschinenId,
      maschinenLabel:  maschinenName(e.maschinenId, e.maschinenTyp, isDE),
      anzahl,
      // Verbrenner ziehen keinen Strom; ihr Bedarf steht bei den Brennstoffen.
      stromKW:         eintragStrom ? anzahl * eintragStrom.kwProMaschine : 0,
      pollutionProMin: e.pollutionProMin,
      module:          modulText(e.maschinenTyp, modulConfig, isDE),
      beacons:         e.beaconCfg?.anzahlBeacons > 0 ? e.beaconCfg.anzahlBeacons : null,
      ...transport(e.rateProSek, foerderband, istFluid(e.id)),
    };
  });

  // ── Abbaumaschinen ────────────────────────────────────────────────────────
  const abbau = Object.values(kennzahlen.minerZeilen).map(z => ({
    id:              z.itemId,
    name:            itemName(z.itemId),
    rateProMin:      kennzahlen.rohstoffRaten[z.itemId] * 60,
    rateProSek:      kennzahlen.rohstoffRaten[z.itemId],
    maschinenId:     z.extraktor.id,
    maschinenLabel:  isDE ? z.extraktor.name.de : z.extraktor.name.en,
    anzahl:          z.anzahl,
    stromKW:         kennzahlen.strom.perTyp[z.extraktor.id] ? z.kwGesamt : 0,
    pollutionProMin: z.pollutionProMin,
    module:          modulText(z.extraktor.id, modulConfig, isDE),
    ergiebigkeit:    z.ergiebigkeitRelevant ? (ergiebigkeiten[z.itemId] ?? 1) : null,
  }));

  // ── Rohstoffe (inkl. Brennstoffaufschlag) ─────────────────────────────────
  const rohstoffe = Object.entries(kennzahlen.rohstoffRaten).map(([id, rateProSek]) => {
    const aufschlag = kennzahlen.brennstoffAufschlag[id]
      ?? (kennzahlen.rohstoffBasis[id] == null ? rateProSek : 0);
    return {
      id,
      name:          itemName(id),
      rateProMin:    rateProSek * 60,
      rateProSek,
      istBrennstoff: aufschlag > 0,
      brennstoffAnteilProMin: aufschlag > 0 ? aufschlag * 60 : null,
      // Brennstoffe ohne Abbauweg: Bedarf ausgewiesen, Kette bewusst nicht verfolgt.
      ohneKette:     aufschlag > 0 && !hatAbbauQuelle(id),
      ...transport(rateProSek, foerderband, istFluid(id)),
    };
  });

  // ── Brennstoffzeilen je Verbrenner-Typ (Produktion und Abbau) ─────────────
  const brennstoff = Object.entries(kennzahlen.strom.brennstoffTypen)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([maschinenId, eintrag]) => {
      const b = getBrennstoffFuer(maschinenId, brennstoffWahl);
      const rateProSek = brennstoffRateProSekunde(eintrag.leistungKW, b, eintrag.effectivity ?? 1);
      return {
        maschinenId,
        maschinenLabel: eintrag.name ? (isDE ? eintrag.name.de : eintrag.name.en) : maschinenId,
        anzahl:         eintrag.anzahl,
        istMiner:       !!eintrag.istMiner,
        brennstoffId:   b?.id ?? null,
        brennstoffName: b ? (isDE ? b.name.de : b.name.en) : null,
        rateProMin:     rateProSek * 60,
        rateProSek,
      };
    });

  // ── Ueberschuss: Nebenausgaenge ohne Abnehmer ─────────────────────────────
  // Eigener Block, nicht mit den Rohstoffen vermischt: das faellt an, es wird
  // nicht gebraucht. Verrechnet wird bewusst nicht (Stufe 1 bilanziert nicht).
  const ueberschussListe = kennzahlen.ueberschussZeilen.map(({ id, rateProSek, auchBedarf }) => ({
    id,
    name:       itemName(id),
    rateProMin: rateProSek * 60,
    rateProSek,
    auchBedarf,
    ...transport(rateProSek, foerderband, istFluid(id)),
  }));

  return {
    planName, herstellung, abbau, rohstoffe, brennstoff,
    ueberschuss:         ueberschussListe,
    stromDaten:          kennzahlen.strom,
    gesamtVerschmutzung: kennzahlen.gesamtVerschmutzung,
  };
}

// ── Format generators ─────────────────────────────────────────────────────────

function genText(data, withEmojis, sprache, tx) {
  const e = (emoji) => withEmojis ? emoji + ' ' : '';
  const SEP = '═══════════════════════════════════════════';
  const lines = [];

  lines.push(`${e('📋')}FactoryPlanner — ${data.planName}`);
  lines.push(SEP);

  const zusatz = (h) => {
    const teile = [];
    if (h.module)  teile.push(h.module);
    if (h.beacons) teile.push(`${h.beacons}× ${tx.beacons}`);
    return teile.length ? `  [${teile.join(', ')}]` : '';
  };

  if (data.herstellung.length > 0) {
    lines.push('');
    lines.push(`${e('🏭')}${tx.maschinen}`);
    for (const h of data.herstellung) {
      lines.push(`  ${withEmojis ? '• ' : '- '}${h.anzahl}× ${h.maschinenLabel} → ${h.name} (${h.rateProMin.toFixed(1)}/min)${zusatz(h)}`);
    }
  }

  if (data.abbau.length > 0) {
    lines.push('');
    lines.push(`${e('⛏')}${tx.abbau}`);
    for (const a of data.abbau) {
      const erg = a.ergiebigkeit != null && a.ergiebigkeit !== 1
        ? `  [${tx.ergiebigkeit} ${(a.ergiebigkeit * 100).toFixed(0)} %]` : '';
      lines.push(`  ${withEmojis ? '• ' : '- '}${a.anzahl}× ${a.maschinenLabel} → ${a.name} (${a.rateProMin.toFixed(1)}/min)${zusatz(a)}${erg}`);
    }
  }

  if (data.brennstoff.length > 0) {
    lines.push('');
    lines.push(`${e('🔥')}${tx.brennstoff}`);
    for (const b of data.brennstoff) {
      lines.push(`  ${withEmojis ? '• ' : '- '}${b.anzahl}× ${b.maschinenLabel}: ${b.brennstoffName ?? '—'} ${b.rateProMin.toFixed(2)}/min`);
    }
  }

  if (data.rohstoffe.length > 0) {
    lines.push('');
    lines.push(`${e('📦')}${tx.rohstoffe}`);
    for (const r of data.rohstoffe) {
      const brennstoffTag = r.istBrennstoff ? ` ${withEmojis ? '🔥' : '(*)'}` : '';
      const ketteTag      = r.ohneKette ? ` ${tx.ohneKette}` : '';
      lines.push(`  ${withEmojis ? '• ' : '- '}${r.name}: ${r.rateProMin.toFixed(1)}/min${brennstoffTag}${ketteTag}`);
    }
    if (data.rohstoffe.some(r => r.istBrennstoff)) {
      lines.push(`  ${withEmojis ? '🔥' : '(*)'} ${tx.brennstoffHinweis}`);
    }
  }

  if (data.ueberschuss.length > 0) {
    lines.push('');
    lines.push(`${e('♻')}${tx.ueberschuss}`);
    for (const u of data.ueberschuss) {
      const bedarfTag = u.auchBedarf ? ` ${tx.ueberschussAuchBedarf}` : '';
      lines.push(`  ${withEmojis ? '• ' : '- '}${u.name}: +${u.rateProMin.toFixed(1)}/min${bedarfTag}`);
    }
  }

  if (data.stromDaten.gesamtKW > 0) {
    const { gesamtMW, gesamtKW, solarPanels, dampfmaschinen } = data.stromDaten;
    const mwStr = gesamtMW >= 1 ? `${gesamtMW.toFixed(2)} MW` : `${gesamtKW.toFixed(0)} kW`;
    lines.push('');
    lines.push(`${e('⚡')}${tx.strom} ${mwStr} (${solarPanels}× ${withEmojis ? '☀ ' : ''}${tx.solar} ${sprache === 'de' ? 'oder' : 'or'} ${dampfmaschinen}× ${tx.dampf})`);
  }

  if (data.gesamtVerschmutzung > 0) {
    lines.push(`${e('☁')}Pollution: ${data.gesamtVerschmutzung.toFixed(1)}/min`);
  }

  lines.push('');
  lines.push(SEP);
  lines.push(`${e('🌐')}${tx.footer}`);

  return lines.join('\n');
}

function csvEsc(val, sep) {
  const s = String(val ?? '');
  return (s.includes(sep) || s.includes('"') || s.includes('\n'))
    ? `"${s.replace(/"/g, '""')}"` : s;
}

const COL_ORDER = ['produkt', 'proMin', 'proSek', 'maschine', 'anzahl', 'baender', 'wagons', 'pollution'];

const COL_TX_KEY = {
  produkt:   'csvColProdukt',
  proMin:    'csvColProMin',
  proSek:    'csvColProSek',
  maschine:  'csvColMaschine',
  anzahl:    'csvColAnzahl',
  baender:   'csvColBaender',
  wagons:    'csvColWagons',
  pollution: 'csvColPollution',
};

function genCSV(data, tx, sprache, spalten, foerderband) {
  const sep = sprache === 'de' ? ';' : ',';
  const dec = sprache === 'de' ? ',' : '.';
  const fmt = (n) => n.toFixed(2).replace('.', dec);
  const esc = (v) => csvEsc(v, sep);

  // Active columns (always include produkt + proMin; rest from spalten config)
  const activeCols = COL_ORDER.filter(c => {
    if (c === 'produkt' || c === 'proMin')  return true;
    if (c === 'proSek')    return spalten.zeigeSek;
    if (c === 'maschine' || c === 'anzahl') return true; // always in Herstellung
    if (c === 'baender')   return spalten.zeigeBaender && !!foerderband?.durchsatz;
    if (c === 'wagons')    return spalten.zeigeWagons;
    if (c === 'pollution') return spalten.zeigePollution;
    return false;
  });

  const getCell = (entry, col, mitMaschine) => {
    switch (col) {
      case 'produkt':   return esc(entry.name);
      case 'proMin':    return fmt(entry.rateProMin);
      case 'proSek':    return fmt(entry.rateProSek);
      case 'maschine':  return mitMaschine ? esc(entry.maschinenLabel) : '';
      case 'anzahl':    return mitMaschine ? entry.anzahl              : '';
      case 'baender':   return entry.baender ?? '';
      case 'wagons':    return entry.wagons  ?? '';
      case 'pollution': return mitMaschine ? fmt(entry.pollutionProMin) : '';
      default:          return '';
    }
  };

  const rows = [activeCols.map(c => tx[COL_TX_KEY[c]]).join(sep)];

  // Reihenfolge wie im Textexport: Herstellung, Abbau, Brennstoff, Rohstoffe.
  // Jeder Abschnitt bekommt eine Titelzeile, damit die Datei ohne die App
  // lesbar bleibt.
  const abschnitt = (titel, eintraege, mitMaschine) => {
    if (!eintraege.length) return;
    if (rows.length > 1) rows.push('');
    rows.push(esc(titel));
    for (const e of eintraege) rows.push(activeCols.map(c => getCell(e, c, mitMaschine)).join(sep));
  };

  abschnitt(tx.maschinen, data.herstellung, true);
  abschnitt(tx.abbau,     data.abbau,       true);
  if (data.brennstoff.length) {
    rows.push('');
    rows.push(esc(tx.brennstoff));
    for (const b of data.brennstoff) {
      // Eigene Spaltenbelegung: Produkt = Brennstoff, Maschine = Verbrenner.
      rows.push(activeCols.map(c => {
        switch (c) {
          case 'produkt':  return esc(b.brennstoffName ?? b.brennstoffId ?? '—');
          case 'proMin':   return fmt(b.rateProMin);
          case 'proSek':   return fmt(b.rateProSek);
          case 'maschine': return esc(b.maschinenLabel);
          case 'anzahl':   return b.anzahl;
          default:         return '';
        }
      }).join(sep));
    }
  }
  abschnitt(tx.rohstoffe, data.rohstoffe, false);
  abschnitt(tx.ueberschuss, data.ueberschuss, false);

  // UTF-8 BOM so Excel opens special characters correctly
  return '﻿' + rows.join('\r\n');
}

function genJSON(data, zustand, spalten, foerderband, shareUrl) {
  const plan = {
    createdAt: new Date().toISOString(),
    source:    'factory-planner-nine.vercel.app',
    goals: zustand.items
      .map(i => ({ itemId: i.id, amountPerMin: i.mengeProMin, recipe: i.rezeptOverride ?? i.id })),
    // `plan` ist der vollstaendige Zustand in genau der Form, die
    // utils/planShare.js liest — ein Import dieses Blocks stellt denselben
    // Stand wieder her. `shareUrl` traegt ihn zusaetzlich als Link.
    plan:     zustand,
    shareUrl,
    settings: {
      foerderband:        foerderband ? { id: foerderband.id, throughputPerSec: foerderband.durchsatz } : null,
      visibleColumns:     spalten,
      maschinenOverrides: zustand.maschinenOverrides,
      globaleMaschinen:   zustand.globaleMaschinen,
      beaconConfigs:      zustand.beaconConfigs,
      minerOverrides:     zustand.minerOverrides,
      ergiebigkeiten:     zustand.ergiebigkeiten,
      brennstoffWahl:     zustand.brennstoffWahl,
      rezeptWahl:         zustand.rezeptWahl,
      modulConfig:        zustand.modulConfig,
      ignorierteItems:    zustand.ignorierteItems,
    },
    production: data.herstellung.map(h => ({
      itemId:          h.id,
      name:            h.name,
      amountPerMin:    parseFloat(h.rateProMin.toFixed(3)),
      machine:         h.maschinenLabel,
      machineId:       h.maschinenId,
      machineCount:    h.anzahl,
      modules:         h.module ?? null,
      beacons:         h.beacons ?? null,
      powerKW:         parseFloat(h.stromKW.toFixed(2)),
      pollutionPerMin: parseFloat(h.pollutionProMin.toFixed(2)),
    })),
    mining: data.abbau.map(a => ({
      itemId:          a.id,
      name:            a.name,
      amountPerMin:    parseFloat(a.rateProMin.toFixed(3)),
      machine:         a.maschinenLabel,
      machineId:       a.maschinenId,
      machineCount:    a.anzahl,
      modules:         a.module ?? null,
      yield:           a.ergiebigkeit,
      powerKW:         parseFloat(a.stromKW.toFixed(2)),
      pollutionPerMin: parseFloat(a.pollutionProMin.toFixed(2)),
    })),
    fuel: data.brennstoff.map(b => ({
      machineId:    b.maschinenId,
      machine:      b.maschinenLabel,
      machineCount: b.anzahl,
      isMiner:      b.istMiner,
      fuelId:       b.brennstoffId,
      fuel:         b.brennstoffName,
      amountPerMin: parseFloat(b.rateProMin.toFixed(3)),
    })),
    resources: data.rohstoffe.map(r => ({
      itemId:           r.id,
      name:             r.name,
      amountPerMin:     parseFloat(r.rateProMin.toFixed(3)),
      fuelSharePerMin:  r.brennstoffAnteilProMin != null ? parseFloat(r.brennstoffAnteilProMin.toFixed(3)) : null,
      chainNotIncluded: r.ohneKette,
    })),
    // Nebenausgaenge ohne Abnehmer. Eigener Block, bewusst nicht gegen
    // `resources` verrechnet — Stufe 1 bilanziert keine Kreislaeufe.
    surplus: data.ueberschuss.map(u => ({
      itemId:       u.id,
      name:         u.name,
      amountPerMin: parseFloat(u.rateProMin.toFixed(3)),
      alsoDemanded: u.auchBedarf,
    })),
    power: {
      totalKW:      parseFloat(data.stromDaten.gesamtKW.toFixed(2)),
      totalMW:      parseFloat(data.stromDaten.gesamtMW.toFixed(4)),
      solarPanels:  data.stromDaten.solarPanels,
      steamEngines: data.stromDaten.dampfmaschinen,
    },
    pollution: {
      totalPerMin: parseFloat(data.gesamtVerschmutzung.toFixed(2)),
    },
  };
  return JSON.stringify(plan, null, 2);
}

// ── Download helper ───────────────────────────────────────────────────────────

function downloadBlob(content, filename, mimeType) {
  const blob = new Blob([content], { type: mimeType });
  const url  = URL.createObjectURL(blob);
  const a    = document.createElement('a');
  a.href     = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

function safeName(str) {
  return str.replace(/[^\w-]/g, '_').slice(0, 40);
}

function dateStr() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

// ── Tab content ───────────────────────────────────────────────────────────────

function PreviewPane({ content, onCopy, onDownload, kopiert, tx, hinweis }) {
  return (
    <div className="flex flex-col gap-3 flex-1 min-h-0">
      {hinweis && (
        <p className="text-xs text-gray-500 flex-shrink-0">{hinweis}</p>
      )}
      <pre className="flex-1 min-h-0 overflow-auto bg-gray-950 border border-gray-700 rounded-lg p-4 text-xs text-gray-200 font-mono leading-relaxed whitespace-pre-wrap break-words">
        {content}
      </pre>
      <div className="flex gap-2 flex-shrink-0">
        <button
          onClick={onCopy}
          className={`px-4 py-2 rounded-lg text-sm font-medium transition-colors border ${
            kopiert
              ? 'bg-green-500/20 text-green-300 border-green-500/40'
              : 'bg-gray-700 hover:bg-gray-600 text-gray-200 border-gray-600'
          }`}
        >
          {kopiert ? tx.kopiert : tx.kopieren}
        </button>
        <button
          onClick={onDownload}
          className="px-4 py-2 rounded-lg text-sm font-medium bg-amber-500/20 hover:bg-amber-500/30 text-amber-300 border border-amber-500/40 transition-colors"
        >
          {tx.herunterladen}
        </button>
      </div>
    </div>
  );
}

// ── Main Modal ────────────────────────────────────────────────────────────────

export default function ExportModal({
  combined, rezeptAuswahl = {}, ueberschuss = {}, maschinenAuswahl = {}, maschinenOverrides = {}, globaleMaschinen = {},
  beaconConfigs = {}, items,
  minerOverrides = {}, ergiebigkeiten = {}, brennstoffWahl = {}, rezeptWahl = {},
  ignorierteItems = new Set(), bandId = null,
  onClose, sprache, foerderband = null,
}) {
  // effektiveBoni statt boni: im Frei-Modus 0, sonst der Forschungsstand.
  const { effektiveBoni: boni } = useForschung();
  const { modulBoni, modulConfig } = useModul();
  const { maschinenQualitaet } = useQuality();
  const mQMulti            = maschinenQualitaet?.maschinenMulti ?? 1;
  const tx                 = TX[sprache] ?? TX.de;

  const [aktuellerTab, setAktuellerTab] = useState('text');
  const [mitEmojis, setMitEmojis]       = useState(true);
  const [kopiertTab, setKopiertTab]     = useState(null);

  // Read spalten config once on mount (matches ErgebnisTabelle's localStorage key)
  const spalten = useMemo(() => ladeSpaltenConfig(), []);

  const data = useMemo(
    () => buildExportData({
      combined, rezeptAuswahl, ueberschuss, maschinenAuswahl, beaconConfigs, items, ignorierteItems,
      minerOverrides, ergiebigkeiten, brennstoffWahl,
      boni, modulBoni, modulConfig, mQMulti, sprache, foerderband,
    }),
    [combined, rezeptAuswahl, ueberschuss, maschinenAuswahl, beaconConfigs, items, ignorierteItems, minerOverrides,
     ergiebigkeiten, brennstoffWahl, boni, modulBoni, modulConfig, mQMulti, sprache, foerderband],
  );

  // Derselbe Zustand fuer JSON und Teilen-Link — eine Quelle, ein Format.
  const zustand = useMemo(
    () => planZustand({
      items, maschinenOverrides, globaleMaschinen, beaconConfigs, minerOverrides,
      ergiebigkeiten, brennstoffWahl, rezeptWahl, modulConfig, ignorierteItems, bandId,
    }),
    [items, maschinenOverrides, globaleMaschinen, beaconConfigs, minerOverrides,
     ergiebigkeiten, brennstoffWahl, rezeptWahl, modulConfig, ignorierteItems, bandId],
  );
  const shareUrl = useMemo(() => {
    const encoded = encodePlan(zustand);
    if (!encoded) return null;
    const basis = typeof window !== 'undefined' ? window.location.origin + window.location.pathname : '';
    return `${basis}?plan=${encoded}`;
  }, [zustand]);

  const textContent = useMemo(() => genText(data, mitEmojis, sprache, tx), [data, mitEmojis, sprache, tx]);
  const csvContent  = useMemo(() => genCSV(data, tx, sprache, spalten, foerderband),  [data, tx, sprache, spalten, foerderband]);
  const jsonContent = useMemo(() => genJSON(data, zustand, spalten, foerderband, shareUrl), [data, zustand, spalten, foerderband, shareUrl]);

  const contentMap = { text: textContent, csv: csvContent, json: jsonContent };
  const content    = contentMap[aktuellerTab];

  const planSlug = safeName(data.planName);
  const datum    = dateStr();

  const filenameMap = {
    text: `factoryplanner_${planSlug}_${datum}.txt`,
    csv:  `factoryplanner_${planSlug}_${datum}.csv`,
    json: `factoryplanner_${planSlug}_${datum}.json`,
  };
  const mimeMap = {
    text: 'text/plain;charset=utf-8',
    csv:  'text/csv;charset=utf-8',
    json: 'application/json;charset=utf-8',
  };

  const handleCopy = () => {
    navigator.clipboard.writeText(content).then(() => {
      setKopiertTab(aktuellerTab);
      setTimeout(() => setKopiertTab(null), 1500);
    });
  };

  const handleDownload = () => {
    downloadBlob(content, filenameMap[aktuellerTab], mimeMap[aktuellerTab]);
  };

  const tabs = [
    { id: 'text', label: tx.tabText },
    { id: 'csv',  label: tx.tabCSV  },
    { id: 'json', label: tx.tabJSON },
  ];

  const hinweisMap = {
    text: null,
    csv:  tx.csvHinweis,
    json: tx.jsonHinweis,
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4"
      style={{ background: 'rgba(0,0,0,0.75)' }}
      onClick={e => { if (e.target === e.currentTarget) onClose(); }}
    >
      <div
        className="bg-gray-900 border border-gray-700 rounded-xl w-full max-w-2xl flex flex-col"
        style={{ maxHeight: '90vh' }}
      >
        {/* Header */}
        <div className="flex items-center justify-between px-5 py-4 border-b border-gray-700 flex-shrink-0">
          <h2 className="text-amber-400 font-bold text-base">{tx.titel}</h2>
          <button
            onClick={onClose}
            className="text-gray-400 hover:text-white text-xl leading-none transition-colors px-1"
            aria-label="Schließen"
          >
            ✕
          </button>
        </div>

        {/* Tab bar */}
        <div className="flex gap-1 px-5 pt-4 flex-shrink-0">
          {tabs.map(tab => (
            <button
              key={tab.id}
              onClick={() => setAktuellerTab(tab.id)}
              className={`px-4 py-2 rounded-lg text-sm font-medium transition-colors border ${
                aktuellerTab === tab.id
                  ? 'bg-amber-500/20 text-amber-300 border-amber-500/40'
                  : 'bg-gray-800 text-gray-400 border-gray-700 hover:text-white hover:bg-gray-700'
              }`}
            >
              {tab.label}
            </button>
          ))}
          {aktuellerTab === 'text' && (
            <button
              onClick={() => setMitEmojis(v => !v)}
              className="ml-auto px-3 py-2 rounded-lg text-xs bg-gray-800 border border-gray-700 text-gray-400 hover:text-white hover:bg-gray-700 transition-colors"
            >
              {mitEmojis ? tx.ohneEmojis : tx.mitEmojis}
            </button>
          )}
        </div>

        {/* Content */}
        <div className="flex flex-col gap-3 px-5 py-4 flex-1 min-h-0" style={{ minHeight: 0 }}>
          <PreviewPane
            content={content}
            onCopy={handleCopy}
            onDownload={handleDownload}
            kopiert={kopiertTab === aktuellerTab}
            tx={tx}
            hinweis={hinweisMap[aktuellerTab]}
          />
        </div>
      </div>
    </div>
  );
}
