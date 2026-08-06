import { useEffect } from 'react';
import { useSprache } from '../context/SprachContext';
import { useBerechnung } from '../context/BerechnungContext';

/**
 * Haelt Seitentitel, <html lang> und die Meta-Beschreibung auf der gewaehlten
 * Sprache. Bis hierher standen alle drei fest auf Deutsch, auch im EN-Modus.
 *
 * Die Tags in index.html bleiben der Stand fuer Scraper ohne JavaScript
 * (Google, Reddit, Discord). Was hier passiert, sieht nur, wer die App
 * wirklich oeffnet — dort soll es der Sprachwahl folgen.
 *
 * Der Titel nimmt den aktuellen Plan mit auf, damit mehrere offene Tabs
 * unterscheidbar sind. `planTitel` kommt aus dem BerechnungContext, den der
 * Rechner-Tab ohnehin fuellt — keine zweite Quelle daneben.
 */

const TX = {
  de: {
    titel:       'FactoryPlanner – Factorio Produktionsrechner',
    beschreibung:'Produktionsrechner für Factorio (Vanilla + Space Age). Alle Werte und Namen kommen direkt aus den Spieldateien: Maschinen, Module, Forschung, Verschmutzung und Brennstoffbedarf.',
  },
  en: {
    titel:       'FactoryPlanner – Factorio Production Calculator',
    beschreibung:'Production calculator for Factorio (vanilla + Space Age). All values and names are generated straight from the game files: machines, modules, research, pollution and fuel demand.',
  },
};

function setzeMeta(selektor, attribut, wert, erzeuge) {
  let tag = document.head.querySelector(selektor);
  if (!tag) {
    tag = erzeuge();
    document.head.appendChild(tag);
  }
  tag.setAttribute(attribut, wert);
}

export default function DokumentKopf() {
  const { sprache } = useSprache();
  const { planTitel } = useBerechnung();
  const tx = TX[sprache] ?? TX.de;

  useEffect(() => {
    document.documentElement.lang = sprache;

    const titel = planTitel ? `${planTitel} · FactoryPlanner` : tx.titel;
    document.title = titel;

    setzeMeta('meta[name="description"]', 'content', tx.beschreibung,
      () => Object.assign(document.createElement('meta'), { name: 'description' }));

    // og:title/og:description mitziehen: fuer Scraper irrelevant, aber so
    // stimmt der Kopf in sich, wenn jemand die Seite im Browser inspiziert.
    for (const [selektor, property, wert] of [
      ['meta[property="og:title"]',       'og:title',       tx.titel],
      ['meta[property="og:description"]', 'og:description', tx.beschreibung],
      ['meta[property="og:locale"]',      'og:locale',      sprache === 'de' ? 'de_DE' : 'en_US'],
    ]) {
      setzeMeta(selektor, 'content', wert, () => {
        const tag = document.createElement('meta');
        tag.setAttribute('property', property);
        return tag;
      });
    }
  }, [sprache, planTitel, tx]);

  return null;
}
