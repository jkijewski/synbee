import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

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
 * Moves the database from the shared folder (where builds before 1.2.0 kept it) into the private folder, with its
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

/**
 * Puts the share's copy in place of the database, when the package wizard asked for it (the marker file). The current
 * database is kept next to it as hub.db.before-restore-<time>. Returns what it did, or '' with no request.
 */
export function restoreFromShareCopy(marker: string, copyFile: string, dbFile: string, now = new Date()): string {
  if (!fs.existsSync(marker)) return '';
  try {
    if (!fs.existsSync(copyFile)) return `no ${path.basename(copyFile)} in the data folder; nothing restored`;
    fingerprint(copyFile);
    let kept = '';
    if (fs.existsSync(dbFile)) {
      kept = `${dbFile}.before-restore-${now.toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, '')}`;
      copyChecked(dbFile, kept);
      for (const f of sideFiles(dbFile)) fs.rmSync(f, { force: true });
    }
    copyChecked(copyFile, dbFile);
    return `restored the database from ${copyFile}${kept ? `; the previous one is kept as ${path.basename(kept)}` : ''}`;
  } finally {
    fs.rmSync(marker, { force: true });
  }
}
