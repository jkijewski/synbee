import { dump, load } from 'js-yaml';

// Zigbee2MQTT's configuration.yaml from a backup (0007, 0029). A backup file comes from outside, and the configuration
// can make Zigbee2MQTT load code, read other files or talk to other servers. A restore needs only the network's identity
// and the devices' and groups' own sections; everything else is set by the supervisor at every start (z2m.mjs).

type Section = Record<string, unknown>;

const isSection = (v: unknown): v is Section => typeof v === 'object' && v !== null && !Array.isArray(v);
const isInt = (v: unknown, min: number, max: number): v is number => Number.isInteger(v) && (v as number) >= min && (v as number) <= max;
const isBytes = (v: unknown, length: number) => Array.isArray(v) && v.length === length && v.every((b) => isInt(b, 0, 255));

/** What is kept of `advanced`. Values only, as Zigbee2MQTT writes them: a text such as "!file key" would name another file. */
const NETWORK: Record<string, (v: unknown) => boolean> = {
  network_key: (v) => isBytes(v, 16),
  pan_id: (v) => isInt(v, 0, 0xffff),
  ext_pan_id: (v) => isBytes(v, 8),
  channel: (v) => isInt(v, 11, 26),
};

/** The entries of a section with a known kind of key; a section kept in another file is dropped. */
function entries(value: unknown, key: RegExp): Section | null {
  if (!isSection(value)) return null;
  const kept = Object.entries(value).filter(([k, v]) => key.test(k) && isSection(v));
  return kept.length ? Object.fromEntries(kept) : null;
}

/** The configuration with only what a restore needs. Throws when it isn't one, or when the network's identity is damaged. */
export function restorableConfiguration(yaml: string): string {
  const config = load(yaml);
  if (!isSection(config)) throw new Error('not a Zigbee2MQTT configuration');
  const out: Section = {};
  // The format's version: without it, Zigbee2MQTT would take the file for an old one and convert it.
  if (isInt(config.version, 2, 1000)) out.version = config.version;
  const advanced: Section = {};
  for (const [name, valid] of Object.entries(NETWORK)) {
    const value = isSection(config.advanced) ? config.advanced[name] : undefined;
    if (value === undefined) continue;
    if (!valid(value)) throw new Error(`${name} is damaged`);
    advanced[name] = value;
  }
  if (Object.keys(advanced).length) out.advanced = advanced;
  const devices = entries(config.devices, /^0x[0-9a-f]{16}$/i);
  if (devices) out.devices = devices;
  const groups = entries(config.groups, /^\d{1,5}$/);
  if (groups) out.groups = groups;
  return dump(out);
}
