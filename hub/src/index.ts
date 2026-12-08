import fs from 'node:fs';
import type https from 'node:https';
import os from 'node:os';
import path from 'node:path';
import { loadConfig } from './config.js';
import { openDatabase } from './db.js';
import { buildInternalServer } from './server.js';
import { Auth, takeWizardPassword } from './auth.js';
import { moveDatabase, restoreFromShareCopy, restoreResultFile, SHARE_COPY, writeShareCopy } from './db-files.js';
import { ZigbeeBridge } from './adapters/zigbee2mqtt/bridge.js';
import { DeviceSources } from './device-sources.js';
import { Networks, networkSuffix, networkTopic } from './networks.js';
import type { NetworkRuntime } from './routes/context.js';
import { Actions } from './actions.js';
import { LightGroups } from './groups.js';
import { Rules } from './rules.js';
import { RuleEngine } from './rule-engine.js';
import { CoordinatorBackup } from './backup.js';
import { NetworkBackup } from './network-backup.js';
import { Coordinator } from './coordinator.js';
import { GatewaySwap } from './gateway-swap.js';
import { Gateway } from './gateway.js';
import { APP_ACCESS_KEY, defaultAppAccess, HOME_NETWORKS_KEY, Settings } from './settings.js';
import { Devices } from './devices.js';
import { Energy } from './energy.js';
import { History } from './history.js';
import { Notifications } from './notifications.js';
import { SynologyChat } from './chat-channel.js';
import { AlertPause } from './alert-pause.js';
import { Checks } from './checks.js';
import { SensorGroups } from './sensor-groups.js';
import { DeviceTiles } from './tiles.js';
import { statusTiles } from './status-tiles.js';
import { watchDevices } from './device-watchers.js';
import { GatewayWebCheck } from './gateway-web.js';
import { GatewayLogins } from './gateway-hardening.js';
import { buildAppServer } from './app-server.js';
import { Members } from './members.js';
import { HomeNetwork, homeAddresses } from './network.js';
import { Rooms } from './rooms.js';
import { DeviceViews } from './device-views.js';
import { DependencyIndex, loadIndexInput } from './related.js';
import { ensureTlsIdentity, renewalDue, renewCertificate, type TlsNames } from './tls.js';

// The release version, from hub/package.json next to dist/ (the package ships it too).
const VERSION = (JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as { version: string }).version;

async function main(): Promise<void> {
  const config = loadConfig();
  fs.mkdirSync(config.dataDir, { recursive: true, mode: 0o700 });
  fs.mkdirSync(config.secretsDir, { recursive: true, mode: 0o700 });
  // The database in the private folder (0006); builds before 1.2.1 kept it in the share.
  const dbFile = path.join(config.dbDir, 'hub.db');
  console.log(`hub: ${moveDatabase(path.join(config.dataDir, 'hub.db'), dbFile)}`);
  // The package wizard's "restore from the copy in the data folder" leaves a marker in the private folder.
  const shareCopy = path.join(config.dataDir, SHARE_COPY);
  const restoreRequest = path.join(config.secretsDir, 'restore-database');
  const restored = restoreFromShareCopy(restoreRequest, shareCopy, dbFile);
  if (restored) console.log(`hub: ${restored}`);
  const db = openDatabase(dbFile);
  // The admin password from the package's install or upgrade wizard, which only DSM administrators can run (0005).
  const fromWizard = takeWizardPassword(new Auth(db), path.join(config.secretsDir, 'admin-password'));
  if (fromWizard === 'set') console.log('hub: admin password set from the package wizard');
  if (fromWizard === 'too short') console.warn('hub: the admin password from the package wizard is too short and was not used');
  // The share's copy without secrets, for DSM's backups: at start and once a day.
  const copyToShare = () => {
    try {
      writeShareCopy(db, shareCopy);
    } catch (err) {
      console.warn(`hub: could not write ${SHARE_COPY}: ${(err as Error).message}`);
    }
  };
  if (config.dbDir !== config.dataDir) {
    copyToShare();
    setInterval(copyToShare, 24 * 3600 * 1000).unref();
  }
  const settings = new Settings(db);
  const z2mData = process.env.HUB_Z2M_DATA || null;
  const restartZigbee2mqtt = () => {
    if (process.env.HUB_SUPERVISED !== '1') return false;
    process.kill(process.ppid, 'SIGUSR2');
    return true;
  };
  // The gateways (0023): one Zigbee2MQTT bridge each, all behind the device router the core uses.
  const networks = new Networks(config.secretsDir);
  const sources = new DeviceSources();
  sources.on('device-joined', (d: { ieee: string; name: string }) => console.log(`hub: device joined ${d.ieee} as "${d.name}"`));
  sources.on('warning', (msg: string) => console.warn(`hub: ${msg}`));
  const runtimes = new Map<number, NetworkRuntime & { zigbee: ZigbeeBridge }>();
  // Set once notifications exist; bridges report only after connecting to MQTT, later than that.
  let notify: Notifications['notify'] = () => null;
  const startNetwork = (id: number) => {
    const bridge = new ZigbeeBridge(db, config.mqttUrl, networkTopic(id));
    void bridge.start().then(() => console.log(`hub: connected to MQTT for gateway ${id}`));
    sources.add({ id, source: bridge });
    const z2mDir = z2mData ? `${z2mData}${networkSuffix(id)}` : null;
    const swap = new GatewaySwap(config.secretsDir, z2mDir, id);
    // A gateway swap (0007): the new gateway must carry the network's address; if not, Zigbee2MQTT pauses again.
    bridge.on('info', (info: { coordinator: { ieee: string | null } }) => {
      const expected = swap.get()?.ieee;
      const result = swap.onCoordinator(info.coordinator.ieee);
      const name = networks.get(id)?.name ?? `Gateway ${id}`;
      if (result === 'done') {
        console.log(`hub: gateway swap of gateway ${id} done; the new gateway carries ${expected}`);
        notify({ level: 'info', title: `Gateway "${name}" replaced`, body: `The new gateway carries the network's address ${expected}. Devices find it within minutes; battery devices when they next wake up.`, dedupeKey: `swap-${id}` });
      } else if (result === 'mismatch') {
        console.warn(`hub: gateway swap of gateway ${id}: the new gateway reports ${info.coordinator.ieee}, not ${expected}; Zigbee2MQTT paused again`);
        notify({
          level: 'alarm',
          title: `Gateway "${name}": network address not copied`,
          body: `The new gateway reports ${info.coordinator.ieee}, not the network's ${expected}. SynBee paused Zigbee again. Write ${expected} onto the new gateway in its web page, then continue on the Gateway page.`,
          dedupeKey: `swap-${id}`,
        });
        restartZigbee2mqtt();
      }
    });
    runtimes.set(id, {
      id,
      name: networks.get(id)?.name ?? `Gateway ${id}`,
      zigbee: bridge,
      coordinator: new Coordinator(config.secretsDir, process.env.HUB_COORDINATOR ?? '', restartZigbee2mqtt, id),
      gateway: new Gateway(config.secretsDir, bridge, id),
      backup: new CoordinatorBackup(z2mDir, settings, undefined, id),
      swap,
    });
  };
  for (const n of networks.list()) startNetwork(n.id);
  const zigbee = runtimes.get(1)!.zigbee;
  const coordinator = runtimes.get(1)!.coordinator!;
  const networkList = () => networks.list().flatMap((n) => {
    const r = runtimes.get(n.id);
    return r ? [{ ...r, name: n.name }] : [];
  });
  const networkAdmin = {
    add(input: { name?: unknown }) {
      const n = networks.add(input);
      startNetwork(n.id);
      return n;
    },
    rename: (id: number, input: { name?: unknown }) => networks.rename(id, input),
    remove(id: number) {
      networks.remove(id);
      const r = runtimes.get(id);
      sources.remove(id);
      runtimes.delete(id);
      void r?.zigbee.stop();
      restartZigbee2mqtt();
    },
  };
  const webRoot = process.env.HUB_WEB_ROOT ?? path.join(import.meta.dirname, '..', 'dist-web');
  const groups = new LightGroups(db, sources);
  const actions = new Actions(db, sources, groups);
  const rules = new Rules(db, sources);
  const history = new History(db);
  const energy = new Energy(db);
  const notifications = new Notifications(db);
  notify = (input) => notifications.notify(input);
  const alertPause = new AlertPause(db);
  const chat = new SynologyChat(config.secretsDir, undefined, () => alertPause.current());
  notifications.addChannel(chat);
  // The Zigbee network in the NAS's backups (0029): an encrypted file next to hub-backup.db, once a passphrase is set.
  const networkBackup = new NetworkBackup(
    {
      dataDir: config.dataDir,
      secretsDir: config.secretsDir,
      zigbeeDir: (id) => (z2mData ? `${z2mData}${networkSuffix(id)}` : null),
      wizardCoordinator: process.env.HUB_COORDINATOR ?? '',
      version: VERSION,
    },
    settings,
    {
      alert: (title, body) => void notifications.notify({ level: 'warning', title, body, dedupeKey: 'network-backup-failing' }),
      // After a restore: every Zigbee2MQTT restarts on the restored data, and the hub restarts to read the restored gateways.
      restart: () => {
        if (process.env.HUB_SUPERVISED !== '1') return false;
        setTimeout(() => {
          restartZigbee2mqtt();
          void shutdown('restore');
        }, 1000).unref();
        return true;
      },
    },
  );
  networkBackup.start();
  const gatewayWeb = new GatewayWebCheck(() => coordinator.address());
  const stopWatching = watchDevices(sources, { devices: new Devices(db), history, energy, notifications, gatewayWeb, gatewayName: (id) => networks.get(id)?.name ?? null });
  const sensorGroups = new SensorGroups(db, sources);
  const checks = new Checks(db);
  const deviceTiles = new DeviceTiles(db);
  const engine = new RuleEngine(db, rules, { zigbee: sources, actions, groups, history, notifications, sensorGroups, checks });
  // An action's own IF is checked by the rule engine, with the same conditions as automations (0011).
  actions.setConditionCheck((cond) => engine.checkConditions(cond));
  engine.start();
  const members = new Members(db);
  // The names the web interface is opened by, for the certificate: the NAS's host name and its home addresses.
  const tlsNames = (): TlsNames => ({ dns: ['localhost', os.hostname(), `${os.hostname()}.local`], ip: ['127.0.0.1', ...homeAddresses()] });
  let tls = await ensureTlsIdentity(config.secretsDir, tlsNames());
  const appPort = Number(process.env.HUB_APP_PORT ?? 8443);
  const appSettings = new Settings(db);
  const home = new HomeNetwork(() => appSettings.get<string[]>(HOME_NETWORKS_KEY, []));
  const app = buildInternalServer({
    https: { key: tls.key, cert: tls.cert },
    home,
    // First-run setup from the web page in development and the simulator only; on the NAS the wizard sets the password.
    webSetup: process.env.SIM === '1' || process.env.HUB_WEB_SETUP === '1',
    db,
    version: VERSION,
    zigbee,
    control: sources,
    networks: networkList,
    networkAdmin,
    actions,
    groups,
    rules,
    engine,
    history,
    energy,
    notifications,
    backup: runtimes.get(1)!.backup,
    coordinator,
    gateway: runtimes.get(1)!.gateway,
    z2mVersion: process.env.HUB_Z2M_VERSION ?? '',
    logDir: process.env.HUB_LOG_DIR,
    photoDir: path.join(config.dataDir, 'room-photos'),
    webRoot,
    members,
    gatewayWeb,
    gatewayLogins: new GatewayLogins(config.secretsDir),
    networkBackup,
    chat,
    alertPause,
    sensorGroups,
    checks,
    deviceTiles,
    dbFile,
    databaseRestoreFile: restoreResultFile(restoreRequest),
    snapshotDir: z2mData ? path.join(path.dirname(z2mData), 'snapshots') : undefined,
    appListener: { port: appPort, addresses: () => homeAddresses(), fingerprint: () => tls.fingerprint },
    allowedHosts: (process.env.HUB_ALLOWED_HOSTS ?? '').split(',').map((h) => h.trim()).filter(Boolean),
  });

  const rooms = new Rooms(db);
  const actionRooms = () =>
    new DependencyIndex(loadIndexInput(db, { actions: actions.list(), rules: rules.list(), groups: groups.list(), sensorGroups: sensorGroups.list(), checks: checks.list() })).roomMembership(rooms.list()).actions;
  const views = new DeviceViews(db, sources, groups, rooms);
  const appApi = buildAppServer({
    home,
    members,
    actions,
    rooms,
    actionRooms,
    views,
    access: () => appSettings.get(APP_ACCESS_KEY, defaultAppAccess),
    homeAddresses: () => homeAddresses().map((a) => `${a}:${appPort}`),
    port: appPort,
    version: VERSION,
    https: { key: tls.key, cert: tls.cert },
    alertPause,
    tiles: () =>
      statusTiles({
        db,
        views,
        deviceTiles,
        sensorGroups,
        checks,
        engine,
        iconOf: (ieee) => new Devices(db).icons(ieee).icon ?? sources.knownDevices().find((d) => d.id.toLowerCase() === ieee)?.definition?.icon ?? 'sensors',
      }),
  });

  // A new certificate for the same key when the current one has under a year left (0021), checked once a day.
  setInterval(() => {
    if (!renewalDue(tls)) return;
    void renewCertificate(config.secretsDir, tlsNames()).then(
      (renewed) => {
        tls = renewed;
        for (const server of [app.server, appApi.server]) (server as unknown as https.Server).setSecureContext({ key: tls.key, cert: tls.cert, minVersion: 'TLSv1.2' });
        console.log(`hub: TLS certificate renewed until ${tls.notAfter.toISOString()}, same key`);
      },
      (err: Error) => console.warn(`hub: could not renew the TLS certificate: ${err.message}`),
    );
  }, 24 * 3600 * 1000).unref();

  const shutdown = async (signal: string) => {
    console.log(`hub: ${signal} received, stopping`);
    engine.stop();
    networkBackup.stop();
    stopWatching();
    await app.close();
    await appApi.close();
    await Promise.all([...runtimes.values()].map((r) => r.zigbee.stop()));
    db.close();
    process.exit(0);
  };
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
  process.on('SIGINT', () => void shutdown('SIGINT'));

  await app.listen({ host: '0.0.0.0', port: config.internalPort });
  console.log(`hub: web interface (HTTPS) on ${config.internalPort}`);
  await appApi.listen({ host: '0.0.0.0', port: appPort });
  console.log(`hub: app listener (TLS) on ${appPort}, key fingerprint ${tls.fingerprint}`);
}

main().catch((err) => {
  console.error('hub: failed to start:', err);
  process.exit(1);
});
