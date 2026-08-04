/**
 * Kuratierte Maschinen-Ergänzungen, die im Dump NICHT als Crafting-Prototyp
 * vorkommen. Aktuell nur space-platform-hub — sie ist im Dump ein
 * "space-platform-hub"-Type mit Cargo-Station-Feldern (kein crafting_speed,
 * kein energy_usage), die App modelliert sie aber als abstrakte Maschine
 * für das Zusammenbauen von Raketen. Alle Werte sind bewusst 0, weil die
 * Hub keine Ressourcen verbraucht.
 */
const SPACE_PLATFORM_HUB = Object.freeze({
  id:                   'space-platform-hub',
  name:                 { de: 'Raumplattform-Zentrale', en: 'Space platform hub' },
  crafting_speed:       1,
  energy_usage_kw:      0,
  drain_kw:             0,
  module_slots:         0,
  emissions_per_minute: { pollution: 0 },
  crafting_categories:  ['rocket-building'],
  allowed_effects:      [],
  icon:                 '/images/icons/machines/space-platform-hub.png',
});

/** Getter — liefert das kuratierte Objekt oder null. */
export function kuratierteMaschine(id) {
  return id === 'space-platform-hub' ? SPACE_PLATFORM_HUB : null;
}
