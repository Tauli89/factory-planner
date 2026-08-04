/**
 * Fabrikplaner-Modul-Barrel.
 *
 * Ist bewusst der einzige Ausgang dieses Ordners: App-seitig darf nur
 * `import(...'./fabrikplaner')` referenziert werden — keine tieferen Pfade
 * (FabrikPlaner.jsx, MaschinenNode.jsx, blueprintExport.js). Damit lässt
 * sich das gesamte Modul samt React-Flow-/html-to-image-Abhängigkeiten
 * per Feature-Flag aus dem Haupt-Bundle wegkoppeln.
 *
 * Andock-Schnittstelle (Rechner → Fabrikplaner) siehe README.md.
 */
export { default } from './FabrikPlaner';
