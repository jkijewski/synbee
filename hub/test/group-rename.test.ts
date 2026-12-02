import { afterEach, describe, expect, it } from 'vitest';
import { openDatabase } from '../src/db.js';
import { DeviceSources } from '../src/device-sources.js';
import { LightGroups } from '../src/groups.js';
import { buildInternalServer } from '../src/server.js';
import { sampleBulbs, sampleDevices } from '../src/sim/sample-devices.js';
import { startSimulator, type Simulator } from '../src/sim/simulator.js';
import { ZigbeeBridge } from '../src/adapters/zigbee2mqtt/bridge.js';
import { FakeDevices } from './fake-devices.js';
import { signIn } from './helpers.js';

// Renaming a light group: a new name, the same group. Its id stays, so actions and rules keep working, and its
// Zigbee2MQTT name follows the new display name.

const until = async (check: () => boolean, ms = 3000) => {
  const end = Date.now() + ms;
  while (!check()) {
    if (Date.now() > end) throw new Error('timed out');
    await new Promise((r) => setTimeout(r, 20));
  }
};

const BULB_A = sampleBulbs[0]!.ieee_address;
const BULB_B = sampleBulbs[1]!.ieee_address;

function joined(db: ReturnType<typeof openDatabase>, ...ieees: string[]) {
  for (const ieee of ieees) db.prepare("INSERT INTO devices (ieee, name, status, source) VALUES (?, ?, 'joined', 'paired')").run(ieee, ieee);
}

describe('renaming a light group', () => {
  it('keeps the group and its id, and renames it in Zigbee2MQTT', async () => {
    const db = openDatabase(':memory:');
    joined(db, BULB_A, BULB_B);
    const zigbee = new FakeDevices();
    const groups = new LightGroups(db, zigbee);
    const { id } = await groups.create({ name: 'salon', members: [BULB_A, BULB_B] });
    expect(await groups.rename(id, '  Salon główny ')).toEqual({ id, name: 'Salon główny' });
    expect(groups.get(id)).toMatchObject({ id, name: 'Salon główny', created: true, z2mName: 'Salon główny' });
    expect(groups.get(id)!.members.map((m) => m.ieee)).toEqual([BULB_A, BULB_B]);
    // The same name again changes nothing.
    expect(await groups.rename(id, 'Salon główny')).toEqual({ id, name: 'Salon główny' });
  });

  it('takes 1 to 60 characters, a name no other group has, and a known group', async () => {
    const db = openDatabase(':memory:');
    joined(db, BULB_A, BULB_B);
    const groups = new LightGroups(db, new FakeDevices());
    const a = await groups.create({ name: 'salon', members: [BULB_A] });
    await groups.create({ name: 'kuchnia', members: [BULB_B] });
    await expect(groups.rename(a.id, '   ')).rejects.toMatchObject({ status: 400, message: 'Name must be 1 to 60 characters' });
    await expect(groups.rename(a.id, 'x'.repeat(61))).rejects.toMatchObject({ status: 400 });
    await expect(groups.rename(a.id, 42)).rejects.toMatchObject({ status: 400 });
    await expect(groups.rename(a.id, 'kuchnia')).rejects.toMatchObject({ status: 409, message: 'A group with this name already exists' });
    await expect(groups.rename(999, 'nowa')).rejects.toMatchObject({ status: 404 });
    expect(await groups.rename(a.id, 'x'.repeat(60))).toMatchObject({ name: 'x'.repeat(60) });
  });

  it('renames a planned group in the hub only, and needs Zigbee2MQTT for a created one', async () => {
    const db = openDatabase(':memory:');
    joined(db, BULB_A);
    const zigbee = new FakeDevices();
    const groups = new LightGroups(db, zigbee);
    const planned = groups.plan('sypialnia', 'imported from Tuya', [BULB_A]);
    expect(await groups.rename(planned, 'sypialnia góra')).toEqual({ id: planned, name: 'sypialnia góra' });
    expect(groups.summary(planned)).toMatchObject({ name: 'sypialnia góra', created: false, plannedMembers: [BULB_A] });
    expect(zigbee.groups()).toEqual([]);

    const created = await groups.create({ name: 'salon', members: [BULB_A] });
    zigbee.connected = () => false;
    await expect(groups.rename(created.id, 'salon dół')).rejects.toMatchObject({ status: 503 });
    expect(groups.summary(created.id)!.name).toBe('salon');
  });

  it('renames every part of a group on several gateways, so it stays one group', async () => {
    const db = openDatabase(':memory:');
    joined(db, BULB_A, BULB_B);
    const sources = new DeviceSources([
      { id: 1, source: new FakeDevices([BULB_A]) },
      { id: 2, source: new FakeDevices([BULB_B]) },
    ]);
    const groups = new LightGroups(db, sources);
    const { id } = await groups.create({ name: 'wszystko', members: [BULB_A, BULB_B] });
    await groups.rename(id, 'całość');
    expect(sources.groups()).toHaveLength(1);
    expect(groups.get(id)).toMatchObject({ name: 'całość', z2mName: 'całość' });
    expect(groups.get(id)!.members).toHaveLength(2);
  });
});

describe('renaming a light group through Zigbee2MQTT (simulator)', () => {
  let sim: Simulator | undefined;
  let bridge: ZigbeeBridge | undefined;
  afterEach(async () => {
    await bridge?.stop();
    await sim?.close();
    sim = bridge = undefined;
  });

  it('renames the Zigbee2MQTT group, and the group, its action and its commands keep working', async () => {
    const db = openDatabase(':memory:');
    sim = await startSimulator({ devices: [...structuredClone(sampleDevices), ...structuredClone(sampleBulbs)] });
    bridge = new ZigbeeBridge(db, sim.url);
    await bridge.start();
    await until(() => bridge!.knownDevices().length === sampleDevices.length - 1 + sampleBulbs.length);
    const options = { webSetup: true, db, version: 'test', zigbee: bridge, z2mVersion: '2.14.3' };
    const app = buildInternalServer(options);
    const cookie = await signIn(app);
    const call = (method: 'GET' | 'POST' | 'PATCH', url: string, payload?: object) => app.inject({ method, url, headers: { cookie }, ...(payload ? { payload } : {}) });

    const group = (await call('POST', '/api/groups', { name: 'salon', members: [BULB_A, BULB_B] })).json();
    await until(() => bridge!.groups()[0]?.members.length === 2);
    const other = (await call('POST', '/api/groups', { name: 'kuchnia', members: [BULB_A] })).json();
    const action = (await call('POST', '/api/actions', { name: 'salon on', steps: [{ kind: 'group', group: group.id, values: { state: 'ON' } }] })).json();

    expect((await call('PATCH', `/api/groups/${group.id}`, { name: '' })).statusCode).toBe(400);
    expect((await call('PATCH', `/api/groups/${group.id}`, { name: 'kuchnia' })).statusCode).toBe(409);
    expect((await call('PATCH', '/api/groups/999', { name: 'nowa' })).statusCode).toBe(404);
    const renamed = await call('PATCH', `/api/groups/${group.id}`, { name: 'Salon główny' });
    expect(renamed.json()).toEqual({ id: group.id, name: 'Salon główny' });
    expect(sim.groups.map((g) => g.friendly_name).sort()).toEqual(['kuchnia', 'salon_glowny']);
    expect(sim.groups.find((g) => g.friendly_name === 'salon_glowny')!.members).toHaveLength(2);

    const list = (await call('GET', '/api/groups')).json() as Array<{ id: number; name: string; z2mName: string }>;
    expect(list.find((g) => g.id === group.id)).toMatchObject({ name: 'Salon główny', z2mName: 'salon_glowny' });
    expect(list.find((g) => g.id === other.id)).toMatchObject({ name: 'kuchnia', z2mName: 'kuchnia' });

    // The action still has the group, now with its new name, and runs it under the new Zigbee2MQTT name.
    expect((await call('POST', `/api/actions/${action.id}/run`)).json()).toMatchObject({ ok: true });
    await until(() => sim!.sets.some((s) => s.name === 'salon_glowny' && s.payload.state === 'ON'));
    await until(() => sampleBulbs.slice(0, 2).every((b) => bridge!.deviceState(b.ieee_address)?.state === 'ON'));
  });
});
