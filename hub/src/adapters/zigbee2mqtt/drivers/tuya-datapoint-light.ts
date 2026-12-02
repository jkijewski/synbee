import type { ExposedProperty } from '../../../exposes.js';
import type { Z2mDevice } from '../wire.js';
import type { CommandPart, DeviceDriver } from './types.js';

// Tuya LED controllers that speak Tuya's own datapoints instead of standard Zigbee clusters (model id TS0601).
//
// Verified only on the Skydance WZ5 (manufacturer `_TZE200_mde0utnv`). The match is still every TS0601, which is what
// runs on real networks today; other TS0601 devices (thermostats, sensors) aren't lights and mostly pass through as
// one message, but a group with one is commanded member by member. Narrow `matches` to VERIFIED_MANUFACTURERS once
// that is decided.

/** Manufacturers this driver was verified with on real devices. */
export const VERIFIED_MANUFACTURERS: readonly string[] = ['_TZE200_mde0utnv'];

/** Pause between the parts of one command (colour, brightness, on). */
export const PART_GAP_MS = 600;
/** Pause after switching the light on, before its colour or white is sent. */
export const ON_GAP_MS = 700;
/** Stagger between the members of a group, which are switched together. */
export const MEMBER_STAGGER_MS = 100;

const LIGHT_LOOK = ['brightness', 'color', 'color_temp', 'white_brightness'];

/** The converter reads 0 as "keep the previous value", so hue 0 (pure red) is sent as 359 and saturation 0 as 1. */
function fitValues(_device: Z2mDevice, _props: ExposedProperty[], values: Record<string, unknown>): Record<string, unknown> {
  if (!values.color || typeof values.color !== 'object') return values;
  const col = { ...(values.color as Record<string, unknown>) };
  if (col.hue === 0) col.hue = 359;
  if (col.saturation === 0) col.saturation = 1;
  return { ...values, color: col };
}

/**
 * The light handles colour, white temperature and both brightnesses with one converter, which Zigbee2MQTT uses once
 * per message, and it ignores a change of mode (colour or white) while it is off. So it gets, each in a message of its own:
 * - "on" (or any other non-look value) first, so the look that follows is applied, not just stored;
 * - a slightly different colour or white temperature before the wanted one, since an unchanged value is ignored;
 * - colour, then its brightness (in colour mode, "brightness" is the colour's brightness); or
 * - white temperature, then the white channel's brightness (a "brightness" asked with a white temperature means it).
 * Turning off needs nothing else, and a look without "on" is sent as asked.
 * Zigbee2MQTT confirms at once from its own cache, so the parts are paced: the light needs time to apply each one
 * (longer to come on), or it drops the next.
 */
function messages(_device: Z2mDevice, props: ExposedProperty[], values: Record<string, unknown>): CommandPart[] {
  if (!Object.keys(values).some((k) => LIGHT_LOOK.includes(k))) return [{ values }];
  const { color, color_temp: colorTemp, brightness, white_brightness: whiteBrightness, ...rest } = values;
  const separateWhite = props.some((p) => p.property === 'white_brightness');
  const parts: Array<Record<string, unknown>> = [];
  // These controllers ignore a colour or white temperature identical to the one they have stored, and then stay in
  // their other mode (seen on the real strips). A slightly different value first makes the wanted one a change.
  if (color !== undefined) {
    const c = color as Record<string, unknown>;
    if (typeof c.hue === 'number') parts.push({ color: { ...c, hue: c.hue >= 2 ? c.hue - 1 : c.hue + 1 } });
    parts.push({ color });
    if (brightness !== undefined) parts.push({ brightness });
    if (whiteBrightness !== undefined) parts.push({ white_brightness: whiteBrightness });
  } else if (colorTemp !== undefined) {
    const ct = props.find((p) => p.property === 'color_temp');
    if (typeof colorTemp === 'number') parts.push({ color_temp: colorTemp > (ct?.min ?? 0) ? colorTemp - 1 : colorTemp + 1 });
    parts.push({ color_temp: colorTemp });
    const white = whiteBrightness ?? (separateWhite ? brightness : undefined);
    if (white !== undefined) parts.push({ white_brightness: white });
    if (!separateWhite && brightness !== undefined) parts.push({ brightness });
  } else {
    if (brightness !== undefined) parts.push({ brightness });
    if (whiteBrightness !== undefined) parts.push({ white_brightness: whiteBrightness });
  }
  if (Object.keys(rest).length > 0) parts.unshift(rest);
  return parts.map((part, i) => (i === 0 ? { values: part } : { values: part, waitBeforeMs: parts[i - 1]!.state !== undefined ? ON_GAP_MS : PART_GAP_MS }));
}

export const tuyaDatapointLight: DeviceDriver = {
  id: 'tuya-datapoint-light',
  description: 'Tuya datapoint LED controller (TS0601); verified on Skydance WZ5 _TZE200_mde0utnv.',
  matches: (device) => device.model_id === 'TS0601',
  fitValues,
  messages,
  // Zigbee2MQTT can't send colour or brightness to these as a group broadcast ("Not supported for groups").
  groupBroadcast: false,
  memberStaggerMs: MEMBER_STAGGER_MS,
  // They only echo a cached colour mode, not what they show.
  trustsColorMode: false,
};
