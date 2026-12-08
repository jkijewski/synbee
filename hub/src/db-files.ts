import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { LATEST_SCHEMA, openDatabase, transaction } from './db.js';
import { pruneRestoreCopies } from './restore-copies.js';
import { HOME_NETWORKS_KEY } from './settings.js';

// Where the database lives (0006). It holds the admin password hash, sessions and the phones' token hashes, so it is in
// the package's private folder, never in the shared folder. The share gets a daily copy without those secrets, which
// DSM's backups (Hyper Backup, snapshots) pick up with the rest of the share, and from which the package wizard can
// restore.

export const SHARE_COPY = 'hub-backup.db';

const sideFiles = (file: string) => [file, `${file}-wal`, `${file}-shm`];
const SNAPSHOT = /^hub\.db\.before-v\d+-\d{8}T\d{6}$/;

function quote(file: string): string {
  return `'${file.replace(/'/g, "''")}'`;
}

/** Each table's row count and the schema version: what must match between a database and its copy. */
function fingerprint(file: string): string {
  const db = new DatabaseSync(file, { readOnly: true });
  try {
    const check = db.prepare('PRAGMA integrity_check').get() as { integrity_check: string };
    if (check.integrity_check !== 'ok') throw new Error(`${path.basename(file)} is damaged: ${check.integrity_check}`);
    const version = (db.prepare('PRAGMA user_version').get() as { user_version: number }).user_version;
    const tables = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name").all() as Array<{ name: string }>;
    const counts = tables.map((t) => `${t.name}=${(db.prepare(`SELECT COUNT(*) AS n FROM "${t.name.replace(/"/g, '""')}"`).get() as { n: number }).n}`);
    return `v${version} ${counts.join(' ')}`;
  } finally {
    db.close();
  }
}

/** A consistent copy of `from` at `to`, checked against the original, put in place by a rename. */
function copyChecked(from: string, to: string): void {
  const staging = `${to}.moving`;
  fs.rmSync(staging, { force: true });
  const src = new DatabaseSync(from);
  try {
    src.exec(`VACUUM INTO ${quote(staging)}`);
  } finally {
    src.close();
  }
  if (fingerprint(staging) !== fingerprint(from)) {
    fs.rmSync(staging, { force: true });
    throw new Error(`The copy of ${from} differs from the original`);
  }
  fs.chmodSync(staging, 0o600);
  fs.renameSync(staging, to);
}

/**
 * Moves the database from the shared folder (where builds before 1.2.1 kept it) into the private folder, with its
 * migration copies. Copy, check, then delete, because the two folders can be on different btrfs subvolumes. Safe to run
 * again after an interruption at any point. Returns what it did, for the log.
 */
export function moveDatabase(fromFile: string, toFile: string): string {
  if (path.resolve(fromFile) === path.resolve(toFile)) return 'database stays in the data folder';
  fs.mkdirSync(path.dirname(toFile), { recursive: true, mode: 0o700 });
  const fromDir = path.dirname(fromFile);
  const done: string[] = [];
  if (fs.existsSync(fromFile)) {
    // Only a finished, checked copy is ever renamed into place, so an existing one is complete.
    if (!fs.existsSync(toFile)) copyChecked(fromFile, toFile);
    for (const f of sideFiles(fromFile)) fs.rmSync(f, { force: true });
    done.push(`moved ${fromFile} to ${toFile}`);
  }
  let names: string[] = [];
  try {
    names = fs.readdirSync(fromDir);
  } catch {
    // No data folder yet.
  }
  for (const name of names.filter((n) => SNAPSHOT.test(n))) {
    const from = path.join(fromDir, name);
    const to = path.join(path.dirname(toFile), name);
    if (!fs.existsSync(to)) {
      fs.copyFileSync(from, `${to}.moving`);
      if (!fs.readFileSync(from).equals(fs.readFileSync(`${to}.moving`))) throw new Error(`The copy of ${name} differs from the original`);
      fs.chmodSync(`${to}.moving`, 0o600);
      fs.renameSync(`${to}.moving`, to);
    }
    fs.rmSync(from, { force: true });
    done.push(`moved ${name}`);
  }
  return done.length ? done.join('; ') : 'database already in the private folder';
}

/** What a copy without secrets leaves out, per table; tables an older schema lacks are skipped. */
const SECRETS: Array<[table: string, sql: string]> = [
  ['users', 'UPDATE users SET password_hash = NULL'],
  ['sessions', 'DELETE FROM sessions'],
  ['pairing_codes', 'DELETE FROM pairing_codes'],
  ['member_pairing_codes', 'DELETE FROM member_pairing_codes'],
  ['member_phones', "UPDATE member_phones SET token_hash = 'cleared:' || id"],
];

/**
 * A copy of `db` at `file` without secrets: the admin password hash, sessions, pairing codes and phone tokens are
 * cleared, and the file is rebuilt so no deleted bytes remain. Written under a new name, then renamed.
 */
export function writeCopyWithoutSecrets(db: DatabaseSync, file: string): void {
  const staging = `${file}.writing`;
  fs.rmSync(staging, { force: true });
  db.exec(`VACUUM INTO ${quote(staging)}`);
  const copy = new DatabaseSync(staging);
  try {
    copy.exec('PRAGMA secure_delete = ON');
    const has = copy.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?");
    for (const [table, sql] of SECRETS) if (has.get(table)) copy.exec(sql);
    copy.exec('VACUUM');
  } finally {
    copy.close();
  }
  fs.chmodSync(staging, 0o644);
  fs.renameSync(staging, file);
}

/** The share's daily copy (SHARE_COPY), for DSM's backups. */
export function writeShareCopy(db: DatabaseSync, file: string): void {
  writeCopyWithoutSecrets(db, file);
}

/** A safety copy taken before an upgrade, without secrets, as bytes: for going back to an older version. */
export function snapshotWithoutSecrets(snapshotFile: string, tmpDir: string): Buffer {
  const out = path.join(tmpDir, `download-${process.pid}-${Date.now()}.db`);
  const src = new DatabaseSync(snapshotFile, { readOnly: true });
  try {
    writeCopyWithoutSecrets(src, out);
    return fs.readFileSync(out);
  } finally {
    src.close();
    fs.rmSync(out, { force: true });
  }
}

/** The outcome of the wizard's last database restore, next to its request in the private folder. */
export const restoreResultFile = (marker: string) => `${marker}-result.json`;

export interface DatabaseRestore {
  at: string;
  ok: boolean;
  /** The file it was restored from, and when that file was written. */
  source: string;
  sourceWrittenAt: string | null;
  message: string;
}

/** The recorded outcome of the wizard's last database restore, or null. */
export function lastDatabaseRestore(file: string): DatabaseRestore | null {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8')) as DatabaseRestore;
  } catch {
    return null;
  }
}

/** Copies a regular file, never through a symbolic link, so what is checked is what is used. */
function copyPrivately(from: string, to: string): Date {
  const fd = fs.openSync(from, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK);
  try {
    const stat = fs.fstatSync(fd);
    if (!stat.isFile()) throw new Error(`${path.basename(from)} is not a file`);
    const out = fs.openSync(to, 'wx', 0o600);
    try {
      const chunk = Buffer.alloc(1024 * 1024);
      for (let n = fs.readSync(fd, chunk); n > 0; n = fs.readSync(fd, chunk)) fs.writeFileSync(out, chunk.subarray(0, n));
    } finally {
      fs.closeSync(out);
    }
    return stat.mtime;
  } finally {
    fs.closeSync(fd);
  }
}

/**
 * Builds a database at `target` from the rows of an untrusted one. The schema is the hub's own, at the file's version
 * (openDatabase migrates it later); nothing but rows of known tables and columns comes from the file, so its
 * triggers, views and indexes stay behind. Secrets are cleared as in the share's copy, even if the file has some, and
 * so are the extra home networks: an added one would open the web interface to it (0005).
 */
function rebuildFromRows(untrusted: string, target: string): void {
  const check = new DatabaseSync(untrusted);
  let version: number;
  try {
    check.exec('PRAGMA trusted_schema = OFF');
    const result = check.prepare('PRAGMA integrity_check').get() as { integrity_check: string };
    if (result.integrity_check !== 'ok') throw new Error(`the file is damaged: ${result.integrity_check}`);
    version = (check.prepare('PRAGMA user_version').get() as { user_version: number }).user_version;
  } finally {
    check.close();
  }
  if (version < 1) throw new Error('the file is not a SynBee database');
  if (version > LATEST_SCHEMA) throw new Error(`the file is from a newer SynBee (database version ${version}, this one knows ${LATEST_SCHEMA})`);
  const db = openDatabase(target, version);
  try {
    db.exec('PRAGMA trusted_schema = OFF; PRAGMA foreign_keys = OFF;');
    db.exec(`ATTACH ${quote(untrusted)} AS untrusted`);
    const name = (n: string) => `"${n.replace(/"/g, '""')}"`;
    const tables = db.prepare("SELECT name FROM main.sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'").all() as Array<{ name: string }>;
    // The hub's own triggers react to new items; restored rows aren't new.
    const triggers = db.prepare("SELECT name, sql FROM main.sqlite_master WHERE type = 'trigger'").all() as Array<{ name: string; sql: string }>;
    // Real tables only: not a view or virtual table under a known name.
    const isTable = db.prepare("SELECT 1 FROM pragma_table_list WHERE schema = 'untrusted' AND type = 'table' AND name = ?");
    const columns = db.prepare('SELECT name FROM pragma_table_info(?, ?)');
    const columnsOf = (table: string, schema: string) => (columns.all(table, schema) as Array<{ name: string }>).map((c) => c.name);
    transaction(db, () => {
      for (const t of triggers) db.exec(`DROP TRIGGER main.${name(t.name)}`);
      for (const { name: table } of tables) {
        if (!isTable.get(table)) continue;
        const theirs = new Set(columnsOf(table, 'untrusted'));
        const shared = columnsOf(table, 'main').filter((c) => theirs.has(c)).map(name).join(', ');
        if (!shared) continue;
        db.exec(`DELETE FROM main.${name(table)}`);
        db.exec(`INSERT INTO main.${name(table)} (${shared}) SELECT ${shared} FROM untrusted.${name(table)} ORDER BY rowid`);
      }
      for (const [table, sql] of SECRETS) if (tables.some((t) => t.name === table)) db.exec(sql);
      if (tables.some((t) => t.name === 'settings')) db.prepare('DELETE FROM main.settings WHERE key = ?').run(HOME_NETWORKS_KEY);
      for (const t of triggers) db.exec(t.sql);
    });
    db.exec('DETACH untrusted; PRAGMA journal_mode = DELETE;');
  } finally {
    db.close();
  }
}

/**
 * Restores the database from the share's copy, when the package wizard asked for it (the marker file). Anyone who can
 * write to the share could have changed that copy, so only its rows are taken (rebuildFromRows). The current database
 * is kept next to it as hub.db.before-restore-<time>; a copy that can't be used changes nothing. The outcome is
 * recorded next to the marker. Returns what it did, or '' with no request.
 */
export function restoreFromShareCopy(marker: string, copyFile: string, dbFile: string, now = new Date()): string {
  if (!fs.existsSync(marker)) return '';
  const source = path.basename(copyFile);
  const untrusted = `${dbFile}.untrusted`;
  const fresh = `${dbFile}.restoring`;
  const cleanUp = () => {
    for (const f of [untrusted, fresh].flatMap((x) => [...sideFiles(x), `${x}-journal`])) fs.rmSync(f, { force: true });
  };
  let ok = false;
  let sourceWrittenAt: string | null = null;
  let message: string;
  try {
    if (!fs.existsSync(copyFile)) throw new Error(`no ${source} in the data folder`);
    fs.mkdirSync(path.dirname(dbFile), { recursive: true, mode: 0o700 });
    cleanUp();
    sourceWrittenAt = copyPrivately(copyFile, untrusted).toISOString();
    rebuildFromRows(untrusted, fresh);
    fs.chmodSync(fresh, 0o600);
    let kept = '';
    if (fs.existsSync(dbFile)) {
      kept = `${dbFile}.before-restore-${now.toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, '')}`;
      copyChecked(dbFile, kept);
      for (const f of sideFiles(dbFile).slice(1)) fs.rmSync(f, { force: true });
    }
    fs.renameSync(fresh, dbFile);
    ok = true;
    pruneRestoreCopies(path.dirname(dbFile), `${path.basename(dbFile)}.before-restore-`);
    message = `restored the database from ${copyFile}${kept ? `; the previous one is kept as ${path.basename(kept)}` : ''}`;
  } catch (err) {
    message = `nothing restored: ${(err as Error).message}`;
  } finally {
    cleanUp();
    fs.rmSync(marker, { force: true });
  }
  const result: DatabaseRestore = { at: now.toISOString(), ok, source, sourceWrittenAt, message };
  fs.writeFileSync(restoreResultFile(marker), `${JSON.stringify(result)}\n`, { mode: 0o600 });
  return message;
}
