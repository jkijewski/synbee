# Releasing SynBee

How a release is made and published. SynBee is published in two places, both from the same `.spk`:

- **SynBee's package source** for Package Center, `https://jkijewski.github.io/synbee/index.json`. Users add it once ([installation](installation.md#install)); Package Center then installs SynBee and offers each new version as an update. Why it is built this way: [0026](decisions/0026-package-source.md).
- **GitHub releases**, tagged `vX.Y.Z`, with the x86_64 `.spk`, its `.sha256` and `.build` files. The source's download link points here, and the same file can be installed by hand with Manual Install.

Only the x86_64 package is published. An armv8 build also works (`build.sh … armv8`), but it is untested on hardware.

## Making a release

1. Update [CHANGELOG.md](../CHANGELOG.md). Its first section becomes the change log Package Center shows, and the release's section becomes the GitHub release notes.
2. Raise `version` in `hub/package.json` for a new release; the build number in the package version only goes up.
3. `cd hub && npm ci && npm test && npm run typecheck`, and check `openapi/app-api.json` is current (the tests do).
4. Commit, then build from that commit: `package/synbee-spk/build.sh X.Y.Z-NNNN x86_64` (for example `1.1.1-0082`). The `.build` file records the commit. If the build stops because the Node.js signature doesn't verify, update the release keys on purpose ([Updating Node.js's release keys](building.md#updating-nodejss-release-keys)).
5. Test as in [Building and testing](building.md#testing-a-package): Virtual DSM first (install from the package source, upgrade from the previous release, uninstall keeping and deleting data, Security Advisor), then a real NAS with a real coordinator after downloading a coordinator backup.
6. Preview: `package/source/release.sh X.Y.Z-NNNN`. It checks the package (sha256, version, source commit, change log section, that its Node.js's signature was verified, and that its Node.js is the newest of its release line), writes the source to `~/hub-builds/package-source-X.Y.Z-NNNN` and says what publishing would do. Nothing leaves the computer.
7. Publish: `package/source/release.sh X.Y.Z-NNNN --publish`. In this order, it tags the source commit `vX.Y.Z` and pushes the tag, makes the GitHub release with the three files, downloads the published `.spk` and checks its sha256, and pushes the new source to the `gh-pages` branch. It needs the GitHub CLI (`gh`) signed in with write access. If a step fails, run it again: finished steps are kept, and the source changes only after the package is downloadable.

GitHub Pages serves the new `index.json` a minute or two later. Each NAS with the source added sees the update the next time Package Center reads its sources, which it does on its own schedule and caches in between.

## The package source

`package/source/make_source.py` writes the source from the `.spk` alone, so the entry always matches the file:

| File | Contents |
| --- | --- |
| `index.json` | What Package Center reads: `{"packages": [ ... ]}` with SynBee's newest version, name, description and change log from the package's INFO, the download link, its `md5` and `size`, icons and screenshots. The install and upgrade wizards are declared (`qinst`, `qupgrade` and `qstart` false), so Package Center always shows them. |
| `icons/` | The package's 64 and 256 pixel icons, named with the version. |
| `screenshots/` | Pictures from the [user guide](user-guide.md), taken in the simulator. |
| `index.html` | A page for people who open the address in a browser, with the steps to add the source. |

**Setting up GitHub Pages, once:** after the first `--publish`, in the repository's **Settings → Pages**, choose **Deploy from a branch**, branch `gh-pages`, folder `/ (root)`.

## Testing the package source

Before publishing, serve a preview on the test machine and add it to Virtual DSM as a source:

```bash
python3 -I package/source/make_source.py ~/hub-builds/synbee-X.Y.Z-NNNN-x86_64.spk --out ~/hub-builds/source-test \
    --link-base http://HOST:8765 --site-url http://HOST:8765 --copy-spk
cd ~/hub-builds/source-test && python3 -m http.server 8765
```

`HOST` is an address of the test machine that Virtual DSM reaches, such as the Docker bridge `172.17.0.1`. In Virtual DSM, add `http://HOST:8765/index.json` as a package source, then check that Package Center shows SynBee under Community with its icon, screenshots and change log, installs it with the wizard, and offers the next version as an update when the preview is rebuilt from a newer package. Package Center caches the source; to make it read the preview again at once, call `SYNO.Core.Package.Server` `list` with `blforcereload=true` from a signed-in DSM page (its own refresh button uses the cache).

**Package Center details** (maintainer, distributor, website, support and help links) come from `package/synbee-spk/package-info.conf` through the package's INFO. The package is not marked beta (`BETA="no"`).

## Checks done for the package source

On 30 November 2026, on Virtual DSM (DSM 7.2.2-72806 Update 10), with a preview of the source served from the test machine. Its download links answered with a redirect, as GitHub's release links do.

| Check | Result |
| --- | --- |
| Adding the source | Package Center asked for `index.json` by GET, with query parameters (platform `kvmx64`, build, language), and showed SynBee under Community with its icon, description, change log and screenshots. No setting other than the source was needed. |
| Install from the source (1.1.0-0081, data kept from before) | Downloaded through the redirect, the third-party notice and the whole install wizard were shown, and SynBee ran. |
| Update offered | After the source offered 1.1.1-0082, Installed listed SynBee under available updates with its change log. Package Center read the source again only when forced (`blforcereload`), not on its refresh button. |
| Wrong `md5` in the source | Package Center downloaded the file, then refused it ("download failed"); nothing changed. |
| Update from the source (to 1.1.1-0082, then a test build 1.1.1-0083) | The upgrade wizard's admin password step was shown, the update succeeded, and the hub kept its data (`/api/health`: same schema, admin user kept). |
| GitHub release link with DSM's query parameters | `…/releases/download/v1.1.0/synbee-1.1.0-0081-x86_64.spk?unique=…&mode=install` redirects to the file, 200, full size. |

## Checks done for 1.4.1

On 8 December 2026, with 1.4.1-0103 unless noted, on Virtual DSM with made-up data and on a real DS220+.

| Check | Result |
| --- | --- |
| Upgrades on Virtual DSM (1.1.1 → 1.4.1-0102 → 1.4.1-0103, Manual Install) | Both succeeded. |
| Restores in the upgrade wizard on Virtual DSM | The database and the Zigbee network were restored from `hub-backup.db` and `network-backup.synbee`; extra home networks in the database copy were left out. |
| Admin password for gateway changes, pairing from outside (Virtual DSM) | The gateway changes asked for the password; pairing from outside was refused while "Using the app away from home" was off. |
| Upgrade 1.4.0 → 1.4.1 on the DS220+ (Manual Install) | Succeeded; Zigbee was off for about a minute. The same network came back with all 15 devices shown online, and rooms, actions, automations and app users were kept. |
| Tests | 332 of 333 tests pass, typecheck clean, no known vulnerabilities in `npm audit`. The one that fails is the mDNS discovery test (see 1.4.0). |

Not checked for 1.4.1: installing from the package source, uninstalling in DSM (the script's "Delete data" was run on a throwaway folder only) and Security Advisor.

## Checks done for 1.4.0

On 6 December 2026, on a real DS220+ (DSM 7.4.1) with 1.4.0-0098. The published 1.4.0-0100 differs from it only in the guides and in texts on the Gateway page, and was not installed before publishing.

| Check | Result |
| --- | --- |
| Upgrade 1.3.1 → 1.4.0 (Manual Install) | Succeeded; Zigbee2MQTT restarted on the SLZB-06MU within seconds and the Gateway page showed the new "Pause Zigbee for the swap". |
| Gateway swap SLZB-06MU → SLZB-MR5U (EmberZNet 8.0.2 → 7.4.2) | Pause wrote a fresh backup; the network address was written onto the MR5U's radio 1 in SLZB-OS and read back; after "Use the new gateway", SynBee connected to the MR5U, confirmed the address and ended the swap with its notification. Same channel, PAN ID and extended PAN ID; all 15 devices online, none paired again; lights and the door sensor checked by hand. |
| Hardening on the SLZB-MR5U (SLZB-OS build 20260322) | SynBee read the Security page with the owner's login, set the socket whitelist to the NAS and the web page off while connected; SynBee stayed connected. |
| Tests | 321 tests pass, typecheck clean. The mDNS discovery test needs multicast to reach the test machine itself; it fails on a Wi-Fi laptop with a firewall and passes elsewhere. |

Not checked for 1.4.0: the Virtual DSM steps (install from the source, uninstall, Security Advisor). The package's other parts are unchanged from 1.3.1.

## Checks done for 1.1.0

On 25 November 2026, on Virtual DSM (DSM 7.2.2-72806, `x86_64`), with the published `synbee-1.1.0-0081-x86_64.spk` (sha256 checked). The test VM's coordinator address points at nothing, so it never reaches a real gateway.

| Check | Result |
| --- | --- |
| Upgrade 0.2.0-0034 → 1.0.0-0073 → 1.1.0-0081 (Manual install, "Keep the current password") | Both upgrades succeeded and the package was running after each. The hub answered `"version":"1.1.0"`. A safety copy was taken before each migration (`hub.db.before-v13-…`, `hub.db.before-v19-…`), and the hub data stayed in place. |
| Security Advisor, full scan | All categories safe (malware, network, security settings, system, update, user info), no findings. |
| Antivirus Essential 1.5.7, definitions of 25.11.2026, full scan | 31,603 files scanned, no viruses found, nothing quarantined. |
| DSM system log | Only "successfully stopped / started / updated / uninstalled" entries for SynBee. No error or warning entries since 8 November (those came from an early prototype package). |
| Uninstall with "Delete data permanently" and DELETE typed | Package removed. The `synbee` folder inside the shared folder was deleted, and the shared folder itself was kept, empty. Ports 8090 and 8443 no longer answer, and DSM's port list has no SynBee entries. |
| AppArmor denials and core dumps | Not checked. They need a root shell on the VM; DSM only lets a root task be created after the account password is entered, and the test machine has no SSH set up. Check these before the next release with SSH on the test VM (`dmesg \| grep -i apparmor`, `/var/crash`). |

Zigbee2MQTT restarted repeatedly on the test VM, as expected, because there is no coordinator at its address. On a fresh install with no address, it isn't started.
