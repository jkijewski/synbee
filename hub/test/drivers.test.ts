import { describe, expect, it } from 'vitest';
import { normalisePress } from '../src/adapters/zigbee2mqtt/buttons.js';
import { fitLightValues } from '../src/adapters/zigbee2mqtt/device-kinds.js';
import { defaultDriver, driverFor, driverForModel, tuyaDatapointLight, type DeviceDriver } from '../src/adapters/zigbee2mqtt/drivers/index.js';
import { VERIFIED_MANUFACTURERS } from '../src/adapters/zigbee2mqtt/drivers/tuya-datapoint-light.js';
import { flattenExposes } from '../src/adapters/zigbee2mqtt/exposes.js';
import type { Z2mDevice } from '../src/adapters/zigbee2mqtt/wire.js';
import { sampleBulb, sampleWz5 } from '../src/sim/sample-devices.js';

const wz5 = sampleWz5('0x60a423fffe000001', 'wz5') as unknown as Z2mDevice;
const bulb = sampleBulb('0x60a423fffe000002', 'bulb') as unknown as Z2mDevice;
const remote: Z2mDevice = {
  ieee_address: '0x60a423fffe000003',
  friendly_name: 'remote',
  type: 'EndDevice',
  supported: true,
  model_id: 'TS0043',
  definition: { model: 'TS0043', vendor: 'Tuya', description: 'Wireless switch with 3 buttons', exposes: [], options: [] },
};

/** What the bridge does with a command's values: generic fitting, the driver's fitting, then the driver's plan. */
const plan = (driver: DeviceDriver, device: Z2mDevice, values: Record<string, unknown>) => {
  const props = flattenExposes(device.definition!.exposes);
  let v = fitLightValues(props, values);
  if (driver.fitValues) v = driver.fitValues(device, props, v);
  return driver.messages?.(device, props, v) ?? [{ values: v }];
};

describe('device drivers', () => {
  it('picks the driver for each device', () => {
    expect(driverFor(wz5)).toBe(tuyaDatapointLight);
    expect(driverFor(bulb)).toBe(defaultDriver);
    expect(driverFor(remote).id).toBe('tuya-remote-ts0043');
    expect(driverForModel('TS0043').buttons?.['3_hold']).toEqual({ button: 3, press: 'long_press' });
    expect(driverForModel('WZ5_rgbcct')).toBe(defaultDriver);
    expect(driverForModel(undefined)).toBe(defaultDriver);
    expect(normalisePress('TS0043', '2_double')).toEqual({ button: 2, press: 'double_click' });
  });

  it('records the Tuya datapoint light as verified on the Skydance WZ5', () => {
    expect(VERIFIED_MANUFACTURERS).toContain(wz5.manufacturer);
  });

  it('sends a standard light everything in one message', () => {
    expect(plan(defaultDriver, bulb, { state: 'ON', color: { hex: '#ff0000' }, brightness: 200 })).toEqual([
      { values: { state: 'ON', color: { hex: '#ff0000' }, brightness: 200 } },
    ]);
    expect(defaultDriver.groupBroadcast).toBeUndefined();
    expect(defaultDriver.trustsColorMode).toBeUndefined();
  });

  it('plans a WZ5 colour as on, a nudge, the colour and its brightness, paced', () => {
    expect(plan(tuyaDatapointLight, wz5, { state: 'ON', color: { hex: '#ff0000' }, brightness: 200 })).toEqual([
      { values: { state: 'ON' } },
      { values: { color: { hue: 358, saturation: 100 } }, waitBeforeMs: 700 },
      { values: { color: { hue: 359, saturation: 100 } }, waitBeforeMs: 600 },
      { values: { brightness: 200 }, waitBeforeMs: 600 },
    ]);
  });

  it('plans a WZ5 white as on, a nudge, the temperature and the white brightness, paced', () => {
    expect(plan(tuyaDatapointLight, wz5, { state: 'ON', color_temp: 300, brightness: 100 })).toEqual([
      { values: { state: 'ON' } },
      { values: { color_temp: 299 }, waitBeforeMs: 700 },
      { values: { color_temp: 300 }, waitBeforeMs: 600 },
      { values: { white_brightness: 100 }, waitBeforeMs: 600 },
    ]);
  });

  it('sends a WZ5 off, or a look without on, as asked', () => {
    expect(plan(tuyaDatapointLight, wz5, { state: 'OFF' })).toEqual([{ values: { state: 'OFF' } }]);
    expect(plan(tuyaDatapointLight, wz5, { brightness: 50 })).toEqual([{ values: { brightness: 50 } }]);
  });

  it('commands WZ5 groups member by member and ignores their colour mode', () => {
    expect(tuyaDatapointLight.groupBroadcast).toBe(false);
    expect(tuyaDatapointLight.memberStaggerMs).toBe(100);
    expect(tuyaDatapointLight.trustsColorMode).toBe(false);
  });
});
