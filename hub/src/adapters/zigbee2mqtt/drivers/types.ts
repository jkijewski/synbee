import type { ButtonPress } from '../../../button-press.js';
import type { ExposedProperty } from '../../../exposes.js';
import type { Z2mDevice } from '../wire.js';

// What a Zigbee2MQTT device driver is: everything the adapter does differently for one kind of Zigbee device (one
// model, or one family that behaves alike), kept out of the generic code. Pure: no MQTT or storage.

/** One message of a command, and how long to wait before sending it (ignored for the first message sent). */
export interface CommandPart {
  values: Record<string, unknown>;
  waitBeforeMs?: number;
}

export interface DeviceDriver {
  /** Stable name, used in tests and logs. */
  id: string;
  /** What the driver is for, and which devices it was verified with. */
  description: string;
  /** Whether this driver is for the device. Drivers are tried in order, most specific first. */
  matches(device: Z2mDevice): boolean;
  /** Zigbee2MQTT model names (`definition.model`) this driver covers, for lookups that only have the model name. */
  models?: readonly string[];
  /** Adjusts values the device would read differently from the standard (after the generic fitting). */
  fitValues?(device: Z2mDevice, props: ExposedProperty[], values: Record<string, unknown>): Record<string, unknown>;
  /** The messages to send for one command, in order. Default: everything in one message. */
  messages?(device: Z2mDevice, props: ExposedProperty[], values: Record<string, unknown>): CommandPart[];
  /** False when the device can't take a group broadcast, so a group with it is commanded member by member. Default true. */
  groupBroadcast?: boolean;
  /** Pause between members when a group is commanded member by member. */
  memberStaggerMs?: number;
  /** False when the device's reported `color_mode` is only an echo, not what it shows. Default true. */
  trustsColorMode?: boolean;
  /** Raw `action` values mapped to buttons and presses, where the generic reading would get them wrong. */
  buttons?: Record<string, ButtonPress>;
}
