import type { DeviceDriver } from './types.js';

/** A standard Zigbee device: values as they are, one message per command, group broadcasts, trusted colour mode. */
export const defaultDriver: DeviceDriver = {
  id: 'default',
  description: 'Standard Zigbee device, taken as Zigbee2MQTT describes it.',
  matches: () => true,
};
