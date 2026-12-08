import { HistorySettings } from './history/HistorySettings';
import { LocationSettings } from './LocationSettings';
import { HomeNetworkSettings } from './HomeNetworkSettings';
import { useCallback, useEffect, useState } from 'react';
import { api, ApiError, onGateway } from './api';
import { useApi } from './useApi';
import { NasBackupWarning } from './NasBackup';

// Hub status, the coordinator backup (0007) and the guided coordinator replacement.

interface Database {
  version: number;
  latest: number;
  upgrades: Array<{ at: string; fromVersion: number; toVersion: number; snapshot: string | null }>;
  snapshots: Array<{ name: string; fromVersion: number; at: string; bytes: number }>;
  zigbee2mqttSnapshots: string[];
  /** The package wizard's last restore from the copy in the shared folder. */
  restore?: { at: string; ok: boolean; source: string; sourceWrittenAt: string | null; message: string } | null;
}
interface Status {
  version: string;
  database?: Database;
  networkBackup?: { passphraseSet: boolean; writtenAt: string | null; warnings: string[] } | null;
  zigbee2mqtt: {
    bundled: string | null;
    connected: boolean;
    info: { version: string | null; coordinator: { ieee: string | null; type: string | null; firmware: string | null }; network: { channel: number | null } } | null;
  };
}
interface BackupStatus {
  present: boolean;
  writtenAt: string | null;
  ageDays: number | null;
  stale: boolean;
  coordinatorIeee: string | null;
  lastDownloadAt: string | null;
  warnings: string[];
}
interface CoordinatorState {
  address: string;
  connected: boolean;
  backupIeee: string | null;
  sameIeee: boolean | null;
  info: Status['zigbee2mqtt']['info'];
  /** A swap of a working gateway under way (0007). */
  swap?: SwapState | null;
}

interface SwapState {
  state: 'paused' | 'verifying';
  ieee: string;
  ieeeForms: { plain: string; colons: string };
  oldAddress: string;
  newAddress?: string;
  startedAt: string;
  backupFresh: boolean;
  problem?: { seenIeee: string; at: string };
}

const toBase64 = async (file: File) => {
  const bytes = new Uint8Array(await file.arrayBuffer());
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
};

export function StatusPage() {
  const [status, setStatus] = useState<Status | null>(null);
  const [coordinator, setCoordinator] = useState<CoordinatorState | null>(null);
  const [error, setError] = useState('');
  const load = useCallback(() => {
    api<Status>('GET', '/api/status').then(setStatus, (e: ApiError) => setError(e.message));
    api<CoordinatorState>('GET', '/api/coordinator').then(setCoordinator, () => setCoordinator(null));
  }, []);
  useEffect(load, [load]);

  const info = status?.zigbee2mqtt.info;
  return (
    <>
      <div className="card card-body mb-3">
        <h2>Status</h2>
        {error && <p className="text-danger">{error}</p>}
        {status && (
          <table className="table table-sm align-middle">
            <tbody>
              <tr>
                <th>SynBee</th>
                <td>{status.version}</td>
              </tr>
              <tr>
                <th>Zigbee2MQTT</th>
                <td>
                  {status.zigbee2mqtt.bundled ? `${status.zigbee2mqtt.bundled} bundled` : 'not bundled'}
                  {info?.version ? `, ${info.version} running` : ', not running'}
                </td>
              </tr>
              <tr>
                <th>Coordinator</th>
                <td>
                  {coordinator?.address ? <code>tcp://{coordinator.address}</code> : <span className="muted">no address set</span>}
                  {info?.coordinator.type && ` · ${info.coordinator.type}${info.coordinator.firmware ? ` ${info.coordinator.firmware}` : ''}`}
                  {info?.coordinator.ieee && <span className="muted"> · {info.coordinator.ieee}</span>}
                </td>
              </tr>
              <tr>
                <th>Zigbee channel</th>
                <td>{info?.network.channel ?? <span className="muted">unknown</span>}</td>
              </tr>
            </tbody>
          </table>
        )}
      </div>
      <NasBackupWarning status={status?.networkBackup} />
      <p className="card card-body mb-3 muted">
        The coordinator, its backup, the network map and replacing it are on the <a href="#gateway">Gateway</a> page.
      </p>
      {status?.database && <UpgradesPanel db={status.database} />}
      <UnitsSettings />
      <LocationSettings />
      <HomeNetworkSettings />
      <HistorySettings />
      <LogsPanel />
      <p className="small muted mt-3">
        SynBee is free software under the MIT licence, provided "as is", without any warranty. Its authors accept no responsibility or liability for it under any
        circumstances; you use it at your own risk. Don't rely on it where a failure could endanger people, animals or property.
      </p>
      <p className="small muted">
        Made by Jacek Kijewski.{' '}
        <a href="https://github.com/jkijewski/synbee" target="_blank" rel="noreferrer">
          Source code and help
        </a>
        {' · '}
        <a href="https://github.com/jkijewski/synbee/issues" target="_blank" rel="noreferrer">
          Report a problem
        </a>
        {' · '}
        <a href="https://buycoffee.to/jacek-kijewski" target="_blank" rel="noreferrer">
          Buy me a coffee
        </a>
      </p>
    </>
  );
}

function LogsPanel() {
  const [name, setName] = useState('zigbee2mqtt');
  const [lines, setLines] = useState<string[] | null>(null);
  const [error, setError] = useState('');
  const load = useCallback(() => {
    setError('');
    api<{ lines: string[] }>('GET', `/api/logs/${name}`).then((r) => setLines(r.lines), (e: ApiError) => setError(e.message));
  }, [name]);
  useEffect(load, [load]);
  return (
    <div className="card card-body mb-3">
      <div className="line">
        <h2 style={{ marginRight: 'auto' }}>Logs</h2>
        <select className="form-select form-select-sm" aria-label="Log" value={name} onChange={(e) => setName(e.target.value)}>
          <option value="zigbee2mqtt">Zigbee2MQTT</option>
          <option value="hub">Hub</option>
          <option value="supervisor">Supervisor</option>
        </select>
        <button className="btn btn-outline-secondary btn-sm" onClick={load}>Refresh</button>
      </div>
      {error && <p className="text-danger">{error}</p>}
      {lines && lines.length === 0 && <p className="muted">Empty.</p>}
      {lines && lines.length > 0 && <pre className="log">{lines.join('\n')}</pre>}
    </div>
  );
}

/** Upgrades and the copies taken before them, with how to go back (stop SynBee, put a copy in place, start an older version). */
function UpgradesPanel({ db }: { db: Database }) {
  const mb = (b: number) => `${(b / 1048576).toFixed(1)} MB`;
  return (
    <div className="card card-body mb-3">
      <h3 className="h5">Upgrades and safety copies</h3>
      <p className="small mb-2">
        Database version <strong>{db.version}</strong>
        {db.version === db.latest ? ' (current)' : ` of ${db.latest}`}. Each upgrade moves your data forward step by step, all or nothing; before it, SynBee copies the
        database, and the package copies each gateway's Zigbee2MQTT data. The last 3 of each are kept.
      </p>
      {db.restore && (
        <p className={`small mb-2${db.restore.ok ? '' : ' text-danger'}`}>
          {db.restore.ok
            ? `Database restored on ${new Date(db.restore.at).toLocaleString()} from ${db.restore.source}${db.restore.sourceWrittenAt ? `, written ${new Date(db.restore.sourceWrittenAt).toLocaleString()}` : ''}.`
            : `Restoring the database from ${db.restore.source} on ${new Date(db.restore.at).toLocaleString()} failed; ${db.restore.message}.`}
        </p>
      )}
      {db.upgrades.length > 0 && (
        <ul className="small mb-2">
          {db.upgrades.map((u) => (
            <li key={u.at}>
              {new Date(u.at).toLocaleString()}: version {u.fromVersion} → {u.toVersion}
              {u.snapshot ? `, copy ${u.snapshot}` : ''}
            </li>
          ))}
        </ul>
      )}
      <div className="row small">
        <div className="col-md-6">
          <strong>Database copies</strong> (in the package's private folder)
          {db.snapshots.length === 0 ? (
            <p className="text-body-secondary mb-0">None yet: one is made at the next upgrade that changes the database.</p>
          ) : (
            <ul className="mb-0">
              {db.snapshots.map((s) => (
                <li key={s.name}>
                  <code>{s.name}</code> · {mb(s.bytes)} ·{' '}
                  <a href={`/api/database-copies/${encodeURIComponent(s.name)}`} download>
                    download
                  </a>
                </li>
              ))}
            </ul>
          )}
        </div>
        <div className="col-md-6">
          <strong>Zigbee2MQTT copies</strong> (in the package's private folder)
          {db.zigbee2mqttSnapshots.length === 0 ? (
            <p className="text-body-secondary mb-0">None yet: one is made before the next package upgrade.</p>
          ) : (
            <ul className="mb-0">
              {db.zigbee2mqttSnapshots.map((s) => (
                <li key={s}>
                  <code>{s}</code>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
      <details className="small mt-2">
        <summary>Going back to an older version</summary>
        <p className="mt-2 mb-0">
          An older SynBee refuses a newer database, on purpose. To go back: download the copy made before the upgrade (e.g. <code>hub.db.before-v17-…</code>; downloads
          leave out the admin password and the phones' keys), put it in the SynBee shared folder as <code>hub-backup.db</code>, and install the older package with
          "Restore the database from hub-backup.db" ticked in its wizard (SynBee before 1.2.1 has no such option: uninstall keeping data and name the copy{' '}
          <code>hub.db</code> instead). Then pair the phones again. Zigbee2MQTT's copies are needed only if its
          own data was damaged; ask for help before restoring one, as it holds the network key.
        </p>
      </details>
    </div>
  );
}

export function BackupPanel({ status, onChange, network = 1 }: { status: BackupStatus | null; onChange: () => void; network?: number }) {
  const [password, setPassword] = useState('');
  const [passphrase, setPassphrase] = useState('');
  const [again, setAgain] = useState('');
  const [understood, setUnderstood] = useState(false);
  const [message, setMessage] = useState<{ text: string; error: boolean } | null>(null);
  const [busy, setBusy] = useState(false);

  const download = async () => {
    setMessage(null);
    if (passphrase !== again) return setMessage({ text: 'The two passphrases differ.', error: true });
    setBusy(true);
    try {
      const res = await fetch(onGateway('/api/backup/download', network), {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ password, passphrase, understood }),
      });
      if (!res.ok) throw new Error(((await res.json().catch(() => ({}))) as { error?: string }).error ?? `Download failed (${res.status})`);
      const name = /filename="([^"]+)"/.exec(res.headers.get('Content-Disposition') ?? '')?.[1] ?? 'synbee-coordinator-backup.synbee-backup';
      const url = URL.createObjectURL(await res.blob());
      const a = document.createElement('a');
      a.href = url;
      a.download = name;
      a.click();
      URL.revokeObjectURL(url);
      setPassword('');
      setPassphrase('');
      setAgain('');
      setMessage({ text: `Downloaded ${name}. Keep it off the NAS, with the passphrase stored separately.`, error: false });
      onChange();
    } catch (err) {
      setMessage({ text: (err as Error).message, error: true });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="card card-body mb-3">
      <h2>Download coordinator backup to your computer{network !== 1 ? ` (gateway ${network})` : ''}</h2>
      <p className="small">
        An encrypted file with this gateway's Zigbee network, to keep outside the NAS. Use it to bring the network back after replacing the gateway or the NAS.
      </p>
      <details className="mb-2">
        <summary>What is this backup, and why download it?</summary>
        <div className="small mt-2">
          <p>
            Your Zigbee devices trust this gateway's network: its <strong>network key</strong>, its identity (PAN ID and address) and its list of devices. These live in the
            gateway's Zigbee2MQTT data on the NAS, and Zigbee2MQTT writes a backup of them by itself. Each gateway has its own network, so each has its own backup.
          </p>
          <p>The backup is what lets you recover without pairing every device again:</p>
          <ul>
            <li>
              <strong>The coordinator breaks or is replaced:</strong> use "Replace the gateway" below with a coordinator of the same chip family; the network is moved onto
              it from this backup.
            </li>
            <li>
              <strong>The NAS is lost or reinstalled:</strong> install SynBee again and restore the downloaded file with its passphrase.
            </li>
          </ul>
          <p>
            The copy on the NAS is useless if the NAS itself is gone, so <strong>download a copy</strong> after setting up and after big changes (new devices, a new
            gateway), and keep it off the NAS: on your computer, a USB stick or a password manager. The file is encrypted with a passphrase you choose; SynBee never
            keeps the passphrase. Without the file, a lost network means pairing every device again.
          </p>
        </div>
      </details>
      {!status ? (
        <p className="muted">Not available.</p>
      ) : (
        <>
          <p>
            {status.present ? (
              <>
                Last written {new Date(status.writtenAt!).toLocaleString()} ({status.ageDays} days ago).
                {status.lastDownloadAt ? ` Last downloaded ${new Date(status.lastDownloadAt).toLocaleString()}.` : ' Never downloaded.'}
              </>
            ) : (
              'No backup yet.'
            )}
          </p>
          {status.warnings.map((w, i) => (
            <p key={i} className={status.stale ? 'text-danger' : 'text-warning-emphasis'}>
              {w}
            </p>
          ))}
          {status.present && (
            <div className="step">
              <h3>Download a copy</h3>
              <p className="small">
                The file contains your Zigbee network key. Anyone with the file and its passphrase can read and control your Zigbee network. It is
                encrypted with the passphrase you choose here, which SynBee doesn't keep: if you forget it, the copy is useless.
              </p>
              <label>
                Admin password
                <input className="form-control form-control-sm" type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} />
              </label>
              <label>
                Passphrase for the file (at least 12 characters)
                <input className="form-control form-control-sm" type="password" autoComplete="new-password" value={passphrase} onChange={(e) => setPassphrase(e.target.value)} />
              </label>
              <label>
                Passphrase again
                <input className="form-control form-control-sm" type="password" autoComplete="new-password" value={again} onChange={(e) => setAgain(e.target.value)} />
              </label>
              <label className="line">
                <input className="form-check-input" type="checkbox" checked={understood} onChange={(e) => setUnderstood(e.target.checked)} />I understand the file holds the key to my Zigbee network
              </label>
              <button className="btn btn-primary btn-sm" disabled={busy || !understood || passphrase.length < 12 || !password} onClick={() => void download()}>
                Download encrypted backup
              </button>
            </div>
          )}
          {message && <p className={message.error ? 'text-danger' : 'text-success'}>{message.text}</p>}
        </>
      )}
    </div>
  );
}

type MessagePlace = 'top' | 'find' | 'pause' | 'replace' | 'restore';

export function ReplacePanel({ state, onChange, network = 1 }: { state: CoordinatorState | null; onChange: () => void; network?: number }) {
  const [address, setAddress] = useState('');
  const [oldDisconnected, setOldDisconnected] = useState(false);
  const [sameChipFamily, setSameChipFamily] = useState(false);
  const [ieeeCopied, setIeeeCopied] = useState(false);
  const [adminPassword, setAdminPassword] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const [passphrase, setPassphrase] = useState('');
  const [password, setPassword] = useState('');
  // Shown next to the button it answers, or at the top when that button's part of the section goes away.
  const [message, setMessage] = useState<{ text: string; error: boolean; at: MessagePlace } | null>(null);
  const [found, setFound] = useState<Array<{ name: string; address: string }> | null>(null);
  const [searching, setSearching] = useState(false);
  const [busy, setBusy] = useState(false);
  const swap = state?.swap ?? null;
  // While a swap is under way, follow it: the backup written as Zigbee2MQTT stops, then the new gateway's check.
  useEffect(() => {
    if (!swap) return;
    const t = setInterval(onChange, 5000);
    return () => clearInterval(t);
  }, [swap, onChange]);
  if (!state) return null;

  const find = async () => {
    setSearching(true);
    setFound(null);
    setMessage(null);
    try {
      setFound((await api<{ found: Array<{ name: string; address: string }> }>('GET', '/api/gateway/discover')).found);
    } catch (err) {
      setMessage({ text: (err as ApiError).message, error: true, at: 'find' });
    } finally {
      setSearching(false);
    }
  };

  const run = async (at: MessagePlace, doneAt: MessagePlace, fn: () => Promise<string>) => {
    setMessage(null);
    setBusy(true);
    try {
      setMessage({ text: await fn(), error: false, at: doneAt });
      onChange();
      setTimeout(onChange, 3000);
    } catch (err) {
      setMessage({ text: (err as ApiError).message, error: true, at });
    } finally {
      setBusy(false);
    }
  };
  const pause = () =>
    run('pause', 'top', async () => {
      await api('POST', onGateway('/api/coordinator/swap/pause', network), { password: adminPassword });
      setAdminPassword('');
      return 'Zigbee is pausing. Zigbee2MQTT writes a fresh backup as it stops; wait for the tick below.';
    });
  const cancel = () => {
    if (!window.confirm('Cancel the swap? Plug the old gateway back in first: Zigbee2MQTT starts on it again.')) return;
    void run('replace', 'top', async () => {
      const r = await api<{ address: string }>('POST', onGateway('/api/coordinator/swap/cancel', network));
      return `Swap cancelled. Zigbee2MQTT starts again on tcp://${r.address}.`;
    });
  };
  const replace = () =>
    run('replace', swap ? 'top' : 'replace', async () => {
      const r = await api<{ address: string; restarted: boolean; swap: boolean }>('POST', onGateway('/api/coordinator/replace', network), {
        address,
        oldDisconnected,
        sameChipFamily,
        ieeeCopied,
        password: adminPassword,
      });
      setAdminPassword('');
      setTimeout(onChange, 15000);
      if (!r.restarted) return `Saved tcp://${r.address}; restart the package to use it.`;
      return r.swap
        ? `Zigbee2MQTT is starting on tcp://${r.address}. SynBee checks that it carries the network's address, and pauses again if it doesn't.`
        : `Zigbee2MQTT is restarting with tcp://${r.address}. Check the result at the top of this section in a minute.`;
    });

  const restore = async () => {
    if (!file) return;
    setMessage(null);
    try {
      const r = await api<{ coordinatorIeee: string | null; restarting: boolean }>('POST', onGateway('/api/backup/restore', network), { archive: await toBase64(file), passphrase, password });
      setPassphrase('');
      setPassword('');
      setMessage({ text: `Backup accepted (network of coordinator ${r.coordinatorIeee ?? 'unknown'}). ${r.restarting ? 'Zigbee2MQTT is restarting with it.' : 'Restart the package to use it.'}`, error: false, at: 'restore' });
      setTimeout(onChange, 15000);
    } catch (err) {
      setMessage({ text: (err as ApiError).message, error: true, at: 'restore' });
    }
  };

  const note = (at: MessagePlace) =>
    message?.at === at && (
      <p className={`mt-2 mb-0 ${message.error ? 'text-danger' : 'text-success'}`} role={message.error ? 'alert' : 'status'}>
        {message.text}
      </p>
    );
  const addressPicker = (
    <>
      <div className="row g-2 align-items-end mb-2">
        <div className="col-sm-6 col-lg-4">
          <label className="form-label small mb-1" htmlFor={`replace-address-${network}`}>
            New gateway address (host:port of its Zigbee radio)
          </label>
          <input
            id={`replace-address-${network}`}
            className="form-control form-control-sm"
            value={address}
            placeholder={state.address || '192.168.1.50:6638'}
            onChange={(e) => setAddress(e.target.value.trim())}
          />
        </div>
        <div className="col-auto">
          <button className="btn btn-outline-secondary btn-sm" disabled={searching} onClick={() => void find()}>
            {searching ? 'Looking…' : 'Find on network'}
          </button>
        </div>
      </div>
      {note('find')}
      {found && found.length === 0 && <p className="muted small mb-2">No gateway announced itself. Enter its address by hand; it's shown in the gateway's own web page and on the router.</p>}
      {found && found.length > 0 && (
        <div className="d-flex flex-wrap align-items-center gap-2 small mb-2">
          Found:
          {found.map((f) => (
            <button className="btn btn-outline-secondary btn-sm" key={f.address} onClick={() => setAddress(f.address)}>
              {f.name} ({f.address})
            </button>
          ))}
        </div>
      )}
    </>
  );
  const passwordField = (id: string) => (
    <div className="col-sm-6 col-lg-4 mt-2">
      <label className="form-label small mb-1" htmlFor={`${id}-${network}`}>
        Admin password
      </label>
      <input id={`${id}-${network}`} className="form-control form-control-sm" type="password" autoComplete="current-password" value={adminPassword} onChange={(e) => setAdminPassword(e.target.value)} />
    </div>
  );
  const tick = (id: string, checked: boolean, set: (v: boolean) => void, label: React.ReactNode) => (
    <div className="form-check mb-1">
      <input className="form-check-input" type="checkbox" id={`${id}-${network}`} checked={checked} onChange={(e) => set(e.target.checked)} />
      <label className="form-check-label" htmlFor={`${id}-${network}`}>
        {label}
      </label>
    </div>
  );

  return (
    <div className="card card-body mb-3">
      <h2>Replace the gateway</h2>
      <p className="muted small">
        Move the network to a new gateway, for a newer model or because the old one failed. Devices keep working without pairing again, because the new
        gateway takes over the network from the backup. A Zigbee network has exactly one coordinator; a second gateway for the same network isn't possible.
      </p>
      {!swap && state.backupIeee && state.info?.coordinator.ieee && (
        <p className={state.sameIeee ? 'text-success' : 'text-danger'}>
          {state.sameIeee
            ? // The backup's own copy can be in reversed byte order (sameIeee); this is the one to write onto a new gateway.
              `The coordinator in use carries the network's address ${state.info.coordinator.ieee}.`
            : `The coordinator in use (${state.info.coordinator.ieee}) differs from the backup's (${state.backupIeee}): devices may need their reporting set up again under Devices.`}
        </p>
      )}

      {message?.at === 'top' && <div className="mb-3">{note('top')}</div>}

      {swap?.state === 'verifying' && (
        <div className="alert alert-info small">
          Starting on the new gateway (tcp://{swap.newAddress}). SynBee checks that it carries the network's address <code>{swap.ieee}</code> and pauses Zigbee
          again if it doesn't. This takes up to a minute.
        </div>
      )}

      {swap?.state === 'paused' && (
        <>
          <div className="alert alert-warning small">
            Zigbee is paused for the swap: devices can't be switched or heard, and automations wait, until you finish below or cancel.
          </div>
          {swap.problem && (
            <p className="text-danger">
              The new gateway reported the address {swap.problem.seenIeee}, not the network's {swap.ieee}, so SynBee paused it again. Write the network's address
              onto it (step 3), then use it again (step 4).
            </p>
          )}
          <ol className="small mb-3">
            <li className={swap.backupFresh ? 'text-success' : ''}>
              {swap.backupFresh
                ? `Fresh backup written (${new Date(swap.startedAt).toLocaleString()} or later).`
                : 'Waiting for Zigbee2MQTT to write its backup as it stops…'}
            </li>
            <li>
              Unplug the old gateway (power and cable). Keep it as it is, without a reset: it is your way back until the new one works.
            </li>
            <li>
              Set up the new gateway: its Zigbee radio as coordinator (Silicon Labs, EmberZNet), its address reserved on the router. Then, in its own web page,
              write the network's address onto its Zigbee radio: <code>{swap.ieee}</code> (some pages ask for it as <code>{swap.ieeeForms.colons}</code> or{' '}
              <code>{swap.ieeeForms.plain}</code>). On SMLIGHT gateways: Z2M and ZHA → Adapter IEEE address change → "Flash custom IEEE address" of the Zigbee
              radio, then "Read current IEEE" to check it.
            </li>
            <li>Enter the new gateway's address and confirm.</li>
          </ol>
          {addressPicker}
          {tick('replace-old', oldDisconnected, setOldDisconnected, 'The old gateway is unplugged')}
          {tick('replace-ieee', ieeeCopied, setIeeeCopied, <>The new gateway carries the network's address {swap.ieee}</>)}
          {tick('replace-chip', sameChipFamily, setSameChipFamily, 'It has the same chip family (Silicon Labs, EmberZNet)')}
          {passwordField('replace-password')}
          <div className="d-flex gap-2 mt-2">
            <button className="btn btn-primary btn-sm" disabled={busy || !swap.backupFresh || !address || !oldDisconnected || !ieeeCopied || !sameChipFamily || !adminPassword} onClick={() => void replace()}>
              Use the new gateway
            </button>
            <button className="btn btn-outline-secondary btn-sm" disabled={busy} onClick={cancel}>
              Cancel the swap
            </button>
          </div>
          <div className="mb-4">{note('replace')}</div>
        </>
      )}

      {!swap && (
        <>
          <h3 className="h5 mb-2">The gateway still works</h3>
          <p className="small mb-2">
            SynBee pauses Zigbee while the old gateway is connected, so the backup is up to the minute, and shows the network's address to copy onto the new one.
            Have the new gateway connected to the network and its web page at hand: devices are paused until you finish, usually 10 to 20 minutes.
          </p>
          {passwordField('pause-password')}
          <div className="mt-2 mb-4">
            <button className="btn btn-primary btn-sm" disabled={busy || !adminPassword || !state.connected || !state.info?.coordinator.ieee} onClick={() => void pause()}>
              Pause Zigbee for the swap
            </button>
            {(!state.connected || !state.info?.coordinator.ieee) && <span className="muted small ms-2">Needs the gateway in use to be connected.</span>}
            {note('pause')}
          </div>
          <h3 className="h5 mb-2">The gateway has failed</h3>
          <ol className="small mb-3">
            <li>Make sure you have a backup: the latest one is kept on the NAS; if this NAS lost its data, restore a downloaded one first (below).</li>
            <li>Disconnect the old gateway for good. Two coordinators with the same network break it.</li>
            <li>
              Connect a new one of the same kind (Silicon Labs chip, EmberZNet firmware, such as an SLZB-06MU or SLZB-MR5U), reserve its address on the router,
              and write the network's address{state.backupIeee ? '' : ' (shown on this page while the old gateway worked)'} onto it in its web page.
            </li>
            <li>Enter its address, or find it on the network, then confirm.</li>
          </ol>
          {addressPicker}
          {tick('replace-old', oldDisconnected, setOldDisconnected, 'The old gateway is disconnected for good')}
          {tick('replace-chip', sameChipFamily, setSameChipFamily, 'The new one has the same chip family (Silicon Labs, EmberZNet)')}
          {passwordField('replace-password')}
          <div className="mt-2 mb-4">
            <button className="btn btn-primary btn-sm" disabled={busy || !address || !oldDisconnected || !sameChipFamily || !adminPassword} onClick={() => void replace()}>
              Use the new gateway
            </button>
            {note('replace')}
          </div>
        </>
      )}
      <div className="border-top pt-3">
        <h3 className="h5 mb-2">Restore a downloaded backup</h3>
        <p className="small mb-3">For a fresh install or a new NAS. It replaces Zigbee2MQTT's network data; the current data is kept aside in the private folder.</p>
        <div className="row g-3 mb-3">
          <div className="col-12">
            <label className="form-label small mb-1" htmlFor={`restore-file-${network}`}>
              Backup file
            </label>
            <input id={`restore-file-${network}`} className="form-control form-control-sm" type="file" accept=".synbee-backup" onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
          </div>
          <div className="col-sm-6">
            <label className="form-label small mb-1" htmlFor={`restore-passphrase-${network}`}>
              The file's passphrase
            </label>
            <input id={`restore-passphrase-${network}`} className="form-control form-control-sm" type="password" value={passphrase} onChange={(e) => setPassphrase(e.target.value)} />
          </div>
          <div className="col-sm-6">
            <label className="form-label small mb-1" htmlFor={`restore-password-${network}`}>
              Admin password
            </label>
            <input
              id={`restore-password-${network}`}
              className="form-control form-control-sm"
              type="password"
              autoComplete="current-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
          </div>
        </div>
        <button className="btn btn-outline-secondary btn-sm" disabled={!file || !passphrase || !password} onClick={() => void restore()}>
          Restore
        </button>
        {note('restore')}
      </div>
    </div>
  );
}

/** Celsius or Fahrenheit, for the app, its tiles and notification texts. */
function UnitsSettings() {
  const units = useApi<{ temperature: 'C' | 'F' }>('/api/units');
  const [error, setError] = useState('');
  if (!units.data) return null;
  return (
    <div className="card card-body mb-3">
      <h3>Units</h3>
      <div className="line">
        <label className="line mb-0" htmlFor="unit-temp">
          Temperatures in
        </label>
        <select
          id="unit-temp"
          className="form-select form-select-sm"
          style={{ width: 'auto' }}
          value={units.data.temperature}
          onChange={(e) => void api('PUT', '/api/units', { temperature: e.target.value }).then(units.reload, (er: ApiError) => setError(er.message))}
        >
          <option value="C">Celsius (°C)</option>
          <option value="F">Fahrenheit (°F)</option>
        </select>
      </div>
      <p className="small text-body-secondary mb-0 mt-1">Used in the app, its tiles and notification texts. Devices report Celsius; SynBee converts.</p>
      {error && <p className="text-danger small mb-0">{error}</p>}
    </div>
  );
}
