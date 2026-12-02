import { EventEmitter } from 'node:events';
import { afterEach, describe, expect, it } from 'vitest';
import { Actions } from '../src/actions.js';
import type { ButtonEvent } from '../src/button-press.js';
import { openDatabase } from '../src/db.js';
import { DeviceSources, GROUP_SPAN } from '../src/device-sources.js';
import { Devices } from '../src/devices.js';
import type { ExposedProperty } from '../src/exposes.js';
import { checkValues } from '../src/features/index.js';
import { groupProperties, memberValues } from '../src/group-members.js';
import { LightGroups } from '../src/groups.js';
import { CommandError, type Device, type DeviceControl, type DeviceEvents, type DeviceGroup, type GroupControl } from '../src/ports.js';
import { RuleEngine } from '../src/rule-engine.js';
import { Rules } from '../src/rules.js';
import { buildInternalServer } from '../src/server.js';
import { FakeDevices } from './fake-devices.js';
import { signIn } from './helpers.js';

// A second device network next to Zigbee (0028): a tiny adapter for a made-up network, implementing the ports and
// registered in DeviceSources beside a Zigbee source. The core (groups, actions, rules, the device routes) works with it
// unchanged. It stands for Matter or Thread; nothing here is Matter.

const ZIGBEE_BULB = '0x60a423fffe000001';
// Ids still take the registry's form (0x + 16 hex digits, 0028); a Matter adapter would use its 64-bit node ids.
const LAMP = '0x00000000000f0001';
const BUTTON = '0x00000000000f0002';

const onOff: ExposedProperty = { property: 'state', name: 'state', type: 'binary', readable: true, writable: true, valueOn: 'ON', valueOff: 'OFF', valueToggle: 'TOGGLE' };
const level: ExposedProperty = { property: 'brightness', name: 'brightness', type: 'numeric', readable: true, writable: true, min: 0, max: 254 };
const action: ExposedProperty = { property: 'action', name: 'action', type: 'enum', readable: true, writable: false, values: ['press', 'long'] };

const device = (id: string, model: string, capabilities: ExposedProperty[], events: ButtonEvent[] = []): Device => ({
  id,
  name: model.toLowerCase(),
  network: 'fake-matter',
  role: 'other',
  supported: true,
  interviewed: true,
  definition: { model, vendor: 'Fake', description: `A ${model}`, capabilities, events, fades: false, icon: capabilities.includes(level) ? 'lightbulb' : 'settings_remote' },
  endpoints: { '1': {} },
});

/** The made-up network's adapter: devices in memory, commands applied at once, events as SynBee's own. */
class FakeMatter extends EventEmitter implements DeviceControl, GroupControl {
  readonly devices = [device(LAMP, 'Lamp', [onOff, level]), device(BUTTON, 'Button', [action], [{ raw: 'press', button: 1, press: 'single_click' }, { raw: 'long', button: 1, press: 'long_press' }])];
  readonly commands: Array<{ target: string | number; values: Record<string, unknown> }> = [];
  private readonly states = new Map<string, Record<string, unknown>>();
  private groupList: DeviceGroup[] = [];

  private publish<K extends keyof DeviceEvents>(event: K, payload: DeviceEvents[K]): void {
    this.emit(event, payload);
  }
  connected(): boolean {
    return true;
  }
  knownDevices(): Device[] {
    return this.devices;
  }
  deviceState(deviceId: string): Record<string, unknown> | undefined {
    return this.states.get(deviceId);
  }
  async command(deviceId: string, values: Record<string, unknown>): Promise<Record<string, unknown>> {
    const d = this.devices.find((x) => x.id === deviceId);
    if (!d?.definition) throw new CommandError('Unknown device', 404);
    const problem = checkValues(d.definition.capabilities, values);
    if (problem) throw new CommandError(problem, 400);
    this.commands.push({ target: deviceId, values });
    this.report(deviceId, { ...(this.states.get(deviceId) ?? {}), ...values });
    return this.states.get(deviceId)!;
  }
  report(deviceId: string, state: Record<string, unknown>): void {
    const previous = this.states.get(deviceId) ?? {};
    this.states.set(deviceId, state);
    this.publish('state', { deviceId, state, previous, changed: Object.keys(state).filter((k) => state[k] !== previous[k]) });
  }
  press(raw: string): void {
    const event = this.devices.find((d) => d.id === BUTTON)!.definition!.events.find((e) => e.raw === raw);
    this.publish('button', { deviceId: BUTTON, raw, ...(event?.button ? { button: event.button, press: event.press! } : {}) });
  }
  isOnline(): boolean | undefined {
    return true;
  }
  gatewayOnline(): boolean | null {
    return true;
  }
  async refresh(deviceId: string): Promise<Record<string, unknown>> {
    return this.states.get(deviceId) ?? {};
  }
  lightMode(): null {
    return null;
  }
  async rename(): Promise<void> {}
  async interview(): Promise<void> {}
  async configure(): Promise<void> {}
  async leave(): Promise<void> {}

  groups(): DeviceGroup[] {
    return this.groupList;
  }
  groupProperties(group: number): ExposedProperty[] {
    const g = this.groupList.find((x) => x.id === group);
    return groupProperties((g?.members ?? []).map((m) => ({ device: this.devices.find((d) => d.id === m.deviceId), endpoint: m.endpoint })));
  }
  async createGroup(display: string, members: Array<{ deviceId: string; endpoint?: number }>): Promise<DeviceGroup> {
    const g = { id: this.groupList.length + 1, name: display, members: members.map((m) => ({ deviceId: m.deviceId, endpoint: m.endpoint ?? 1 })) };
    this.groupList.push(g);
    return g;
  }
  async addGroupMember(group: number, deviceId: string, endpoint = 1): Promise<void> {
    this.groupList.find((g) => g.id === group)?.members.push({ deviceId, endpoint });
  }
  async removeGroupMember(group: number, deviceId: string): Promise<void> {
    const g = this.groupList.find((x) => x.id === group);
    if (g) g.members = g.members.filter((m) => m.deviceId !== deviceId);
  }
  async removeGroup(group: number): Promise<void> {
    this.groupList = this.groupList.filter((g) => g.id !== group);
  }
  async renameGroup(group: number, display: string): Promise<void> {
    const g = this.groupList.find((x) => x.id === group);
    if (g) g.name = display;
  }
  async groupCommand(group: number, values: Record<string, unknown>): Promise<void> {
    const g = this.groupList.find((x) => x.id === group);
    if (!g) throw new CommandError('Unknown group', 404);
    this.commands.push({ target: group, values });
    for (const m of g.members) {
      const mine = memberValues(this.devices.find((d) => d.id === m.deviceId), m.endpoint, values);
      if (Object.keys(mine).length) await this.command(m.deviceId, mine);
    }
  }
}

function setup() {
  const zigbee = new FakeDevices([ZIGBEE_BULB]);
  const matter = new FakeMatter();
  const sources = new DeviceSources([
    { id: 1, source: zigbee },
    { id: 2, source: matter },
  ]);
  const db = openDatabase(':memory:');
  const registry = new Devices(db);
  for (const d of sources.knownDevices()) registry.addPaired(d.id, d.name);
  return { zigbee, matter, sources, db };
}

const closers: Array<() => Promise<unknown>> = [];
afterEach(async () => {
  for (const c of closers.splice(0)) await c();
});

describe('a second device network beside Zigbee', () => {
  it('routes commands and passes on state and button events from both networks', async () => {
    const { zigbee, matter, sources } = setup();
    expect(sources.knownDevices().map((d) => [d.id, d.network])).toEqual([
      [ZIGBEE_BULB, 'zigbee'],
      [LAMP, 'fake-matter'],
      [BUTTON, 'fake-matter'],
    ]);
    expect(sources.sourceOf(LAMP)?.id).toBe(2);
    const states: string[] = [];
    const buttons: unknown[] = [];
    sources.on('state', (e: DeviceEvents['state']) => states.push(e.deviceId));
    sources.on('button', (e: DeviceEvents['button']) => buttons.push(e));
    await sources.command(LAMP, { state: 'ON', brightness: 100 });
    await sources.command(ZIGBEE_BULB, { state: 'ON' });
    expect(matter.commands).toEqual([{ target: LAMP, values: { state: 'ON', brightness: 100 } }]);
    expect(zigbee.commands).toEqual([{ target: ZIGBEE_BULB, values: { state: 'ON' } }]);
    expect(states).toEqual([LAMP, ZIGBEE_BULB]);
    expect(sources.deviceState(LAMP)).toEqual({ state: 'ON', brightness: 100 });
    matter.press('press');
    expect(buttons).toEqual([{ deviceId: BUTTON, raw: 'press', button: 1, press: 'single_click' }]);
    await expect(sources.command(LAMP, { brightness: 999 })).rejects.toThrow(/at most 254/);
  });

  it('runs a rule from a button on one network that switches devices and a group on both', async () => {
    const { zigbee, matter, sources, db } = setup();
    const groups = new LightGroups(db, sources);
    const actions = new Actions(db, sources, groups);
    const rules = new Rules(db, sources);
    const engine = new RuleEngine(db, rules, { zigbee: sources, actions, groups, minuteTimer: false });
    engine.start();
    // One light group across both networks: a part on each, one group to the core.
    const group = await groups.create({ name: 'Living room', members: [{ ieee: ZIGBEE_BULB }, { ieee: LAMP }] });
    expect(zigbee.groups().map((g) => g.name)).toEqual(['Living room']);
    expect(matter.groups().map((g) => g.name)).toEqual(['Living room']);
    expect(groups.get(group.id)!.members.map((m) => m.ieee)).toEqual([ZIGBEE_BULB, LAMP]);
    expect(groups.get(group.id)!.properties.map((p) => p.property)).toEqual(expect.arrayContaining(['state', 'brightness']));
    const created = sources.groups().find((g) => g.name === 'Living room')!;
    expect(created.id).toBeLessThan(GROUP_SPAN);

    // The button's events come from its definition, as for a Zigbee remote; a rule for a press is checked against them.
    rules.create({
      name: 'Evening',
      enabled: true,
      when: [{ type: 'button', device: BUTTON, button: 1, press: 'single_click' }],
      then: [
        { type: 'group', group: group.id, values: { state: 'ON' } },
        { type: 'device', device: LAMP, values: { brightness: 50 } },
      ],
    });
    expect(() =>
      rules.create({ name: 'Wrong', enabled: true, when: [{ type: 'button', device: BUTTON, button: 2, press: 'single_click' }], then: [{ type: 'group', group: group.id, values: { state: 'OFF' } }] }),
    ).toThrow(/button has no button 2 single_click/);
    matter.press('press');
    await until(() => sources.deviceState(LAMP)?.brightness === 50);
    expect(sources.deviceState(ZIGBEE_BULB)?.state).toBe('ON');
    expect(sources.deviceState(LAMP)?.state).toBe('ON');
    engine.stop();
  });

  it('shows a device of the other network through the device routes, like a Zigbee one', async () => {
    const { sources, db } = setup();
    const app = buildInternalServer({ webSetup: true, db, version: 't', control: sources });
    closers.push(() => app.close());
    const cookie = await signIn(app);
    const res = await app.inject({ method: 'GET', url: `/api/devices/${LAMP}`, headers: { cookie } });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ ieee: LAMP, recognised: true, model: 'Lamp', vendor: 'Fake', icon: 'lightbulb' });
    expect((res.json() as { properties: ExposedProperty[] }).properties.map((p) => p.property)).toEqual(['state', 'brightness']);
    const set = await app.inject({ method: 'POST', url: `/api/devices/${LAMP}/command`, headers: { cookie }, payload: { state: 'OFF' } });
    expect(set.statusCode).toBe(200);
    expect(sources.deviceState(LAMP)?.state).toBe('OFF');
  });
});

async function until(check: () => boolean, ms = 2000): Promise<void> {
  const end = Date.now() + ms;
  while (!check()) {
    if (Date.now() > end) throw new Error('timed out');
    await new Promise((r) => setTimeout(r, 5));
  }
}
