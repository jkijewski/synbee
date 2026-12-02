import type { ButtonEvent, ButtonPress } from './button-press.js';
import type { ExposedProperty } from './exposes.js';
import type { LightMode } from './features/light-summary.js';

// Ports (0015, 0028): what the hub's modules need from the world of devices, as interfaces in SynBee's own terms. Each
// device network is an adapter behind them (adapters/<network>/; Zigbee2MQTT in adapters/zigbee2mqtt/), and
// DeviceSources (0023) routes between the adapters. Modules depend on these, never on an adapter; tests can pass a fake.

/** What a device does for its network, as far as the core needs to know. */
export type DeviceRole = 'coordinator' | 'router' | 'end-device' | 'other';

/** A device of some network, as an adapter presents it to the core. */
export interface Device {
  /**
   * Stable id, unique across networks; the key the registry, the history and the APIs use. Zigbee: the IEEE address
   * (0x + 16 hex digits). Compare in lower case.
   */
  id: string;
  /** The device's name in its own network (for Zigbee2MQTT its friendly name), which the adapter derives from the owner's name. */
  name: string;
  /** Which kind of network the device is on, such as 'zigbee'. */
  network: string;
  role: DeviceRole;
  /** Whether the network supports the device (Zigbee2MQTT has a converter for it). */
  supported: boolean;
  /** Whether the network has read the device's details (its interview); undefined when it doesn't say. */
  interviewed?: boolean;
  /** What the device is and can do, when its network recognises it; null otherwise. */
  definition: DeviceDefinition | null;
  /** The model the device reports of itself, for one that wasn't recognised. */
  modelId?: string;
  /** The manufacturer the device reports of itself. */
  manufacturer?: string;
  /** The device's endpoints (channels) by number, with the name each has where it has one (l1, l2…). */
  endpoints?: Record<string, { name?: string }>;
}

/** A recognised device: what it is, and what it can do in SynBee's capability model (exposes.ts). */
export interface DeviceDefinition {
  model: string;
  vendor: string;
  description: string;
  /** Every property the device has, in SynBee's capability model; feature modules work on these. */
  capabilities: ExposedProperty[];
  /** The button events the device can send (remotes), for rule choices; empty for other devices. */
  events: ButtonEvent[];
  /** Whether the device takes a fade (`transition`) with its commands. */
  fades: boolean;
  /** The icon the hub shows unless the owner chose one (a Material Symbols name, device-icons.ts). */
  icon: string;
}

/** A group of devices one command reaches at once (a Zigbee group: one broadcast switches every member). */
export interface DeviceGroup {
  /** The group's id in its source (16-bit for Zigbee); DeviceSources makes the ids unique across sources. */
  id: number;
  /** The group's name in its network. */
  name: string;
  /** Members by device and endpoint (channel); a whole device is in with its first endpoint. */
  members: Array<{ deviceId: string; endpoint: number }>;
}

/** A command the devices refused or that could not be confirmed, with an HTTP-like status. */
export class CommandError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

/** Events about devices, delivered in-process. */
export interface DeviceEvents {
  /** A device reported values; `changed` lists the properties that differ from before. */
  state: { deviceId: string; state: Record<string, unknown>; previous: Record<string, unknown>; changed: string[] };
  /** A remote's button was pressed; `button` and `press` are set when the value maps to them. */
  button: { deviceId: string; raw: unknown } & Partial<ButtonPress>;
  availability: { deviceId: string; online: boolean };
  'device-joined': { deviceId: string; name: string; imported: boolean };
  /** A device source came online or went offline (for Zigbee: Zigbee2MQTT, and through it the gateway). */
  gateway: { online: boolean; /** Which gateway (device source), when there are several (0023). */ source?: number };
}

/** A typed event channel: listeners get exactly the payload of the event they subscribe to. */
export interface EventSource<E> {
  on<K extends keyof E & string>(event: K, listener: (payload: E[K]) => void): unknown;
  off<K extends keyof E & string>(event: K, listener: (payload: E[K]) => void): unknown;
}

/** Reading and controlling single devices, and their events. */
export interface DeviceControl extends EventSource<DeviceEvents> {
  connected(): boolean;
  knownDevices(): Device[];
  deviceState(deviceId: string): Record<string, unknown> | undefined;
  /** Sets values and resolves with the confirmed state; rejects with CommandError. */
  command(deviceId: string, values: Record<string, unknown>): Promise<Record<string, unknown>>;
  /** True or false once availability is known, otherwise undefined. */
  isOnline(deviceId: string): boolean | undefined;
  /** Whether the source is running and connected to its network (Zigbee2MQTT to the gateway); null until it has said. */
  gatewayOnline(): boolean | null;
  /** Asks the device for its current values of these properties (those it can be asked for); resolves with its state. */
  refresh(deviceId: string, properties: string[]): Promise<Record<string, unknown>>;
  /** Whether a light shows colour or white, as far as the hub knows; null when unknown. */
  lightMode(deviceId: string): LightMode | null;
  /** Gives the device a new name in the radio layer, derived from the name the owner sees. */
  rename(deviceId: string, displayName: string): Promise<void>;
  /** Reads a joined device's details again, for one that wasn't recognised or fully read when it joined. */
  interview(deviceId: string): Promise<void>;
  /** Sets up a device's reporting again (after a gateway replacement, or when it stopped reporting changes). */
  configure(deviceId: string): Promise<void>;
  /** Asks a joined device to leave the network (not forced), so it looks for a network again. */
  leave(deviceId: string): Promise<void>;
}

/** Groups of devices: one command reaches every member (for Zigbee one broadcast). */
export interface GroupControl {
  connected(): boolean;
  groups(): DeviceGroup[];
  /** The devices, to tell which channel of a multi-channel switch a member (device and endpoint) is. */
  knownDevices(): Device[];
  /** Properties a group can be set to. */
  groupProperties(group: number): ExposedProperty[];
  createGroup(display: string, members: Array<{ deviceId: string; endpoint?: number }>): Promise<DeviceGroup>;
  addGroupMember(group: number, deviceId: string, endpoint?: number): Promise<void>;
  removeGroupMember(group: number, deviceId: string, endpoint?: number): Promise<void>;
  removeGroup(group: number): Promise<void>;
  /** Gives a group its network's name for a new display name; its id, members and everything using it stay. */
  renameGroup(group: number, display: string): Promise<void>;
  groupCommand(group: number, values: Record<string, unknown>): Promise<void>;
}
