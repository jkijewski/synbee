import { useCallback, useEffect, useState } from 'react';
import { api, ApiError } from './api';

// The Zigbee network in the NAS's backups (0029): the passphrase for the daily encrypted file in the shared folder, its
// state, and restoring it.

export interface NasBackupStatus {
  passphraseSet: boolean;
  passphraseSetAt: string | null;
  file: string;
  writtenAt: string | null;
  lastError: string | null;
  failingSince: string | null;
  wizardRestore: { at: string; ok: boolean; message: string } | null;
  warnings: string[];
}

const toBase64 = async (file: File) => {
  const bytes = new Uint8Array(await file.arrayBuffer());
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
};

/** The Status page's line: a warning while the NAS's backups leave the Zigbee network out. */
export function NasBackupWarning({ status }: { status: { passphraseSet: boolean; writtenAt: string | null; warnings: string[] } | null | undefined }) {
  if (!status || status.warnings.length === 0) return null;
  return (
    <div className="card card-body mb-3 border-warning">
      {status.warnings.map((w, i) => (
        <p key={i} className="text-warning-emphasis mb-1">
          {w}
        </p>
      ))}
      <p className="small mb-0">
        <a href="#gateway">Gateway page → Include SynBee in your Synology backup</a>
      </p>
    </div>
  );
}

export function NasBackupPanel({ onRestored }: { onRestored?: () => void }) {
  const [status, setStatus] = useState<NasBackupStatus | null>(null);
  const [message, setMessage] = useState<{ text: string; error: boolean } | null>(null);
  const [busy, setBusy] = useState(false);
  const [password, setPassword] = useState('');
  const [passphrase, setPassphrase] = useState('');
  const [again, setAgain] = useState('');
  const [understood, setUnderstood] = useState(false);
  const [restorePassphrase, setRestorePassphrase] = useState('');
  const [restorePassword, setRestorePassword] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const [needsConfirm, setNeedsConfirm] = useState<string | null>(null);
  const [confirmed, setConfirmed] = useState(false);
  const load = useCallback(() => {
    api<NasBackupStatus>('GET', '/api/network-backup').then(setStatus, () => setStatus(null));
  }, []);
  useEffect(load, [load]);

  const save = async () => {
    setMessage(null);
    if (passphrase !== again) return setMessage({ text: 'The two passphrases differ.', error: true });
    setBusy(true);
    try {
      const s = await api<NasBackupStatus>('PUT', '/api/network-backup/passphrase', { password, passphrase, understood });
      setStatus(s);
      setPassword('');
      setPassphrase('');
      setAgain('');
      setUnderstood(false);
      setMessage(
        s.lastError
          ? { text: `Passphrase set, but the file could not be written: ${s.lastError}`, error: true }
          : { text: `Passphrase set; ${s.file} written. Keep the passphrase outside the NAS.`, error: false },
      );
    } catch (err) {
      setMessage({ text: (err as ApiError).message, error: true });
    } finally {
      setBusy(false);
    }
  };

  const writeNow = async () => {
    setMessage(null);
    try {
      const s = await api<NasBackupStatus>('POST', '/api/network-backup/write');
      setStatus(s);
      setMessage(s.lastError ? { text: s.lastError, error: true } : { text: `${s.file} written.`, error: false });
    } catch (err) {
      setMessage({ text: (err as ApiError).message, error: true });
    }
  };

  const restore = async () => {
    setMessage(null);
    setBusy(true);
    try {
      const r = await api<{ gateways: Array<{ name: string }>; createdAt: string; restarting: boolean }>('POST', '/api/network-backup/restore', {
        ...(file ? { archive: await toBase64(file) } : {}),
        passphrase: restorePassphrase,
        password: restorePassword,
        confirmOverwrite: needsConfirm !== null && confirmed,
      });
      setRestorePassphrase('');
      setRestorePassword('');
      setNeedsConfirm(null);
      setConfirmed(false);
      setMessage({
        text: `Restored ${r.gateways.map((g) => g.name).join(', ') || 'the settings'} from the backup of ${new Date(r.createdAt).toLocaleString()}. ${
          r.restarting ? 'SynBee and Zigbee2MQTT are restarting; reload this page in a minute.' : 'Restart the package to use it.'
        }`,
        error: false,
      });
      setTimeout(() => {
        load();
        onRestored?.();
      }, 20000);
    } catch (err) {
      const e = err as ApiError;
      if (e.status === 409 && !confirmed) setNeedsConfirm(e.message);
      else setMessage({ text: e.message, error: true });
    } finally {
      setBusy(false);
    }
  };

  if (!status) return null;
  return (
    <div className="card card-body mb-3">
      <h2>Include SynBee in your Synology backup</h2>
      <p className="small">
        <strong>This is not a backup of your NAS.</strong> It lets the NAS backup you already run, such as Hyper Backup of SynBee's shared folder, also back up SynBee.
        Every day SynBee saves an encrypted copy of its Zigbee network and gateway settings as <code>synbee/{status.file}</code> in its shared folder, next to{' '}
        <code>hub-backup.db</code> (devices, rooms and automations). Together these two files are everything needed to bring SynBee back, without pairing devices again.
      </p>
      <p className="small">
        <strong>Without the passphrase the file is useless, and SynBee can't tell you what it was.</strong> Keep it outside the NAS, for example in a password manager.
        SynBee keeps only a key made from it, never the passphrase itself.
      </p>
      {status.wizardRestore && <p className={status.wizardRestore.ok ? 'text-success' : 'text-danger'}>{status.wizardRestore.message} ({new Date(status.wizardRestore.at).toLocaleString()})</p>}
      {status.passphraseSet ? (
        <p>
          {status.writtenAt ? <>Last written {new Date(status.writtenAt).toLocaleString()}.</> : 'Not written yet.'}{' '}
          <button className="btn btn-link btn-sm" onClick={() => void writeNow()}>
            Write now
          </button>
        </p>
      ) : null}
      {status.warnings.map((w, i) => (
        <p key={i} className="text-warning-emphasis">
          {w}
          {status.failingSince ? ` (failing since ${new Date(status.failingSince).toLocaleString()})` : ''}
        </p>
      ))}
      <div className="step">
        <h3>{status.passphraseSet ? 'Change the passphrase' : 'Set the backup passphrase'}</h3>
        {status.passphraseSet && <p className="small">Files written from now on use the new passphrase; older copies still need the old one.</p>}
        <label>
          Admin password
          <input className="form-control form-control-sm" type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} />
        </label>
        <label>
          Backup passphrase (at least 12 characters)
          <input className="form-control form-control-sm" type="password" autoComplete="new-password" value={passphrase} onChange={(e) => setPassphrase(e.target.value)} />
        </label>
        <label>
          Passphrase again
          <input className="form-control form-control-sm" type="password" autoComplete="new-password" value={again} onChange={(e) => setAgain(e.target.value)} />
        </label>
        <label className="line">
          <input className="form-check-input" type="checkbox" checked={understood} onChange={(e) => setUnderstood(e.target.checked)} />I keep this passphrase outside the NAS
        </label>
        <button className="btn btn-primary btn-sm" disabled={busy || !understood || passphrase.length < 12 || !password} onClick={() => void save()}>
          Save passphrase
        </button>
      </div>
      <details className="mt-3">
        <summary>Restore the Zigbee network from your Synology backup</summary>
        <div className="step mt-2">
          <p className="small">
            Brings back every gateway's network and the gateway settings from <code>{status.file}</code>. Devices, rooms and automations come from{' '}
            <code>hub-backup.db</code>, through the package's install or upgrade wizard, which can restore both at once. What the restore replaces is kept in the
            package's private folder.
          </p>
          <label>
            File (leave empty to use the one in the data folder)
            <input className="form-control form-control-sm" type="file" accept=".synbee" onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
          </label>
          <label>
            Admin password
            <input className="form-control form-control-sm" type="password" autoComplete="current-password" value={restorePassword} onChange={(e) => setRestorePassword(e.target.value)} />
          </label>
          <label>
            Backup passphrase
            <input className="form-control form-control-sm" type="password" autoComplete="off" value={restorePassphrase} onChange={(e) => setRestorePassphrase(e.target.value)} />
          </label>
          {needsConfirm && (
            <label className="line text-danger">
              <input className="form-check-input" type="checkbox" checked={confirmed} onChange={(e) => setConfirmed(e.target.checked)} />
              {needsConfirm}. Replace it with the backup's network?
            </label>
          )}
          <button className="btn btn-outline-danger btn-sm" disabled={busy || !restorePassphrase || !restorePassword || (needsConfirm !== null && !confirmed)} onClick={() => void restore()}>
            Restore
          </button>
        </div>
      </details>
      {message && <p className={message.error ? 'text-danger' : 'text-success'}>{message.text}</p>}
    </div>
  );
}
