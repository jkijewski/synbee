import type { ExposedProperty } from '../../exposes.js';

// Translates Zigbee2MQTT's `exposes` (nested features with access bits) into SynBee's capability model: a flat list of
// properties (exposes.ts).

const PUBLISHED = 1;
const SETTABLE = 2;
const GETTABLE = 4;

/** Zigbee2MQTT's `exposes`, flattened into properties: features of lights, switches and the like become their own. */
export function flattenExposes(exposes: unknown[] | undefined): ExposedProperty[] {
  const out: ExposedProperty[] = [];
  const walk = (items: unknown[], endpoint?: string) => {
    for (const raw of items) {
      if (!raw || typeof raw !== 'object') continue;
      const e = raw as Record<string, unknown>;
      const ep = typeof e.endpoint === 'string' ? e.endpoint : endpoint;
      if (Array.isArray(e.features) && e.type !== 'composite') {
        walk(e.features, ep);
        continue;
      }
      if (typeof e.property !== 'string') continue;
      const access = typeof e.access === 'number' ? e.access : 0;
      out.push({
        property: e.property,
        name: typeof e.name === 'string' ? e.name : e.property,
        type: String(e.type),
        readable: (access & PUBLISHED) !== 0,
        writable: (access & SETTABLE) !== 0,
        ...(Array.isArray(e.values) ? { values: e.values.map(String) } : {}),
        ...('value_on' in e ? { valueOn: e.value_on } : {}),
        ...('value_off' in e ? { valueOff: e.value_off } : {}),
        ...('value_toggle' in e ? { valueToggle: e.value_toggle } : {}),
        ...(typeof e.value_min === 'number' ? { min: e.value_min } : {}),
        ...(typeof e.value_max === 'number' ? { max: e.value_max } : {}),
        ...(typeof e.unit === 'string' ? { unit: e.unit } : {}),
        ...(ep ? { endpoint: ep } : {}),
        ...(e.category === 'config' || e.category === 'diagnostic' ? { category: e.category } : {}),
        ...(typeof e.value_step === 'number' && e.value_step > 0 ? { step: e.value_step } : {}),
        ...((access & GETTABLE) !== 0 ? { gettable: true } : {}),
      });
    }
  };
  walk(exposes ?? []);
  return out;
}
