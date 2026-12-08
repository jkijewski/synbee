import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { load } from 'js-yaml';
import { afterEach, describe, expect, it } from 'vitest';
import { decryptArchive } from '../src/backup.js';
import { openDatabase } from '../src/db.js';
import {
  ALERT_AFTER_DAYS,
  KEY_FILE,
  NETWORK_BACKUP_FILE,
  NetworkBackup,
  type NetworkBackupPaths,
  restoreFromWizard,
  restoreNetworkBackup,
  setPassphrase,
  WIZARD_RESTORE_FILE,
  writeNetworkBackup,
} from '../src/network-backup.js';
import { buildInternalServer } from '../src/server.js';
import { Settings } from '../src/settings.js';
import { signIn, TEST_PASSWORD } from './helpers.js';
// @ts-expect-error plain JavaScript module of the supervisor
import { applyPendingRestore } from '../supervisor/z2m.mjs';

const PASSPHRASE = 'correct horse battery';
const KEY_MARKER = 'network_key_1a2b3c4d5e6f';
const KEY_YAML = `[${Array.from({ length: 16 }, (_, i) => i + 101).join(', ')}]`;
const KEY_BYTES = JSON.parse(KEY_YAML) as number[];
const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true });
});

/** A hub's folders: the share, the private folder with settings and secrets, and two gateways' Zigbee2MQTT data. */
function hub(withNetwork = true): NetworkBackupPaths & { root: string } {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'synbee-nas-backup-'));
  dirs.push(root);
  const dataDir = path.join(root, 'share', 'synbee');
  const secretsDir = path.join(root, 'var', 'secrets');
  fs.mkdirSync(dataDir, { recursive: true });
  fs.mkdirSync(secretsDir, { recursive: true });
  const paths = { root, dataDir, secretsDir, zigbeeDir: (id: number) => path.join(root, 'var', id === 1 ? 'zigbee2mqtt' : `zigbee2mqtt-${id}`), version: '9.9.9' };
  if (withNetwork) {
    const put = (name: string, data: string) => fs.writeFileSync(path.join(secretsDir, name), data, { mode: 0o600 });
    put('networks.json', JSON.stringify([{ id: 1, name: 'House' }, { id: 2, name: 'Garden' }]));
    put('coordinator', '192.168.1.50:6638\n');
    put('coordinator-2', '192.168.1.51:6638\n');
    put('gateway.json', JSON.stringify({ adapter: 'ember', rtscts: false, channel: 25 }));
    put('gateway-login-2.json', JSON.stringify({ user: 'admin', password: 'slzb-login' }));
    put('synology-chat.json', JSON.stringify({ url: 'https://nas/webapi/entry.cgi?token=x' }));
    // Recreated at start: never in the backup.
    put('mqtt-password', 'mqtt-secret-value');
    put('tls-key.pem', '-----BEGIN PRIVATE KEY-----tls-secret');
    put('tls-cert.pem', '-----BEGIN CERTIFICATE-----');
    put('admin-password', 'admin-secret-value');
    put('restore-database', '');
    for (const id of [1, 2]) {
      const dir = paths.zigbeeDir(id);
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(path.join(dir, 'coordinator_backup.json'), JSON.stringify({ coordinator_ieee: `00124b000000000${id}`, network_key: { key: KEY_MARKER } }));
      fs.writeFileSync(path.join(dir, 'database.db'), `{"id":${id},"type":"Coordinator"}\n`);
      fs.writeFileSync(path.join(dir, 'configuration.yaml'), `version: 5\nexternal_converters: [evil.js]\nadvanced:\n  network_key: ${KEY_YAML}\n`);
      fs.writeFileSync(path.join(dir, 'state.json'), '{}');
      fs.writeFileSync(path.join(dir, 'log.txt'), 'not backed up');
    }
  }
  return paths;
}

const contentOf = (paths: NetworkBackupPaths) =>
  JSON.parse(decryptArchive(fs.readFileSync(path.join(paths.dataDir, NETWORK_BACKUP_FILE)), PASSPHRASE).toString('utf8')) as {
    format: string;
    version: number;
    synbeeVersion: string;
    gateways: Array<{ id: number; name: string; coordinatorIeee: string; files: Record<string, string> }>;
    settings: Record<string, string>;
  };

describe('NAS backup of the Zigbee network (0029)', () => {
  it('keeps only a derived key, and the file it writes opens with the passphrase alone', () => {
    const a = hub();
    setPassphrase(a.secretsDir, PASSPHRASE);
    const keyFile = fs.readFileSync(path.join(a.secretsDir, KEY_FILE), 'utf8');
    expect(keyFile).not.toContain(PASSPHRASE);
    expect(JSON.parse(keyFile)).toMatchObject({ kdf: 'scrypt', N: 32768, r: 8, p: 1 });
    expect(fs.statSync(path.join(a.secretsDir, KEY_FILE)).mode & 0o777).toBe(0o600);
    writeNetworkBackup(a);
    const raw = fs.readFileSync(path.join(a.dataDir, NETWORK_BACKUP_FILE));
    expect(raw.toString('latin1')).not.toContain(KEY_MARKER);
    const content = contentOf(a);
    expect(content).toMatchObject({ format: 'synbee-network-backup', version: 1, synbeeVersion: '9.9.9' });
    expect(content.gateways.map((g) => [g.id, g.name, g.coordinatorIeee])).toEqual([
      [1, 'House', '0x00124b0000000001'],
      [2, 'Garden', '0x00124b0000000002'],
    ]);
    expect(() => decryptArchive(raw, 'wrong passphrase!')).toThrow(/Wrong passphrase/);
  });

  it('holds the Zigbee2MQTT files and gateway settings, and leaves out TLS, MQTT and admin secrets', () => {
    const a = hub();
    setPassphrase(a.secretsDir, PASSPHRASE);
    writeNetworkBackup(a);
    const content = contentOf(a);
    expect(Object.keys(content.settings).sort()).toEqual(['coordinator', 'coordinator-2', 'gateway-login-2.json', 'gateway.json', 'networks.json', 'synology-chat.json']);
    expect(Object.keys(content.gateways[0]!.files).sort()).toEqual(['configuration.yaml', 'coordinator_backup.json', 'database.db', 'state.json']);
    const plain = JSON.stringify(content);
    for (const secret of ['mqtt-secret-value', 'tls-secret', 'admin-secret-value', 'not backed up']) {
      expect(plain).not.toContain(secret);
      expect(plain).not.toContain(Buffer.from(secret).toString('base64'));
    }
    expect(plain).not.toContain(KEY_FILE);
  });

  it("holds the install wizard's gateway address until another one is saved", () => {
    const a = hub();
    setPassphrase(a.secretsDir, PASSPHRASE);
    const wizard = { ...a, wizardCoordinator: '192.168.1.60:6638' };
    const address = () => Buffer.from(contentOf(a).settings.coordinator!, 'base64').toString('utf8');
    writeNetworkBackup(wizard);
    expect(address()).toBe('192.168.1.50:6638\n');
    fs.rmSync(path.join(a.secretsDir, 'coordinator'));
    writeNetworkBackup(wizard);
    expect(address()).toBe('192.168.1.60:6638\n');
    const b = hub(false);
    restoreNetworkBackup(b, fs.readFileSync(path.join(a.dataDir, NETWORK_BACKUP_FILE)), PASSPHRASE, { overwrite: false });
    expect(fs.readFileSync(path.join(b.secretsDir, 'coordinator'), 'utf8')).toBe('192.168.1.60:6638\n');
  });

  it('writes under a temporary name and keeps the last good file when a write fails', () => {
    const a = hub();
    setPassphrase(a.secretsDir, PASSPHRASE);
    writeNetworkBackup(a);
    const good = fs.readFileSync(path.join(a.dataDir, NETWORK_BACKUP_FILE));
    // Zigbee2MQTT in the middle of writing its backup.
    fs.writeFileSync(path.join(a.zigbeeDir(2)!, 'coordinator_backup.json'), '{"coordinator_ie');
    expect(() => writeNetworkBackup(a)).toThrow(/being written/);
    expect(fs.readFileSync(path.join(a.dataDir, NETWORK_BACKUP_FILE)).equals(good)).toBe(true);
    expect(fs.readdirSync(a.dataDir)).toEqual([NETWORK_BACKUP_FILE]);
  });

  it('writes nothing without a passphrase, and says so', () => {
    const a = hub();
    const nb = new NetworkBackup(a, new Settings(openDatabase(':memory:')));
    expect(nb.write()).toBe(true);
    expect(fs.existsSync(path.join(a.dataDir, NETWORK_BACKUP_FILE))).toBe(false);
    expect(nb.status()).toMatchObject({ passphraseSet: false, writtenAt: null });
    expect(nb.status().warnings[0]).toMatch(/Your Synology backup doesn't include SynBee's Zigbee network yet/);
    expect(() => writeNetworkBackup(a)).toThrow(/No backup passphrase/);
  });

  it('restores on a new NAS: settings, every gateway staged and put in place, and the passphrase kept as a key', () => {
    const a = hub();
    setPassphrase(a.secretsDir, PASSPHRASE);
    writeNetworkBackup(a);
    const b = hub(false);
    const r = restoreNetworkBackup(b, fs.readFileSync(path.join(a.dataDir, NETWORK_BACKUP_FILE)), PASSPHRASE, { overwrite: false });
    expect(r.restored).toEqual([1, 2]);
    expect(r.inUse).toEqual([]);
    for (const n of ['networks.json', 'coordinator', 'coordinator-2', 'gateway.json', 'gateway-login-2.json', 'synology-chat.json']) {
      expect(fs.readFileSync(path.join(b.secretsDir, n), 'utf8')).toBe(fs.readFileSync(path.join(a.secretsDir, n), 'utf8'));
      expect(fs.statSync(path.join(b.secretsDir, n)).mode & 0o777).toBe(0o600);
    }
    expect(fs.existsSync(path.join(b.secretsDir, 'mqtt-password'))).toBe(false);
    for (const id of [1, 2]) {
      expect(applyPendingRestore(b.zigbeeDir(id))).toMatch(/restored/);
      expect(load(fs.readFileSync(path.join(b.zigbeeDir(id)!, 'configuration.yaml'), 'utf8'))).toEqual({ version: 5, advanced: { network_key: KEY_BYTES } });
      expect(fs.readFileSync(path.join(b.zigbeeDir(id)!, 'database.db'), 'utf8')).toBe(`{"id":${id},"type":"Coordinator"}\n`);
    }
    // The new NAS keeps writing backups that open with the same passphrase.
    writeNetworkBackup(b);
    expect(contentOf(b).gateways).toHaveLength(2);
  });

  it('rejects a wrong passphrase and changes nothing', () => {
    const a = hub();
    setPassphrase(a.secretsDir, PASSPHRASE);
    writeNetworkBackup(a);
    const b = hub(false);
    expect(() => restoreNetworkBackup(b, fs.readFileSync(path.join(a.dataDir, NETWORK_BACKUP_FILE)), 'wrong passphrase!', { overwrite: true })).toThrow(/Wrong passphrase/);
    expect(fs.readdirSync(b.secretsDir)).toEqual([]);
    expect(fs.existsSync(`${b.zigbeeDir(1)}.restore`)).toBe(false);
  });

  it('replaces gateways in use only when told to, and keeps what it replaced', () => {
    const a = hub();
    setPassphrase(a.secretsDir, PASSPHRASE);
    writeNetworkBackup(a);
    const archive = fs.readFileSync(path.join(a.dataDir, NETWORK_BACKUP_FILE));
    const b = hub(false);
    fs.writeFileSync(path.join(b.secretsDir, 'coordinator'), '10.0.0.9:6638\n');
    fs.writeFileSync(path.join(b.secretsDir, 'gateway-login.json'), '{"user":"old"}');
    expect(() => restoreNetworkBackup(b, archive, PASSPHRASE, { overwrite: false })).toThrow(/replaces the network of Gateway 1/);
    expect(fs.readFileSync(path.join(b.secretsDir, 'coordinator'), 'utf8')).toBe('10.0.0.9:6638\n');
    restoreNetworkBackup(b, archive, PASSPHRASE, { overwrite: true, now: new Date('2026-12-02T10:00:00Z') });
    expect(fs.readFileSync(path.join(b.secretsDir, 'coordinator'), 'utf8')).toBe('192.168.1.50:6638\n');
    // A setting the backup doesn't have is moved aside with the replaced ones.
    expect(fs.existsSync(path.join(b.secretsDir, 'gateway-login.json'))).toBe(false);
    const kept = path.join(b.secretsDir, 'before-restore-20261202T100000');
    expect(fs.readFileSync(path.join(kept, 'coordinator'), 'utf8')).toBe('10.0.0.9:6638\n');
    expect(fs.existsSync(path.join(kept, 'gateway-login.json'))).toBe(true);
  });

  it('changes nothing when a configuration in the file is damaged, and keeps the settings of the last three restores', () => {
    const a = hub();
    setPassphrase(a.secretsDir, PASSPHRASE);
    writeNetworkBackup(a);
    const good = fs.readFileSync(path.join(a.dataDir, NETWORK_BACKUP_FILE));
    fs.writeFileSync(path.join(a.zigbeeDir(2)!, 'configuration.yaml'), "advanced: { network_key: '!secret.yaml network_key' }");
    writeNetworkBackup(a);
    const b = hub();
    const before = fs.readdirSync(b.secretsDir);
    expect(() => restoreNetworkBackup(b, fs.readFileSync(path.join(a.dataDir, NETWORK_BACKUP_FILE)), PASSPHRASE, { overwrite: true })).toThrow(/configuration in the backup is damaged/);
    expect(fs.readdirSync(b.secretsDir)).toEqual(before);
    expect(fs.existsSync(`${b.zigbeeDir(1)}.restore`)).toBe(false);
    for (let day = 1; day <= 5; day++) restoreNetworkBackup(b, good, PASSPHRASE, { overwrite: true, now: new Date(Date.UTC(2026, 11, day)) });
    expect(fs.readdirSync(b.secretsDir).filter((n) => n.startsWith('before-restore-')).sort()).toEqual([3, 4, 5].map((d) => `before-restore-2026120${d}T000000`));
  });

  it("restores from the package wizard's request, and deletes the passphrase whatever happens", () => {
    const a = hub();
    setPassphrase(a.secretsDir, PASSPHRASE);
    writeNetworkBackup(a);
    const b = hub(false);
    fs.copyFileSync(path.join(a.dataDir, NETWORK_BACKUP_FILE), path.join(b.dataDir, NETWORK_BACKUP_FILE));
    expect(restoreFromWizard(b)).toBe('');
    fs.writeFileSync(path.join(b.secretsDir, WIZARD_RESTORE_FILE), 'wrong passphrase!');
    expect(restoreFromWizard(b)).toMatch(/not restored: Wrong passphrase/);
    expect(fs.existsSync(path.join(b.secretsDir, WIZARD_RESTORE_FILE))).toBe(false);
    expect(fs.existsSync(path.join(b.secretsDir, 'networks.json'))).toBe(false);
    fs.writeFileSync(path.join(b.secretsDir, WIZARD_RESTORE_FILE), PASSPHRASE);
    expect(restoreFromWizard(b)).toMatch(/Restored the Zigbee network of House, Garden/);
    expect(fs.existsSync(path.join(b.secretsDir, WIZARD_RESTORE_FILE))).toBe(false);
    expect(fs.existsSync(`${b.zigbeeDir(2)}.restore/coordinator_backup.json`)).toBe(true);
    const nb = new NetworkBackup(b, new Settings(openDatabase(':memory:')));
    expect(nb.status()).toMatchObject({ passphraseSet: true, wizardRestore: { ok: true } });
  });

  it('warns once a day when writing has failed for more than two days', () => {
    const a = hub();
    setPassphrase(a.secretsDir, PASSPHRASE);
    fs.rmSync(a.dataDir, { recursive: true });
    let now = new Date('2026-12-01T00:00:00Z');
    const alerts: string[] = [];
    const nb = new NetworkBackup(a, new Settings(openDatabase(':memory:')), { now: () => now, alert: (title) => alerts.push(title) });
    for (let hours = 0; hours <= ALERT_AFTER_DAYS * 24 + 30; hours++) {
      now = new Date(Date.parse('2026-12-01T00:00:00Z') + hours * 3_600_000);
      expect(nb.write()).toBe(false);
    }
    expect(alerts).toEqual(['Zigbee network backup failing', 'Zigbee network backup failing']);
    expect(nb.status()).toMatchObject({ failingSince: '2026-12-01T00:00:00.000Z' });
    expect(nb.status().warnings[0]).toMatch(/could not be written/);
    fs.mkdirSync(a.dataDir, { recursive: true });
    expect(nb.write()).toBe(true);
    expect(nb.status()).toMatchObject({ lastError: null, failingSince: null, writtenAt: now.toISOString(), warnings: [] });
  });
});

describe('NAS backup on the Gateway page', () => {
  function server() {
    const a = hub();
    const db = openDatabase(':memory:');
    const restarts: string[] = [];
    const networkBackup = new NetworkBackup(a, new Settings(db), { restart: () => (restarts.push('restart'), true) });
    const app = buildInternalServer({ webSetup: true, db, version: 'test', networkBackup });
    return { a, app, restarts, networkBackup };
  }

  it('sets the passphrase after the admin password, writes at once, and shows it on the Status page', async () => {
    const { a, app } = server();
    const cookie = await signIn(app);
    const status = await app.inject({ method: 'GET', url: '/api/status', headers: { cookie } });
    expect(status.json().networkBackup).toMatchObject({ passphraseSet: false });
    expect(status.json().networkBackup.warnings[0]).toMatch(/set a backup passphrase/);
    const noConfirm = await app.inject({ method: 'PUT', url: '/api/network-backup/passphrase', headers: { cookie }, payload: { password: TEST_PASSWORD, passphrase: PASSPHRASE } });
    expect(noConfirm.statusCode).toBe(400);
    const wrong = await app.inject({ method: 'PUT', url: '/api/network-backup/passphrase', headers: { cookie }, payload: { password: 'nope', passphrase: PASSPHRASE, understood: true } });
    expect(wrong.statusCode).toBeGreaterThanOrEqual(400);
    const short = await app.inject({ method: 'PUT', url: '/api/network-backup/passphrase', headers: { cookie }, payload: { password: TEST_PASSWORD, passphrase: 'short', understood: true } });
    expect(short.statusCode).toBe(400);
    const ok = await app.inject({ method: 'PUT', url: '/api/network-backup/passphrase', headers: { cookie }, payload: { password: TEST_PASSWORD, passphrase: PASSPHRASE, understood: true } });
    expect(ok.statusCode).toBe(200);
    expect(ok.json()).toMatchObject({ passphraseSet: true, lastError: null, warnings: [] });
    expect(ok.json().writtenAt).toBeTruthy();
    expect(JSON.stringify(ok.json())).not.toContain(PASSPHRASE);
    expect(fs.existsSync(path.join(a.dataDir, NETWORK_BACKUP_FILE))).toBe(true);
  });

  it('asks before replacing a gateway in use, then restores and restarts', async () => {
    const { a, app, restarts, networkBackup } = server();
    const cookie = await signIn(app);
    networkBackup.setPassphrase(PASSPHRASE);
    const wrong = await app.inject({ method: 'POST', url: '/api/network-backup/restore', headers: { cookie }, payload: { password: TEST_PASSWORD, passphrase: 'wrong passphrase!' } });
    expect(wrong.statusCode).toBe(400);
    expect(wrong.json().error).toMatch(/Wrong passphrase/);
    const ask = await app.inject({ method: 'POST', url: '/api/network-backup/restore', headers: { cookie }, payload: { password: TEST_PASSWORD, passphrase: PASSPHRASE } });
    expect(ask.statusCode).toBe(409);
    expect(ask.json()).toMatchObject({ needsConfirmation: true, inUse: [{ id: 1, name: 'House' }, { id: 2, name: 'Garden' }] });
    expect(fs.existsSync(`${a.zigbeeDir(1)}.restore`)).toBe(false);
    expect(restarts).toEqual([]);
    const done = await app.inject({ method: 'POST', url: '/api/network-backup/restore', headers: { cookie }, payload: { password: TEST_PASSWORD, passphrase: PASSPHRASE, confirmOverwrite: true } });
    expect(done.statusCode).toBe(200);
    expect(done.json()).toMatchObject({ ok: true, restored: [1, 2], restarting: true });
    expect(restarts).toEqual(['restart']);
    expect(fs.existsSync(`${a.zigbeeDir(1)}.restore/coordinator_backup.json`)).toBe(true);
  });
});
