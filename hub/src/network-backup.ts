import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { BACKUP_FILES, BackupError, decryptArchive, deriveKey, encryptWithKey, ieeeOfBackup, MIN_PASSPHRASE, readZigbeeFiles, restorableFiles, SCRYPT, stageZigbeeFiles } from './backup.js';
import { Coordinator } from './coordinator.js';
import { MAX_NETWORKS, Networks } from './networks.js';
import { pruneRestoreCopies } from './restore-copies.js';
import type { Settings } from './settings.js';

// The Zigbee network in the NAS's backups (0029): an encrypted file in the shared folder, written every day, so that a
// Hyper Backup of the share brings the whole hub back. The hub keeps only a key derived from the owner's passphrase,
// never the passphrase; the file opens with the passphrase alone (it carries the salt).

export const NETWORK_BACKUP_FILE = 'network-backup.synbee';
/** The derived key, its salt and the scrypt parameters, owner-only in the private folder. */
export const KEY_FILE = 'network-backup-key.json';
/** The passphrase from the package wizard's restore, read once and deleted. */
export const WIZARD_RESTORE_FILE = 'restore-network';
/** The outcome of the wizard's restore, for the Gateway page. */
export const WIZARD_RESULT_FILE = 'restore-network-result.json';
const FORMAT = 'synbee-network-backup';
export const FORMAT_VERSION = 1;
/** Hub settings from the private folder that belong to the network; everything else there is recreated at start. */
const SETTINGS_FILE = /^(networks\.json|coordinator(-[2-9])?|gateway(-[2-9])?\.json|gateway-login(-[2-9])?\.json|synology-chat\.json)$/;
/** Writing failed for longer than this: a warning notification, at most once a day. */
export const ALERT_AFTER_DAYS = 2;
const STATE_KEY = 'network-backup';
const MAX_FILE = 100 * 1024 * 1024;
const DAY = 86_400_000;

export interface NetworkBackupPaths {
  /** The shared data folder, where the file is written. */
  dataDir: string;
  /** The private folder with the settings and the key. */
  secretsDir: string;
  /** Zigbee2MQTT's data folder for a gateway, or null where the hub runs without Zigbee2MQTT. */
  zigbeeDir: (network: number) => string | null;
  /** The install wizard's coordinator address, which gateway 1 uses until one is saved. */
  wizardCoordinator?: string;
  version: string;
}

interface StoredKey {
  kdf: 'scrypt';
  N: number;
  r: number;
  p: number;
  salt: string;
  key: string;
  setAt: string;
}

interface Content {
  format: string;
  version: number;
  synbeeVersion: string;
  createdAt: string;
  gateways: Array<{ id: number; name: string; coordinatorIeee: string | null; files: Record<string, string> }>;
  settings: Record<string, string>;
}

export interface RestorePreview {
  createdAt: string;
  synbeeVersion: string;
  gateways: Array<{ id: number; name: string; coordinatorIeee: string | null }>;
  /** Gateways on this hub with a coordinator address or a network, which the restore replaces. */
  inUse: Array<{ id: number; name: string }>;
}

export interface NetworkBackupStatus {
  passphraseSet: boolean;
  passphraseSetAt: string | null;
  file: string;
  writtenAt: string | null;
  lastError: string | null;
  failingSince: string | null;
  /** The last restore from the package wizard. */
  wizardRestore: { at: string; ok: boolean; message: string } | null;
  warnings: string[];
}

function atomicWrite(file: string, data: Buffer | string, mode: number): void {
  const temp = `${file}.writing`;
  fs.rmSync(temp, { force: true });
  fs.writeFileSync(temp, data, { mode });
  fs.chmodSync(temp, mode);
  fs.renameSync(temp, file);
}

function readKey(secretsDir: string): StoredKey | null {
  try {
    const k = JSON.parse(fs.readFileSync(path.join(secretsDir, KEY_FILE), 'utf8')) as StoredKey;
    // A key made with other parameters doesn't fit the container; the owner sets the passphrase again.
    if (k.kdf !== 'scrypt' || k.N !== SCRYPT.N || k.r !== SCRYPT.r || k.p !== SCRYPT.p) return null;
    if (Buffer.from(k.salt, 'base64').length !== 16 || Buffer.from(k.key, 'base64').length !== 32) return null;
    return k;
  } catch {
    return null;
  }
}

/** Derives and stores the key for a new passphrase, with a new salt. The passphrase itself is not kept. */
export function setPassphrase(secretsDir: string, passphrase: unknown, now = new Date()): void {
  if (typeof passphrase !== 'string' || passphrase.length < MIN_PASSPHRASE) throw new BackupError(`Choose a passphrase of at least ${MIN_PASSPHRASE} characters`);
  const salt = crypto.randomBytes(16);
  const stored: StoredKey = {
    kdf: 'scrypt',
    N: SCRYPT.N,
    r: SCRYPT.r,
    p: SCRYPT.p,
    salt: salt.toString('base64'),
    key: deriveKey(passphrase, salt).toString('base64'),
    setAt: now.toISOString(),
  };
  fs.mkdirSync(secretsDir, { recursive: true, mode: 0o700 });
  atomicWrite(path.join(secretsDir, KEY_FILE), `${JSON.stringify(stored)}\n`, 0o600);
}

const settingsNames = (secretsDir: string) => {
  try {
    return fs.readdirSync(secretsDir).filter((n) => SETTINGS_FILE.test(n) && fs.statSync(path.join(secretsDir, n)).isFile()).sort();
  } catch {
    return [];
  }
};

/** The backup's content, before encryption: every gateway's Zigbee2MQTT files and the network's settings. */
export function collect(paths: NetworkBackupPaths, now = new Date()): Content {
  const gateways = new Networks(paths.secretsDir).list().map((n) => {
    const dir = paths.zigbeeDir(n.id);
    const files = dir ? readZigbeeFiles(dir) : {};
    let coordinatorIeee: string | null = null;
    if (files['coordinator_backup.json']) {
      try {
        coordinatorIeee = ieeeOfBackup(files['coordinator_backup.json']);
      } catch {
        // Zigbee2MQTT writes it in place; a half-written one is tried again later.
        throw new Error(`the coordinator backup of ${n.name} is being written; trying again later`);
      }
    }
    return { id: n.id, name: n.name, coordinatorIeee, files: Object.fromEntries(Object.entries(files).map(([k, v]) => [k, v.toString('base64')])) };
  });
  const settings = Object.fromEntries(settingsNames(paths.secretsDir).map((n) => [n, fs.readFileSync(path.join(paths.secretsDir, n)).toString('base64')]));
  // An address given only in the install wizard is in the package's settings, not in a file here.
  const address = gateways.some((g) => g.id === 1) ? new Coordinator(paths.secretsDir, paths.wizardCoordinator ?? '', () => false).address() : '';
  if (address) settings.coordinator = Buffer.from(`${address}\n`).toString('base64');
  return { format: FORMAT, version: FORMAT_VERSION, synbeeVersion: paths.version, createdAt: now.toISOString(), gateways, settings };
}

/** Writes the encrypted file into the share, under a temporary name renamed into place. Needs the passphrase set. */
export function writeNetworkBackup(paths: NetworkBackupPaths, now = new Date()): string {
  const key = readKey(paths.secretsDir);
  if (!key) throw new BackupError('No backup passphrase is set', 409);
  const plain = Buffer.from(JSON.stringify(collect(paths, now)));
  const file = path.join(paths.dataDir, NETWORK_BACKUP_FILE);
  // Readable like hub-backup.db, so the owner can copy it off the NAS; without the passphrase it is useless.
  atomicWrite(file, encryptWithKey(plain, Buffer.from(key.key, 'base64'), Buffer.from(key.salt, 'base64')), 0o644);
  return file;
}

/** Opens a backup with its passphrase and checks its shape; unknown files and gateways are dropped. */
export function openNetworkBackup(archive: Buffer, passphrase: unknown): Content {
  if (typeof passphrase !== 'string' || !passphrase) throw new BackupError('Enter the backup passphrase');
  if (archive.length > MAX_FILE) throw new BackupError('The file is too large');
  let content: Partial<Content>;
  try {
    content = JSON.parse(decryptArchive(archive, passphrase).toString('utf8')) as Partial<Content>;
  } catch (err) {
    if (err instanceof BackupError) throw err;
    throw new BackupError('The backup is damaged');
  }
  if (content.format !== FORMAT) throw new BackupError('This is not a SynBee network backup; restore a downloaded coordinator backup under the gateway instead');
  if (typeof content.version !== 'number' || content.version > FORMAT_VERSION) throw new BackupError('This backup was written by a newer SynBee; update SynBee first');
  if (!Array.isArray(content.gateways) || !content.settings || typeof content.settings !== 'object') throw new BackupError('The backup is damaged');
  const gateways = content.gateways
    .filter((g) => g && Number.isInteger(g.id) && g.id >= 1 && g.id <= MAX_NETWORKS && g.files && typeof g.files === 'object')
    .map((g) => ({
      id: g.id,
      name: typeof g.name === 'string' ? g.name : `Gateway ${g.id}`,
      coordinatorIeee: typeof g.coordinatorIeee === 'string' ? g.coordinatorIeee : null,
      files: Object.fromEntries(Object.entries(g.files).filter(([n, v]) => BACKUP_FILES.includes(n) && typeof v === 'string')) as Record<string, string>,
    }));
  const settings = Object.fromEntries(Object.entries(content.settings).filter(([n, v]) => SETTINGS_FILE.test(n) && typeof v === 'string')) as Record<string, string>;
  return { format: FORMAT, version: content.version, synbeeVersion: String(content.synbeeVersion ?? ''), createdAt: String(content.createdAt ?? ''), gateways, settings };
}

/** Gateways on this hub with a coordinator address or a network: a restore would replace what they run on. */
export function gatewaysInUse(paths: NetworkBackupPaths): Array<{ id: number; name: string }> {
  return new Networks(paths.secretsDir).list().filter((n) => {
    const dir = paths.zigbeeDir(n.id);
    return new Coordinator(paths.secretsDir, paths.wizardCoordinator ?? '', () => false, n.id).address() !== '' || (dir !== null && fs.existsSync(path.join(dir, 'coordinator_backup.json')));
  });
}

export function preview(paths: NetworkBackupPaths, content: Content): RestorePreview {
  return {
    createdAt: content.createdAt,
    synbeeVersion: content.synbeeVersion,
    gateways: content.gateways.map(({ id, name, coordinatorIeee }) => ({ id, name, coordinatorIeee })),
    inUse: gatewaysInUse(paths),
  };
}

const stamp = (at: Date) => at.toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, '');

/**
 * Restores a network backup: the settings files replace the current ones (which are kept in
 * `before-restore-<time>/`), each gateway's Zigbee2MQTT files are staged for the supervisor, and the passphrase becomes
 * the NAS backup passphrase. Zigbee2MQTT and the hub must restart afterwards. Replacing gateways in use needs
 * `overwrite`.
 */
export function restoreNetworkBackup(
  paths: NetworkBackupPaths,
  archive: Buffer,
  passphrase: unknown,
  options: { overwrite: boolean; now?: Date },
): RestorePreview & { restored: number[]; settings: string[] } {
  const content = openNetworkBackup(archive, passphrase);
  const shown = preview(paths, content);
  if (shown.inUse.length && !options.overwrite) {
    throw new BackupError(`Restoring replaces the network of ${shown.inUse.map((g) => g.name).join(', ')}; confirm to go ahead`, 409);
  }
  const now = options.now ?? new Date();
  const staged = content.gateways
    .filter((g) => g.files['coordinator_backup.json'] && paths.zigbeeDir(g.id))
    .map((g) => ({ ...g, files: Object.fromEntries(Object.entries(g.files).map(([n, v]) => [n, Buffer.from(v, 'base64')])) }));
  // Everything is checked before anything is replaced.
  for (const g of staged) {
    restorableFiles(g.files);
    try {
      ieeeOfBackup(g.files['coordinator_backup.json']!);
    } catch {
      throw new BackupError(`The coordinator backup of ${g.name} in the file is damaged`);
    }
  }
  // The settings it replaces are kept, with those of the last few restores.
  const current = settingsNames(paths.secretsDir);
  if (current.length) {
    const kept = path.join(paths.secretsDir, `before-restore-${stamp(now)}`);
    fs.mkdirSync(kept, { recursive: true, mode: 0o700 });
    for (const n of current) fs.renameSync(path.join(paths.secretsDir, n), path.join(kept, n));
    pruneRestoreCopies(paths.secretsDir, 'before-restore-');
  }
  fs.mkdirSync(paths.secretsDir, { recursive: true, mode: 0o700 });
  for (const [n, data] of Object.entries(content.settings)) atomicWrite(path.join(paths.secretsDir, n), Buffer.from(data, 'base64'), 0o600);
  for (const g of staged) stageZigbeeFiles(paths.zigbeeDir(g.id)!, g.files);
  setPassphrase(paths.secretsDir, passphrase, now);
  return { ...shown, restored: staged.map((g) => g.id), settings: Object.keys(content.settings).sort() };
}

/**
 * The package wizard's "Restore the Zigbee network": run by the supervisor before any Zigbee2MQTT starts. The
 * passphrase file is deleted whatever happens; the outcome is kept for the Gateway page. Returns it, or '' when the
 * wizard asked for nothing.
 */
export function restoreFromWizard(paths: NetworkBackupPaths, now = new Date()): string {
  const request = path.join(paths.secretsDir, WIZARD_RESTORE_FILE);
  if (!fs.existsSync(request)) return '';
  let ok = false;
  let message: string;
  try {
    const passphrase = fs.readFileSync(request, 'utf8');
    fs.rmSync(request, { force: true });
    const file = path.join(paths.dataDir, NETWORK_BACKUP_FILE);
    if (!fs.existsSync(file)) throw new BackupError(`There is no ${NETWORK_BACKUP_FILE} in SynBee's data folder`);
    const r = restoreNetworkBackup(paths, fs.readFileSync(file), passphrase, { overwrite: true, now });
    ok = true;
    message = `Restored the Zigbee network of ${r.gateways.map((g) => g.name).join(', ') || 'no gateway'} from the backup of ${r.createdAt}`;
  } catch (err) {
    message = `The Zigbee network was not restored: ${(err as Error).message}`;
  } finally {
    fs.rmSync(request, { force: true });
  }
  atomicWrite(path.join(paths.secretsDir, WIZARD_RESULT_FILE), `${JSON.stringify({ at: now.toISOString(), ok, message })}\n`, 0o600);
  return message;
}

interface State {
  writtenAt: string | null;
  lastError: string | null;
  failingSince: string | null;
  alertedAt: string | null;
}

/** The hub's side: the daily write, its status and the alert when it keeps failing. */
export class NetworkBackup {
  private timer: NodeJS.Timeout | null = null;

  constructor(
    readonly paths: NetworkBackupPaths,
    private readonly settings: Settings,
    private readonly options: {
      /** A warning notification for the owner. */
      alert?: (title: string, body: string) => void;
      /** Restarts every Zigbee2MQTT and the hub after a restore; false when nothing supervises the hub. */
      restart?: () => boolean;
      now?: () => Date;
    } = {},
  ) {}

  private now(): Date {
    return this.options.now?.() ?? new Date();
  }

  private state(): State {
    return { writtenAt: null, lastError: null, failingSince: null, alertedAt: null, ...this.settings.get<Partial<State>>(STATE_KEY, {}) };
  }

  status(): NetworkBackupStatus {
    const key = readKey(this.paths.secretsDir);
    const s = this.state();
    let wizardRestore: NetworkBackupStatus['wizardRestore'] = null;
    try {
      wizardRestore = JSON.parse(fs.readFileSync(path.join(this.paths.secretsDir, WIZARD_RESULT_FILE), 'utf8')) as NetworkBackupStatus['wizardRestore'];
    } catch {
      // No restore from the wizard.
    }
    const warnings: string[] = [];
    if (!key) warnings.push("Your Synology backup doesn't include SynBee's Zigbee network yet: set a backup passphrase on the Gateway page, under \"Include SynBee in your Synology backup\".");
    else if (s.lastError) warnings.push(`The Zigbee network backup could not be written: ${s.lastError}`);
    return {
      passphraseSet: key !== null,
      passphraseSetAt: key?.setAt ?? null,
      file: NETWORK_BACKUP_FILE,
      writtenAt: s.writtenAt,
      lastError: s.lastError,
      failingSince: s.failingSince,
      wizardRestore,
      warnings,
    };
  }

  setPassphrase(passphrase: unknown): NetworkBackupStatus {
    setPassphrase(this.paths.secretsDir, passphrase, this.now());
    this.write();
    return this.status();
  }

  /** Writes the file now. Returns false (and records why) when it failed; true when written or nothing to do. */
  write(): boolean {
    if (!readKey(this.paths.secretsDir)) return true;
    const at = this.now();
    const s = this.state();
    try {
      writeNetworkBackup(this.paths, at);
      this.settings.set(STATE_KEY, { writtenAt: at.toISOString(), lastError: null, failingSince: null, alertedAt: null });
      return true;
    } catch (err) {
      const failingSince = s.failingSince ?? at.toISOString();
      let alertedAt = s.alertedAt;
      const message = (err as Error).message;
      if (at.getTime() - Date.parse(failingSince) > ALERT_AFTER_DAYS * DAY && (!alertedAt || at.getTime() - Date.parse(alertedAt) >= DAY)) {
        alertedAt = at.toISOString();
        this.options.alert?.('Zigbee network backup failing', `SynBee could not write ${NETWORK_BACKUP_FILE} into its shared folder since ${failingSince}: ${message}`);
      }
      this.settings.set(STATE_KEY, { ...s, lastError: message, failingSince, alertedAt });
      console.warn(`hub: could not write ${NETWORK_BACKUP_FILE}: ${message}`);
      return false;
    }
  }

  /** The first write a few minutes after start, when Zigbee2MQTT has written its own backup; then daily, or hourly while failing. */
  start(firstDelayMs = 5 * 60_000): void {
    const run = (delay: number) => {
      this.timer = setTimeout(() => run(this.write() ? DAY : 3_600_000), delay);
      this.timer.unref();
    };
    run(firstDelayMs);
  }

  stop(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
  }

  /** What a file holds, and which gateways a restore would replace. */
  preview(archive: Buffer, passphrase: unknown): RestorePreview {
    return preview(this.paths, openNetworkBackup(archive, passphrase));
  }

  /** The file in the share, for a restore from the Gateway page. */
  shareFile(): Buffer {
    const file = path.join(this.paths.dataDir, NETWORK_BACKUP_FILE);
    if (!fs.existsSync(file)) throw new BackupError(`There is no ${NETWORK_BACKUP_FILE} in SynBee's data folder`, 404);
    return fs.readFileSync(file);
  }

  restore(archive: Buffer, passphrase: unknown, overwrite: boolean): ReturnType<typeof restoreNetworkBackup> & { restarting: boolean } {
    const r = restoreNetworkBackup(this.paths, archive, passphrase, { overwrite, now: this.now() });
    return { ...r, restarting: this.options.restart?.() ?? false };
  }
}
