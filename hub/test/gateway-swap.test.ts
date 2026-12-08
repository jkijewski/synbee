import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { openDatabase } from '../src/db.js';
import { CoordinatorBackup } from '../src/backup.js';
import { Coordinator } from '../src/coordinator.js';
import { GatewayLogins } from '../src/gateway-hardening.js';
import { FRAME_COUNTER_MARGIN, GatewaySwap, ieeeForms, raiseFrameCounter } from '../src/gateway-swap.js';
import type { ZigbeeBridge } from '../src/adapters/zigbee2mqtt/bridge.js';
import { buildInternalServer } from '../src/server.js';
import { Settings } from '../src/settings.js';
import { signIn, TEST_PASSWORD } from './helpers.js';
// @ts-expect-error plain JavaScript module of the supervisor
import { coordinatorAddress, swapPaused } from '../supervisor/z2m.mjs';

const NETWORK_IEEE = '0x8877665544332211';
const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true });
});

function setup(options: { online?: boolean; ieee?: string | null } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'synbee-swap-'));
  dirs.push(root);
  const data = path.join(root, 'zigbee2mqtt');
  const secrets = path.join(root, 'secrets');
  fs.mkdirSync(data);
  // As Zigbee2MQTT's Ember adapter writes it: the address reversed, the frame counter under network_key.
  fs.writeFileSync(
    path.join(data, 'coordinator_backup.json'),
    JSON.stringify({ coordinator_ieee: '1122334455667788', network_key: { key: 'k', sequence_number: 0, frame_counter: 52_000 } }),
  );
  const old = new Date(Date.now() - 3600_000);
  fs.utimesSync(path.join(data, 'coordinator_backup.json'), old, old);
  const db = openDatabase(':memory:');
  const restarts: string[] = [];
  const coordinator = new Coordinator(secrets, '192.168.1.140:6638', () => (restarts.push('restart'), true));
  const backup = new CoordinatorBackup(data, new Settings(db));
  const swap = new GatewaySwap(secrets, data);
  const gatewayLogins = new GatewayLogins(secrets);
  gatewayLogins.set(1, { user: 'admin', password: 'old-unit' });
  const state = { online: options.online ?? true, ieee: options.ieee === undefined ? NETWORK_IEEE : options.ieee };
  const zigbee = {
    bridgeInfo: () => ({ version: '2.14.4', coordinator: { ieee: state.ieee, type: 'EmberZNet', firmware: '8.0.2' }, network: null, adapter: 'ember', permitJoin: false, restartRequired: false }),
    gatewayOnline: () => state.online,
    connected: () => true,
    knownDevices: () => [],
  } as unknown as ZigbeeBridge;
  const app = buildInternalServer({
    webSetup: true,
    db,
    version: 'test',
    gatewayLogins,
    networks: () => [{ id: 1, name: 'Gateway 1', zigbee, coordinator, backup, swap }],
  });
  return { root, data, secrets, restarts, swap, gatewayLogins, state, app };
}

const counterOf = (file: string) => (JSON.parse(fs.readFileSync(file, 'utf8')) as { network_key: { frame_counter: number } }).network_key.frame_counter;

describe('swapping a working gateway', () => {
  it('pauses Zigbee2MQTT while the old gateway answers, shows the address to copy, and asks for it before using the new one', async () => {
    const { app, restarts, secrets, data, swap, gatewayLogins } = setup();
    const headers = { cookie: await signIn(app) };
    const call = (url: string, payload: object = {}) => app.inject({ method: 'POST', url, headers, payload: { password: TEST_PASSWORD, ...payload } });

    expect((await app.inject({ method: 'POST', url: '/api/coordinator/swap/pause' })).statusCode).toBe(401);
    expect((await app.inject({ method: 'POST', url: '/api/coordinator/swap/pause', headers })).statusCode).toBe(403);
    expect((await call('/api/coordinator/swap/pause', { password: 'wrong' })).statusCode).toBe(403);
    expect(swapPaused(secrets, 1)).toBe(false);
    const paused = (await call('/api/coordinator/swap/pause')).json();
    expect(paused).toMatchObject({ restarted: true, swap: { state: 'paused', ieee: NETWORK_IEEE, oldAddress: '192.168.1.140:6638', backupFresh: false } });
    expect(paused.swap.ieeeForms).toEqual({ plain: '8877665544332211', colons: '88:77:66:55:44:33:22:11' });
    // The supervisor keeps this gateway's Zigbee2MQTT stopped now.
    expect(swapPaused(secrets, 1)).toBe(true);
    expect(swapPaused(secrets, 2)).toBe(false);
    expect((await call('/api/coordinator/swap/pause')).statusCode).toBe(409);

    // Zigbee2MQTT writes its backup as it stops.
    fs.writeFileSync(path.join(data, 'coordinator_backup.json'), JSON.stringify({ coordinator_ieee: '1122334455667788', network_key: { frame_counter: 52_345 } }));
    expect((await app.inject({ method: 'GET', url: '/api/coordinator', headers })).json().swap).toMatchObject({ state: 'paused', backupFresh: true });

    const good = { address: '192.168.1.141:7638', oldDisconnected: true, sameChipFamily: true };
    expect((await call('/api/coordinator/replace', good)).json().error).toMatch(/carries the network's address 0x8877665544332211/);
    expect(counterOf(path.join(data, 'coordinator_backup.json'))).toBe(52_345);

    expect((await call('/api/coordinator/replace', { ...good, ieeeCopied: true })).json()).toEqual({ address: '192.168.1.141:7638', restarted: true, swap: true });
    expect(counterOf(path.join(data, 'coordinator_backup.json'))).toBe(52_345 + FRAME_COUNTER_MARGIN);
    expect(counterOf(path.join(data, 'coordinator_backup.json.before-replace'))).toBe(52_345);
    expect(coordinatorAddress(secrets, '192.168.1.140:6638')).toBe('192.168.1.141:7638');
    expect(swapPaused(secrets, 1)).toBe(false);
    expect(swap.get()).toMatchObject({ state: 'verifying', newAddress: '192.168.1.141:7638' });
    // The saved web login belonged to the old unit.
    expect(gatewayLogins.get(1)).toBeNull();
    expect(restarts).toEqual(['restart', 'restart']);
  });

  it('pauses again when the new gateway reports another address, and ends when it reports the network address', () => {
    const { swap, secrets } = setup();
    swap.pause({ ieee: NETWORK_IEEE, online: true, address: '192.168.1.140:6638', firmware: '8.0.2' });
    expect(swap.onCoordinator('0x1234567890abcdef')).toBeNull(); // still paused: nothing to check yet
    swap.resume('192.168.1.141:6638');
    expect(swap.onCoordinator('0x00124b0000000099')).toBe('mismatch');
    expect(swap.get()).toMatchObject({ state: 'paused', problem: { seenIeee: '0x00124b0000000099' } });
    expect(swapPaused(secrets, 1)).toBe(true);
    swap.resume('192.168.1.141:6638');
    expect(swap.onCoordinator(NETWORK_IEEE.toUpperCase().replace('0X', '0x'))).toBe('done');
    expect(swap.get()).toBeNull();
    expect(swapPaused(secrets, 1)).toBe(false);
  });

  it("refuses to start while the old gateway isn't connected or hasn't reported its address, and can be cancelled", async () => {
    const offline = setup({ online: false });
    const headers = { cookie: await signIn(offline.app) };
    expect((await offline.app.inject({ method: 'POST', url: '/api/coordinator/swap/pause', headers, payload: { password: TEST_PASSWORD } })).json().error).toMatch(/must be connected/);
    const noIeee = setup({ ieee: null });
    const h2 = { cookie: await signIn(noIeee.app) };
    expect((await noIeee.app.inject({ method: 'POST', url: '/api/coordinator/swap/pause', headers: h2, payload: { password: TEST_PASSWORD } })).statusCode).toBe(409);

    const { app, restarts, secrets } = setup();
    const h3 = { cookie: await signIn(app) };
    expect((await app.inject({ method: 'POST', url: '/api/coordinator/swap/cancel', headers: h3 })).statusCode).toBe(409);
    await app.inject({ method: 'POST', url: '/api/coordinator/swap/pause', headers: h3, payload: { password: TEST_PASSWORD } });
    expect((await app.inject({ method: 'POST', url: '/api/coordinator/swap/cancel', headers: h3 })).json()).toEqual({ address: '192.168.1.140:6638', restarted: true });
    expect(swapPaused(secrets, 1)).toBe(false);
    expect(restarts).toEqual(['restart', 'restart']);
  });

  it('raises the frame counter for a failed gateway too, in a staged restore first', async () => {
    const { app, data } = setup();
    const headers = { cookie: await signIn(app) };
    fs.mkdirSync(`${data}.restore`);
    fs.writeFileSync(path.join(`${data}.restore`, 'coordinator_backup.json'), JSON.stringify({ network_key: { frame_counter: 7 } }));
    const res = await app.inject({ method: 'POST', url: '/api/coordinator/replace', headers, payload: { address: '192.168.1.141:6638', oldDisconnected: true, sameChipFamily: true, password: TEST_PASSWORD } });
    expect(res.json()).toMatchObject({ restarted: true, swap: false });
    expect(counterOf(path.join(`${data}.restore`, 'coordinator_backup.json'))).toBe(7 + FRAME_COUNTER_MARGIN);
    expect(counterOf(path.join(data, 'coordinator_backup.json'))).toBe(52_000);
  });
});

describe('frame counter and address helpers', () => {
  it('never passes the 32-bit limit and leaves a missing backup alone', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'synbee-swap-'));
    dirs.push(dir);
    expect(raiseFrameCounter(dir)).toBeNull();
    expect(raiseFrameCounter(null)).toBeNull();
    fs.writeFileSync(path.join(dir, 'coordinator_backup.json'), JSON.stringify({ network_key: { frame_counter: 0xfeeeee00 } }));
    expect(raiseFrameCounter(dir)).toEqual({ from: 0xfeeeee00, to: 0xfeeeeeee });
    expect(ieeeForms('0xAABBCCDDEEFF0011')).toEqual({ plain: 'aabbccddeeff0011', colons: 'aa:bb:cc:dd:ee:ff:00:11' });
  });
});
