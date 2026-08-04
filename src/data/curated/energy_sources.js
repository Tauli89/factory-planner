/**
 * Kuratierte Ergänzungen zu src/data/generated/energy_sources.json.
 *
 * Der Dump liefert die Prototyp-Spitzenleistung von Solarpanels (60 kW), aber
 * KEINEN Tag/Nacht-Mittelungsfaktor — der ist eine Modellierungs-Konvention,
 * kein Spielwert.
 *
 * Quelle: https://wiki.factorio.com/Solar_panel — auf Nauvis produziert ein
 * Solarpanel im 25000-Tick-Zyklus im Durchschnitt 70 % der Spitzenleistung
 * (42 kW). Faktor 1.0 = pessimistische Panel-Anzahl (rechnet nur mit Nacht/
 * Dämmerung), Faktor 0.7 = realistischer Durchschnitt, Faktor 0 = ignorieren.
 *
 * Aktuelle App-Konvention seit 2026-04: Faktor 1.0 (Max) — Anzahl entspricht
 * "unter Voraussetzung ununterbrochener Vollleistung". Änderung des Faktors
 * ist eine bewusste Feature-Entscheidung, nicht Teil der Datenpipeline.
 */
export const SOLAR_TAG_NACHT_FAKTOR = 1.0;
