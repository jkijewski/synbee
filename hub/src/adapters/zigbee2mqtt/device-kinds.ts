import { hexToHs, withoutFade } from '../../device-kinds.js';
import type { ExposedProperty } from '../../exposes.js';
import { TRANSITION } from '../../features/index.js';
import type { Z2mDevice } from './wire.js';

// What Zigbee2MQTT does with names, fades and light values (0009). Pure: shared by the bridge and the mapping to
// SynBee's devices, with no MQTT or storage.

const POLISH: Record<string, string> = { ą: 'a', ć: 'c', ę: 'e', ł: 'l', ń: 'n', ó: 'o', ś: 's', ź: 'z', ż: 'z' };

/** The plain ASCII form of a display name, used as Zigbee2MQTT's friendly name because it becomes part of MQTT topics. */
export function z2mFriendlyName(display: string): string {
  const ascii = display
    .toLowerCase()
    .replace(/[ąćęłńóśźż]/g, (c) => POLISH[c] ?? c)
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
  return (ascii || 'device').slice(0, 60);
}

/** Whether Zigbee2MQTT offers a fade (its `transition` option) for this device; most lights do, Tuya datapoint ones don't. */
export function supportsFade(device: Z2mDevice): boolean {
  return (device.definition?.options ?? []).some((o) => o !== null && typeof o === 'object' && ((o as { name?: unknown }).name === TRANSITION || (o as { property?: unknown }).property === TRANSITION));
}

/** Drops the fade for devices that can't fade, instead of having Zigbee2MQTT refuse the whole command. */
export function withoutUnsupportedFade(device: Z2mDevice, values: Record<string, unknown>): Record<string, unknown> {
  return TRANSITION in values && !supportsFade(device) ? withoutFade(values) : values;
}

/**
 * Fits light values to how a device takes them (0009): a light that takes colour only as hue and saturation
 * (`color_hs`, such as Skydance WZ5) gets a hex colour as hue and saturation, since its converter ignores hex.
 * Model quirks come after this, from the device's driver (`drivers/`).
 */
export function fitLightValues(props: ExposedProperty[], values: Record<string, unknown>): Record<string, unknown> {
  const out = { ...values };
  const colorProp = props.find((p) => p.property === 'color');
  const c = out.color as Record<string, unknown> | undefined;
  if (c && typeof c === 'object' && typeof c.hex === 'string' && colorProp?.name === 'color_hs') {
    const hs = hexToHs(c.hex);
    if (hs) out.color = hs;
  }
  return out;
}
