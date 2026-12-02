import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { Auth, hashPassword, takeWizardPassword, verifyPassword } from '../src/auth.js';
import { openDatabase } from '../src/db.js';
import { interfaceSubnets, isLocalAddress, parseCidr, validateHomeNetworks, viaProxy } from '../src/network.js';
import { buildInternalServer } from '../src/server.js';
import { signIn, TEST_PASSWORD, testHome } from './helpers.js';

const fresh = () => buildInternalServer({ webSetup: true, home: testHome(), db: openDatabase(':memory:'), version: 'test' });

describe('local addresses', () => {
  it('accepts home network addresses only', () => {
    for (const ip of ['127.0.0.1', '10.1.2.3', '172.16.0.1', '172.31.255.1', '192.168.1.181', '169.254.1.1', '::1', 'fd12::1', 'fe80::1', '::ffff:192.168.1.5']) {
      expect(isLocalAddress(ip), ip).toBe(true);
    }
    for (const ip of ['8.8.8.8', '172.32.0.1', '100.64.0.1', '2001:db8::1', '::ffff:8.8.8.8', '', undefined]) {
      expect(isLocalAddress(ip), String(ip)).toBe(false);
    }
  });
});

describe('home network (0005)', () => {
  const iface = (cidr: string, internal = false) => {
    const [address] = cidr.split('/');
    return { address: address!, netmask: '', family: cidr.includes(':') ? ('IPv6' as const) : ('IPv4' as const), mac: '', internal, cidr, scopeid: 0 };
  };

  it("is loopback and the NAS's own subnets, not every private address", () => {
    const home = testHome();
    for (const ip of ['127.0.0.1', '::1', '192.168.1.181', '::ffff:192.168.1.5']) expect(home.includes(ip), ip).toBe(true);
    for (const ip of ['10.1.2.3', '172.17.0.2', '192.168.2.10', '8.8.8.8', 'fd12::1', '', undefined]) expect(home.includes(ip), String(ip)).toBe(false);
  });

  it('adds the extra networks the owner lists', () => {
    const home = testHome(['10.20.0.0/16', 'fd00:1::/64']);
    expect(home.includes('10.20.3.4')).toBe(true);
    expect(home.includes('fd00:1::5')).toBe(true);
    expect(home.includes('10.21.0.1')).toBe(false);
  });

  it('reads subnets from real interfaces only, as networks', () => {
    expect(
      interfaceSubnets({
        lo: [iface('127.0.0.1/8', true)],
        docker0: [iface('172.17.0.1/16')],
        tun0: [iface('10.8.0.1/24')],
        eth0: [iface('192.168.1.20/24'), iface('fe80::211:32ff:fe00:1/64'), iface('2a01:110:8012:1010:211:32ff:fe00:1/64')],
        ovs_eth1: [iface('10.0.5.7/22')],
      }),
    ).toEqual(['192.168.1.0/24', 'fe80::/64', '2a01:110:8012:1010::/64', '10.0.4.0/22']);
  });

  it('treats any forwarding header as a request through a proxy', () => {
    expect(viaProxy({})).toBe(false);
    for (const h of ['x-forwarded-for', 'forwarded', 'x-real-ip']) expect(viaProxy({ [h]: '1.2.3.4' }), h).toBe(true);
    expect(testHome().request({ socket: { remoteAddress: '127.0.0.1' }, headers: { 'x-forwarded-for': '192.168.1.5' } })).toBe(false);
  });

  it('checks the extra networks the owner enters', () => {
    expect(validateHomeNetworks([' 192.168.20.0/24 ', '10.0.0.7', '', '192.168.20.0/24'])).toEqual(['192.168.20.0/24', '10.0.0.7/32']);
    expect(() => validateHomeNetworks(['0.0.0.0/0'])).toThrow(/too wide/);
    expect(() => validateHomeNetworks(['::/8'])).toThrow(/too wide/);
    expect(() => validateHomeNetworks(['192.168.1.0/33'])).toThrow(/isn't a network/);
    expect(() => validateHomeNetworks(['nas.local'])).toThrow(/isn't a network/);
    expect(() => validateHomeNetworks('10.0.0.0/8')).toThrow(/List up to/);
    expect(parseCidr('fe80::1%eth0/64')).toEqual({ ip: 'fe80::1', prefix: 64, family: 'ipv6' });
  });
});

describe('passwords', () => {
  it('hashes with a salt and verifies', () => {
    const a = hashPassword('correct horse battery');
    expect(a).not.toBe(hashPassword('correct horse battery'));
    expect(verifyPassword('correct horse battery', a)).toBe(true);
    expect(verifyPassword('wrong', a)).toBe(false);
    expect(verifyPassword('x', null)).toBe(false);
  });
});

describe('internal listener access', () => {
  it('refuses connections from outside the home network', async () => {
    const app = fresh();
    const res = await app.inject({ method: 'GET', url: '/api/health', remoteAddress: '8.8.8.8' });
    expect(res.statusCode).toBe(403);
    await app.close();
  });

  it('requires sign-in for the API but not for health and auth state', async () => {
    const app = fresh();
    expect((await app.inject({ method: 'GET', url: '/api/health' })).statusCode).toBe(200);
    expect((await app.inject({ method: 'GET', url: '/api/devices' })).statusCode).toBe(401);
    expect((await app.inject({ method: 'GET', url: '/api/auth/state' })).json()).toEqual({ setupRequired: true, webSetup: true, signedIn: false });
    await app.close();
  });

  it('refuses addresses outside the home subnets and requests through a proxy', async () => {
    const app = fresh();
    expect((await app.inject({ method: 'GET', url: '/api/health', remoteAddress: '10.1.2.3' })).statusCode).toBe(403);
    expect((await app.inject({ method: 'GET', url: '/api/health', remoteAddress: '192.168.1.30' })).statusCode).toBe(200);
    expect((await app.inject({ method: 'GET', url: '/api/health', headers: { 'x-forwarded-for': '192.168.1.30' } })).statusCode).toBe(403);
    expect((await app.inject({ method: 'GET', url: '/api/health', headers: { forwarded: 'for=192.168.1.30' } })).statusCode).toBe(403);
    await app.close();
  });

  it('lets the owner add home networks, but not lock out their own computer', async () => {
    const db = openDatabase(':memory:');
    const app = buildInternalServer({ webSetup: true, db, version: 'test' });
    const cookie = await signIn(app);
    const put = (extra: unknown, remoteAddress = '127.0.0.1') => app.inject({ method: 'PUT', url: '/api/home-network', headers: { cookie }, payload: { extra }, remoteAddress });
    expect((await put(['192.168.77.0/24'])).json().extra).toEqual(['192.168.77.0/24']);
    expect((await app.inject({ method: 'GET', url: '/api/health', remoteAddress: '192.168.77.9' })).statusCode).toBe(200);
    expect((await put(['0.0.0.0/0'])).statusCode).toBe(400);
    expect((await put([], '192.168.77.9')).json().error).toMatch(/wouldn't be on the home network/);
    await app.close();
  });

  it('sets the password once, then signs in and out', async () => {
    const app = fresh();
    expect((await app.inject({ method: 'POST', url: '/api/auth/setup', payload: { password: 'short' } })).statusCode).toBe(400);
    const cookie = await signIn(app);
    expect((await app.inject({ method: 'POST', url: '/api/auth/setup', payload: { password: 'another-password' } })).statusCode).toBe(409);
    expect((await app.inject({ method: 'GET', url: '/api/devices', headers: { cookie } })).statusCode).toBe(200);
    await app.inject({ method: 'POST', url: '/api/auth/logout', headers: { cookie } });
    expect((await app.inject({ method: 'GET', url: '/api/devices', headers: { cookie } })).statusCode).toBe(401);
    expect((await app.inject({ method: 'POST', url: '/api/auth/login', payload: { password: 'nope-nope-nope' } })).statusCode).toBe(401);
    const login = await app.inject({ method: 'POST', url: '/api/auth/login', payload: { password: TEST_PASSWORD } });
    expect(login.statusCode).toBe(200);
    expect(String(login.headers['set-cookie'])).toMatch(/HttpOnly; Secure; SameSite=Strict/);
    await app.close();
  });

  it('throttles repeated wrong passwords', async () => {
    const app = fresh();
    await signIn(app);
    for (let i = 0; i < 5; i++) await app.inject({ method: 'POST', url: '/api/auth/login', payload: { password: 'wrong-password' }, remoteAddress: '192.168.1.50' });
    const blocked = await app.inject({ method: 'POST', url: '/api/auth/login', payload: { password: TEST_PASSWORD }, remoteAddress: '192.168.1.50' });
    expect(blocked.statusCode).toBe(429);
    await app.close();
  });
});

describe('admin password from the package wizard (0005)', () => {
  it('refuses web setup on a packaged hub, so nobody on the network can claim it first', async () => {
    const app = buildInternalServer({ db: openDatabase(':memory:'), version: 'test' });
    expect((await app.inject({ method: 'GET', url: '/api/auth/state' })).json()).toEqual({ setupRequired: true, webSetup: false, signedIn: false });
    const res = await app.inject({ method: 'POST', url: '/api/auth/setup', payload: { password: 'first-come-password' } });
    expect(res.statusCode).toBe(403);
    expect((await app.inject({ method: 'POST', url: '/api/auth/login', payload: { password: 'first-come-password' } })).json().error).toMatch(/Package Center/);
    await app.close();
  });

  it('hashes the password file at start, deletes it and signs everyone out', async () => {
    const db = openDatabase(':memory:');
    const app = buildInternalServer({ db, version: 'test' });
    const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'synbee-pw-')), 'admin-password');
    fs.writeFileSync(file, 'from-the-wizard-1', { mode: 0o600 });
    expect(takeWizardPassword(new Auth(db), file)).toBe('set');
    expect(fs.existsSync(file)).toBe(false);
    expect(JSON.stringify(db.prepare('SELECT password_hash FROM users').all())).not.toContain('from-the-wizard');
    const login = await app.inject({ method: 'POST', url: '/api/auth/login', payload: { password: 'from-the-wizard-1' } });
    expect(login.statusCode).toBe(200);
    const cookie = String(login.headers['set-cookie']).split(';')[0]!;
    // A new password from the upgrade wizard replaces it and ends the sessions.
    fs.writeFileSync(file, 'a-newer-password\n');
    expect(takeWizardPassword(new Auth(db), file)).toBe('set');
    expect((await app.inject({ method: 'GET', url: '/api/devices', headers: { cookie } })).statusCode).toBe(401);
    expect((await app.inject({ method: 'POST', url: '/api/auth/login', payload: { password: 'a-newer-password' } })).statusCode).toBe(200);
    // Too short: not used, and still deleted. No file: nothing happens.
    fs.writeFileSync(file, 'short');
    expect(takeWizardPassword(new Auth(db), file)).toBe('too short');
    expect(fs.existsSync(file)).toBe(false);
    expect(takeWizardPassword(new Auth(db), file)).toBeNull();
    await app.close();
  });
});
