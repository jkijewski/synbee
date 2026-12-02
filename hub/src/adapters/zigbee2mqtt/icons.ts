// The icon for a Zigbee2MQTT device, from the kinds of features it exposes (a Material Symbols name, device-icons.ts).

interface Feature {
  type?: unknown;
  property?: unknown;
  name?: unknown;
  features?: unknown;
}

function collect(exposes: unknown[] | undefined): { types: Set<string>; props: Set<string>; switches: number } {
  const types = new Set<string>();
  const props = new Set<string>();
  let switches = 0;
  const walk = (items: unknown[]) => {
    for (const raw of items) {
      if (!raw || typeof raw !== 'object') continue;
      const e = raw as Feature;
      if (typeof e.type === 'string') types.add(e.type);
      if (e.type === 'switch') switches++;
      if (typeof e.property === 'string') props.add(e.property);
      if (Array.isArray(e.features)) walk(e.features);
    }
  };
  walk(exposes ?? []);
  return { types, props, switches };
}

/** The icon for a device, from its Zigbee2MQTT definition; null when it has none. */
export function autoIcon(definition: { exposes?: unknown[] } | null | undefined): string | null {
  if (!definition) return null;
  const { types, props, switches } = collect(definition.exposes);
  if (types.has('light')) return 'lightbulb';
  if (types.has('cover')) return 'blinds';
  if (types.has('lock')) return 'lock';
  if (types.has('climate')) return 'thermostat';
  if (types.has('fan')) return 'mode_fan';
  if (props.has('action')) return 'settings_remote';
  if (switches > 0) return props.has('power') || props.has('energy') ? 'smart_outlet' : 'toggle_on';
  if (props.has('smoke')) return 'detector_smoke';
  if (props.has('water_leak')) return 'water_damage';
  if (props.has('contact')) return 'sensor_door';
  if (props.has('occupancy') || props.has('presence')) return 'motion_sensor_active';
  if (props.has('co2')) return 'co2';
  if (props.has('temperature')) return 'thermometer';
  if (props.has('humidity')) return 'humidity_percentage';
  return 'sensors';
}
