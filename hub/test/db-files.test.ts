import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { describe, expect, it } from 'vitest';
import { Auth } from '../src/auth.js';
import { moveDatabase, restoreFromShareCopy, snapshotWithoutSecrets, writeShareCopy } from '../src/db-files.js';
import { openDatabase } from '../src/db.js';
import { Members } from '../src/members.js';
import { Rooms } from '../src/rooms.js';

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
});
