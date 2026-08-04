# src/fabrikplaner/

**Status: Konserviert, deaktiviert.** Der Fabrikplaner wird separat neu
entwickelt. Der bisherige React-Flow-basierte Stand liegt hier vollständig
und lauffähig — Aktivierung durch Flippen eines Flags.

## Aktivieren / Deaktivieren

Genau ein Flag entscheidet:

```js
// src/config/features.js
export const FEATURES = Object.freeze({
  fabrikplaner: false,   // → auf true setzen, um den Tab wieder anzuzeigen
});
```

Bei `false`:
- Der Tab erscheint nicht in der Navigation (`TABS` in `App.jsx`).
- Der Chunk `dist/assets/fabrikplaner-*.js` wird zwar noch gebaut, aber im
  Browser nie angefragt (keine Suspense-Grenze rendert).
- `BerechnungContext.maschinenListe` wird vom Rechner-Tab weiterhin befüllt
  (harmlos; kein Konsument liest sie).

Bei `true`:
- Tab-Eintrag `🏗️ Fabrikplaner` / `🏗️ Factory Planner` erscheint als 5. Tab.
- Der Chunk wird beim ersten Öffnen dynamisch geladen (React.lazy).
- `FabrikPlaner` konsumiert `maschinenListe` und rendert das React-Flow-Canvas.

## Vollsicherung

Der zuletzt gepushte Zustand vor der Deaktivierung liegt auf Branch
`fabrikplaner-legacy` (Remote `origin`). Wenn hier tiefer eingegriffen wird
oder Dateien versehentlich verloren gehen: dort ist die Referenz.

## Ordner-Inhalt

| Datei | Zweck | Zeilen |
|---|---|---|
| `FabrikPlaner.jsx` | Haupt-Komponente (Canvas + Sidebar + Export-Panel) | ~795 |
| `MaschinenNode.jsx` | Custom React-Flow-Node für eine Maschine | ~100 |
| `blueprintExport.js` | Konverter React-Flow-Graph → Factorio-Blueprint-String / JSON | ~184 |
| `index.js` | Barrel-Export (einziger erlaubter Einstiegspunkt) | — |

## Andock-Schnittstelle Rechner → Fabrikplaner

Der Rechner-Tab publiziert eine berechnete Maschinenliste in den
`BerechnungContext`, aus dem der Fabrikplaner sie liest. Diese Grenze bleibt
stabil, damit die Neuentwicklung nur diesen Vertrag erfüllen muss.

**Producer:** `src/App.jsx` (Rechner-Tab)
```js
setMaschinenListe(maschinenFuerPlaner);
```

**Consumer:** `src/fabrikplaner/FabrikPlaner.jsx`
```js
const { maschinenListe } = useBerechnung();
```

**Element-Shape (ein Eintrag der Liste):**
```ts
{
  id:         string,          // Rezept-ID, z. B. "electronic-circuit"
  name:       string,          // deutscher Anzeigename (Rezept)
  nameEn:     string,          // englischer Anzeigename
  maschine:   string,          // abstrakter Maschinen-Typ, z. B. "assembler"
                               // (Werte von MASCHINEN aus src/data/recipes.js)
  anzahl:     number | null,   // aufgerundete Maschinenanzahl (aus maschinenAnzahl())
  rateProMin: number,          // gesamtes Item-Aufkommen pro Minute
  rateProSek: number,          // dito, pro Sekunde
}
```

Zusatzdaten, die der Fabrikplaner heute noch selbst aus Kontexten holt und
die für die Neuentwicklung ebenfalls verfügbar bleiben:

- `FOERDERBAENDER`, `FOERDERBAENDER_MAP` — `src/data/belts.js`
- Rezept-/Item-Auflösung — `src/data/gamedata-adapter.js`
  (`REZEPTE_MAP`, `REZEPT_ZU_ITEM_ID`, `getItemName`)
- ELK-Auto-Layout — `src/utils/elkLayout.js`
  (wird auch vom Forschungs-Tab genutzt und bleibt shared)

## Was war noch offen

Aus `memory/project_status.md` (Stand 2026-08-04): echtes Tile-Grid (32×32 px)
nicht implementiert, Inserter/Belt-Tiles fehlen, kein Undo/Redo, kein
Copy/Paste. Für den kommenden Rewrite Ausgangspunkt statt Fortsetzung.

## Persistenz-Status

Der Fabrikplaner hatte **keinen eigenen localStorage-Zustand** — weder das
Canvas-Layout (Node-Positionen, Edges) noch die importierten Maschinen
wurden persistiert. Der Zustand lebte nur im React-State und wurde bei
jedem App-Reload aus `BerechnungContext.maschinenListe` neu aufgebaut.
Der Rewrite fängt hier bei null an; es gibt keine Legacy-Daten zu
migrieren.

Falls die Neuentwicklung Storage einführt: eigene `factoryplanner_*_v2`
oder ähnliche Keys nutzen, damit ein späterer Downgrade den alten Zustand
nicht falsch interpretiert.

## Bundle-Effekt

Mit `FEATURES.fabrikplaner = false` (Stand des Deaktivierungs-Commits):

- Haupt-JS-Bundle: **−33.4 KB** (2474 → 2441 KB)
- Kein `fabrikplaner-*.css` (xyflow-Styles bleiben über `src/index.css`
  global geladen, weil `ForschungsBaum` sie ohnehin braucht)
- `fabrikplaner-*.js` (35 KB, gzip 12 KB) existiert als Chunk in `dist/`,
  wird aber im Browser nie angefragt

**Wichtig:** React Flow selbst (`@xyflow/react`) und `elkjs` bleiben im
Haupt-Bundle, weil sie vom Forschungs-Tab (`ForschungsBaum`) genutzt werden.
Vollständige React-Flow-Entfernung wäre nur nach Rewrite von `ForschungsBaum`
möglich.

## Import-Regel

Alles außerhalb dieses Ordners darf **nur** `import(...'./fabrikplaner')`
oder `import ... from './fabrikplaner'` verwenden. Kein direkter Zugriff
auf `./fabrikplaner/FabrikPlaner.jsx` etc. — sonst umgeht das den Barrel und
verhindert das saubere Code-Splitting.
