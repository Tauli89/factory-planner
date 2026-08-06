# Analyse — Rezepte mit mehreren Ausgängen (Ölverarbeitung & Co.)

**Stand:** 2026-08-06 · Datenbasis Factorio 2.1.12 (build 87038), Commit `f78ff24`
**Status:** reine Analyse, kein Produktionscode geändert.
**Messskript:** `tools/zzz-analyse-mehrfach.mjs` (Wegwerf, nicht committet).
Alle Zahlen unten sind mit den echten App-Funktionen bzw. gegen den Rohdump
gemessen, nicht geschätzt.

---

## Kurzfassung

Die Datenlage ist **besser als erwartet**: die Pipeline speichert alle Ausgänge
je Rezept. Verloren geht die Information erst eine Ebene später, im Adapter
(`ergibt = results[0].amount`).

Der eigentliche Grund für den Kettenabbruch ist ein anderer als vermutet: Die
BFS sucht das Rezept zu einem Produkt **über die Gleichheit von Rezept-ID und
Item-ID** (`REZEPTE_MAP[id]`). Es gibt kein Rezept namens `petroleum-gas` —
also endet die Kette. Das ist unabhängig davon, wie viele Ausgänge ein Rezept
hat.

Dabei sind zwei Dinge aufgefallen, die **heute schon falsche Zahlen liefern**
bzw. die Umsetzung gefährden:

1. **Live-Bug (Abschnitt 2.3):** Wählt der Nutzer im Rezept-Dropdown ein
   Mehrfach-Ausgang-Rezept, rechnet die App mit dem Ausgang `results[0]` als
   Teiler. Für „Erweiterte Ölverarbeitung" auf Flüssiggas ergibt das
   **400 statt 181,8 Rohöl/min — Faktor 2,2 zu hoch**, ohne jede Warnung.
2. **Datenverlust (Abschnitt 1.3):** Der 2.1-Dump nennt Wahrscheinlichkeiten
   `shared_probability` / `independent_probability`. `normResults()` liest
   ausschließlich `probability` — ein Feld, das in diesem Dump **kein einziges
   Mal** vorkommt. Alle Wahrscheinlichkeiten und alle Katalysator-Angaben
   (`ignored_by_productivity`) werden still verworfen, bei 21 erreichbaren
   Rezepten.

Empfehlung in einem Satz: **Stufe 1 lohnt sich und reicht** — aber nur als
*opt-in* pro Item, weil 7 der betroffenen Items (u. a. Wasser, Eisenerz, Kohle)
heute völlig korrekt als Rohstoff geführt werden und eine automatische
Auflösung sie kaputtmachen würde. Details in Abschnitt 5.

---

## 1. IST-Zustand der Datenlage

### 1.1 Die Pipeline wirft Nebenprodukte NICHT weg

`tools/extract-data.mjs:202` (`normResults`) bildet die komplette Ergebnisliste
ab, `buildRecipes` (Zeile 313) schreibt sie unverändert nach
`generated/recipes.json`:

```js
function normResults(list) {
  return (Array.isArray(list) ? list : []).map(r => ({
    type:   r.type ?? 'item',
    item:   r.name ?? r[0],
    amount: r.amount ?? r[1] ?? 1,
    ...(r.probability != null && r.probability !== 1 ? { probability: r.probability } : {}),
  }));
}
```

Beleg aus `generated/recipes.json`:

```
advanced-oil-processing   in: water×50, crude-oil×100
                          out: heavy-oil×25, light-oil×45, petroleum-gas×55
coal-liquefaction         in: coal×10, heavy-oil×25, steam×50
                          out: heavy-oil×90, light-oil×20, petroleum-gas×10
```

**Der Verlust passiert im Adapter**, `src/data/gamedata-adapter.js:155-171`:

```js
const mainResult = r.results[0];
...
return { id: r.id, ..., ergibt: mainResult?.amount ?? 1, zutaten, ... };
```

Das App-Rezeptobjekt kennt nur noch **eine Zahl** (`ergibt`) und **kein Feld für
das Produkt**, zu dem sie gehört. Für `advanced-oil-processing` ist
`ergibt = 25` — die Menge Schweröl. Licht­öl und Flüssiggas existieren für die
Berechnung nicht.

Positiv: `ITEM_TO_REZEPTE_IDS` (`gamedata-adapter.js:192`) wird bereits über
**alle** `results` gebaut und kennt die Nebenprodukte:

```
petroleum-gas → advanced-oil-processing, basic-oil-processing,
                coal-liquefaction, light-oil-cracking
```

Die Zuordnung Item→Rezepte ist also schon da; nur die Mengenrechnung nutzt sie
nicht.

### 1.2 Wie viele Rezepte haben mehr als einen Ausgang?

Gemessen über `generated/recipes.json` (320 Rezepte nach `isJunkRecipe`-Filter)
und den Rohdump (662 Rezepte).

| Kategorie | in der App erreichbar | im Rohdump |
|---|---:|---:|
| `crushing` (Vulcanus/Asteroiden) | 9 | 9 |
| `organic` (Gleba) | 4 | 4 |
| `oil-processing` | 2 | 2 |
| `centrifuging` | 2 | 2 |
| `metallurgy` (Lava) | 2 | 2 |
| `chemistry` | 1 | 1 |
| `cryogenics` | 1 | 1 |
| `electromagnetics` | 1 | 1 |
| `recycling` | **0** | 199 |
| `crafting-with-fluid` (Barrel) | **0** | 9 |
| **Summe** | **22** | **230** |

Die 208 fehlenden sind der bewusste `isJunkRecipe`-Filter
(`extract-data.mjs:179`): 199 `*-recycling` + 9 Barrel-Rezepte. **Schrott­ver­wertung
(Fulgora) ist damit heute gar nicht Teil des Problems** — sie ist komplett
ausgeblendet. Das ist eine eigene, größere Entscheidung (siehe `tools/README.md`,
„Bewusst nicht integriert") und gehört nicht in Stufe 1.

Die konkreten 22:

```
crushing         advanced-carbonic-asteroid-crushing, advanced-metallic-asteroid-crushing,
                 advanced-oxide-asteroid-crushing, carbonic-asteroid-crushing,
                 carbonic-asteroid-reprocessing, metallic-asteroid-crushing,
                 metallic-asteroid-reprocessing, oxide-asteroid-crushing,
                 oxide-asteroid-reprocessing
organic          copper-bacteria, iron-bacteria, jellynut-processing, yumako-processing
oil-processing   advanced-oil-processing, coal-liquefaction
centrifuging     kovarex-enrichment-process, uranium-processing
metallurgy       molten-copper-from-lava, molten-iron-from-lava
chemistry        ammoniacal-solution-separation
cryogenics       cryogenic-science-pack
electromagnetics quantum-processor
```

### 1.3 Wahrscheinlichkeiten — hier fehlt echt etwas

`generated/recipes.json` enthält **0 Rezepte mit `probability`**. Das ist kein
Zeichen dafür, dass es keine gibt, sondern ein Lesefehler: Factorio 2.1 benutzt
das Feld `probability` nicht mehr. Der Dump schreibt stattdessen:

| Dump-Feld | Vorkommen gesamt | davon App-erreichbar | Bedeutung |
|---|---:|---:|---|
| `independent_probability` | 100 | 10 | Ausgang erscheint unabhängig mit p |
| `shared_probability` `{min,max}` | 23 | 11 | Ausgänge teilen sich ein Los; p = max−min |
| `ignored_by_productivity` | 7 | 7 | Katalysator-Anteil, kein Netto-Ertrag |
| `ignored_by_stats` | 134 | 17 | nur Statistik-Kosmetik, für uns irrelevant |
| `percent_spoiled` | 1 | 1 | Verderb-Anteil (Gleba) |
| `extra_count_fraction` | 613 | 0 | nur bei gefilterten Rezepten |

`normResults` liest keines davon. **Alle Wahrscheinlichkeiten werden still
verworfen.** 21 erreichbare Rezepte sind betroffen. Beispiele im Rohdump:

```json
uranium-processing
  {"name":"uranium-235","shared_probability":{"min":0,"max":0.007},"amount":1}
  {"name":"uranium-238","shared_probability":{"min":0.007,"max":1},"amount":1}

yumako-processing
  {"name":"yumako-seed","amount":1,"independent_probability":0.02}
  {"name":"yumako-mash","amount":2}

metallic-asteroid-crushing
  {"name":"iron-ore","amount":20}
  {"name":"metallic-asteroid-chunk","amount":1,"independent_probability":0.3,"ignored_by_stats":1}

kovarex-enrichment-process
  {"name":"uranium-235","amount":41,"ignored_by_stats":40,"ignored_by_productivity":40}
  {"name":"uranium-238","amount":2,"ignored_by_stats":2,"ignored_by_productivity":2}
```

**Wie müsste gerechnet werden?** Der Erwartungswert je Zyklus:

- `independent_probability p` → `effektiv = amount × p`
  (Yumako-Samen: 1 × 0,02 = 0,02 Samen/Zyklus)
- `shared_probability {min,max}` → `effektiv = amount × (max − min)`
  (U-235: 1 × 0,007 = 0,007; U-238: 1 × 0,993)
- ohne Feld → `effektiv = amount`

Für einen Durchsatzrechner ist der Erwartungswert genau richtig: über viele
Zyklen ist er der tatsächliche Durchsatz. Das ist dieselbe Logik, die die App
bei der Bergbau-Produktivität schon anwendet.

`ignored_by_productivity` ist etwas anderes und darf **nicht** als
Wahrscheinlichkeit behandelt werden: es markiert den Katalysator-Anteil, der
wieder hineingeht. Kovarex gibt 41 U-235 aus, verlangt 40 herein — der Netto-Ertrag
ist 1. Die Zahl gehört in die Zutatenrechnung, nicht in die Ausgangsrechnung.

> **Befund für sich genommen:** Dieser Lesefehler existiert unabhängig von
> Mehrfach-Ausgängen und ist ein eigener, kleiner Fix in der Pipeline
> (`normResults` + ein Assert). Er sollte **vor** Stufe 1 erledigt werden,
> sonst rechnet Stufe 1 mit falschen Mengen für Gleba und Asteroiden weiter.

---

## 2. IST-Zustand der Berechnung

### 2.1 Wo die BFS entscheidet — und warum sie bei Flüssiggas endet

`src/utils/berechnung.js:106-128`:

```js
export function berechneProduktion(rootId, rootRate, akkumulator = {}, modulBoni = {}, rezeptOverrides = {}, ignorierteItems = null) {
  let pending = { [rootId]: rootRate };
  while (Object.keys(pending).length > 0) {
    const nextPending = {};
    for (const [id, rate] of Object.entries(pending)) {
      akkumulator[id] = (akkumulator[id] ?? 0) + rate;
      if (ignorierteItems?.has(id)) continue;
      const rezeptId = rezeptOverrides[id] ?? id;      // ← HIER
      const rezept   = REZEPTE_MAP[rezeptId];          // ← HIER
      if (!rezept || rezept.zeit === 0) continue;      // ← Kette endet
      ...
      for (const zutat of rezept.zutaten) {
        if (zutat.id === id) continue;
        const zutatRate = (zutat.menge / rezept.ergibt) * rate * ingredientFaktor;
        nextPending[zutat.id] = (nextPending[zutat.id] ?? 0) + zutatRate;
      }
    }
    pending = nextPending;
  }
  return akkumulator;
}
```

Zwei Zeilen tragen die ganze Annahme:

- **`rezeptOverrides[id] ?? id`** — das Rezept für ein Produkt ist das Rezept,
  *dessen ID gleich der Item-ID ist*. Es gibt keinen Lookup „welches Rezept
  produziert dieses Item".
- **`rezept.ergibt`** — der Teiler ist eine einzelne Zahl ohne Bezug zum Produkt.

Gemessen:

```
REZEPTE_MAP['petroleum-gas']  → nicht vorhanden   → Kette endet
REZEPTE_MAP['light-oil']      → nicht vorhanden   → Kette endet
REZEPTE_MAP['heavy-oil']      → nicht vorhanden   → Kette endet
REZEPTE_MAP['plastic-bar']    → vorhanden, ergibt=2
```

Integrierter Schaltkreis 60/min, mit den echten App-Funktionen gerechnet:

```
processing-unit         60.00/min   Rezept da
electronic-circuit    1440.00/min   Rezept da
advanced-circuit       120.00/min   Rezept da
sulfuric-acid          300.00/min   Rezept da
plastic-bar            240.00/min   Rezept da
sulfur                  30.00/min   Rezept da
petroleum-gas         2850.00/min   ROHSTOFF ← Kette endet
water                 1050.00/min   ROHSTOFF
iron-ore              1446.00/min   ROHSTOFF
coal                   120.00/min   ROHSTOFF
copper-ore            2400.00/min   ROHSTOFF
```

Der Befund ist damit reproduziert (2850/min statt der im Auftrag genannten
1200 — dort war offenbar nur der Kunststoff-Zweig im Plan; die Größenordnung
und die Ursache sind dieselbe).

**Wichtig:** Das ist kein Mehrfach-Ausgang-Problem. Auch
`basic-oil-processing` — ein Rezept mit *einem* Ausgang — würde nicht gefunden,
weil es nicht `petroleum-gas` heißt. Das Mehrfach-Ausgang-Thema kommt erst
dazu, sobald man den Lookup repariert: dann muss man entscheiden, was mit den
anderen beiden Ausgängen passiert.

### 2.2 Wie groß ist die Lücke wirklich?

Gemessen: **288 Items** haben mindestens ein herstellendes Rezept.
**29 davon** haben kein gleichnamiges Rezept und enden deshalb als Rohstoff.
Diese 29 zerfallen in zwei sehr verschiedene Gruppen:

**A — 7 Items, die heute völlig korrekt Rohstoff sind** (sie haben einen
Abbauweg, `hatAbbauQuelle() === true`):

```
iron-ore    ← advanced-metallic-asteroid-crushing, metallic-asteroid-crushing
copper-ore  ← advanced-metallic-asteroid-crushing
heavy-oil   ← advanced-oil-processing, coal-liquefaction, simple-coal-liquefaction
calcite     ← advanced-oxide-asteroid-crushing
coal        ← coal-synthesis
water       ← ice-melting, steam-condensation
stone       ← molten-copper-from-lava, molten-iron-from-lava
```

Würde man den Lookup „einfach reparieren", käme **Wasser aus Eis-Schmelzen und
Eisenerz aus Asteroiden-Zerkleinerung**. Das wäre eine schwere Regression: die
gesamte Miner-Rechnung (Stichproben 11/13) hängt daran, dass diese Items
Rohstoffe sind.

**B — 22 Items, bei denen die Kette wirklich abbricht:**

```
petroleum-gas, light-oil, steam, ice, ammonia, spoilage, molten-copper,
molten-iron, fluoroketone-hot, fluoroketone-cold, raw-fish, jelly,
jellynut-seed, yumako-mash, yumako-seed, uranium-235, uranium-238,
nutrients, solid-fuel, metallic-asteroid-chunk, carbonic-asteroid-chunk,
oxide-asteroid-chunk
```

Zwei Bekannte tauchen hier wieder auf: **`nutrients` und `solid-fuel`** — die
Brennstoffe aus der Verbrenner-Session, die heute die Markierung
„Herstellungskette nicht mitberechnet" tragen. Stufe 1 würde genau diese Lücke
schließen; das berührt eine frühere Entscheidung von dir (Brennstoffe bewusst
nicht zurückführen) und braucht deshalb eine bewusste Zusage.

Ebenso `molten-iron` / `molten-copper` — die Vulcanus-Gießerei-Kette, die in
`tools/README.md` als „bewusst nicht integriert" steht.

### 2.3 Live-Bug: falscher Teiler bei Mehrfach-Ausgang-Rezepten

`rezept.ergibt` ist `results[0].amount`. Sobald ein Mehrfach-Ausgang-Rezept per
Dropdown gewählt wird, ist das der falsche Ausgang.

**Erreichbarer Pfad in der UI** (`App.jsx:577-593`): Ziel = „Grundlegende
Ölverarbeitung" (Hauptprodukt Flüssiggas). Das Rezept-Dropdown bietet an:

```
advanced-oil-processing  (Fortgeschrittene Ölverarbeitung)  ergibt=25  ← heavy-oil!
basic-oil-processing     (Grundlegende Ölverarbeitung)      ergibt=45
coal-liquefaction        (Kohleverflüssigung)               ergibt=90  ← heavy-oil!
light-oil-cracking       (Leichtöl zu Flüssiggas spalten)   ergibt=20
```

Wählt der Nutzer „Fortgeschrittene Ölverarbeitung" für 100 Flüssiggas/min:

| | App heute | korrekt |
|---|---:|---:|
| Zyklen/min | 100 / 25 = 4,0 | 100 / 55 = 1,818 |
| Rohöl | **400,0/min** | 181,8/min |
| Wasser | **200,0/min** | 90,9/min |

**Faktor 2,2 zu hoch, ohne Hinweis.** `maschinenAnzahl()` benutzt denselben
`ergibt`-Wert (`berechnung.js:178`) und ist damit ebenfalls betroffen.

Das ist unabhängig von Stufe 1 ein Fehler und ließe sich auch allein beheben
(Teiler = Menge *des angeforderten Produkts* in diesem Rezept).

> **Nachtrag (Commit `Vorarbeit 2`, erledigt):** Der Teiler ist behoben —
> `ergibtFuer(rezept, produktId)` in `gamedata-adapter.js`. Rohöl und Wasser
> stimmen jetzt (181,8 / 90,9).
>
> **Dabei ist ein zweiter Fehler derselben Familie aufgefallen, der noch
> offen ist:** `maschinenAnzahl()` bekommt den **Produktions-Schlüssel**
> übergeben, nicht das gewählte Rezept. Bei gesetztem `rezeptOverride`
> rechnet die Maschinenzahl deshalb weiter mit dem *Zielrezept*, während die
> Zutaten aus dem *Override* kommen. Messbar:
>
> ```
> 10.000 Flüssiggas/min über Erweiterte Ölverarbeitung
>   App zeigt          19 Raffinerien  (rechnet mit basic-oil-processing)
>   richtig            16 Raffinerien  (10.000/55 = 181,8 Zyklen ÷ 12)
> ```
>
> Das ist nicht mit dem Teiler allein zu beheben: die Wahl muss bis in
> `maschinenAnzahl` durchgereicht werden — also genau die `rezeptWahl`-Verkabelung
> aus Stufe 1, Commit 2. Bis dahin bleibt die Abweichung bestehen und ist hier
> festgehalten, damit sie nicht verloren geht.

### 2.4 Weitere „ein Rezept = ein Produkt"-Annahmen

Der Produktions-Akkumulator ist eine flache Map `id → Rate/s`, in der Item-ID
und Rezept-ID **derselbe Schlüsselraum** sind. Das zieht sich durch alle
Konsumenten:

| Stelle | Annahme |
|---|---|
| `berechnung.js:113-114` | Rezept = `REZEPTE_MAP[itemId]` |
| `berechnung.js:121` | Teiler `rezept.ergibt`, produktunabhängig |
| `berechnung.js:179` | `maschinenAnzahl`: `effektiverOutput = rezept.ergibt × …` als Ausstoß je Zyklus (dito `getMachineRatePerSec`) |
| `planErgebnis.js:63-67` | `istRohstoffNativ = !rezept \|\| rezept.zeit === 0` — teilt die Map in „Herstellung" und „Rohstoff" |
| `planErgebnis.js:89` | `proRezept[id]` — eine Zeile je Schlüssel, also je Item |
| `ErgebnisTabelle.jsx:1288` | dieselbe Teilung nochmal für die Anzeige |
| `ErgebnisTabelle.jsx:1265` | Zeilenname aus `REZEPTE_MAP[item.id].name` |
| `ProduktionsBaum.jsx:27` | Baumknoten = ein Rezept, ein Produkt |
| `FlowDiagramm.jsx:93,109` | Kanten Produkt→Zutat, ein Knoten je Item |
| `Vergleich.jsx:330,348` | eigene Kopie derselben Teilung |
| `ModulOptimierung.jsx:205` | „Rohstoff" = kein gleichnamiges Rezept |
| `ExportModal.jsx:141,156` | Zeilenname und Kategorisierung |

`REZEPT_ZU_ITEM_ID` (Rezept → Hauptprodukt) existiert bereits und wird an genau
**einer** Stelle der Rechnung benutzt: `getVerfuegbareRezepte()`
(`berechnung.js:85`). Die Gegenrichtung `ITEM_TO_REZEPTE_IDS` ist vollständig
über alle `results` gebaut — beide Bausteine für einen richtigen Lookup liegen
also schon da.

`minerBerechnung.js` ist **nicht betroffen**: es arbeitet ausschließlich auf
fertigen Rohstoffraten und kennt Rezepte gar nicht. Es hängt aber davon ab,
dass die 7 Items aus Gruppe A Rohstoffe *bleiben*.

---

## 3. Lösungsweg Stufe 1

Ziel laut Auftrag: Mehrfach-Ausgang-Rezepte werden aufgelöst, das angeforderte
Produkt zieht die Kette, Nebenprodukte erscheinen als Überschuss-Zeilen. Kein
Balancieren, kein Solver.

### 3.1 Passt das in die bestehende BFS?

**Ja — und zwar ohne die BFS-Struktur anzufassen.** Das ist wichtig, weil
`CLAUDE.md` sie für unantastbar erklärt.

Die BFS braucht genau zwei Informationen, die sie heute falsch bzw. gar nicht
bekommt:

1. *Welches Rezept stellt dieses Produkt her?* — heute `id`, künftig eine
   auflösbare Auswahl.
2. *Wie viel von **diesem** Produkt liefert ein Zyklus?* — heute
   `rezept.ergibt`, künftig `ergibtFuer(rezept, produktId)`.

Beides sind Ersetzungen **innerhalb** der bestehenden Schleife, keine Umbauten
an ihr. Die Schleifenform (`pending` → `nextPending`, Akkumulator, Modul-Faktor,
Selbstbezugs-Guard) bleibt Zeile für Zeile stehen.

Konkret:

```js
// heute
const rezeptId = rezeptOverrides[id] ?? id;
const rezept   = REZEPTE_MAP[rezeptId];
...
const zutatRate = (zutat.menge / rezept.ergibt) * rate * ingredientFaktor;

// Stufe 1
const rezept = waehleRezept(id, rezeptWahl);        // neue reine Funktion
if (!rezept) continue;                               // Rohstoff wie bisher
const proZyklus = ergibtFuer(rezept, id);            // Menge DIESES Produkts
const zyklen    = rate / proZyklus;
for (const zutat of rezept.zutaten) { ... zyklen * zutat.menge * ingredientFaktor ... }
for (const neben of rezept.ausgaenge) if (neben.id !== id) ueberschuss[neben.id] += zyklen * neben.menge;
```

Der Überschuss ist ein **zweiter Akkumulator neben dem bestehenden** — die
Rückgabe wird von `akkumulator` zu `{ produktion, ueberschuss }`. Das ist ein
additiver Rückgabewert, kein Struktureingriff.

**Was die Alternative wäre:** eine nachgelagerte Schicht, die die BFS unberührt
lässt und Überschüsse hinterher aus den Maschinenzahlen ableitet (analog zu
`minerBerechnung.js`, das genau so gebaut ist). Das funktioniert für die
Überschuss-*Anzeige*, löst aber das Kernproblem nicht: die BFS würde weiterhin
bei Flüssiggas abbrechen, weil sie das Rezept gar nicht erst findet. Eine
nachgelagerte Schicht kann keine Kette verlängern, die vorher endet.

**Bewertung:** Anpassung in der BFS (2 Zeilen ersetzt, 1 Akkumulator dazu) ist
deutlich kleiner und ehrlicher als eine Parallelschicht. Die
Unantastbarkeits-Regel ist damit gewahrt — sie schützt die *Struktur*, nicht
jede einzelne Zeile. Vor der Umsetzung solltest du das trotzdem ausdrücklich
freigeben.

### 3.2 Welche Rezeptauswahl braucht der Nutzer?

Heute gibt es Rezeptauswahl **nur für Zielprodukte** (`items[].rezeptOverride`,
`App.jsx:319`). Für Zwischenprodukte gibt es sie nicht — die BFS hat dort nie
eine Wahl gehabt, weil es je Item höchstens ein gleichnamiges Rezept gab.

Stufe 1 braucht sie je Item in der Kette. Beispiel Flüssiggas: 4 Kandidaten
(einfach / erweitert / Kohleverflüssigung / Leichtöl spalten).

**Vorschlag, der sich in das Bestehende einfügt:**

- Neue Map `rezeptWahl: { itemId → rezeptId }`, gleiche Form und gleiche
  Persistenz wie `maschinenOverrides` / `minerOverrides`. Sie reist damit
  automatisch im Teilen-Link und im JSON-Export mit (`planShare.js` v2 hat das
  Muster schon; ein Feld mehr).
- Aufgelöst über eine reine Funktion `waehleRezept(itemId, kontext)` —
  **exakt das Muster von `utils/maschinenAuswahl.js`**, das in dieser Session
  schon einmal genau dieses Problem gelöst hat (eine Quelle für Anzeige und
  Rechnung). Reihenfolge: Wahl des Nutzers → Standard aus den Daten → Rohstoff.
- UI: dieselbe Zeile, die seit P2 unter dem Produktnamen steht
  (`AuswahlUnterName` in `ErgebnisTabelle.jsx`), bekommt einen dritten Fall
  „Rezept". Kein neues Layout.

**Der Standard ist die eigentliche Entscheidung.** Mein Vorschlag:

| Fall | Standard |
|---|---|
| Item hat einen Abbauweg (`hatAbbauQuelle`) | **Rohstoff** — die 7 aus Gruppe A bleiben, wie sie sind |
| Item hat genau ein herstellendes Rezept | dieses Rezept |
| Item hat mehrere | **Rohstoff**, bis der Nutzer wählt |

Der dritte Fall ist der konservative: er ändert für bestehende Pläne **nichts**
und macht die Auflösung zu einer bewussten Handlung. Genau das deckt sich mit
dem Auftrag („Der Nutzer entscheidet selbst"). Der Nachteil: Flüssiggas bleibt
beim ersten Öffnen ein Rohstoff — man muss einmal ein Rezept wählen. Dafür gibt
es keine stillen Zahlenänderungen in gespeicherten Plänen.

### 3.3 Kreisläufe — terminiert das?

**Heute terminiert die BFS nur zufällig.** Sie hat *keinen* Zyklenschutz außer
`if (zutat.id === id) continue` (Selbstbezug in einem einzigen Rezept). Dass sie
nicht hängt, liegt allein am spärlichen Lookup: Ketten enden nach wenigen
Schritten, weil es kein gleichnamiges Rezept gibt.

Sobald der Lookup „irgendein Rezept, das das Item liefert" heißt, wird das zum
scharfen Problem. Gemessen (Suchtiefe 6): **107 verschiedene Zyklen**. Beispiele:

```
water → steam → sulfuric-acid → water                      [acid-neutralisation]
coal → carbon → coal                                        [carbon]
petroleum-gas → coal → carbon → sulfuric-acid → sulfur → petroleum-gas
metallic-asteroid-chunk → carbonic-asteroid-chunk → metallic-asteroid-chunk
```

Dazu 15 Rezepte mit Selbstbezug, davon 3 echte Katalysator-Kreisläufe:

| Rezept | Selbstbezug | netto |
|---|---|---:|
| `coal-liquefaction` | Schweröl 25 rein / 90 raus | +65 |
| `kovarex-enrichment-process` | U-235 40 rein / 41 raus | +1 |
| `pentapod-egg` | Ei 1 rein / 2 raus | +1 |
| 9× `*-asteroid-*` | Brocken 1 rein / 1 raus | 0 |

**Was Stufe 1 dagegen tun muss:**

1. **Pfadbasierter Abbruch.** Die BFS führt je Zweig die Menge der schon
   besuchten Items mit; trifft sie ein Item erneut, wird der Zweig als Rohstoff
   beendet statt weiterverfolgt. Das ist dieselbe Technik, die
   `ProduktionsBaum.jsx:24` (`if (pfad.has(id)) return null`) schon benutzt —
   also bereits erprobtes Repo-Muster.
2. **Selbstbezug netto rechnen.** Bei `coal-liquefaction` ist der Bedarf
   `90 − 25 = 65` Schweröl je Zyklus, nicht 90. Das ist genau
   `ignored_by_productivity` aus Abschnitt 1.3 — ein weiterer Grund, den
   Pipeline-Fix vorher zu machen.
3. **Harte Iterationsgrenze** als Netz, mit sichtbarer Meldung statt stillem
   Abbruch — Muster wie `FIXPUNKT_MAX_ITERATIONEN` in
   `minerBerechnung.js:271`.

Damit terminiert es garantiert. Was es **nicht** leistet: einen Kreislauf
*ausrechnen* (Cracking, das Öl zurückführt, mit stimmiger Bilanz). Das ist
genau die Grenze zwischen Stufe 1 und einem Solver — und der Grund, warum die
Überschuss-Anzeige die ehrliche Darstellung ist: „hier bleiben 1295 Schweröl
übrig, entscheide selbst".

### 3.4 Verhältnis zu „Ignorieren" und Produktionsanalyse

**Ignorieren-Spalte:** greift in der BFS *vor* der Rezeptsuche
(`berechnung.js:112`) — ein ignoriertes Item wird akkumuliert, aber nicht
expandiert. Das ist genau der Hebel, mit dem der Nutzer eine Auflösung wieder
abschalten kann. Beide Mechanismen ergänzen sich sauber:

- *Ignorieren* = „behandle das als Rohstoff, ich liefere es von außen"
- *Rezeptwahl* = „löse das über dieses Rezept auf"

Ein ignoriertes Item darf keine Überschüsse erzeugen — es wird ja gar nicht
produziert. Muss beim Zusammenbau der Überschuss-Map beachtet werden.

**Produktionsanalyse** (`analysiereProduktion`, `berechnung.js:328`): rechnet
Auslastung als `exactMachines / actualMachines`. Für Mehrfach-Ausgang-Rezepte
bleibt das richtig, solange die Auslastung am *ziehenden* Produkt hängt — die
Raffinerie ist zu 100 % ausgelastet, auch wenn Schweröl übrig bleibt.
Überschuss ist **kein** Engpass und **keine** schlechte Auslastung; die
Analyse darf ihn nicht als solchen melden. Sinnvolle Ergänzung wäre ein eigener
Hinweistyp („1295 Schweröl/min ohne Abnehmer — Cracking-Rezept ergänzen?"),
aber das ist Kür, nicht Pflicht.

**Anzeige:** Überschüsse sind weder Herstellung noch Rohstoff — sie brauchen
einen dritten Abschnitt in `ErgebnisTabelle` und in `planErgebnis.js`
(`{ proRezept, rohstoffRaten, ueberschuss }`). Der Export erbt das automatisch,
weil er seit dem Export-Fix dieselbe Rechnung benutzt.

---

## 4. Aufwand und Risiko

### 4.1 Zerlegung in Commits

| # | Commit | Inhalt | Aufwand |
|---|---|---|---|
| 0 | `data(rezepte): Wahrscheinlichkeiten und Katalysator-Anteile lesen` | `normResults` um `shared_probability`, `independent_probability`, `ignored_by_productivity`, `percent_spoiled` erweitern; Erwartungswert als `effektiv_amount` ablegen. Neue Stichprobe: Uran 0,007/0,993, Yumako-Samen 0,02. **Ohne Konsumenten** — reine Datenergänzung. | S (½ Session) |
| 1 | `fix(rezepte): Teiler ist die Menge des angeforderten Produkts` | Der Live-Bug aus 2.3. `ergibt` bleibt für Kompatibilität, dazu `ausgaenge: [{id, menge}]` im Adapter. `berechneProduktion` und `maschinenAnzahl` nutzen `ergibtFuer(rezept, produktId)`. Für alle Ein-Ausgang-Rezepte bitidentisch. | M (1 Session) |
| 2 | `feat(rezepte): Rezeptwahl je Item` | `utils/rezeptAuswahl.js` nach dem Muster von `maschinenAuswahl.js`; `rezeptWahl` in State, Persistenz, `planShare` v3; UI-Zeile unter dem Produktnamen. **Standard = heutiges Verhalten**, also noch keine Zahlenänderung. | M (1 Session) |
| 3 | `feat(rezepte): Ketten ueber Mehrfach-Ausgang-Rezepte aufloesen` | BFS nutzt die Wahl; Zyklenschutz über Pfad-Set; Iterationsgrenze. Hier ändern sich zum ersten Mal Zahlen — aber nur für Pläne, in denen der Nutzer gewählt hat. | L (1–2 Sessions) |
| 4 | `feat(ui): Ueberschuss-Zeilen` | Dritter Akkumulator → `planErgebnis` → Tabelle, Export, Baum, Flow. Analyse-Hinweis „ohne Abnehmer". | M (1 Session) |

Reihenfolge ist zwingend: 0 vor 3 (sonst falsche Mengen), 1 vor 3 (sonst baut
man auf dem kaputten Teiler auf), 2 vor 3 (die BFS braucht die Wahl).

**Gesamt: 4–6 Sessions.** Commits 0 und 1 sind eigenständig wertvoll und
könnten auch ohne den Rest gemacht werden — Commit 1 behebt einen Fehler, den
es heute in der App gibt.

### 4.2 Welche Stichproben brechen?

Gemessen: **keiner der 18 Stichproben-Pläne enthält heute ein
Mehrfach-Ausgang-Rezept.** Mit dem konservativen Standard aus 3.2 bleibt
deshalb zunächst alles grün.

| Stichprobe | Risiko | Grund |
|---|---|---|
| 1, 3, 3b, 14, 15, 17 | **kein** | EC/Advanced-Circuit-Ketten haben keine Mehrfach-Ausgänge |
| 11, 13 (Miner) | **hoch, wenn Standard falsch gewählt** | hängen daran, dass `iron-ore`/`coal`/`water` Rohstoffe bleiben. Gruppe A aus 2.2 |
| 18b (Landwirtschaft) | **hoch bei automatischer Auflösung** | `yumako-mash` und `jelly` kommen aus Mehrfach-Ausgang-Rezepten (`yumako-processing`, `jellynut-processing`). Bei Auto-Auflösung ändern sich die Rohstoffzeilen |
| 14, 18 (Brennstoff) | **mittel** | `nutrients` und `solid-fuel` sind in Gruppe B — Stufe 1 könnte die Markierung „Kette nicht mitberechnet" gegenstandslos machen |
| 6 (Idempotenz), 7 (Anti-Hardcode) | **kein** | strukturell |
| 2, 4, 5, 8, 9, 10, 12, 16 | **kein** | anderer Themenbereich |

**Neue Stichproben, die es braucht:**

1. Wahrscheinlichkeits-Erwartungswerte (Uran 0,007/0,993, Yumako 0,02, Asteroid 0,3).
2. Teiler-Korrektheit: „Erweiterte Ölverarbeitung für 100 Flüssiggas/min →
   181,8 Rohöl", also genau der Bug aus 2.3 als Regressionsschutz.
3. Auflösung + Überschuss: Integrierter Schaltkreis 60/min mit erweiterter
   Ölverarbeitung → 5 Raffinerien, Überschuss Schweröl +1295,5/min,
   Leichtöl +2331,8/min (Rechnung siehe unten).
4. Terminierung: ein Plan mit `coal-liquefaction` (Schweröl-Selbstbezug) und
   einer mit Asteroiden-Reprocessing (3er-Zyklus) müssen in endlicher Zeit
   fertig werden.
5. Regressionsschutz Gruppe A: `water`, `iron-ore`, `coal`, `stone` bleiben
   ohne ausdrückliche Wahl Rohstoffe.

### 4.3 Regressionsgefahr für heute korrekte Ergebnisse

Nach Schwere:

1. **Rohstoffe, die zu Zwischenprodukten werden** (Gruppe A, 7 Items). Trifft
   die Miner-Rechnung, die Brennstoff-Rechnung und jeden gespeicherten Plan.
   → Entschärft durch den konservativen Standard; muss durch Stichprobe 5 oben
   festgenagelt werden.
2. **Gespeicherte Pläne und geteilte Links.** `planShare` v2 kennt `rezeptWahl`
   nicht; alte Links müssen weiterhin dasselbe Ergebnis liefern. Das Muster
   dafür steht schon (v1→v2-Migration in `planShare.js`).
3. **Endlosschleife im Browser.** Ein Zyklus ohne Schutz friert die App ein —
   schlimmer als ein falscher Wert, weil kein Weg zurück. Deshalb Pfad-Set
   *und* Iterationsgrenze, und die Terminierungs-Stichprobe.
4. **Doppelzählung von Strom und Verschmutzung.** Wenn ein Rezept über zwei
   Produkte gezogen wird, darf seine Maschine nur einmal zählen. `planErgebnis`
   gruppiert heute je Schlüssel — bei Mehrfach-Ausgängen kann derselbe
   Rezept-Knoten unter zwei Item-IDs auftauchen. Das ist die subtilste Falle
   und braucht einen eigenen Assert (Summe der Maschinen == Summe je Rezept).
5. **Performance.** 320 Rezepte, Ketten bleiben klein; die BFS läuft bei jedem
   Tastendruck. Mit Pfad-Set unkritisch, sollte aber gemessen werden.

### 4.4 Worked Example (Zielzustand, mit echten Daten gerechnet)

Integrierter Schaltkreis 60/min, Flüssiggas über Erweiterte Ölverarbeitung:

```
Flüssiggas-Bedarf der Kette : 2850/min      (heute: Rohstoffzeile)
Rezept liefert je 5 s       : Schweröl 25, Leichtöl 45, Flüssiggas 55
Zyklen/min                  : 2850/55 = 51,818
Ölraffinerie (speed 1)      : 12 Zyklen/min
→ Raffinerien               : 5   (4,32 exakt)
Eingang                     : Rohöl 5181,8/min, Wasser 2590,9/min
ÜBERSCHUSS                  : Schweröl +1295,5/min, Leichtöl +2331,8/min
Strom                       : 5 × 420 kW = 2100 kW
Verschmutzung               : 5 × 6/min = 30/min
```

Das ist die Zeile, die der Nutzer künftig sieht — plus der Hinweis, dass er mit
„Leichtöl zu Flüssiggas spalten" den Überschuss selbst weiterverarbeiten kann.

---

## 5. Empfehlung

**Stufe 1 machen — aber mit zwei Vorarbeiten und einem konservativen Standard.**

**Warum nicht direkt ein Solver:** Ein LP/Matrix-Solver löst das Kreislauf-Problem
elegant und wäre für Cracking-Bilanzen der einzig saubere Weg. Er passt hier
trotzdem nicht:

- Er ersetzt die BFS vollständig — genau die Struktur, die laut `CLAUDE.md`
  unantastbar ist, und mit ihr die Grundlage aller 18 Stichproben.
- Er löst die eigentliche Nutzerfrage nicht besser. Bei „Integrierter
  Schaltkreis 60/min" will man wissen: *wie viele Raffinerien, wie viel Rohöl,
  was bleibt übrig?* Alle drei Antworten liefert Stufe 1.
- Er verschiebt das Problem in die Erklärbarkeit: Ein Solver, der automatisch
  Cracking dazunimmt, produziert Zahlen, die der Nutzer nicht mehr nachvollzieht.
  Die App lebt gerade davon, dass jede Zahl auf eine Dump-Zeile zurückführbar ist.
- Aufwand: 4–6 Sessions für Stufe 1 gegen geschätzt 10+ für einen Solver samt
  neuer Anzeige, neuer Stichproben und Migration der bestehenden Ergebnisse.

**Was ich zuerst machen würde — und zwar unabhängig von deiner Entscheidung zu
Stufe 1:**

- **Commit 0 (Wahrscheinlichkeiten lesen).** Die Pipeline verwirft heute
  belegbar Daten aus dem Dump. Das ist ein Verstoß gegen das Datenprinzip, auch
  wenn ihn aktuell niemand sieht — und er wird bei jedem Feature, das
  Gleba/Asteroiden anfasst, zur stillen Fehlerquelle.
- **Commit 1 (richtiger Teiler).** Das ist ein Fehler, den die App **heute
  produziert**: Faktor 2,2 auf Rohöl, ohne Warnung, über einen Weg, den die UI
  offen anbietet. Der gehört behoben, egal ob die Kette je aufgelöst wird.

Beide zusammen sind rund eineinhalb Sessions und machen die Datenlage für alles
Weitere sauber.

**Danach Stufe 1 (Commits 2–4)** in der Reihenfolge oben. Der entscheidende
Design-Punkt ist der Standard aus 3.2: *keine* automatische Auflösung, sondern
eine Wahl je Item mit „Rohstoff" als Vorgabe, wo es mehrere Kandidaten gibt.
Das hält alle bestehenden Pläne, alle Stichproben und die gesamte
Miner-/Brennstoff-Rechnung stabil und macht die neue Fähigkeit zu etwas, das
der Nutzer bewusst einschaltet.

**Was ich ausdrücklich nicht empfehle:** den Lookup „repariere einfach
`REZEPTE_MAP[id]` zu `ITEM_TO_REZEPTE_IDS[id][0]`". Das wäre ein Zweizeiler und
würde sofort Wasser aus Eis schmelzen, Eisenerz aus Asteroiden holen und die App
in einen der 107 Zyklen laufen lassen.

---

## Offene Fragen an dich

1. **Standard bei mehreren Kandidaten** — „Rohstoff bis zur Wahl" (mein
   Vorschlag, ändert nichts an bestehenden Plänen) oder „bestes/erstes Rezept
   automatisch" (bequemer, ändert gespeicherte Pläne still)?
2. **Brennstoff-Ketten** — `nutrients` und `solid-fuel` stehen in Gruppe B.
   Stufe 1 könnte sie auflösen. Deine frühere Entscheidung war, sie bewusst
   *nicht* zurückzuführen. Bleibt die, oder fallen sie unter die neue Wahl?
3. **Recycling (199 Rezepte)** — bleibt weiter komplett ausgefiltert? Für
   Fulgora wäre das die eigentliche Baustelle, aber es ist eine eigene
   Größenordnung und in dieser Analyse bewusst außen vor.
4. **BFS-Anpassung** — die zwei Zeilen aus 3.1 berühren `berechneProduktion`.
   Ich lese die Unantastbarkeits-Regel so, dass sie die Struktur schützt, nicht
   jede Zeile. Bitte einmal ausdrücklich bestätigen, bevor Commit 3 beginnt.
