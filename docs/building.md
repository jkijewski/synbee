# Building and testing SynBee

## Development

Requirements: Node.js 22, npm, Python 3 with Pillow (for the icons), and `curl`.

```bash
cd hub
npm ci
npm run typecheck
npm test
```

Build once (`npm run build`), then run the hub against the Zigbee2MQTT simulator, with simulated lights and sensors:

```bash
SIM=1 SIM_LIGHTS=1 SIM_SENSORS=1 HUB_DATA=/tmp/synbee-dev node supervisor/supervisor.mjs
```

Then open `https://127.0.0.1:8090`, accept the browser's warning about the hub's self-signed certificate, and set a password: with the simulator (or `HUB_WEB_SETUP=1`) the first password is set in the browser, while a package takes it from the install wizard. `npm run dev:web` serves the web UI with live reload.

Adding a kind of device property: see [adding a feature](adding-a-feature.md). The architecture rules are checked by `hub/test/architecture.test.ts`.

## Building the package

```bash
package/synbee-spk/build.sh 1.0.0-0001 x86_64
package/synbee-spk/build.sh 1.0.0-0001 armv8
```

The build:

1. downloads the pinned Node.js for the architecture and checks it against Node.js's checksums, and the checksums' signature against Node.js's release keys kept in the repository, `package/synbee-spk/nodejs-release-keys.kbx` (needs `gpgv`; without it, a build only warns, and it can't be released). Nothing else is fetched to check the signature: if it doesn't verify, the build stops;
2. builds the hub and web UI from a clean output folder, installs production dependencies and the pinned Zigbee2MQTT, and keeps only the serial-port binary for the architecture;
3. writes `THIRD-PARTY-NOTICES.txt`, copies `LICENSE`, `DISCLAIMER.md` and the GPL sources from `third-party/sources`, and fails if a bundled GPL package has no source there;
4. draws the icons, generates and checks `INFO`, and writes `synbee-<version>-<arch>.spk` with a `.sha256` and a `.build` file (source commit, Node.js and Zigbee2MQTT versions, and whether the Node.js signature was verified) into `~/hub-builds`.

Package Center details (maintainer, distributor, website, support links) are in `package/synbee-spk/package-info.conf`.

## Testing a package

Test on a **Virtual DSM** kept off the LAN (for example the `vdsm/virtual-dsm` container bound to loopback), never pointed at a real coordinator. Before a release, check what Synology's review checks:

- install, start, stop, upgrade, and uninstall with data kept and with data deleted;
- install and upgrade from the package source, using a preview of it served on the test machine ([Testing the package source](releasing.md#testing-the-package-source));
- no SynBee process left after uninstall, and the port definitions removed;
- offline installation, with no unexpected connections while installing;
- all three ports listed in DSM's port settings, without conflicts;
- a clean Security Advisor scan and Antivirus Essential scan;
- no error logs, AppArmor denials or core dumps.

Then test on a real NAS with a real coordinator, after downloading a coordinator backup.

## Updating Zigbee2MQTT

1. Change the version in `hub/zigbee2mqtt/package.json` and run `npm install` there to update the lockfile.
2. Replace the sources in `third-party/sources` with those of the new versions of every bundled GPL package, and update `SHA256SUMS` and the README there.
3. Run the tests, build, and test on Virtual DSM and a real network.

## Updating Node.js's release keys

`package/synbee-spk/nodejs-release-keys.kbx` is a copy of `gpg/pubring.kbx` from [nodejs/release-keys](https://github.com/nodejs/release-keys), taken from the commit named in the comment above the signature check in `build.sh`. A Node.js release signed by a releaser added since then stops the build with a message saying so. Then, on purpose:

1. Look at the commits of nodejs/release-keys since the one recorded, and check that the new key belongs to a releaser listed in the [Node.js README](https://github.com/nodejs/node#release-keys).
2. Replace the file with `gpg/pubring.kbx` from that reviewed commit (`https://raw.githubusercontent.com/nodejs/release-keys/<commit>/gpg/pubring.kbx`), and put the commit and its date in the comment in `build.sh`.
3. Build again, and commit the keyring together with the Node.js update.

## Publishing

The release steps, and how a release reaches GitHub releases and SynBee's package source, are in [Releasing SynBee](releasing.md).
