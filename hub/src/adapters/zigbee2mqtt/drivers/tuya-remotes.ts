import type { ButtonPress, PressType } from '../../../button-press.js';
import type { DeviceDriver } from './types.js';

// Tuya wireless remotes (the "Wireless Switch" family, 1 to 4 buttons). Their `action` values are Zigbee2MQTT's
// documented ones: `<button>_single`, `<button>_double`, `<button>_hold`.

const PRESSES: Record<string, PressType> = { single: 'single_click', double: 'double_click', hold: 'long_press' };

const numbered = (count: number): Record<string, ButtonPress> =>
  Object.fromEntries(
    Array.from({ length: count }, (_, i) => Object.entries(PRESSES).map(([raw, press]) => [`${i + 1}_${raw}`, { button: i + 1, press }] as const)).flat(),
  );

const remote = (model: string, count: number): DeviceDriver => ({
  id: `tuya-remote-${model.toLowerCase()}`,
  description: `Tuya ${count}-button wireless remote (${model}).`,
  models: [model],
  matches: (device) => device.definition?.model === model,
  buttons: numbered(count),
});

export const tuyaRemotes: DeviceDriver[] = [remote('TS0041', 1), remote('TS0042', 2), remote('TS0043', 3), remote('TS0044', 4)];
