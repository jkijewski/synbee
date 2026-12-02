import { afterEach, describe, expect, it } from 'vitest';
import { Actions } from '../src/actions.js';
import { openDatabase } from '../src/db.js';
import { DeviceViews } from '../src/device-views.js';
import { Devices } from '../src/devices.js';
import {
  endpointNumber,
  groupChoices,
  groupProperties,
  groupWords,
  memberChannel,
  memberIsOn,
  memberValues,
  memberWords,
} from '../src/group-members.js';
import { LightGroups } from '../src/groups.js';
import { RuleEngine } from '../src/rule-engine.js';
import { Rooms } from '../src/rooms.js';
import { Rules } from '../src/rules.js';
import { buildInternalServer } from '../src/server.js';
import { sampleBulbs, sampleDevices, sampleSensors } from '../src/sim/sample-devices.js';
import { startSimulator, type Simulator } from '../src/sim/simulator.js';
import { ZigbeeBridge } from '../src/adapters/zigbee2mqtt/bridge.js';
import { toDevice } from '../src/adapters/zigbee2mqtt/devices.js';
import type { Z2mDevice } from '../src/adapters/zigbee2mqtt/wire.js';
import { FakeDevices } from './fake-devices.js';
import { signIn } from './helpers.js';

// Light groups holding the on/off channels of a multi-channel switch (one Zigbee endpoint each), and plugs.

const SWITCH = '0xa4c1380000000001'; // "biurko robocze": channels l1, l2, l3 on endpoints 1, 2, 3
const BULB = '0x60a423fffe000001';
const PLUG = '0x00158d0000000106';
const LOCK = toDevice(sampleSensors.find((d) => d.friendly_name === 'front_lock')!);
const all = ([...sampleDevices, ...sampleBulbs, ...sampleSensors] as Z2mDevice[]).map(toDevice);
const dev = (ieee: string) => all.find((d) => d.id === ieee)!;
const light = (ieee: string, features: unknown[]) =>
  toDevice({
    ieee_address: ieee,
    friendly_name: ieee,
    type: 'Router',
    supported: true,
    definition: { model: 'X', vendor: 'X', description: 'X', exposes: [{ type: 'light', features }], options: [] },
  });
const STATE = { type: 'binary', name: 'state', property: 'state', access: 7, value_on: 'ON', value_off: 'OFF', value_toggle: 'TOGGLE' };
const BRIGHTNESS = { type: 'numeric', name: 'brightness', property: 'brightness', access: 7, value_min: 0, value_max: 254 };
/** An on/off-only light, a dimmable white one, and one with a wider brightness range. */
const PLAIN = light('0x0000000000000a01', [STATE]);
const DIMMABLE = light('0x0000000000000a02', [STATE, BRIGHTNESS]);
const WIDE = light('0x0000000000000a03', [STATE, { ...BRIGHTNESS, value_min: 1, value_max: 1000 }]);

describe('what a light group can hold (pure)', () => {
  it('offers each channel of a multi-channel switch with its endpoint, and whole lights and plugs', () => {
    expect(groupChoices(dev(SWITCH))).toEqual([
      { ieee: SWITCH, endpoint: 1, channel: 'l1', kind: 'switch' },
      { ieee: SWITCH, endpoint: 2, channel: 'l2', kind: 'switch' },
      { ieee: SWITCH, endpoint: 3, channel: 'l3', kind: 'switch' },
    ]);
    expect(groupChoices(dev(BULB))).toEqual([{ ieee: BULB, kind: 'light' }]);
    expect(groupChoices(dev(PLUG))).toEqual([{ ieee: PLUG, kind: 'switch' }]);
    // A lock's state is not an on/off; a remote has none.
    expect(groupChoices(LOCK)).toEqual([]);
    expect(groupChoices(dev('0xa4c1380000000002'))).toEqual([]);
  });

  it('takes endpoint numbers from Zigbee2MQTT, never from the channel name', () => {
    const renumbered = { ...dev(SWITCH), endpoints: { '11': { name: 'l1' }, '12': { name: 'l2' }, '13': { name: 'l3' } } };
    expect(groupChoices(renumbered).map((c) => c.endpoint)).toEqual([11, 12, 13]);
    expect(memberChannel(renumbered, 12)).toBe('l2');
    expect(memberChannel(renumbered, 2)).toBeUndefined();
    // Without endpoint names, or with every channel on one endpoint, a channel can't be a group member.
    expect(groupChoices({ ...dev(SWITCH), endpoints: undefined })).toEqual([]);
    expect(endpointNumber({ ...dev(SWITCH), endpoints: { '1': { name: 'l1' }, '2': { name: 'l1' } } }, 'l1')).toBeUndefined();
  });

  it('sends each member only what it can do: on/off to all, a setting only to members that have it', () => {
    expect(memberValues(dev(SWITCH), 2, { state: 'OFF', transition: 1 })).toEqual({ state_l2: 'OFF', transition: 1 });
    // A relay channel, a plug and a plain light don't switch on for a brightness or a colour.
    expect(memberValues(dev(SWITCH), 2, { state: 'ON', brightness: 120 })).toEqual({});
    expect(memberValues(dev(SWITCH), 2, { brightness_step: 20 })).toEqual({});
    expect(memberValues(dev(PLUG), 1, { state: 'ON', color: { hex: '#ff0000' } })).toEqual({});
    expect(memberValues(PLAIN, 1, { state: 'ON' })).toEqual({ state: 'ON' });
    expect(memberValues(PLAIN, 1, { state: 'ON', brightness: 120 })).toEqual({});
    // A dimmable white light takes the brightness and its "on", not the colour.
    expect(memberValues(DIMMABLE, 1, { state: 'ON', brightness: 120, color: { hex: '#ff0000' } })).toEqual({ state: 'ON', brightness: 120 });
    expect(memberValues(DIMMABLE, 1, { brightness_step: -51, transition: 1 })).toEqual({ brightness_step: -51, transition: 1 });
    expect(memberValues(dev(BULB), 11, { state: 'ON', brightness: 120 })).toEqual({ state: 'ON', brightness: 120 });
  });

  it('offers everything any member can do, on/off only for switch channels', () => {
    const channels = groupProperties([1, 2, 3].map((endpoint) => ({ device: dev(SWITCH), endpoint })));
    expect(channels).toHaveLength(1);
    expect(channels[0]).toMatchObject({ property: 'state', writable: true, valueOn: 'ON', valueOff: 'OFF' });
    expect(channels[0]!.endpoint).toBeUndefined();
    // A plain light and a dimmable one: on/off and brightness.
    expect(groupProperties([{ device: PLAIN }, { device: DIMMABLE }]).map((p) => p.property)).toEqual(['state', 'brightness']);
    const mixed = groupProperties([{ device: dev(SWITCH), endpoint: 1 }, { device: DIMMABLE }, { device: dev(BULB), endpoint: 11 }]);
    expect(mixed.map((p) => p.property)).toEqual(expect.arrayContaining(['state', 'brightness', 'color', 'color_temp']));
    // Ranges of all members together.
    expect(groupProperties([{ device: DIMMABLE }, { device: WIDE }]).find((p) => p.property === 'brightness')).toMatchObject({ min: 0, max: 1000 });
  });

  it('reads each member from its own on/off and says the group in words', () => {
    const state = { state_l1: 'ON', state_l2: 'OFF' };
    expect(memberIsOn(dev(SWITCH), 1, state)).toBe(true);
    expect(memberIsOn(dev(SWITCH), 2, state)).toBe(false);
    expect(memberIsOn(dev(SWITCH), 3, state)).toBeUndefined();
    expect(memberWords(dev(SWITCH), 1, state, null)).toBe('On');
    expect(memberWords(dev(SWITCH), 3, state, null)).toBe('');
    expect(groupWords(['On', 'Off', 'On'])).toBe('2 of 3 on');
    expect(groupWords(['Off', 'Off'])).toBe('Off');
    expect(groupWords(['On', ''])).toBeNull();
    expect(groupWords([])).toBeNull();
  });
});

describe('a group of switch channels, with the port fake', () => {
  const setup = async () => {
    const db = openDatabase(':memory:');
    const fake = new FakeDevices();
    const devices = new Devices(db);
    for (const d of fake.knownDevices()) devices.addPaired(d.id, d.name);
    devices.setLabels(SWITCH, { l1: 'spot', l2: 'LED', l3: 'regał' });
    const groups = new LightGroups(db, fake);
    const actions = new Actions(db, fake, groups);
    const rules = new Rules(db, fake);
    const engine = new RuleEngine(db, rules, { zigbee: fake, actions, groups, minuteTimer: false });
    engine.start();
    const g = await groups.create({ name: 'komputerowy', members: [1, 2, 3].map((endpoint) => ({ ieee: SWITCH, endpoint })) });
    return { db, fake, groups, actions, rules, engine, g };
  };

  it('lists the members as channels with their names, and switches each channel', async () => {
    const { fake, groups, g } = await setup();
    expect(groups.get(g.id)!.members).toEqual([
      { ieee: SWITCH, endpoint: 1, name: 'biurko robocze', channel: 'l1', channelName: 'spot', controls: ['state'] },
      { ieee: SWITCH, endpoint: 2, name: 'biurko robocze', channel: 'l2', channelName: 'LED', controls: ['state'] },
      { ieee: SWITCH, endpoint: 3, name: 'biurko robocze', channel: 'l3', channelName: 'regał', controls: ['state'] },
    ]);
    expect(groups.get(g.id)!.properties.map((p) => p.property)).toEqual(['state']);
    await groups.command(g.id, { state: 'ON' });
    expect(fake.deviceState(SWITCH)).toMatchObject({ state_l1: 'ON', state_l2: 'ON', state_l3: 'ON' });
    await expect(groups.command(g.id, { brightness: 100 })).rejects.toThrow(/brightness/);
  });

  it('removes and adds one channel by its endpoint, keeping the others', async () => {
    const { fake, groups, g } = await setup();
    await groups.setMembers(g.id, [{ ieee: SWITCH, endpoint: 1 }, { ieee: SWITCH, endpoint: 3 }]);
    expect(fake.groups()[0]!.members.map((m) => m.endpoint)).toEqual([1, 3]);
    await groups.setMembers(g.id, [{ ieee: SWITCH, endpoint: 1 }, { ieee: SWITCH, endpoint: 3 }, { ieee: SWITCH, endpoint: 2 }, { ieee: BULB }]);
    expect(fake.groups()[0]!.members.map((m) => `${m.deviceId}/${m.endpoint}`)).toEqual([`${SWITCH}/1`, `${SWITCH}/3`, `${SWITCH}/2`, `${BULB}/1`]);
    // A whole light without an endpoint stays, whatever endpoint it joined with.
    await groups.setMembers(g.id, [{ ieee: SWITCH, endpoint: 2 }, { ieee: BULB }]);
    expect(fake.groups()[0]!.members.map((m) => `${m.deviceId}/${m.endpoint}`)).toEqual([`${SWITCH}/2`, `${BULB}/1`]);
  });

  it('decides a rule by the channels, and shows the group and its actions in words', async () => {
    const { db, fake, groups, actions, rules, engine, g } = await setup();
    fake.report(SWITCH, { state_l1: 'ON', state_l2: 'OFF', state_l3: 'OFF' });
    const rule = rules.create({
      name: 'Desk partly on',
      enabled: true,
      when: [{ type: 'event', name: 'click' }],
      if: { mode: 'all', conditions: [{ type: 'group', group: g.id, is: 'partly' }] },
      then: [{ type: 'group', group: g.id, values: { state: 'OFF' } }],
    });
    const run = await engine.test(rule.id);
    expect(run.conditions[0]).toMatchObject({ met: true, actual: 'partly' });
    expect(fake.deviceState(SWITCH)).toMatchObject({ state_l1: 'OFF', state_l2: 'OFF', state_l3: 'OFF' });

    const views = new DeviceViews(db, fake, groups, new Rooms(db));
    expect(views.groupWords(g.id)).toBe('Off');
    fake.report(SWITCH, { state_l1: 'ON', state_l2: 'ON', state_l3: 'OFF' });
    expect(views.groupWords(g.id)).toBe('2 of 3 on');
    const action = actions.create({ name: 'Desk on', steps: [{ kind: 'group', group: g.id, values: { state: 'ON' } }] });
    expect(views.actionPower(action)).toBe('partly');
    expect(views.actionState(action)).not.toBe('active');
    // The switch is listed once in the action's details, not once per channel.
    expect(views.actionTargets(action)).toEqual([expect.objectContaining({ kind: 'group', summary: '2 of 3 on', devices: [expect.objectContaining({ ieee: SWITCH })] })]);
    await groups.command(g.id, { state: 'ON' });
    expect(views.actionPower(action)).toBe('on');
    expect(views.actionState(action)).toBe('active');
  });
});

describe('a group of switch channels, through Zigbee2MQTT (simulator)', () => {
  let sim: Simulator | undefined;
  let bridge: ZigbeeBridge | undefined;
  afterEach(async () => {
    await bridge?.stop();
    await sim?.close();
    sim = bridge = undefined;
  });
  const until = async (check: () => boolean, ms = 3000) => {
    const end = Date.now() + ms;
    while (!check()) {
      if (Date.now() > end) throw new Error('timed out');
      await new Promise((r) => setTimeout(r, 20));
    }
  };

  it('creates the group with endpoints, lists channels as choices, and keeps relays out of the lights\' settings', async () => {
    const db = openDatabase(':memory:');
    sim = await startSimulator({ devices: [...structuredClone(sampleDevices), ...structuredClone(sampleBulbs)] });
    bridge = new ZigbeeBridge(db, sim.url);
    await bridge.start();
    await until(() => bridge!.knownDevices().length === sampleDevices.length - 1 + sampleBulbs.length);
    const app = buildInternalServer({ webSetup: true, db, version: 'test', zigbee: bridge, z2mVersion: '2.14.3' });
    const cookie = await signIn(app);
    const call = (method: 'GET' | 'POST' | 'PUT', url: string, payload?: object) => app.inject({ method, url, headers: { cookie }, ...(payload ? { payload } : {}) });
    expect((await call('PUT', `/api/devices/${SWITCH}/labels`, { l2: 'LED' })).statusCode).toBe(200);

    const choices = (await call('GET', '/api/groups/choices')).json() as Array<Record<string, unknown>>;
    expect(choices.filter((c) => c.ieee === SWITCH)).toEqual([
      expect.objectContaining({ endpoint: 1, channel: 'l1', channelName: 'l1', name: 'biurko robocze', kind: 'switch', status: 'joined' }),
      expect.objectContaining({ endpoint: 2, channel: 'l2', channelName: 'LED' }),
      expect.objectContaining({ endpoint: 3, channel: 'l3', channelName: 'l3' }),
    ]);
    expect(choices.find((c) => c.ieee === BULB)).toMatchObject({ kind: 'light' });
    expect(choices.find((c) => c.ieee === BULB)).not.toHaveProperty('endpoint');

    const created = await call('POST', '/api/groups', { name: 'komputerowy', members: [1, 2, 3].map((endpoint) => ({ ieee: SWITCH, endpoint })) });
    expect(created.statusCode).toBe(200);
    expect(sim.groups[0]!.members).toEqual([1, 2, 3].map((endpoint) => ({ ieee_address: SWITCH, endpoint })));
    await until(() => bridge!.groups()[0]?.members.length === 3);
    const id = (created.json() as { id: number }).id;

    await sim.report('biurko robocze', { state_l1: 'ON', state_l2: 'ON', state_l3: 'OFF' });
    await until(() => bridge!.deviceState(SWITCH)?.state_l3 === 'OFF');
    const listed = ((await call('GET', '/api/groups')).json() as Array<{ id: number; members: unknown[]; light: string; properties: Array<{ property: string }> }>).find((g) => g.id === id)!;
    expect(listed.members[1]).toMatchObject({ ieee: SWITCH, endpoint: 2, channel: 'l2', channelName: 'LED' });
    expect(listed.light).toBe('2 of 3 on');
    expect(listed.properties.map((p) => p.property)).toEqual(['state']);

    expect((await call('POST', `/api/groups/${id}/command`, { state: 'OFF' })).json()).toEqual({ ok: true });
    await until(() => bridge!.deviceState(SWITCH)?.state_l1 === 'OFF' && bridge!.deviceState(SWITCH)?.state_l2 === 'OFF');
    expect(sim.sets.at(-1)).toEqual({ name: 'komputerowy', payload: { state: 'OFF' } });

    // Remove one channel: only that endpoint leaves.
    expect((await call('PUT', `/api/groups/${id}/members`, { members: [{ ieee: SWITCH, endpoint: 1 }, { ieee: SWITCH, endpoint: 3 }] })).statusCode).toBe(200);
    expect(sim.groups[0]!.members.map((m) => m.endpoint)).toEqual([1, 3]);

    // With a bulb in the group: on/off for all, a brightness or colour only for the bulb.
    expect((await call('PUT', `/api/groups/${id}/members`, { members: [{ ieee: SWITCH, endpoint: 1 }, { ieee: SWITCH, endpoint: 3 }, { ieee: BULB }] })).statusCode).toBe(200);
    await until(() => bridge!.groups()[0]?.members.length === 3);
    const group = ((await call('GET', '/api/groups')).json() as Array<{ id: number; members: Array<{ ieee: string; controls: string[] }>; properties: Array<{ property: string }> }>).find((g) => g.id === id)!;
    expect(group.properties.map((p) => p.property)).toEqual(expect.arrayContaining(['state', 'brightness', 'color']));
    expect(group.members.find((m) => m.ieee === SWITCH)!.controls).toEqual(['state']);
    expect(group.members.find((m) => m.ieee === BULB)!.controls).toEqual(expect.arrayContaining(['state', 'brightness', 'color']));

    let before = sim.sets.length;
    expect((await call('POST', `/api/groups/${id}/command`, { brightness: 128 })).json()).toEqual({ ok: true });
    await until(() => sim!.sets.length > before);
    // No on/off in the broadcast: Move to Level with On/Off switches on only the lights that dim.
    expect(sim.sets.slice(before)).toEqual([{ name: 'komputerowy', payload: { brightness: 128 } }]);
    await until(() => bridge!.deviceState(BULB)?.state === 'ON');
    expect(bridge.deviceState(SWITCH)).toMatchObject({ state_l1: 'OFF', state_l3: 'OFF' });

    // A colour with the bulb off: the bulb is switched on by itself first, then the colour goes to the group.
    await sim.report('salon_gora', { state: 'OFF' });
    await until(() => bridge!.deviceState(BULB)?.state === 'OFF');
    before = sim.sets.length;
    expect((await call('POST', `/api/groups/${id}/command`, { color: { hex: '#ff0000' } })).json()).toEqual({ ok: true });
    await until(() => sim!.sets.length >= before + 2);
    expect(sim.sets.slice(before)).toEqual([
      { name: 'salon_gora', payload: { state: 'ON' } },
      { name: 'komputerowy', payload: { color: { hex: '#ff0000' } } },
    ]);
    expect(bridge.deviceState(SWITCH)).toMatchObject({ state_l1: 'OFF', state_l3: 'OFF' });

    // On/off: everyone.
    expect((await call('POST', `/api/groups/${id}/command`, { state: 'ON' })).json()).toEqual({ ok: true });
    await until(() => bridge!.deviceState(SWITCH)?.state_l1 === 'ON' && bridge!.deviceState(SWITCH)?.state_l3 === 'ON');
    expect(bridge.deviceState(SWITCH)?.state_l2).toBe('OFF');
  });

  it('sends an end device in the group its part directly, since a broadcast never reaches it', async () => {
    // A no-neutral double rocker (like the Aqara H1 WS-EUK02): an end device with channels left and right.
    const ROCKER = '0x54ef440000000001';
    const rocker = {
      ieee_address: ROCKER,
      friendly_name: 'door_switch',
      type: 'EndDevice' as const,
      supported: true,
      interview_completed: true,
      endpoints: { '1': { name: 'left' }, '2': { name: 'right' } },
      definition: {
        model: 'SIM-H1',
        vendor: 'Simulated',
        description: 'Simulated no-neutral double rocker',
        exposes: ['left', 'right'].map((ep) => ({
          type: 'switch',
          endpoint: ep,
          features: [{ type: 'binary', name: 'state', property: `state_${ep}`, access: 7, value_on: 'ON', value_off: 'OFF', value_toggle: 'TOGGLE' }],
        })),
        options: [],
      },
    };
    const db = openDatabase(':memory:');
    sim = await startSimulator({ devices: [...structuredClone(sampleDevices), rocker] });
    bridge = new ZigbeeBridge(db, sim.url);
    await bridge.start();
    await until(() => bridge!.knownDevices().length === sampleDevices.length);
    const app = buildInternalServer({ webSetup: true, db, version: 'test', zigbee: bridge, z2mVersion: '2.14.3' });
    const cookie = await signIn(app);
    const call = (method: 'GET' | 'POST', url: string, payload?: object) => app.inject({ method, url, headers: { cookie }, ...(payload ? { payload } : {}) });
    const created = await call('POST', '/api/groups', { name: 'komputerowy', members: [{ ieee: SWITCH, endpoint: 1 }, { ieee: ROCKER, endpoint: 2 }] });
    expect(created.statusCode).toBe(200);
    await until(() => bridge!.groups()[0]?.members.length === 2);
    await sim.report('door_switch', { state_left: 'ON', state_right: 'ON' });
    await sim.report('biurko robocze', { state_l1: 'ON' });
    await until(() => bridge!.deviceState(ROCKER)?.state_right === 'ON');

    const before = sim.sets.length;
    expect((await call('POST', `/api/groups/${(created.json() as { id: number }).id}/command`, { state: 'OFF' })).json()).toEqual({ ok: true });
    await until(() => sim!.sets.length >= before + 2);
    expect(sim.sets.slice(before)).toEqual([
      { name: 'komputerowy', payload: { state: 'OFF' } },
      { name: 'door_switch', payload: { state_right: 'OFF' } },
    ]);
    await until(() => bridge!.deviceState(ROCKER)?.state_right === 'OFF' && bridge!.deviceState(SWITCH)?.state_l1 === 'OFF');
    // The other channel, not in the group, stays on.
    expect(bridge.deviceState(ROCKER)?.state_left).toBe('ON');
  });
});
