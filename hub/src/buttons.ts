import type { ButtonPress, PressType } from './button-press.js';
import { driverForModel } from './drivers/index.js';

export type { ButtonPress, PressType } from './button-press.js';

// Translates the raw `action` values remotes report into the hub's press names. Models whose values read differently
// get theirs from their driver (`drivers/`).

const PRESS: Record<string, PressType> = {
  single: 'single_click',
  click: 'single_click',
  single_click: 'single_click',
  double: 'double_click',
  double_click: 'double_click',
  hold: 'long_press',
  long: 'long_press',
  long_press: 'long_press',
};

export interface ButtonEvent {
  /** The value Zigbee2MQTT reports. */
  raw: string;
  /** Set when the value maps to a button and press type; otherwise rules use the raw value. */
  button?: number;
  press?: PressType;
}

/** The button events a device can send, from its `action` values, for rule choices. */
export function buttonEvents(model: string | undefined, exposes: unknown[] | undefined): ButtonEvent[] {
  const action = (exposes ?? []).find((e) => e && typeof e === 'object' && (e as { property?: unknown }).property === 'action') as
    | { values?: unknown[] }
    | undefined;
  const values = Array.isArray(action?.values) ? action.values.filter((v): v is string => typeof v === 'string' && v !== '') : [];
  return values.map((raw) => ({ raw, ...(normalisePress(model, raw) ?? {}) }));
}

export function normalisePress(model: string | undefined, action: unknown): ButtonPress | null {
  if (typeof action !== 'string' || action === '') return null;
  const override = driverForModel(model).buttons?.[action];
  if (override) return override;
  const numbered = /^(?:button_)?(\d{1,2})_([a-z_]+)$/.exec(action);
  if (numbered) {
    const press = PRESS[numbered[2]!];
    return press ? { button: Number(numbered[1]), press } : null;
  }
  const press = PRESS[action];
  return press ? { button: 1, press } : null;
}
