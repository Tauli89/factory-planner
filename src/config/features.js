/**
 * Zentrale Feature-Flags für die App.
 *
 * Konsumenten sollten Flags als konstante Werte behandeln (der Bundler kann
 * dadurch tote Zweige — inkl. dynamischer Imports — beim Build eliminieren).
 * Zur Aktivierung Flag hier flippen; kein Live-Toggle zur Laufzeit.
 */
export const FEATURES = Object.freeze({
  /**
   * Fabrikplaner-Tab (React-Flow-basierte visuelle Planungsansicht).
   * Wird derzeit separat neu entwickelt — siehe src/fabrikplaner/README.md.
   * Bei false: Tab nicht in Nav, Chunk nicht geladen.
   */
  fabrikplaner: false,
});
