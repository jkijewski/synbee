# 0029. NAS backups include the Zigbee network

## Context

The owner backs up the NAS with Hyper Backup, which can back up a shared folder but has no hook for third-party packages. SynBee's share holds `hub-backup.db` and the room photos (0006), while the Zigbee network (its key, the coordinator backup and Zigbee2MQTT's device database) and the gateway settings live in the package's private folder. A Hyper Backup restore alone therefore brought back the devices, rooms and automations, but not the network they belong to: unless the owner had also downloaded a coordinator backup (0007), every device had to be paired again.

## Decision

- **A daily encrypted file in the share.** Once the owner has set a backup passphrase, the hub writes `network-backup.synbee` into its data folder (the `synbee` folder of the shared folder) shortly after start and once a day, next to `hub-backup.db`. It is written under a temporary name and renamed into place, so a backup never catches half a file.
- **What it holds:** for each gateway, the same Zigbee2MQTT files as the coordinator backup download (`coordinator_backup.json`, `database.db`, `configuration.yaml`, `state.json`), and the hub's gateway settings from the private folder: the list of gateways (`networks.json`), the coordinator addresses, each gateway's adapter settings and web login, and the Synology Chat webhook. A manifest names the SynBee version, the format version, the time and the gateways.
- **What it leaves out:** the TLS key and certificate, the MQTT password, the admin password and sessions. They are created again at the first start; phones are paired again, as after any database restore.
- **Encryption:** the same container as the downloaded coordinator backup: AES-256-GCM with a key derived by scrypt (N = 2^15, r = 8, p = 1) from the passphrase and a random salt stored in the file. The hub stores only the derived key with its salt and the scrypt parameters (`network-backup-key.json`, owner-only, in the private folder), never the passphrase, so it can write the file every day while the file stays readable with the passphrase alone. Setting a new passphrase replaces the key; the next file uses it.
- **The passphrase is the owner's to keep.** It is set on the Gateway page ("Include SynBee in your Synology backup"), after the admin password and at least 12 characters. The page says that without the passphrase the file is useless, and that it must be kept outside the NAS. Until it is set, no file is written, and the Gateway and Status pages say that NAS backups don't include the Zigbee network yet.
- **Watched:** the Gateway page shows when the file was last written and the last error. A failed write is tried again an hour later; when writing has failed for more than two days, a warning notification is sent (and through Synology Chat), at most once a day.
- **Restoring:**
  - In the install and upgrade wizards, next to "Restore the database from hub-backup.db", the owner can tick "Restore the Zigbee network from network-backup.synbee" and enter the passphrase. The passphrase reaches the package only through an owner-only file in the private folder, deleted as soon as it is read. Before any Zigbee2MQTT starts, the supervisor runs the restore: the settings are written, each gateway's Zigbee2MQTT files are filtered, staged and put in place as with a downloaded backup ([0007](0007-gateway-backup-and-replacement.md)), and the passphrase becomes the NAS backup passphrase. The outcome is shown on the Gateway page.
  - On the Gateway page, from the file in the data folder or one chosen on the computer, with the admin password and the passphrase. If a gateway on this hub already has a coordinator address or a network, the page names them and the restore goes ahead only after the owner confirms. The hub then restarts itself and every Zigbee2MQTT.
  - Whatever a restore replaces is kept in the private folder: settings files in `secrets/before-restore-<time>/`, each gateway's Zigbee2MQTT data as `zigbee2mqtt….before-restore-<time>`. The newest 3 of each are kept.
- **Uninstalling with data deletion** deletes the `synbee` folder in the share, and the file with it.

## Alternatives considered

- **A Hyper Backup integration.** DSM offers none for third-party packages.
- **Storing the passphrase on the NAS.** Simpler, but then anyone who gets the NAS's private folder gets the passphrase that also opens copies kept elsewhere; the derived key opens only files written with this salt.
- **The Zigbee files unencrypted in the share.** Anyone who can read the share, or the backup, could join and control the Zigbee network (0006).
- **Including the TLS key and MQTT password.** They are regenerated without loss; carrying them would put more secrets in the share for nothing.

## Consequences

- A Hyper Backup of the shared folder brings back the whole hub: the database, the photos and the Zigbee network, given the passphrase.
- Losing the passphrase makes every copy of the file useless; setting a new one protects only files written from then on.
- The file is at most a day old: devices paired since then must be paired again.
- The downloaded coordinator backup (0007) stays, for keeping one gateway's network on a computer or moving it alone.
