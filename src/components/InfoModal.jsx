import { useEffect } from 'react';
import { useSprache } from '../context/SprachContext';
import { INFO_TEXTE, INFO_LINKS } from '../content/infoTexte';
import metaGen from '../data/generated/_meta.json' with { type: 'json' };

/**
 * Info-Dialog "Was ist anders".
 *
 * Bewusst ein Dialog und kein fuenfter Tab: die Kopfzeile traegt schon vier
 * Tabs, Planetenwahl, Modus- und Sprachumschalter. Ein Info-Text ist nichts,
 * woran man arbeitet — er gehoert neben die Einstellungen (gleiches Muster,
 * gleicher Aufbau wie EinstellungenModal).
 *
 * Der Inhalt steht in src/content/infoTexte.js und wird hier nur gerendert.
 * Der Datenstand kommt aus den generierten Daten, nicht aus dem Text.
 */

// "Factorio 2.1.12 (build 87038) — data-raw-dump.json" → "Factorio 2.1.12"
function datenstand() {
  const roh = metaGen._meta?.generatedFrom ?? '';
  return roh.split('(')[0].trim() || roh;
}

function Abschnitt({ titel, children }) {
  return (
    <section className="flex flex-col gap-0.5">
      <h3 className="text-xs font-semibold text-amber-400/90 uppercase tracking-wide">{titel}</h3>
      <div className="text-sm text-gray-300 leading-snug">{children}</div>
    </section>
  );
}

export default function InfoModal({ onClose }) {
  const { sprache } = useSprache();
  const t = (eintrag) => eintrag?.[sprache] ?? eintrag?.de ?? '';

  useEffect(() => {
    const handler = (e) => { if (e.key === 'Escape') onClose(); };
    document.addEventListener('keydown', handler);
    return () => document.removeEventListener('keydown', handler);
  }, [onClose]);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4"
      style={{ background: 'rgba(0,0,0,0.75)' }}
      onClick={e => { if (e.target === e.currentTarget) onClose(); }}
      role="dialog"
      aria-modal="true"
    >
      <div
        className="bg-gray-900 border border-gray-700 rounded-xl w-full max-w-xl flex flex-col"
        style={{ maxHeight: '85vh' }}
      >
        {/* Header */}
        <div className="flex items-center justify-between px-5 py-4 border-b border-gray-700 flex-shrink-0">
          <div>
            <h2 className="text-amber-400 font-bold text-base">ℹ {t(INFO_TEXTE.titel)}</h2>
            <p className="text-xs text-gray-500 mt-0.5">{t(INFO_TEXTE.einleitung)}</p>
          </div>
          <button
            onClick={onClose}
            className="text-gray-400 hover:text-white text-xl leading-none transition-colors px-1"
            aria-label={sprache === 'de' ? 'Schließen' : 'Close'}
          >
            ✕
          </button>
        </div>

        {/* Body */}
        <div className="flex flex-col gap-3 px-5 py-4 overflow-y-auto flex-1">
          {INFO_TEXTE.abschnitte.map(a => (
            <Abschnitt key={a.id} titel={t(a.titel)}>
              {t(a.text).replace('{version}', datenstand())}
            </Abschnitt>
          ))}

          <Abschnitt titel={t(INFO_TEXTE.nichtEnthaltenTitel)}>
            <ul className="flex flex-col gap-0.5 list-none">
              {INFO_TEXTE.nichtEnthalten.map((e, i) => (
                <li key={i} className="flex gap-2">
                  <span className="text-gray-600 select-none">–</span>
                  <span>{t(e)}</span>
                </li>
              ))}
            </ul>
          </Abschnitt>
        </div>

        {/* Footer */}
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 px-5 py-3 border-t border-gray-700 flex-shrink-0 text-xs text-gray-500">
          <a
            href={INFO_LINKS.github}
            target="_blank"
            rel="noopener noreferrer"
            className="text-amber-400 hover:text-amber-300 transition-colors"
          >
            GitHub · {t(INFO_TEXTE.footer.github)}
          </a>
          <a
            href={INFO_LINKS.kofi}
            target="_blank"
            rel="noopener noreferrer"
            className="text-amber-400 hover:text-amber-300 transition-colors"
          >
            ☕ Ko-fi · {t(INFO_TEXTE.footer.kofi)}
          </a>
          <span className="basis-full sm:basis-auto">{t(INFO_TEXTE.footer.disclaimer)}</span>
        </div>
      </div>
    </div>
  );
}
