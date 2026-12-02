import type { Z2mDevice } from '../ports.js';
import { defaultDriver } from './default.js';
import { tuyaDatapointLight } from './tuya-datapoint-light.js';
import { tuyaRemotes } from './tuya-remotes.js';
import type { DeviceDriver } from './types.js';

export type { CommandPart, DeviceDriver } from './types.js';
export { defaultDriver } from './default.js';
export { tuyaDatapointLight } from './tuya-datapoint-light.js';
export { tuyaRemotes } from './tuya-remotes.js';

/** Every driver, most specific first; the default, which matches anything, last. */
export const DRIVERS: readonly DeviceDriver[] = [tuyaDatapointLight, ...tuyaRemotes, defaultDriver];

/** The driver for a device. */
export function driverFor(device: Z2mDevice): DeviceDriver {
  return DRIVERS.find((d) => d.matches(device)) ?? defaultDriver;
}

/** The driver for a Zigbee2MQTT model name (`definition.model`), for callers that have only that. */
export function driverForModel(model: string | undefined): DeviceDriver {
  return (model && DRIVERS.find((d) => d.models?.includes(model))) || defaultDriver;
}
