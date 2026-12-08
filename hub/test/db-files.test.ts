import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { describe, expect, it } from 'vitest';
import { Auth } from '../src/auth.js';
import { moveDatabase, restoreFromShareCopy, restoreResultFile, snapshotWithoutSecrets, writeShareCopy } from '../src/db-files.js';
import { openDatabase } from '../src/db.js';
import { Members } from '../src/members.js';
import { Rooms } from '../src/rooms.js';
import { buildInternalServer } from '../src/server.js';
import { HOME_NETWORKS_KEY, LOCATION_KEY, Settings } from '../src/settings.js';
import { signIn } from './helpers.js';

// The database in the private folder, and the share's copy without secrets (0006).
const dirs = () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'synbee-dbfiles-'));
  const share = path.join(root, 'share');
  const priv = path.join(root, 'var', 'hub');
  fs.mkdirSync(share);
  return { share, priv };
};

function filledDatabase(file: string) {
  const db = openDatabase(file);
  new Auth(db).setOwnerPassword('owner-password-1');
  new Auth(db).login('owner-password-1', 'x');
  new Rooms(db).create({ name: 'Kitchen' });
  const members = new Members(db);
  const anna = members.create({ name: 'Anna' });
  members.createPairingCode(anna.id);
  const code = members.createPairingCode(anna.id).code;
  members.pair(code, 'Pixel');
  members.createPairingCode(anna.id);
  return db;
}

describe('moving the database out of the share', () => {
  it('copies, checks and deletes, with the migration copies, and is safe to run again', () => {
    const { share, priv } = dirs();
    filledDatabase(path.join(share, 'hub.db')).close();
    fs.writeFileSync(path.join(share, 'hub.db.before-v20-20261101T000000'), 'old copy');
    fs.writeFileSync(path.join(share, 'room-photos'), '');
    expect(moveDatabase(path.join(share, 'hub.db'), path.join(priv, 'hub.db'))).toMatch(/moved .*hub\.db.*; moved hub\.db\.before-v20/);
    expect(fs.readdirSync(share).sort()).toEqual(['room-photos']);
    expect(fs.statSync(path.join(priv, 'hub.db')).mode & 0o777).toBe(0o600);
    expect(fs.readFileSync(path.join(priv, 'hub.db.before-v20-20261101T000000'), 'utf8')).toBe('old copy');
    const db = openDatabase(path.join(priv, 'hub.db'));
    expect(new Rooms(db).list().map((r) => r.name)).toEqual(['Kitchen']);
    expect(new Auth(db).setupRequired()).toBe(false);
    db.close();
    expect(moveDatabase(path.join(share, 'hub.db'), path.join(priv, 'hub.db'))).toBe('database already in the private folder');
  });

  it('finishes a move interrupted after the copy was in place', () => {
    const { share, priv } = dirs();
    filledDatabase(path.join(share, 'hub.db')).close();
    fs.mkdirSync(priv, { recursive: true });
    fs.writeFileSync(path.join(priv, 'hub.db.moving'), 'half a copy');
    expect(moveDatabase(path.join(share, 'hub.db'), path.join(priv, 'hub.db'))).toMatch(/^moved/);
    // An interruption after the rename: the share's leftover is deleted, the private copy kept.
    filledDatabase(path.join(share, 'hub.db')).close();
    const before = fs.readFileSync(path.join(priv, 'hub.db'));
    expect(moveDatabase(path.join(share, 'hub.db'), path.join(priv, 'hub.db'))).toMatch(/^moved/);
    expect(fs.existsSync(path.join(share, 'hub.db'))).toBe(false);
    expect(fs.readFileSync(path.join(priv, 'hub.db')).equals(before)).toBe(true);
  });
});

describe('the copy without secrets', () => {
  const secrets = (file: string) => {
    const db = new DatabaseSync(file, { readOnly: true });
    try {
      return {
        password: db.prepare('SELECT password_hash FROM users').get(),
        sessions: db.prepare('SELECT COUNT(*) AS n FROM sessions').get(),
        codes: db.prepare('SELECT COUNT(*) AS n FROM member_pairing_codes').get(),
        tokens: db.prepare('SELECT token_hash FROM member_phones').all(),
        rooms: db.prepare('SELECT name FROM rooms').all(),
      };
    } finally {
      db.close();
    }
  };

  it('keeps the data but no password hash, sessions, pairing codes or phone tokens, not even in free pages', () => {
    const { share, priv } = dirs();
    fs.mkdirSync(priv, { recursive: true });
    const db = filledDatabase(path.join(priv, 'hub.db'));
    const hash = (db.prepare('SELECT password_hash FROM users').get() as { password_hash: string }).password_hash;
    const token = (db.prepare('SELECT token_hash FROM member_phones').get() as { token_hash: string }).token_hash;
    writeShareCopy(db, path.join(share, 'hub-backup.db'));
    expect(secrets(path.join(share, 'hub-backup.db'))).toEqual({
      password: { password_hash: null },
      sessions: { n: 0 },
      codes: { n: 0 },
      tokens: [{ token_hash: expect.stringMatching(/^cleared:/) }],
      rooms: [{ name: 'Kitchen' }],
    });
    const bytes = fs.readFileSync(path.join(share, 'hub-backup.db')).toString('latin1');
    expect(bytes).not.toContain(hash.split('$')[2]!);
    expect(bytes).not.toContain(token);
    expect(fs.readdirSync(share)).toEqual(['hub-backup.db']);
    db.close();
  });

  it('downloads a safety copy without secrets', () => {
    const { priv } = dirs();
    fs.mkdirSync(priv, { recursive: true });
    const db = filledDatabase(path.join(priv, 'hub.db'));
    db.exec(`VACUUM INTO '${path.join(priv, 'hub.db.before-v20-20261101T000000')}'`);
    const out = path.join(priv, 'downloaded.db');
    fs.writeFileSync(out, snapshotWithoutSecrets(path.join(priv, 'hub.db.before-v20-20261101T000000'), priv));
    expect(secrets(out).password).toEqual({ password_hash: null });
    expect(fs.readdirSync(priv).filter((n) => n.startsWith('download-'))).toEqual([]);
    db.close();
  });

  it('is restored when the wizard asks, keeping the current database', () => {
    const { share, priv } = dirs();
    fs.mkdirSync(priv, { recursive: true });
    const db = filledDatabase(path.join(priv, 'hub.db'));
    writeShareCopy(db, path.join(share, 'hub-backup.db'));
    new Rooms(db).create({ name: 'Added after the copy' });
    db.close();
    const marker = path.join(priv, 'restore-database');
    expect(restoreFromShareCopy(marker, path.join(share, 'hub-backup.db'), path.join(priv, 'hub.db'))).toBe('');
    fs.writeFileSync(marker, '');
    const now = new Date('2026-12-02T10:00:00Z');
    expect(restoreFromShareCopy(marker, path.join(share, 'hub-backup.db'), path.join(priv, 'hub.db'), now)).toMatch(/kept as hub\.db\.before-restore-20261202T100000/);
    expect(fs.existsSync(marker)).toBe(false);
    const restored = openDatabase(path.join(priv, 'hub.db'));
    expect(new Rooms(restored).list().map((r) => r.name)).toEqual(['Kitchen']);
    expect(new Auth(restored).setupRequired()).toBe(true);
    restored.close();
    // No copy in the share: nothing changes, and the request is used up.
    fs.writeFileSync(marker, '');
    fs.rmSync(path.join(share, 'hub-backup.db'));
    expect(restoreFromShareCopy(marker, path.join(share, 'hub-backup.db'), path.join(priv, 'hub.db'))).toMatch(/nothing restored/);
    expect(fs.existsSync(marker)).toBe(false);
  });

  it('takes only rows from the copy: planted triggers, views, sessions and phone tokens are gone', () => {
    const { share, priv } = dirs();
    fs.mkdirSync(priv, { recursive: true });
    const copy = path.join(share, 'hub-backup.db');
    const db = filledDatabase(path.join(priv, 'hub.db'));
    writeShareCopy(db, copy);
    db.close();
    const planted = new DatabaseSync(copy);
    planted.exec(`
      UPDATE member_phones SET token_hash = 'planted-token';
      UPDATE users SET password_hash = 'planted-hash';
      INSERT INTO sessions VALUES ('planted-session', 1, 99999999999999);
      CREATE TRIGGER again AFTER DELETE ON sessions BEGIN INSERT INTO sessions VALUES ('planted-again', 1, 99999999999999); END;
      CREATE TRIGGER later AFTER INSERT ON rooms BEGIN INSERT INTO sessions VALUES ('planted-later', 1, 99999999999999); END;
      CREATE VIEW extra AS SELECT * FROM sessions;
      CREATE TABLE unknown_table (x);
      DROP TABLE checks;
      CREATE VIEW checks AS SELECT 1 AS id;
    `);
    planted.close();
    const marker = path.join(priv, 'restore-database');
    fs.writeFileSync(marker, '');
    expect(restoreFromShareCopy(marker, copy, path.join(priv, 'hub.db'))).toMatch(/^restored/);
    const restored = openDatabase(path.join(priv, 'hub.db'));
    new Rooms(restored).create({ name: 'After' });
    expect(secrets(path.join(priv, 'hub.db'))).toMatchObject({ password: { password_hash: null }, sessions: { n: 0 }, codes: { n: 0 }, tokens: [{ token_hash: expect.stringMatching(/^cleared:/) }] });
    const schema = (d: DatabaseSync) => d.prepare('SELECT type, name, sql FROM sqlite_master ORDER BY type, name').all();
    expect(schema(restored)).toEqual(schema(openDatabase(':memory:')));
    restored.close();
    expect(JSON.parse(fs.readFileSync(`${marker}-result.json`, 'utf8'))).toMatchObject({ ok: true, source: 'hub-backup.db', sourceWrittenAt: expect.any(String) });
    expect(fs.readdirSync(priv).filter((n) => /untrusted|restoring/.test(n))).toEqual([]);
  });

  it('leaves the extra home networks of the copy out, and keeps the other settings', () => {
    const { share, priv } = dirs();
    fs.mkdirSync(priv, { recursive: true });
    const copy = path.join(share, 'hub-backup.db');
    const db = filledDatabase(path.join(priv, 'hub.db'));
    new Settings(db).set(HOME_NETWORKS_KEY, ['203.0.113.0/24']);
    new Settings(db).set(LOCATION_KEY, { latitude: 54.5, longitude: 18.5 });
    writeShareCopy(db, copy);
    db.close();
    const marker = path.join(priv, 'restore-database');
    fs.writeFileSync(marker, '');
    expect(restoreFromShareCopy(marker, copy, path.join(priv, 'hub.db'))).toMatch(/^restored/);
    const restored = openDatabase(path.join(priv, 'hub.db'));
    expect(new Settings(restored).get(HOME_NETWORKS_KEY, [])).toEqual([]);
    expect(new Settings(restored).get(LOCATION_KEY, null)).toEqual({ latitude: 54.5, longitude: 18.5 });
    restored.close();
  });

  it('restores a copy of an older version, and leaves the database alone when the copy is unusable', () => {
    const { share, priv } = dirs();
    fs.mkdirSync(priv, { recursive: true });
    const copy = path.join(share, 'hub-backup.db');
    const file = path.join(priv, 'hub.db');
    const marker = path.join(priv, 'restore-database');
    const old = openDatabase(copy, 17);
    old.exec("INSERT INTO rooms (name) VALUES ('Old room')");
    old.close();
    fs.writeFileSync(marker, '');
    expect(restoreFromShareCopy(marker, copy, file)).toMatch(/^restored/);
    const db = openDatabase(file);
    expect(new Rooms(db).list().map((r) => r.name)).toEqual(['Old room']);
    db.close();
    const before = fs.readFileSync(file);
    const newer = new DatabaseSync(copy);
    newer.exec('PRAGMA user_version = 9999');
    newer.close();
    for (const spoil of [() => undefined, () => fs.writeFileSync(copy, 'not a database'), () => (fs.rmSync(copy), fs.symlinkSync(file, copy))]) {
      spoil();
      fs.writeFileSync(marker, '');
      expect(restoreFromShareCopy(marker, copy, file)).toMatch(/^nothing restored/);
      expect(fs.readFileSync(file).equals(before)).toBe(true);
      expect(fs.existsSync(marker)).toBe(false);
    }
  });

  it('keeps the databases of the last three restores, and shows the last restore on the Status page', async () => {
    const { share, priv } = dirs();
    fs.mkdirSync(priv, { recursive: true });
    const copy = path.join(share, 'hub-backup.db');
    const file = path.join(priv, 'hub.db');
    const marker = path.join(priv, 'restore-database');
    const db = filledDatabase(file);
    writeShareCopy(db, copy);
    db.close();
    for (let day = 1; day <= 5; day++) {
      fs.writeFileSync(marker, '');
      restoreFromShareCopy(marker, copy, file, new Date(Date.UTC(2026, 11, day)));
    }
    expect(fs.readdirSync(priv).filter((n) => n.includes('before-restore')).sort()).toEqual([3, 4, 5].map((d) => `hub.db.before-restore-2026120${d}T000000`));
    const app = buildInternalServer({ webSetup: true, db: openDatabase(':memory:'), version: 'test', databaseRestoreFile: restoreResultFile(marker) });
    const status = await app.inject({ method: 'GET', url: '/api/status', headers: { cookie: await signIn(app) } });
    expect(status.json().database.restore).toMatchObject({ ok: true, at: '2026-12-05T00:00:00.000Z', source: 'hub-backup.db' });
    await app.close();
  });
});
