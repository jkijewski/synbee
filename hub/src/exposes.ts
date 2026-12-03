// SynBee's capability model (0008, 0028): what a device can do, as a flat list of properties, each readable and/or
// writable, with its type (binary, numeric, enum, text, composite…), range, step, unit, choices and endpoint. It is the
// hub's own model: every device network adapter translates its devices into it (DeviceDefinition.capabilities in
// ports.ts), and the feature modules (features/), commands, groups, rules, history and the UI work only on it. Its shape
// follows Zigbee2MQTT's `exposes`, which it was taken from, so the Zigbee2MQTT adapter's translation
// (adapters/zigbee2mqtt/exposes.ts) is a flattening; another network maps its own clusters or attributes onto the same
// property names (state, brightness, color_temp, color, temperature, occupancy…) so the features recognise them.

export interface ExposedProperty {
  property: string;
  name: string;
  type: string;
  readable: boolean;
  writable: boolean;
  values?: string[];
  valueOn?: unknown;
  valueOff?: unknown;
  valueToggle?: unknown;
  min?: number;
  max?: number;
  unit?: string;
  endpoint?: string;
  /** Device settings ('config') or technical readings ('diagnostic'); none for main controls. */
  category?: 'config' | 'diagnostic';
  /** Smallest change the device accepts, such as 0.5 for a thermostat setpoint. */
  step?: number;
  /** Whether the hub can ask the device for its current value (DeviceControl.refresh). */
  gettable?: boolean;
}

/** Whether a value lies on the device's steps from `base`, allowing for floating-point error. */
export function onStep(value: number, step: number, base = 0): boolean {
  const n = (value - base) / step;
  return Math.abs(n - Math.round(n)) < 1e-6;
}

// Returns an error message if a condition or trigger could never see this value from the property, otherwise null:
// an on/off switch reports "ON" or "OFF", never true or false, so a comparison with false is never met.
export function checkReading(prop: ExposedProperty, value: unknown): string | null {
  switch (prop.type) {
    case 'binary': {
      const allowed = [prop.valueOn, prop.valueOff].filter((v) => v !== undefined);
      return allowed.some((v) => v === value) ? null : `${prop.property} is never ${JSON.stringify(value)}; it is ${allowed.map((v) => JSON.stringify(v)).join(' or ')}`;
    }
    case 'enum':
      return (prop.values ?? []).includes(value as string) ? null : `${prop.property} is never ${JSON.stringify(value)}; it is one of ${(prop.values ?? []).join(', ')}`;
    case 'numeric':
      return typeof value === 'number' ? null : `${prop.property} is a number, not ${JSON.stringify(value)}`;
    default:
      return null;
  }
}

// Returns an error message if the value can't be written to this property, otherwise null.
export function checkValue(prop: ExposedProperty, value: unknown): string | null {
  if (!prop.writable) return `${prop.property} can't be set`;
  switch (prop.type) {
    case 'binary': {
      const allowed = [prop.valueOn, prop.valueOff, prop.valueToggle].filter((v) => v !== undefined);
      return allowed.some((v) => v === value) ? null : `${prop.property} must be one of ${allowed.join(', ')}`;
    }
    case 'enum':
      return typeof value === 'string' && (prop.values ?? []).includes(value) ? null : `${prop.property} must be one of ${(prop.values ?? []).join(', ')}`;
    case 'numeric':
      if (typeof value !== 'number' || !Number.isFinite(value)) return `${prop.property} must be a number`;
      if (prop.min !== undefined && value < prop.min) return `${prop.property} must be at least ${prop.min}`;
      if (prop.max !== undefined && value > prop.max) return `${prop.property} must be at most ${prop.max}`;
      if (prop.step !== undefined && !onStep(value, prop.step, prop.min ?? 0)) return `${prop.property} goes in steps of ${prop.step}`;
      return null;
    default:
      return null;
  }
}
