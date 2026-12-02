import fs from 'node:fs';
import path from 'node:path';
import { networkSuffix } from '../networks.js';
import { restoreFromWizard } from '../network-backup.js';

// Run by the supervisor before any Zigbee2MQTT starts, when the package wizard asked to restore the Zigbee network
// from network-backup.synbee (0029). Prints what it did; the passphrase file is deleted whatever happens.
const env = process.env;
if (!env.HUB_DATA || !env.HUB_Z2M_DATA) {
  console.error('restore-network: HUB_DATA and HUB_Z2M_DATA must be set');
  process.exit(1);
}
const version = (JSON.parse(fs.readFileSync(new URL('../../package.json', import.meta.url), 'utf8')) as { version: string }).version;
const z2mData = path.resolve(env.HUB_Z2M_DATA);
const result = restoreFromWizard({
  dataDir: path.resolve(env.HUB_DATA),
  secretsDir: path.resolve(env.HUB_SECRETS_DIR || env.HUB_DATA),
  zigbeeDir: (id) => `${z2mData}${networkSuffix(id)}`,
  wizardCoordinator: env.HUB_COORDINATOR ?? '',
  version,
});
if (result) console.log(result);
