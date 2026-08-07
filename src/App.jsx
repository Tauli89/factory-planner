import { useState, useMemo, useRef, useEffect, Fragment, Suspense, lazy } from 'react';
import VergleichsAnsicht from './components/Vergleich';
import ExportModal from './components/ExportModal';
import ProduktAuswahl from './components/ProduktAuswahl';
import MengenEingabe from './components/MengenEingabe';
import ErgebnisTabelle from './components/ErgebnisTabelle';
import ProduktionsBaum from './components/ProduktionsBaum';
import FlowDiagramm from './components/FlowDiagramm';
import PlanManager from './components/PlanManager';
import ForschungsBaum from './components/ForschungsBaum';
import ModulAuswahl from './components/ModulAuswahl';
import ModulOptimierung from './components/ModulOptimierung';
import QualityAuswahl from './components/QualityAuswahl';
import QualityRechner from './components/QualityRechner';
import { FEATURES } from './config/features';
// FabrikPlaner ist per Feature-Flag deaktiviert und liegt in src/fabrikplaner/.
// Der dynamische Import läuft nur wenn FEATURES.fabrikplaner === true;
// der Bundler entfernt den Chunk sonst per Dead-Code-Elimination.
const FabrikPlaner = FEATURES.fabrikplaner ? lazy(() => import('./fabrikplaner')) : null;
import { ForschungProvider, useForschung } from './context/ForschungContext';
import { SprachProvider, useSprache } from './context/SprachContext';
import { ModulProvider, useModul } from './context/ModulContext';
import { QualityProvider, useQuality } from './context/QualityContext';
import { BerechnungProvider, useBerechnung } from './context/BerechnungContext';
import { TechtreeProvider, useTechtree } from './context/TechtreeContext';
import { TooltipProvider } from './context/TooltipContext';
import ItemTooltip from './components/ItemTooltip';
import DokumentKopf from './components/DokumentKopf';
import EinstellungenModal from './components/EinstellungenModal';
import InfoModal from './components/InfoModal';
import SnapshotManager from './components/SnapshotManager';
import PlanetenAuswahl from './components/PlanetenAuswahl';
import { EinstellungenProvider, useEinstellungen } from './context/EinstellungenContext';
import { PlanetenProvider, usePlaneten } from './context/PlanetenContext';
import { berechneProduktion, maschinenAnzahl, getVerfuegbareRezepte } from './utils/berechnung';
import { baueMaschinenAuswahl, getGlobaleMaschinenId } from './utils/maschinenAuswahl';
import {
  baueRezeptAuswahl, baueRezeptKontext, rezeptFuerSchluessel, waehleRezept,
} from './utils/rezeptAuswahl';
import { encodePlan, decodePlan, planZustand } from './utils/planShare';
import { getExtraktorenFuer, getStandardExtraktor } from './utils/minerBerechnung';
import { REZEPTE_MAP, MASCHINEN } from './data/recipes';
import { MASCHINEN_PER_TYPE, MASCHINEN_ANZEIGE } from './data/gamedata-adapter';
import { FOERDERBAENDER, FOERDERBAENDER_MAP } from './data/belts';
import { zaehleTechStats } from './data/research';

// TAB-Labels für den Fabrikplaner bleiben als Referenz stehen (inaktiv, s. FEATURES.fabrikplaner)
// und werden nur ans TABS-Array gehängt, wenn das Feature-Flag aktiv ist.
// Icon und Text getrennt: unter md zeigt die Navigation nur das Icon (der Text
// steht dann im title-Attribut), ab md wieder beides wie bisher.
const FABRIKPLANER_TAB = {
  de: { id: 'fabrikplaner', icon: '🏗️', label: 'Fabrikplaner' },
  en: { id: 'fabrikplaner', icon: '🏗️', label: 'Factory Planner' },
};

const TABS = {
  de: [
    { id: 'rechner',      icon: '⚙️', label: 'Rechner' },
    { id: 'optimierung',  icon: '🎯', label: 'Modul-Optimierung' },
    { id: 'qualitaet',    icon: '✨', label: 'Qualität' },
    { id: 'forschung',    icon: '🔬', label: 'Forschung' },
    ...(FEATURES.fabrikplaner ? [FABRIKPLANER_TAB.de] : []),
  ],
  en: [
    { id: 'rechner',      icon: '⚙️', label: 'Calculator' },
    { id: 'optimierung',  icon: '🎯', label: 'Module Optimizer' },
    { id: 'qualitaet',    icon: '✨', label: 'Quality' },
    { id: 'forschung',    icon: '🔬', label: 'Research' },
    ...(FEATURES.fabrikplaner ? [FABRIKPLANER_TAB.en] : []),
  ],
};

const TX = {
  de: {
    konfigurieren: 'Produktion konfigurieren',
    hinzufuegen:   '+ Produkt hinzufügen',
    zuruecksetzen: 'Zurücksetzen',
    entfernen:     'Entfernen',
    hinweis:       'Wähle ein Produkt, um die Produktionskette zu berechnen.',
    leerTitel:     'Kein Produkt ausgewählt',
    foerderband:   'Förderband',
    module:        'Module',
    rezept:        'Rezept',
    teilenBtn:     '🔗 Plan teilen',
    teilenKopiert: '✓ Link kopiert!',
    ansichtTabelle: '☰ Tabelle',
    ansichtBaum:    '🌿 Baum',
    ansichtFlow:    '〰 Flow',
  },
  en: {
    konfigurieren: 'Configure production',
    hinzufuegen:   '+ Add product',
    zuruecksetzen: 'Reset',
    entfernen:     'Remove',
    hinweis:       'Select a product to calculate the production chain.',
    leerTitel:     'No product selected',
    foerderband:   'Belt type',
    module:        'Modules',
    rezept:        'Recipe',
    teilenBtn:     '🔗 Share plan',
    teilenKopiert: '✓ Copied!',
    ansichtTabelle: '☰ Table',
    ansichtBaum:    '🌿 Tree',
    ansichtFlow:    '〰 Flow',
  },
};

const LS_ANSICHT = 'factoryplanner_ansicht_v1';

// Full-height tabs that need no scroll wrapper
// (fabrikplaner ist inaktiv — s. FEATURES.fabrikplaner)
const FULLSCREEN_TABS = new Set(['forschung', ...(FEATURES.fabrikplaner ? ['fabrikplaner'] : [])]);

const LS_KEY = 'factoryplanner_rechner_v1';

const MASCHINEN_TYP_LABEL = {
  de: {
    [MASCHINEN.ASSEMBLER]:    'Montage',
    [MASCHINEN.SCHMELZOFEN]:  'Schmelze',
    [MASCHINEN.CHEMIEANLAGE]: 'Chemie',
    [MASCHINEN.OELRAFFINERIE]:'Ölverarb.',
    [MASCHINEN.ZENTRIFUGE]:   'Zentrifuge',
    [MASCHINEN.HOCHOFEN]:     'Hochofen',
    [MASCHINEN.EM_ANLAGE]:    'Elektromagn.',
    [MASCHINEN.BIOKAMMER]:    'Biokammer',
    [MASCHINEN.BEISSERNEST]:  'Beißernest',
    [MASCHINEN.KRYOGENANLAGE]:'Kryogen',
    [MASCHINEN.BERGBAU]:      'Bergbau',
    [MASCHINEN.RECYCLER]:     'Recycler',
    [MASCHINEN.CRUSHER]:      'Zerkleinerer',
    [MASCHINEN.RAUMPLATTFORM]:'Raumplattf.',
  },
  en: {
    [MASCHINEN.ASSEMBLER]:    'Assembly',
    [MASCHINEN.SCHMELZOFEN]:  'Smelting',
    [MASCHINEN.CHEMIEANLAGE]: 'Chemistry',
    [MASCHINEN.OELRAFFINERIE]:'Oil Proc.',
    [MASCHINEN.ZENTRIFUGE]:   'Centrifuge',
    [MASCHINEN.HOCHOFEN]:     'Foundry',
    [MASCHINEN.EM_ANLAGE]:    'EM Plant',
    [MASCHINEN.BIOKAMMER]:    'Biochamber',
    [MASCHINEN.BEISSERNEST]:  'Spawner',
    [MASCHINEN.KRYOGENANLAGE]:'Cryogenics',
    [MASCHINEN.BERGBAU]:      'Mining',
    [MASCHINEN.RECYCLER]:     'Recycler',
    [MASCHINEN.CRUSHER]:      'Crusher',
    [MASCHINEN.RAUMPLATTFORM]:'Space Platf.',
  },
};

function GlobaleMaschinenAuswahl({ globaleMaschinen, setGlobaleMaschine, sprache, defaultMaschinenPerType }) {
  const typen = Object.entries(MASCHINEN_PER_TYPE)
    .filter(([, maschinen]) => maschinen.length > 1)
    .map(([typ, maschinen]) => ({ typ, maschinen }));

  if (typen.length === 0) return null;

  const header = sprache === 'de' ? 'Maschinen (global)' : 'Machines (global)';
  const labels = MASCHINEN_TYP_LABEL[sprache] ?? MASCHINEN_TYP_LABEL.de;

  return (
    <div className="mt-4 pt-4 border-t border-gray-700/50">
      <div className="text-xs text-gray-400 font-semibold mb-2 uppercase tracking-wide">{header}</div>
      <div className="flex flex-wrap gap-x-4 gap-y-2">
        {typen.map(({ typ, maschinen }) => {
          // Ohne eigene Wahl zeigt das Dropdown, womit tatsächlich gerechnet
          // wird — nicht die erste Option der Liste (Fix: getGlobaleMaschinenId
          // ist dieselbe Quelle, die auch baueMaschinenAuswahl benutzt).
          const selectedId = getGlobaleMaschinenId(typ, { globaleMaschinen, defaultMaschinenPerType });
          // Eine Auswahl ausserhalb der Liste (z. B. Gießerei statt Ofen) bekommt
          // eine eigene Option, damit das Feld nie leer steht und nie eine
          // andere Maschine zeigt als die, mit der gerechnet wird.
          const optionen = maschinen.some(m => m.id === selectedId)
            ? maschinen
            : [...maschinen, ...(MASCHINEN_ANZEIGE[selectedId] ? [MASCHINEN_ANZEIGE[selectedId]] : [])];
          return (
            <div key={typ} className="flex items-center gap-1.5">
              <span className="text-xs text-gray-500 shrink-0">{labels[typ] ?? typ}:</span>
              <select
                value={selectedId}
                onChange={e => setGlobaleMaschine(typ, e.target.value)}
                className="bg-gray-700 border border-gray-600 text-white text-xs rounded-lg px-2 py-1 focus:outline-none focus:ring-1 focus:ring-amber-400"
              >
                {optionen.map(m => (
                  <option key={m.id} value={m.id}>
                    {sprache === 'de' ? m.nameDe : m.nameEn}
                  </option>
                ))}
              </select>
            </div>
          );
        })}
      </div>
    </div>
  );
}

function parseItemsArr(arr) {
  return arr.map((p, i) => ({
    key: i + 1,
    id: typeof p.id === 'string' ? p.id : '',
    mengeProMin: typeof p.mengeProMin === 'number' && p.mengeProMin > 0 ? p.mengeProMin : 60,
    rezeptOverride: typeof p.rezeptOverride === 'string' ? p.rezeptOverride : null,
  }));
}

function ladeGespeicherteItems() {
  try {
    const raw = localStorage.getItem(LS_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    const arr = Array.isArray(parsed) ? parsed : (parsed.items ?? []);
    if (!arr.length) return null;
    return parseItemsArr(arr);
  } catch {
    return null;
  }
}

// Maschinen-Overrides, Beacons, Miner-Auswahl je Rohstoff (itemId →
// Extraktor-ID), Ergiebigkeit je Fluid-Vorkommen (itemId → Faktor, 1 = 100 %)
// und Brennstoffwahl. Gleiche Persistenz, damit die Wahl einen Tab-Wechsel
// überlebt — und dieselben Felder, die der Teilen-Link trägt.
function ladeInitialObjekt(feld) {
  if (GETEILTER_PLAN) return GETEILTER_PLAN[feld] ?? {};
  try {
    const raw = localStorage.getItem(LS_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) return {};
    return typeof parsed[feld] === 'object' && parsed[feld] !== null ? parsed[feld] : {};
  } catch { return {}; }
}

// Ein geteilter Plan wird EINMAL gelesen und speist danach alle Anfangswerte.
// Frueher zog nur die Produktliste daraus; Maschinen-, Miner-, Brennstoff- und
// Ergiebigkeitswahl blieben beim Empfaenger auf seinem eigenen Stand — der Link
// zeigte damit andere Zahlen als beim Absender.
const GETEILTER_PLAN = (() => {
  const param = new URLSearchParams(window.location.search).get('plan');
  if (!param) return null;
  const zustand = decodePlan(param);
  if (!zustand) return null;
  window.history.replaceState({}, '', window.location.pathname);
  return zustand;
})();

function ladeInitialItems() {
  if (GETEILTER_PLAN) return GETEILTER_PLAN.items;
  return ladeGespeicherteItems() ?? [{ key: 1, id: '', mengeProMin: 60, rezeptOverride: null }];
}

function RechnerTab({ sprache, onReset }) {
  const { einstellungen }                            = useEinstellungen();
  const [items, setItems]                           = useState(ladeInitialItems);
  const [maschinenOverrides, setMaschinenOverrides] = useState(() => ladeInitialObjekt('maschinenOverrides'));
  const [beaconConfigs, setBeaconConfigs]           = useState(() => ladeInitialObjekt('beaconConfigs'));
  const [minerOverrides, setMinerOverrides]         = useState(() => ladeInitialObjekt('minerOverrides'));
  const [ergiebigkeiten, setErgiebigkeiten]         = useState(() => ladeInitialObjekt('ergiebigkeiten'));
  // Brennstoff je Verbrenner-Maschine (maschinenId → Item-ID). Leer = Vorauswahl
  // aus den Daten (Kohle, wo zulässig) — siehe utils/brennstoff.js.
  const [brennstoffWahl, setBrennstoffWahl]         = useState(() => ladeInitialObjekt('brennstoffWahl'));
  // Rezept je Item der Kette (itemId → Rezept-ID oder "__rohstoff__"). Leer =
  // Vorgabe aus den Daten — siehe utils/rezeptAuswahl.js.
  const [rezeptWahl, setRezeptWahl]                 = useState(() => ladeInitialObjekt('rezeptWahl'));
  const [bandId, setBandId]                         = useState(
    () => GETEILTER_PLAN?.bandId ?? einstellungen.standardBandId ?? 'keins');
  const [zeigeModule, setZeigeModule]               = useState(false);
  const [linkKopiert, setLinkKopiert]               = useState(false);
  const [ansicht, setAnsicht] = useState(() => {
    try { return localStorage.getItem(LS_ANSICHT) ?? 'tabelle'; } catch { return 'tabelle'; }
  });
  // Snapshot von Setup A beim Start des Vergleichs. Der Wert landet als Prop
  // im Render-Ergebnis, ist also State und kein Ref (Refs dürfen im Render-Body
  // nicht gelesen werden). null = Vergleichsmodus aus — ein Zustand statt zwei,
  // die auseinanderlaufen können.
  const [vergleichInitialA, setVergleichInitialA]   = useState(null);
  const [zeigeExport, setZeigeExport]               = useState(false);
  const keyRef = useRef(1000);

  useEffect(() => {
    localStorage.setItem(LS_KEY, JSON.stringify({
      items: items.map(i => ({ id: i.id, mengeProMin: i.mengeProMin, rezeptOverride: i.rezeptOverride })),
      maschinenOverrides,
      beaconConfigs,
      minerOverrides,
      ergiebigkeiten,
      brennstoffWahl,
      rezeptWahl,
    }));
  }, [items, maschinenOverrides, beaconConfigs, minerOverrides, ergiebigkeiten, brennstoffWahl, rezeptWahl]);

  useEffect(() => {
    try { localStorage.setItem(LS_ANSICHT, ansicht); } catch { /* ignore */ }
  }, [ansicht]);

  // effektiveBoni entscheidet zentral nach Modus (Frei → 0); die frühere
  // lokale Fallunterscheidung ist damit entfallen.
  const { effektiveBoni: boni, freigeschalteteRezepte }   = useForschung();
  const { modulBoni, modulConfig, applyModulConfig }       = useModul();
  const { zielQualitaet, maschinenQualitaet, getQualityFaktorFuerMaschine } = useQuality();
  const { setMaschinenListe, ignorierteItems, toggleIgnoriertesItem, setzeIgnorierteItems, setPlanTitel } = useBerechnung();
  const { techtreeModus, globaleMaschinen, setGlobaleMaschine, setzeGlobaleMaschinen } = useTechtree();
  const { aktivePlaneten }                                = usePlaneten();

  // Der Rest des geteilten Zustands liegt in Contexts und kann deshalb nicht
  // als useState-Initialwert gesetzt werden — einmal beim Start nachziehen.
  const geteilterPlanUebernommen = useRef(false);
  useEffect(() => {
    if (geteilterPlanUebernommen.current || !GETEILTER_PLAN) return;
    geteilterPlanUebernommen.current = true;
    if (GETEILTER_PLAN.ignorierteItems?.length) setzeIgnorierteItems(GETEILTER_PLAN.ignorierteItems);
    if (Object.keys(GETEILTER_PLAN.globaleMaschinen ?? {}).length) setzeGlobaleMaschinen(GETEILTER_PLAN.globaleMaschinen);
    if (Object.keys(GETEILTER_PLAN.modulConfig ?? {}).length) applyModulConfig(GETEILTER_PLAN.modulConfig);
  }, [setzeIgnorierteItems, setzeGlobaleMaschinen, applyModulConfig]);

  const onPlanLoad = (neueItems) => {
    setItems(neueItems.map((it, i) => ({ ...it, key: keyRef.current + i + 1 })));
    keyRef.current += neueItems.length + 1;
  };

  const addItem    = () => setItems(prev => [...prev, { key: keyRef.current++, id: '', mengeProMin: 60, rezeptOverride: null }]);
  const removeItem = key => setItems(prev => prev.length > 1 ? prev.filter(i => i.key !== key) : prev);
  const updateId   = (key, id) => setItems(prev => prev.map(i => i.key === key ? { ...i, id, rezeptOverride: null } : i));
  const updateMenge= (key, menge) => setItems(prev => prev.map(i => i.key === key ? { ...i, mengeProMin: menge } : i));
  const updateRezeptOverride = (key, rezeptId) => setItems(prev => prev.map(i => i.key === key ? { ...i, rezeptOverride: rezeptId } : i));
  const resetAll   = () => setItems([{ key: keyRef.current++, id: '', mengeProMin: 60, rezeptOverride: null }]);
  const updateMaschinenOverride = (rezeptId, maschinenId) =>
    setMaschinenOverrides(prev => ({ ...prev, [rezeptId]: maschinenId }));

  const updateBeaconConfig = (itemId, config) =>
    setBeaconConfigs(prev => ({ ...prev, [itemId]: config }));

  const updateMinerOverride = (itemId, extraktorId) =>
    setMinerOverrides(prev => ({ ...prev, [itemId]: extraktorId }));

  const updateErgiebigkeit = (itemId, faktor) =>
    setErgiebigkeiten(prev => ({ ...prev, [itemId]: faktor }));

  const updateBrennstoffWahl = (maschinenId, brennstoffId) =>
    setBrennstoffWahl(prev => ({ ...prev, [maschinenId]: brennstoffId }));

  const updateRezeptWahl = (itemId, rezeptId) =>
    setRezeptWahl(prev => ({ ...prev, [itemId]: rezeptId }));

  // Der Link traegt den kompletten Zustand — dieselbe Form, die auch der
  // JSON-Export ausgibt (utils/planShare.js).
  const aktuellerPlanZustand = () => planZustand({
    items, maschinenOverrides, globaleMaschinen, beaconConfigs, minerOverrides,
    ergiebigkeiten, brennstoffWahl, rezeptWahl, modulConfig, ignorierteItems, bandId,
  });

  const teilePlan  = () => {
    const encoded = encodePlan(aktuellerPlanZustand());
    if (!encoded) return;
    const url = window.location.origin + window.location.pathname + '?plan=' + encoded;
    navigator.clipboard.writeText(url).then(() => {
      setLinkKopiert(true);
      setTimeout(() => setLinkKopiert(false), 1500);
    });
  };

  const rezeptOverrides = useMemo(() => {
    const map = {};
    for (const item of items) {
      if (item.id && item.rezeptOverride) map[item.id] = item.rezeptOverride;
    }
    return map;
  }, [items]);

  // Die eine Rezept-Auswahl des Plans: Schluessel → Rezept-ID bzw. "__rohstoff__".
  // Anzeige (Tabelle) und Rechnung (BFS, Maschinenzahl, Strom) lesen
  // ausschliesslich utils/rezeptAuswahl.js mit diesem Kontext — kein zweiter
  // Default-Pfad. Die Wahl der Zielzeilen steht darin ueber der Tabellenwahl.
  const rezeptWahlKontext = useMemo(
    () => baueRezeptKontext(rezeptOverrides, { rezeptWahl, techtreeModus, freigeschalteteRezepte }),
    [rezeptOverrides, rezeptWahl, techtreeModus, freigeschalteteRezepte],
  );

  const { combined, perItem, ueberschuss, zyklenHinweise } = useMemo(() => {
    const active = items.filter(i => i.id && i.mengeProMin > 0);
    if (!active.length) return { combined: {}, perItem: [], ueberschuss: {}, zyklenHinweise: [] };

    // Beide Ausgabe-Objekte sammeln ueber alle Zielprodukte hinweg, genau wie
    // `combined` — ein Plan, eine Ueberschuss-Bilanz.
    const ueberschuss    = {};
    const zyklenHinweise = [];

    const perItemList = active.map(item => {
      const rezept        = waehleRezept(item.id, rezeptWahlKontext) ?? REZEPTE_MAP[item.id];
      const maschinenType = rezept?.maschine;
      const qualityFaktor = getQualityFaktorFuerMaschine(maschinenType);
      const craftingRateSek = (item.mengeProMin / 60) * qualityFaktor;
      const produktion = berechneProduktion(
        item.id, craftingRateSek, {}, modulBoni, rezeptOverrides, ignorierteItems,
        { rezeptWahlKontext, ueberschuss, zyklen: zyklenHinweise },
      );
      return {
        key:         item.key,
        id:          item.id,
        mengeProMin: item.mengeProMin,
        qualityFaktor,
        qualitaet:   zielQualitaet,
        produktion,
      };
    });

    const combined = {};
    for (const p of perItemList) {
      for (const [id, rate] of Object.entries(p.produktion)) {
        combined[id] = (combined[id] ?? 0) + rate;
      }
    }
    return { combined, perItem: perItemList, ueberschuss, zyklenHinweise };
  }, [items, modulBoni, zielQualitaet, getQualityFaktorFuerMaschine, rezeptOverrides,
      ignorierteItems, rezeptWahlKontext]);

  const rezeptAuswahl = useMemo(
    () => baueRezeptAuswahl(Object.keys(combined), rezeptWahlKontext),
    [combined, rezeptWahlKontext],
  );

  // Die eine Maschinen-Auswahl des Plans: Schluessel → konkrete Factorio-ID.
  // Anzeige (Tabelle, Baum, Selects) und Rechnung (Anzahl, Strom, Brennstoff,
  // Export) lesen ausschliesslich diese Map — kein zweiter Default-Pfad.
  const maschinenAuswahlKontext = useMemo(() => ({
    maschinenOverrides,
    globaleMaschinen,
    defaultMaschinenPerType: einstellungen.defaultMaschinenPerType,
    techtreeModus,
    freigeschalteteRezepte,
    istVulcanus: aktivePlaneten.has('vulcanus'),
    rezeptAuswahl,
  }), [maschinenOverrides, globaleMaschinen, einstellungen.defaultMaschinenPerType,
       techtreeModus, freigeschalteteRezepte, aktivePlaneten, rezeptAuswahl]);

  const maschinenAuswahl = useMemo(
    () => baueMaschinenAuswahl(Object.keys(combined), maschinenAuswahlKontext),
    [combined, maschinenAuswahlKontext],
  );

  // Publish calculated machine list to BerechnungContext for FabrikPlaner
  const maschinenFuerPlaner = useMemo(() => {
    if (!Object.keys(combined).length) return [];
    const mQMulti = maschinenQualitaet?.maschinenMulti ?? 1;
    return Object.entries(combined)
      .filter(([id]) => rezeptFuerSchluessel(id, rezeptAuswahl) !== null)
      .map(([id, rateProSek]) => {
        const r = rezeptFuerSchluessel(id, rezeptAuswahl);
        return {
          id,
          name:       r.name,
          nameEn:     r.nameEn,
          maschine:   r.maschine,
          anzahl:     maschinenAnzahl(id, rateProSek, boni, modulBoni, mQMulti, maschinenAuswahl[id] ?? null, beaconConfigs[id] ?? null, rezeptAuswahl),
          rateProMin: rateProSek * 60,
          rateProSek,
        };
      });
  }, [combined, boni, modulBoni, maschinenQualitaet, maschinenAuswahl, beaconConfigs, rezeptAuswahl]);

  useEffect(() => {
    setMaschinenListe(maschinenFuerPlaner);
  }, [maschinenFuerPlaner, setMaschinenListe]);

  // Kurzfassung des Plans für den Seitentitel (siehe DokumentKopf).
  // Rezeptnamen kommen wie ueberall aus den generierten Locale-Daten.
  const planTitel = useMemo(() => {
    const teile = items
      .filter(i => i.id && i.mengeProMin > 0)
      .map(i => {
        const r = REZEPTE_MAP[i.rezeptOverride ?? i.id] ?? REZEPTE_MAP[i.id];
        const name = sprache === 'de' ? (r?.name ?? i.id) : (r?.nameEn ?? i.id);
        return `${name} ${i.mengeProMin}/min`;
      });
    if (!teile.length) return '';
    return teile.length > 2 ? `${teile[0]} +${teile.length - 1}` : teile.join(' + ');
  }, [items, sprache]);

  useEffect(() => {
    setPlanTitel(planTitel);
  }, [planTitel, setPlanTitel]);

  const aktiveMaschinen = useMemo(() => {
    const maschinen = new Set();
    for (const id of Object.keys(combined)) {
      const rezept = rezeptFuerSchluessel(id, rezeptAuswahl);
      if (rezept && rezept.zeit > 0) { maschinen.add(rezept.maschine); continue; }
      // Rohstoff: den gewählten Extraktor aufnehmen, damit er in der
      // Modulkonfiguration auftaucht. Ignorierte Rohstoffe bleiben aussen vor,
      // konsistent zur Miner-Tabelle.
      if (ignorierteItems.has(id)) continue;
      const moegliche = getExtraktorenFuer(id);
      if (!moegliche.length) continue;
      const gewaehlt = moegliche.find(m => m.id === minerOverrides[id])
        ?? getStandardExtraktor(id);
      if (gewaehlt && (gewaehlt.module_slots ?? 0) > 0) maschinen.add(gewaehlt.id);
    }
    return maschinen;
  }, [combined, minerOverrides, ignorierteItems, rezeptAuswahl]);

  const foerderband = FOERDERBAENDER_MAP[bandId] ?? null;
  const hasResult   = Object.keys(combined).length > 0;
  const hasSelected = items.some(i => i.id);
  const tx          = TX[sprache];

  const aktiviereVergleich = () => {
    setVergleichInitialA({
      items:              items.map(i => ({ ...i })),
      maschinenOverrides: { ...maschinenOverrides },
      beaconConfigs:      JSON.parse(JSON.stringify(beaconConfigs)),
    });
  };

  const handleSetupBUebernehmen = ({ items: newItems, maschinenOverrides: newMO, beaconConfigs: newBC }) => {
    setItems(newItems.map((it, i) => ({ ...it, key: keyRef.current + i + 1 })));
    keyRef.current += newItems.length + 1;
    setMaschinenOverrides(newMO);
    setBeaconConfigs(newBC);
    setVergleichInitialA(null);
  };

  if (vergleichInitialA) {
    return (
      <VergleichsAnsicht
        initialA={vergleichInitialA}
        onBeenden={() => setVergleichInitialA(null)}
        onSetupBUebernehmen={handleSetupBUebernehmen}
      />
    );
  }

  return (
    <div className="flex flex-col gap-8">
      <div className="flex items-stretch gap-2">
        <div className="flex-1 min-w-0">
          <PlanManager
            currentItems={items}
            onPlanLoad={onPlanLoad}
            sprache={sprache}
            ueberspringeInitialLoad={!!GETEILTER_PLAN}
          />
        </div>
        <SnapshotManager sprache={sprache} onReset={onReset} />
      </div>

      <section className="bg-gray-900 rounded-xl border border-gray-800 p-6">
        <div className="flex items-center justify-between mb-5">
          <h2 className="text-amber-400 font-bold text-base uppercase tracking-wide">
            {tx.konfigurieren}
          </h2>
          <div className="flex gap-2 flex-wrap">
            <button
              onClick={aktiviereVergleich}
              className="px-3 py-1.5 rounded-lg bg-gray-700 hover:bg-gray-600 text-gray-300 text-sm transition-colors border border-gray-600"
              title={sprache === 'de' ? 'Zwei Setups nebeneinander vergleichen' : 'Compare two setups side by side'}
            >
              ⚖️ {sprache === 'de' ? 'Vergleichen' : 'Compare'}
            </button>
            {hasResult && (
              <button
                onClick={() => setZeigeExport(true)}
                className="px-3 py-1.5 rounded-lg bg-gray-700 hover:bg-gray-600 text-gray-300 text-sm transition-colors border border-gray-600"
                title={sprache === 'de' ? 'Plan exportieren' : 'Export plan'}
              >
                📤 {sprache === 'de' ? 'Exportieren' : 'Export'}
              </button>
            )}
            {hasSelected && (
              <button
                onClick={teilePlan}
                className="px-3 py-1.5 rounded-lg bg-gray-700 hover:bg-gray-600 text-gray-300 text-sm transition-colors"
              >
                {linkKopiert ? tx.teilenKopiert : tx.teilenBtn}
              </button>
            )}
            {hasSelected && (
              <button
                onClick={resetAll}
                className="px-3 py-1.5 rounded-lg bg-gray-700 hover:bg-gray-600 text-gray-300 text-sm transition-colors"
              >
                {tx.zuruecksetzen}
              </button>
            )}
            <button
              onClick={addItem}
              className="px-3 py-1.5 rounded-lg bg-amber-500/20 hover:bg-amber-500/30 text-amber-300 border border-amber-500/40 text-sm font-medium transition-colors"
            >
              {tx.hinzufuegen}
            </button>
          </div>
        </div>

        <div className="flex flex-col gap-3">
          {items.map((item, idx) => (
            <div
              key={item.key}
              className="flex flex-wrap gap-4 items-end p-3 rounded-lg bg-gray-800/40 border border-gray-700/50"
            >
              {items.length > 1 && (
                <span className="text-xs text-gray-500 font-mono self-center w-5 text-center">
                  #{idx + 1}
                </span>
              )}
              <ProduktAuswahl ausgewaehltId={item.id} onAuswahl={id => updateId(item.key, id)} />
              {item.id && (() => {
                const rezepte = getVerfuegbareRezepte(item.id);
                if (rezepte.length <= 1) return null;
                return (
                  <div className="flex flex-col gap-1">
                    <label className="text-xs text-gray-400">{tx.rezept}</label>
                    <select
                      value={item.rezeptOverride ?? item.id}
                      onChange={e => updateRezeptOverride(item.key, e.target.value)}
                      className="bg-gray-800 border border-gray-600 text-white text-sm rounded-lg px-2 py-2 focus:outline-none focus:ring-1 focus:ring-amber-400 max-w-[220px]"
                    >
                      {rezepte.map(r => (
                        <option key={r.id} value={r.id}>
                          {sprache === 'de' ? r.name : r.nameEn}
                        </option>
                      ))}
                    </select>
                  </div>
                );
              })()}
              <MengenEingabe wert={item.mengeProMin} onChange={m => updateMenge(item.key, m)} />
              {items.length > 1 && (
                <button
                  onClick={() => removeItem(item.key)}
                  className="px-3 py-2 rounded-lg bg-gray-700 hover:bg-red-900/40 text-gray-400 hover:text-red-300 text-sm transition-colors"
                >
                  {tx.entfernen}
                </button>
              )}
            </div>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-4 mt-4 pt-4 border-t border-gray-700/50">
          <div className="flex items-center gap-2">
            <span className="text-sm text-gray-400">{tx.foerderband}:</span>
            <select
              value={bandId}
              onChange={e => setBandId(e.target.value)}
              className="bg-gray-700 border border-gray-600 text-white text-sm rounded-lg px-2 py-1.5 focus:outline-none focus:ring-1 focus:ring-amber-400"
            >
              {FOERDERBAENDER.map(b => (
                <option key={b.id} value={b.id}>
                  {sprache === 'de' ? b.name : b.nameEn}
                </option>
              ))}
            </select>
          </div>

          <QualityAuswahl />

          {hasResult && aktiveMaschinen.size > 0 && (
            <button
              onClick={() => setZeigeModule(v => !v)}
              className={`px-3 py-1.5 rounded-lg text-sm font-medium transition-colors border ${
                zeigeModule
                  ? 'bg-green-500/20 text-green-300 border-green-500/40'
                  : 'bg-gray-700 text-gray-300 border-gray-600 hover:bg-gray-600'
              }`}
            >
              ⚙ {tx.module}
            </button>
          )}
        </div>

        {zeigeModule && hasResult && (
          <div className="mt-4">
            <ModulAuswahl aktiveMaschinen={aktiveMaschinen} />
          </div>
        )}

        {!techtreeModus && (
          <GlobaleMaschinenAuswahl
            globaleMaschinen={globaleMaschinen}
            setGlobaleMaschine={setGlobaleMaschine}
            sprache={sprache}
            defaultMaschinenPerType={einstellungen.defaultMaschinenPerType}
          />
        )}
      </section>

      {hasResult ? (
        <section className="bg-gray-900 rounded-xl border border-gray-800 p-6">
          <div className="flex items-center gap-2 mb-5">
            {[
              { id: 'tabelle', label: tx.ansichtTabelle },
              { id: 'baum',    label: tx.ansichtBaum },
              { id: 'flow',    label: tx.ansichtFlow },
            ].map(a => (
              <button
                key={a.id}
                onClick={() => setAnsicht(a.id)}
                className={`px-3 py-1.5 rounded-lg text-sm font-medium transition-colors border ${
                  ansicht === a.id
                    ? 'bg-amber-500/20 text-amber-300 border-amber-500/40'
                    : 'bg-gray-800 text-gray-400 border-gray-700 hover:text-white hover:bg-gray-700'
                }`}
              >
                {a.label}
              </button>
            ))}
          </div>

          {ansicht === 'tabelle' && (
            <ErgebnisTabelle
              produktion={combined}
              perItem={perItem}
              foerderband={foerderband?.id !== 'keins' ? foerderband : null}
              maschinenAuswahl={maschinenAuswahl}
              onMaschinenOverrideChange={techtreeModus ? updateMaschinenOverride : null}
              beaconConfigs={beaconConfigs}
              onBeaconConfigChange={updateBeaconConfig}
              ignorierteItems={ignorierteItems}
              onToggleIgnoriertesItem={toggleIgnoriertesItem}
              minerOverrides={minerOverrides}
              onMinerOverrideChange={updateMinerOverride}
              ergiebigkeiten={ergiebigkeiten}
              onErgiebigkeitChange={updateErgiebigkeit}
              brennstoffWahl={brennstoffWahl}
              onBrennstoffWahlChange={updateBrennstoffWahl}
              rezeptWahlKontext={rezeptWahlKontext}
              onRezeptWahlChange={updateRezeptWahl}
              rezeptAuswahl={rezeptAuswahl}
              ueberschuss={ueberschuss}
              zyklenHinweise={zyklenHinweise}
            />
          )}
          {ansicht === 'baum' && (
            <ProduktionsBaum
              perItem={perItem}
              maschinenAuswahl={maschinenAuswahl}
              rezeptAuswahl={rezeptAuswahl}
            />
          )}
          {ansicht === 'flow' && (
            <FlowDiagramm
              combined={combined}
              perItem={perItem}
              ignorierteItems={ignorierteItems}
              rezeptAuswahl={rezeptAuswahl}
            />
          )}
        </section>
      ) : (
        <div className="flex flex-col items-center gap-4 mt-16 py-12 rounded-xl border border-dashed border-gray-800">
          <div className="text-5xl opacity-20 select-none">🏭</div>
          <p className="text-gray-400 font-semibold text-lg">{tx.leerTitel}</p>
          <p className="text-gray-600 text-sm">{tx.hinweis}</p>
        </div>
      )}

      {zeigeExport && (
        <ExportModal
          combined={combined}
          rezeptAuswahl={rezeptAuswahl}
          ueberschuss={ueberschuss}
          maschinenAuswahl={maschinenAuswahl}
          maschinenOverrides={maschinenOverrides}
          globaleMaschinen={globaleMaschinen}
          beaconConfigs={beaconConfigs}
          items={items}
          minerOverrides={minerOverrides}
          ergiebigkeiten={ergiebigkeiten}
          brennstoffWahl={brennstoffWahl}
          rezeptWahl={rezeptWahl}
          ignorierteItems={ignorierteItems}
          bandId={bandId}
          onClose={() => setZeigeExport(false)}
          sprache={sprache}
          foerderband={foerderband?.id !== 'keins' ? foerderband : null}
        />
      )}
    </div>
  );
}

function ForschungsTab({ sprache }) {
  const titel = sprache === 'de' ? 'Forschungsbaum' : 'Research Tree';
  return (
    <section className="flex-1 min-h-0 bg-gray-900 rounded-xl border border-gray-800 p-6 flex flex-col gap-4">
      <h2 className="flex-shrink-0 text-amber-400 font-bold text-base uppercase tracking-wide">
        {titel}
      </h2>
      <ForschungsBaum />
    </section>
  );
}

// Wrapper wird nur eingebunden wenn FEATURES.fabrikplaner === true.
// Der FabrikPlaner-Chunk kommt via React.lazy dynamisch nach.
function FabrikPlanerTab({ sprache }) {
  if (!FabrikPlaner) return null; // dead branch bei deaktiviertem Feature
  return (
    <section className="flex-1 min-h-0 bg-gray-900 rounded-xl border border-gray-800 overflow-hidden flex flex-col">
      <Suspense fallback={<div className="p-6 text-gray-500 text-sm">…</div>}>
        <FabrikPlaner sprache={sprache} />
      </Suspense>
    </section>
  );
}

// ── Kopfzeilen-Bedienelemente ────────────────────────────────────────────────
// Als eigene Komponenten, weil sie an zwei Stellen stehen: ab md in der
// Leiste rechts, darunter im Mehr-Menue. Gleiche Komponente heisst gleicher
// Zustand und gleiches Verhalten — kein zweiter Satz Knoepfe daneben.

function ModusUmschalter({ techtreeModus, setTechtreeModus, sprache }) {
  return (
    <div
      className="flex rounded-lg border border-gray-700 overflow-hidden text-xs font-bold"
      title={techtreeModus
        ? (sprache === 'de' ? 'Forschungsboni aktiv – beste erforschte Maschinen' : 'Research bonuses active – best researched machines')
        : (sprache === 'de' ? 'Alle Maschinen frei wählbar – keine Forschungsboni' : 'All machines freely selectable – no research bonuses')}
    >
      <button
        onClick={() => setTechtreeModus(true)}
        className={`px-2.5 py-1 transition-colors ${techtreeModus ? 'bg-amber-500/30 text-amber-300' : 'text-gray-500 hover:text-white hover:bg-gray-800'}`}
      >
        {sprache === 'de' ? '🔬 Techtree' : '🔬 Tech Tree'}
      </button>
      <button
        onClick={() => setTechtreeModus(false)}
        className={`px-2.5 py-1 transition-colors ${!techtreeModus ? 'bg-gray-600/40 text-gray-200' : 'text-gray-500 hover:text-white hover:bg-gray-800'}`}
      >
        {sprache === 'de' ? '🏭 Frei' : '🏭 Free'}
      </button>
    </div>
  );
}

function SprachUmschalter({ sprache, setSprache }) {
  return (
    <div className="flex rounded-lg border border-gray-700 overflow-hidden text-xs font-bold">
      <button
        onClick={() => setSprache('de')}
        className={`px-2.5 py-1 transition-colors ${sprache === 'de' ? 'bg-amber-500/30 text-amber-300' : 'text-gray-500 hover:text-white hover:bg-gray-800'}`}
      >
        DE
      </button>
      <button
        onClick={() => setSprache('en')}
        className={`px-2.5 py-1 transition-colors ${sprache === 'en' ? 'bg-amber-500/30 text-amber-300' : 'text-gray-500 hover:text-white hover:bg-gray-800'}`}
      >
        EN
      </button>
    </div>
  );
}

function ForschungsZaehler({ anzahlErforscht, erforschtLabel }) {
  return (
    <div className="flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-green-900/30 border border-green-700/40 text-xs">
      <span className="text-green-400 font-bold">{anzahlErforscht}</span>
      <span className="text-green-600">{erforschtLabel}</span>
    </div>
  );
}

function AppInner({ onReset }) {
  const [aktuellerTab, setAktuellerTab]         = useState('rechner');
  const [zeigeEinstellungen, setZeigeEinstellungen] = useState(false);
  const [zeigeInfo, setZeigeInfo]               = useState(false);
  // Nur unter md sichtbar: sammelt Planeten, Modus, Sprache, Zaehler und Info.
  const [mehrOffen, setMehrOffen]               = useState(false);
  const mehrRef = useRef(null);

  useEffect(() => {
    const handler = (e) => {
      if (e.key !== 'Escape') return;
      setZeigeEinstellungen(false);
      setMehrOffen(false);
    };
    document.addEventListener('keydown', handler);
    return () => document.removeEventListener('keydown', handler);
  }, []);

  // Mehr-Menue schliesst bei Klick daneben — gleiches Muster wie SnapshotManager.
  useEffect(() => {
    if (!mehrOffen) return;
    const close = (e) => { if (!mehrRef.current?.contains(e.target)) setMehrOffen(false); };
    document.addEventListener('mousedown', close);
    return () => document.removeEventListener('mousedown', close);
  }, [mehrOffen]);

  const { erforscht, infiniteLevels } = useForschung();
  const { sprache, setSprache } = useSprache();
  const { techtreeModus, setTechtreeModus } = useTechtree();
  // Gemeinsame Quelle mit der Filterleiste im Forschungs-Tab (ForschungsGrid).
  // Level-Gruppen zählen als 1 Einheit, nicht pro Level.
  const anzahlErforscht = useMemo(
    () => zaehleTechStats(erforscht, infiniteLevels).erforscht,
    [erforscht, infiniteLevels],
  );

  const tabs = TABS[sprache];
  const erforschtLabel = sprache === 'de' ? 'Technologien erforscht' : 'technologies researched';
  const subtitle = sprache === 'de' ? 'Factorio Produktionsrechner' : 'Factorio Production Calculator';

  // Robustheits-Guard: falls aktuellerTab aus irgendeiner Quelle (Storage-
  // Migration, Deep-Link, deaktiviertes Feature-Flag wie fabrikplaner) einen
  // Wert enthält, den die aktuelle Nav nicht mehr kennt, fallen wir auf
  // 'rechner' zurück statt einen leeren Screen zu rendern.
  const wirksamerTab = tabs.some(t => t.id === aktuellerTab) ? aktuellerTab : 'rechner';
  const isFullscreen = FULLSCREEN_TABS.has(wirksamerTab);

  return (
    <div className="h-screen flex flex-col bg-gray-950 text-white font-sans">
      <DokumentKopf />
      <ItemTooltip />
      {/* Unter md: kompaktes Logo, Icon-Navigation und ein Mehr-Menue. Ab md
          exakt das bisherige Layout. `min-w-0` an den flexiblen Kindern, damit
          nichts den Header ueber die Viewport-Breite hinausdrueckt. */}
      <header className="flex-shrink-0 bg-gray-900 border-b border-gray-800 px-3 md:px-6 py-3 md:py-4 flex items-center gap-2 md:gap-6">
        {/* min-w-0 laesst den Logo-Block schrumpfen. Unter md nimmt er dabei
            die ganze Verkleinerung auf (die Navigation ist dort shrink-0) und
            kuerzt den Titel per truncate; ab md schrumpfen beide gemeinsam wie
            bisher, der Titel bleibt vollstaendig. */}
        <div className="flex items-center gap-2 md:gap-3 min-w-0 md:min-w-auto">
          <button
            onClick={() => setZeigeEinstellungen(true)}
            className="text-2xl md:text-3xl hover:opacity-75 transition-opacity cursor-pointer leading-none flex-shrink-0"
            title={sprache === 'de' ? 'Einstellungen' : 'Settings'}
          >⚙️</button>
          <div className="min-w-0 md:min-w-auto">
            <h1 className="text-base md:text-xl font-bold text-amber-400 leading-tight truncate">FactoryPlanner</h1>
            <p className="hidden md:block text-xs text-gray-500">{subtitle}</p>
          </div>
        </div>

        {/* Unter md behaelt die Navigation ihre Breite und der Logo-Block
            daneben schrumpft (truncate) — sonst schnitte der letzte Tab ab.
            Ab md wieder schrumpfbar und ohne eigenen Scrollbereich, also
            unveraendert zum bisherigen Verhalten. */}
        <nav className="flex gap-0.5 md:gap-1 md:ml-6 flex-shrink-0 md:shrink overflow-x-auto md:overflow-x-visible">
          {tabs.map(tab => (
            <button
              key={tab.id}
              onClick={() => setAktuellerTab(tab.id)}
              title={tab.label}
              className={`
                flex-shrink-0 md:shrink px-2.5 md:px-4 py-2 rounded-lg text-sm font-medium transition-colors
                ${wirksamerTab === tab.id
                  ? 'bg-amber-500/20 text-amber-300 border border-amber-500/40'
                  : 'text-gray-400 hover:text-white hover:bg-gray-800'}
              `}
            >
              {/* Zwei getrennte Faelle statt Icon + zuschaltbarem Text: ab md
                  steht "⚙️ Rechner" wieder als EIN Textknoten da. Aufgeteilt
                  rendert die Emoji-Glyphe breiter und die Tabs waeren auf dem
                  Desktop um ~20 px gewachsen. */}
              <span className="md:hidden" aria-hidden="true">{tab.icon}</span>
              <span className="hidden md:inline">{`${tab.icon} ${tab.label}`}</span>
            </button>
          ))}
        </nav>

        {/* ab md: Leiste wie bisher */}
        <div className="ml-auto hidden md:flex items-center gap-3">
          <PlanetenAuswahl />
          <ModusUmschalter techtreeModus={techtreeModus} setTechtreeModus={setTechtreeModus} sprache={sprache} />
          <SprachUmschalter sprache={sprache} setSprache={setSprache} />
          <ForschungsZaehler anzahlErforscht={anzahlErforscht} erforschtLabel={erforschtLabel} />
          <button
            onClick={() => setZeigeInfo(true)}
            title={sprache === 'de' ? 'Was ist anders' : 'What is different'}
            className="w-7 h-7 flex items-center justify-center rounded-full border border-gray-700 text-gray-400 hover:text-amber-300 hover:border-amber-500/40 transition-colors text-sm font-bold leading-none"
          >
            i
          </button>
        </div>

        {/* unter md: dieselben Bedienelemente im Mehr-Menue */}
        <div className="ml-auto md:hidden relative flex-shrink-0" ref={mehrRef}>
          <button
            onClick={() => setMehrOffen(v => !v)}
            aria-expanded={mehrOffen}
            aria-label={sprache === 'de' ? 'Mehr' : 'More'}
            title={sprache === 'de' ? 'Mehr' : 'More'}
            className={`w-9 h-9 flex items-center justify-center rounded-lg border transition-colors text-lg leading-none ${
              mehrOffen
                ? 'bg-amber-500/20 text-amber-300 border-amber-500/40'
                : 'bg-gray-800 text-gray-300 border-gray-700 hover:text-white'
            }`}
          >
            ☰
          </button>

          {mehrOffen && (
            <div className="absolute right-0 top-full mt-2 z-50 w-64 max-w-[calc(100vw-1.5rem)] flex flex-col gap-3 p-3 rounded-xl bg-gray-900 border border-gray-700 shadow-xl">
              <div className="flex flex-col gap-1.5">
                <span className="text-[11px] uppercase tracking-wide text-gray-500">
                  {sprache === 'de' ? 'Planeten' : 'Planets'}
                </span>
                <PlanetenAuswahl />
              </div>
              <div className="flex flex-col gap-1.5">
                <span className="text-[11px] uppercase tracking-wide text-gray-500">
                  {sprache === 'de' ? 'Modus' : 'Mode'}
                </span>
                <ModusUmschalter techtreeModus={techtreeModus} setTechtreeModus={setTechtreeModus} sprache={sprache} />
              </div>
              <div className="flex flex-col gap-1.5">
                <span className="text-[11px] uppercase tracking-wide text-gray-500">
                  {sprache === 'de' ? 'Sprache' : 'Language'}
                </span>
                <SprachUmschalter sprache={sprache} setSprache={setSprache} />
              </div>
              <ForschungsZaehler anzahlErforscht={anzahlErforscht} erforschtLabel={erforschtLabel} />
              <button
                onClick={() => { setZeigeInfo(true); setMehrOffen(false); }}
                className="flex items-center gap-2 px-2.5 py-2 rounded-lg border border-gray-700 text-gray-300 hover:text-amber-300 hover:border-amber-500/40 transition-colors text-sm"
              >
                <span className="w-5 h-5 flex items-center justify-center rounded-full border border-gray-600 text-xs font-bold leading-none">i</span>
                {sprache === 'de' ? 'Was ist anders' : 'What is different'}
              </button>
            </div>
          )}
        </div>
      </header>

      <main
        className={`flex-1 min-h-0 max-w-screen-xl mx-auto w-full px-4 ${
          isFullscreen
            ? 'overflow-hidden py-4 flex flex-col'
            : 'overflow-auto py-8'
        }`}
      >
        {wirksamerTab === 'rechner'      && <RechnerTab      sprache={sprache} onReset={onReset} />}
        {wirksamerTab === 'optimierung'  && <ModulOptimierung />}
        {wirksamerTab === 'qualitaet'   && <QualityRechner />}
        {wirksamerTab === 'forschung'    && <ForschungsTab    sprache={sprache} />}
        {FEATURES.fabrikplaner && wirksamerTab === 'fabrikplaner' && <FabrikPlanerTab sprache={sprache} />}

        {!isFullscreen && (
          <footer className="mt-12 pt-4 border-t border-gray-800 text-center text-xs text-gray-500 flex flex-wrap items-center justify-center gap-4">
            <span>
              {sprache === 'de' ? 'Erstellt von' : 'Made by'}{' '}
              <a
                href="https://github.com/Tauli89"
                target="_blank"
                rel="noopener noreferrer"
                className="text-amber-400 hover:text-amber-300 transition-colors"
              >
                Tauli89
              </a>
            </span>
            <span className="text-gray-700">·</span>
            <span>
              {sprache === 'de' ? 'Kein offizielles Factorio-Produkt' : 'Not an official Factorio product'}
            </span>
            <span className="text-gray-700">·</span>
            <span title={sprache === 'de' ? 'Datenstand abgeglichen aus data-raw-dump.json (base + space-age + quality + elevated-rails)' : 'Data pulled from data-raw-dump.json (base + space-age + quality + elevated-rails)'}>
              {sprache === 'de' ? 'Datenstand: Factorio 2.1 (Experimental)' : 'Data: Factorio 2.1 (experimental)'}
            </span>
            <span className="text-gray-700">·</span>
            <a
              href="https://ko-fi.com"
              target="_blank"
              rel="noopener noreferrer"
              className="text-amber-400 hover:text-amber-300 transition-colors"
            >
              ☕ Ko-fi
            </a>
            <span className="text-gray-700">·</span>
            <a
              href="https://github.com/Tauli89/factory-planner"
              target="_blank"
              rel="noopener noreferrer"
              className="text-amber-400 hover:text-amber-300 transition-colors"
            >
              GitHub
            </a>
          </footer>
        )}
      </main>

      {zeigeEinstellungen && (
        <EinstellungenModal onClose={() => setZeigeEinstellungen(false)} />
      )}

      {zeigeInfo && (
        <InfoModal onClose={() => setZeigeInfo(false)} />
      )}
    </div>
  );
}

export default function App() {
  const [resetKey, setResetKey] = useState(0);
  const doReset = () => setResetKey(k => k + 1);

  return (
    <SprachProvider>
      <TechtreeProvider>
      <Fragment key={resetKey}>
        <EinstellungenProvider>
          <ForschungProvider>
            <ModulProvider>
              <QualityProvider>
                <BerechnungProvider>
                  <TooltipProvider>
                    <PlanetenProvider>
                      <AppInner onReset={doReset} />
                    </PlanetenProvider>
                  </TooltipProvider>
                </BerechnungProvider>
              </QualityProvider>
            </ModulProvider>
          </ForschungProvider>
        </EinstellungenProvider>
      </Fragment>
      </TechtreeProvider>
    </SprachProvider>
  );
}
