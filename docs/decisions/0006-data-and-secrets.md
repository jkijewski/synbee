# 0006. Data in a shared folder, accounts and secrets in the package's private folder

## Context

The owner should be able to back up SynBee's data with DSM's tools, but keys, password hashes and sign-in tokens must not be readable by anyone with access to a shared folder.

## Decision

- **The shared folder** chosen in the install wizard holds a `synbee` folder (created by DSM's data-share worker) with what is safe to share: room photos, `hub-backup.db`, a copy of the hub database without secrets, and `network-backup.synbee`, the Zigbee network encrypted with the owner's passphrase ([0029](0029-nas-backups-include-the-zigbee-network.md)).
- **The hub database lives in the package's private folder** (`/var/packages/synbee/var/hub/hub.db`), because besides devices, rooms, actions, rules and history it holds the admin password hash, sessions, the phones' token hashes and pairing codes. A database the share still holds from an older build is moved in at start: copied with `VACUUM INTO`, checked (integrity, schema version and every table's row count), renamed into place, then deleted from the share, with its upgrade copies. Safe to repeat after an interruption at any point.
- **`hub-backup.db`** is written at start and once a day: a `VACUUM INTO` copy in which the password hash is cleared, sessions and pairing codes are deleted and phone tokens are replaced, then rebuilt with `VACUUM` (and `secure_delete`) so no deleted bytes remain. DSM's backups of the share (Hyper Backup, snapshots) pick it up.
- **Restoring** from it is a choice in the package's install and upgrade wizards ("Restore the database from hub-backup.db"), together with a new admin password. Anyone who can write to the share could have changed the file, so the hub builds a new database with its own schema and copies only the rows of tables and columns it knows; triggers, views and indexes of the file are left behind, and the password hash, sessions, pairing codes and phone tokens are cleared again. The extra home networks ([0005](0005-home-network-only.md)) are left out too, since an added one would open the web interface to it; the owner enters them again. A file that is damaged or from a newer version changes nothing. The hub keeps the database it replaces as `hub.db.before-restore-<time>` in the private folder, the newest 3 only, and the Status page shows when and from which file the last restore was done. Phones must be paired again.
- **Secrets live in the private folder too,** outside every share: the MQTT password, the TLS key, the Synology Chat webhook and other generated secrets.
- **Zigbee2MQTT's whole data folder is private.** It holds the network key in its configuration and in `coordinator_backup.json`. Moving the whole folder keeps every unencrypted copy of the key out of the share with one setting, without changing how Zigbee2MQTT works.
- Files that may hold keys are written with owner-only permissions. Moving them copies, checks and deletes, because a rename doesn't work across btrfs subvolumes.
- Log lines that could hold a key or password are hidden when the web interface shows logs.
- **Upgrades keep a way back.** Before migrating a database that has data, the hub copies it next to itself in the private folder (`hub.db.before-v<version>-<time>`, with SQLite's `VACUUM INTO`) and logs each migration in the database. Before every package upgrade, the package copies each gateway's Zigbee2MQTT data folder into `snapshots/` in the private folder. The last 3 copies of each are kept. Migrations run in order, each in one transaction. The Status page shows the database version, the recent upgrades, the copies (each downloadable without secrets) and how to go back.

## Alternatives considered

- **The database in the share, as it is.** Every user who can read the share could read the password hash and token hashes, and anyone who can write it could change them.
- **Two databases (accounts private, the rest shared).** Every query across members, actions and rooms would span two files, and a share user could still change automations.

## Consequences

- A backup of the shared folder holds no password hashes, and the Zigbee network key only encrypted with the owner's passphrase ([0029](0029-nas-backups-include-the-zigbee-network.md)). A single gateway's network can also be downloaded ([0007](0007-gateway-backup-and-replacement.md)).
- `hub-backup.db` is at most a day old; a restore loses what changed since.
- Going back to an older version: download the copy taken before the upgrade on the Status page, put it in the share as `hub-backup.db`, and install the older package with "Restore the database from hub-backup.db" ticked. Builds before 1.2.1 have no such option and read `hub.db` from the share instead: uninstall keeping data and put the copy there as `hub.db`.
