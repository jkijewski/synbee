import { flattenExposes, type ExposedProperty } from './exposes.js';
import { relativeKeys, TRANSITION } from './features/index.js';
import { isLight, lightSummary, summaryWords, type LightMode } from './features/light-summary.js';
import type { Z2mDevice } from './ports.js';

// What a light group can hold: whole lights, single on/off switches and plugs, and each on/off channel of a
// multi-channel switch (one Zigbee endpoint, such as l2 of a 3-gang switch). A channel member is a group member with
// that endpoint; its on/off is the device's `state_<channel>`. Pure: shared by the hub and the web UI.

export type GroupMemberKind = 'light' | 'switch';

/** Something that can be put into a light group. */
export interface GroupChoice {
  ieee: string;
  /** The Zigbee endpoint, for a channel of a multi-channel switch; absent for a whole device. */
  endpoint?: number;
  /** Zigbee2MQTT's name of the channel (l1, l2…). */
  channel?: string;
  kind: GroupMemberKind;
}

const propsOf = (device: Z2mDevice | undefined): ExposedProperty[] => flattenExposes(device?.definition?.exposes);

/** The name Zigbee2MQTT gives one of the device's endpoints (l1, l2…), from its device list; undefined if none. */
export function endpointName(device: Z2mDevice | undefined, endpoint: number | undefined): string | undefined {
  if (endpoint === undefined) return undefined;
  const name = device?.endpoints?.[String(endpoint)]?.name;
  return typeof name === 'string' && name !== '' && name !== 'default' ? name : undefined;
}

/** The endpoint with this name, when exactly one endpoint has it. Devices that put every channel on one endpoint have none. */
export function endpointNumber(device: Z2mDevice | undefined, name: string): number | undefined {
  const ids = Object.entries(device?.endpoints ?? {})
    .filter(([, e]) => e?.name === name)
    .map(([id]) => Number(id))
    .filter((id) => Number.isInteger(id) && id >= 1 && id <= 240);
  return ids.length === 1 ? ids[0] : undefined;
}

/** A settable on/off (ON / OFF), not a lock's or a cover's state. */
const switches = (p: ExposedProperty) => p.type === 'binary' && p.writable && p.valueOn === 'ON' && p.valueOff === 'OFF';

/** The writable on/off of one channel: `state_<channel>`, a binary property of that endpoint. */
function channelStateProp(props: ExposedProperty[], channel: string): ExposedProperty | undefined {
  return props.find((p) => p.property === `state_${channel}` && p.endpoint === channel && switches(p));
}

/** The device's on/off channels that can each be a group member: those with an endpoint of their own. */
export function switchChannels(device: Z2mDevice | undefined): Array<{ channel: string; endpoint: number }> {
  const props = propsOf(device);
  const out: Array<{ channel: string; endpoint: number }> = [];
  for (const p of props) {
    if (!p.endpoint || p.property !== `state_${p.endpoint}` || !channelStateProp(props, p.endpoint)) continue;
    const endpoint = endpointNumber(device, p.endpoint);
    if (endpoint !== undefined && !out.some((c) => c.channel === p.endpoint)) out.push({ channel: p.endpoint, endpoint });
  }
  return out;
}

/** The channel a group member is, when it is one channel of a multi-channel switch. */
export function memberChannel(device: Z2mDevice | undefined, endpoint: number | undefined): string | undefined {
  const name = endpointName(device, endpoint);
  return name && channelStateProp(propsOf(device), name) ? name : undefined;
}

/** The property that says whether a member is on: `state_l2` for a channel, `state` otherwise. */
export function memberStateKey(device: Z2mDevice | undefined, endpoint: number | undefined): string {
  const channel = memberChannel(device, endpoint);
  return channel ? `state_${channel}` : 'state';
}

/** Whether a whole device switches on and off without being a light: a plug, a relay, a single-channel switch. */
function isOnOff(props: ExposedProperty[]): boolean {
  return props.some((p) => p.property === 'state' && !p.endpoint && switches(p));
}

/** What of this device can go into a light group: the whole light or switch, or each of its on/off channels. */
export function groupChoices(device: Z2mDevice | undefined): GroupChoice[] {
  if (!device?.definition) return [];
  const ieee = device.ieee_address.toLowerCase();
  const props = propsOf(device);
  if (isLight(props)) return [{ ieee, kind: 'light' }];
  if (isOnOff(props)) return [{ ieee, kind: 'switch' }];
  return switchChannels(device).map((c) => ({ ieee, endpoint: c.endpoint, channel: c.channel, kind: 'switch' as const }));
}

/**
 * What one member offers a group: a channel its on/off (as the group's `state`), a device its main controls (not its
 * settings or diagnostics, nor the controls of one of its endpoints).
 */
export function memberProperties(device: Z2mDevice | undefined, endpoint: number | undefined): ExposedProperty[] {
  const props = propsOf(device);
  const channel = memberChannel(device, endpoint);
  if (channel) {
    const { endpoint: _endpoint, ...prop } = channelStateProp(props, channel)!;
    return [{ ...prop, property: 'state', name: 'state' }];
  }
  return props.filter((p) => !p.category && !p.endpoint);
}

/** Whether a member takes this group value: one of its own properties, or a relative change of one (brightness_step). */
export function memberTakes(device: Z2mDevice | undefined, endpoint: number | undefined, key: string): boolean {
  const own = memberProperties(device, endpoint);
  return own.some((p) => p.property === key && p.writable) || relativeKeys(own).has(key);
}

/**
 * What a group can be set to: everything any member can do (on/off, brightness, colour, white temperature…), so a
 * group of a dimmable and a plain light offers brightness. Ranges and choices are those of all members together.
 */
export function groupProperties(members: Array<{ device: Z2mDevice | undefined; endpoint?: number }>): ExposedProperty[] {
  const out = new Map<string, ExposedProperty>();
  for (const m of members) {
    if (!m.device?.definition) continue;
    for (const p of memberProperties(m.device, m.endpoint)) {
      const seen = out.get(p.property);
      if (!seen) {
        out.set(p.property, { ...p });
        continue;
      }
      seen.writable ||= p.writable;
      seen.readable ||= p.readable;
      if (p.min !== undefined) seen.min = seen.min === undefined ? p.min : Math.min(seen.min, p.min);
      if (p.max !== undefined) seen.max = seen.max === undefined ? p.max : Math.max(seen.max, p.max);
      if (p.values) seen.values = [...new Set([...(seen.values ?? []), ...p.values])];
      // Members on different steps: any value in the range is offered, and each device rounds to its own.
      if (seen.step !== p.step) delete seen.step;
    }
  }
  return [...out.values()];
}

/**
 * Values sent to a group, as one member takes them: only what it can do. An on/off alone goes to every member (a
 * channel as its own `state_<channel>`). A brightness, colour or white temperature goes only to members that have it,
 * with the on/off that comes with it; a member with none of the command's settings takes nothing, so a relay or a
 * plain light doesn't switch on for a dimming or a colour.
 */
export function memberValues(device: Z2mDevice | undefined, endpoint: number | undefined, values: Record<string, unknown>): Record<string, unknown> {
  const settings = Object.keys(values).filter((k) => k !== 'state' && k !== TRANSITION);
  const mine = settings.filter((k) => memberTakes(device, endpoint, k));
  if (settings.length > 0 && mine.length === 0) return {};
  const out: Record<string, unknown> = Object.fromEntries(mine.map((k) => [k, values[k]]));
  if ('state' in values && memberTakes(device, endpoint, 'state')) out.state = values.state;
  if (Object.keys(out).length === 0) return {};
  if (TRANSITION in values) out[TRANSITION] = values[TRANSITION];
  const channel = memberChannel(device, endpoint);
  if (channel && 'state' in out) {
    out[`state_${channel}`] = out.state;
    delete out.state;
  }
  return out;
}

/** Whether a member is on, from its reported state; undefined when it hasn't said. */
export function memberIsOn(device: Z2mDevice | undefined, endpoint: number | undefined, state: Record<string, unknown>): boolean | undefined {
  const key = memberStateKey(device, endpoint);
  const value = state[key];
  if (value === undefined) return undefined;
  const prop = propsOf(device).find((p) => p.property === key);
  return String(value).toUpperCase() === String(prop?.valueOn ?? 'ON').toUpperCase();
}

/** One member in words: a light's look ("On · red · 29 %"), or "On" / "Off" for a switch or channel; empty when unknown. */
export function memberWords(device: Z2mDevice | undefined, endpoint: number | undefined, state: Record<string, unknown>, mode: LightMode | null): string {
  const props = propsOf(device);
  if (!memberChannel(device, endpoint) && isLight(props)) return summaryWords(lightSummary(props, state, mode));
  if (!memberChannel(device, endpoint) && !isOnOff(props)) return '';
  const on = memberIsOn(device, endpoint, state);
  return on === undefined ? '' : on ? 'On' : 'Off';
}

/** A group in words from its members' words: "Off", the one look they share, or how many are on; null when unknown. */
export function groupWords(words: string[]): string | null {
  if (words.length === 0 || words.some((w) => w === '')) return null;
  if (words.every((w) => w === words[0])) return words[0]!;
  const on = words.filter((w) => w !== 'Off').length;
  return on === 0 ? 'Off' : `${on} of ${words.length} on`;
}
