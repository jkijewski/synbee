# dsm-package Specification

## Purpose

Defines how the hub is installed and managed as a real DSM package, so that it behaves like any other Synology app and never puts the owner's Zigbee data at risk during upgrade or removal.

How this is built and why: [0001](../../../docs/decisions/0001-native-dsm-package.md), [0003](../../../docs/decisions/0003-supervisor-and-processes.md), [0006](../../../docs/decisions/0006-data-and-secrets.md), [0026](../../../docs/decisions/0026-package-source.md), [0029](../../../docs/decisions/0029-nas-backups-include-the-zigbee-network.md).

## Requirements

### Requirement: Installable SPK package
The hub SHALL be delivered as an `.spk` file that installs through Package Center on supported Synology models.

#### Scenario: Clean install
- **WHEN** the owner installs the package manually and completes the install wizard
- **THEN** the package runs and all its services start without any command-line step

### Requirement: Native application
The package SHALL run natively on DSM with all its runtime components included, and MUST NOT require Container Manager or any container engine.

#### Scenario: NAS without Container Manager
- **GIVEN** Container Manager isn't installed
- **WHEN** the package is installed and started
- **THEN** all services run normally

### Requirement: Declared platform support
The package SHALL declare the DSM versions and architectures it supports, and only those it has been built and tested for. The oldest DSM it supports SHALL be 7.2 (7.2-64570).

#### Scenario: Unsupported NAS
- **WHEN** the NAS doesn't meet a declared requirement
- **THEN** the install stops with a clear reason, and no partial setup remains

### Requirement: Package source
Released packages SHALL be offered through SynBee's own Package Center package source, so that an owner who adds it once can install SynBee from Package Center and is offered each new version as an update. The source SHALL offer a version only after its package can be downloaded and matches the build, SHALL NOT offer an older version than it already did, and SHALL NOT let Package Center install or upgrade SynBee without its wizard.

#### Scenario: New version
- **GIVEN** an owner added the package source and installed SynBee
- **WHEN** a newer version is published
- **THEN** Package Center offers it as an update, and installing it shows the upgrade wizard and keeps the owner's data

#### Scenario: Download checked
- **WHEN** the package Package Center downloads differs from the one the source describes
- **THEN** Package Center doesn't install it

### Requirement: Genuine and current Node.js
The build SHALL bundle only a Node.js that matches the checksums published for its release, and SHALL stop when those checksums don't carry a valid signature of a Node.js releaser; without the tool to check it (`gpgv`), it SHALL warn and record that the signature wasn't checked. A release SHALL be refused when its Node.js isn't the newest of its release line, or when its build didn't verify that signature.

#### Scenario: Bad signature
- **WHEN** the downloaded Node.js checksums don't carry a valid signature
- **THEN** the build fails and no package is made

#### Scenario: Signature not checked
- **WHEN** a package was built without `gpgv`
- **THEN** the build warns, and the release script refuses to publish it

#### Scenario: Outdated Node.js
- **WHEN** a newer Node.js of the same release line is out
- **THEN** the release script refuses to publish and names the newer version

### Requirement: Source of GPL components
The package SHALL include the complete source of every bundled package licensed only under the GPL, and the build SHALL fail when one is missing.

#### Scenario: Missing source
- **WHEN** a bundled GPL package is updated without its new source
- **THEN** the build fails and names the package

### Requirement: One package per architecture
The package SHALL be built as one SPK per architecture, `x86_64` for Intel and AMD models and `armv8` for 64-bit ARM models, each holding only its own binaries. An architecture's SPK SHALL NOT be given to others before it has been installed and run on a NAS of that architecture.

#### Scenario: ARM build
- **WHEN** the package is built for `armv8`
- **THEN** it holds the ARM64 Node.js and only the ARM64 serial port binding, and its INFO says `arch="armv8"`

### Requirement: Package Center review
The package SHALL have the INFO fields Synology's publication review requires (`package`, `version`, `os_min_ver`, `description`, `arch`, `maintainer`) and no deprecated ones. The build SHALL refuse to produce a package with a missing required field or a deprecated one.

#### Scenario: Deprecated field
- **WHEN** someone adds `thirdparty="yes"` to the INFO template
- **THEN** the build fails and names the field

### Requirement: Clean on DSM
The package SHALL run as a non-privileged user; install, start, stop, upgrade and uninstall cleanly; install offline without unusual connections; register every listening port without conflicts; leave no error logs, AppArmor denials or core dumps; and pass Security Advisor and Antivirus Essential.

#### Scenario: Security Advisor
- **WHEN** Security Advisor runs a full scan with SynBee installed and running
- **THEN** it reports no findings about SynBee

#### Scenario: Loopback port
- **WHEN** the package is installed
- **THEN** DSM's port list shows the web, phone app and internal message ports, the last marked as never to be opened or forwarded

### Requirement: Install wizard
The install wizard SHALL ask for the data folder, the web interface port (default 8090), the phone app port (default 8443), the coordinator address and the hub's admin password, and SHALL validate those values before use. The two ports SHALL differ, and both SHALL be above 1024 so that no root access is needed.

#### Scenario: Port already in use
- **WHEN** the owner enters a port that's already in use, or an invalid data folder
- **THEN** the problem is reported and the package isn't started with that value

#### Scenario: Passwords that don't match
- **WHEN** the two admin passwords differ or are shorter than 10 characters
- **THEN** the wizard reports it and nothing is installed

#### Scenario: Coordinator address left empty
- **WHEN** the owner leaves the coordinator address empty
- **THEN** the install continues, and SynBee's Gateway page asks for it

### Requirement: Disclaimer before installing
The install wizard SHALL begin with the disclaimer and SHALL continue only after the owner ticks that they have read it and use SynBee at their own risk.

#### Scenario: Not ticked
- **WHEN** the owner doesn't tick the disclaimer
- **THEN** the wizard doesn't go on to the next step

### Requirement: Admin password from the wizard
The install wizard SHALL ask for the hub's admin password twice, at least 10 characters, and the upgrade wizard SHALL offer to set a new one the same way, which signs everyone out. The password SHALL reach the hub only through an owner-only file in the private folder, deleted once hashed, and SHALL NOT appear in any log. The web interface SHALL NOT let anyone set the first password on the NAS.

#### Scenario: Fresh install
- **WHEN** someone on the home network opens a freshly installed hub
- **THEN** it asks for the password the DSM administrator chose in the wizard, and offers no way to set one

### Requirement: Ports registered with DSM
The package SHALL register its web port, its phone app port and its internal message port with DSM, so that they appear in DSM's firewall settings. Only the phone app port SHALL be offered for forwarding on a router, for using the app away from home; the web port and the internal message port SHALL be marked as not to be forwarded.

#### Scenario: DSM firewall enabled
- **GIVEN** the DSM firewall is enabled
- **WHEN** the owner views its rules after installing
- **THEN** the package's ports can be selected, and the setup guide says which to allow from where

#### Scenario: DSM's router configuration
- **WHEN** the owner adds port forwarding for built-in applications in DSM
- **THEN** SynBee's phone app port is offered, and its other two ports are not

### Requirement: DSM menu entry
The package SHALL add an icon to the DSM menu that opens the hub interface, visible to administrators only.

#### Scenario: Opening from DSM
- **WHEN** an administrator clicks the icon
- **THEN** the hub interface opens and still asks for hub sign-in if there is no session

### Requirement: Package Center lifecycle
Starting and stopping the package in Package Center SHALL start and stop all of its services, and they SHALL return after a NAS restart if the package was running.

#### Scenario: Stopping the package
- **WHEN** the owner stops the package
- **THEN** all its services stop and its ports no longer respond

#### Scenario: NAS restart
- **GIVEN** the package is running
- **WHEN** the NAS restarts
- **THEN** all services return without manual action

### Requirement: Upgrades keep data
Upgrading the package SHALL keep the hub data, the Zigbee network keys and pairings.

#### Scenario: Installing a newer package
- **WHEN** a newer package version is installed over the old one
- **THEN** settings, automations, actions and paired devices remain, with no re-pairing

### Requirement: Uninstall keeps data by default
Uninstalling SHALL keep the data folder and the package's private data unless the owner chooses to delete them and also types DELETE, after being told what would be lost. The shared folder itself SHALL never be deleted.

#### Scenario: Normal uninstall
- **WHEN** the owner uninstalls with the default choices
- **THEN** the services are removed, the data folder remains, and the owner is told where it is

#### Scenario: Reinstall on kept data
- **WHEN** the package is reinstalled using that data folder
- **THEN** the hub resumes with its devices paired, and the admin password is the one entered in the install wizard

#### Scenario: Deletion not confirmed
- **WHEN** the owner chooses to delete data without typing DELETE
- **THEN** the data is kept

#### Scenario: Deleting data
- **WHEN** the owner chooses to delete data and types DELETE
- **THEN** the `synbee` data folder and the package's private keys, hub database, Zigbee2MQTT data of every gateway, safety copies and logs are deleted, and nothing else

### Requirement: Crashed services recover
A service that stops unexpectedly SHALL be restarted automatically, and Package Center SHALL show the package as unhealthy if it can't recover. The supervisor log SHALL record why it stopped: the error lines of its last output, or its last lines when there are none.

#### Scenario: One service crashes
- **WHEN** a service process stops unexpectedly
- **THEN** it restarts without manual action, and the other services keep running
- **AND** the supervisor log shows its exit code and the reason it printed, such as a refused connection to the gateway

### Requirement: A failed start is explained
When the package stops again right after it is started, it SHALL leave its last log lines as `start-error.log` in the data folder, without any line that may hold a key or a password, and SHALL delete the file once it starts.

#### Scenario: Hub doesn't start
- **WHEN** the owner starts the package and it fails at once
- **THEN** `start-error.log` in the data folder shows why, and holds no key or password

### Requirement: No secrets or root in the package
The package MUST NOT contain passwords, keys or tokens, and all its services SHALL run as its own unprivileged user.

#### Scenario: Inspecting the SPK
- **WHEN** the built SPK is unpacked and searched
- **THEN** it contains no credentials, and its privilege configuration runs as the package user

#### Scenario: Running processes
- **WHEN** the package's processes are listed on the NAS
- **THEN** none of them runs as root

### Requirement: No secrets in the shared folder
The package MUST NOT write any secret, password hash, session or token, or any file containing the Zigbee network key, to the shared data folder, except the Zigbee network backup encrypted with the owner's passphrase (`network-backup.synbee`). The hub database and its upgrade copies, the TLS key, the MQTT credentials and Zigbee2MQTT's whole data folder SHALL live in the package's private folder.

#### Scenario: Browsing the share
- **WHEN** a DSM user with access to the shared folder browses it in File Station after setup, pairing and an update
- **THEN** no key, no password hash, no Zigbee2MQTT configuration and no unencrypted coordinator backup is found

### Requirement: Database copy in the share
The hub SHALL write a daily copy of its database into the shared data folder (`hub-backup.db`) without the password hash, sessions, pairing codes and phone tokens. The install and upgrade wizards SHALL offer to restore from it, with a new admin password, keeping the replaced database in the private folder.

#### Scenario: Restoring from a backup of the share
- **WHEN** the owner puts a `hub-backup.db` from a backup in the data folder and installs SynBee with "Restore the database from hub-backup.db" and a new admin password
- **THEN** the hub starts with that copy's devices, rooms, actions and rules, keeps the database it replaced in the private folder, and phones must be paired again

#### Scenario: Upgrade without a new password
- **WHEN** the owner ticks the database restore in the upgrade wizard and enters no new admin password
- **THEN** the upgrade stops and asks for one, and nothing is changed

#### Scenario: Unusable copy
- **WHEN** `hub-backup.db` is damaged or comes from a newer SynBee
- **THEN** nothing is restored and the hub keeps its current database

### Requirement: Restoring an untrusted copy
The database copy in the share SHALL be treated as untrusted: only rows of known tables and columns SHALL be taken from it, into a database with the hub's own schema, and the password hash, sessions, pairing codes, phone tokens and extra home networks SHALL be cleared. The Status page SHALL show when and from which file the last restore was done. Of what restores replace, the newest 3 copies of each kind SHALL be kept.

#### Scenario: A changed copy
- **WHEN** someone with access to the share added a session, a phone token, a home network or a trigger to `hub-backup.db` before it is restored
- **THEN** none of them is in the restored database

### Requirement: Zigbee network backup in the share
Once the owner has set a backup passphrase, the hub SHALL write `network-backup.synbee` into the shared data folder about 5 minutes after start and once a day, under a temporary name renamed into place. It SHALL hold each gateway's Zigbee2MQTT files and the gateway settings, also an address given only in the install wizard, and never the TLS key, the MQTT password, the admin password or sessions. Without a passphrase no file SHALL be written.

#### Scenario: Daily file
- **GIVEN** a backup passphrase is set
- **WHEN** the hub has run for a day
- **THEN** the data folder holds a fresh `network-backup.synbee` that opens with the passphrase and holds no TLS key, MQTT password or admin password

#### Scenario: No passphrase
- **WHEN** no backup passphrase is set
- **THEN** no `network-backup.synbee` is written, and the Gateway and Status pages say that the Synology backup doesn't include SynBee's Zigbee network yet

### Requirement: Network backup encryption
The Zigbee network backup SHALL be encrypted with AES-256-GCM under a key derived from the passphrase by scrypt. The hub SHALL store only the derived key, its salt and the scrypt parameters, owner-only in the private folder, never the passphrase, so that the file opens with the passphrase alone.

#### Scenario: Opening a copy elsewhere
- **WHEN** the owner has only a copy of `network-backup.synbee` and the passphrase
- **THEN** SynBee on another NAS restores it, and a wrong passphrase is rejected without changing anything

### Requirement: Restoring the Zigbee network in the wizard
The install and upgrade wizards SHALL offer "Restore the Zigbee network from network-backup.synbee" with the passphrase. The passphrase SHALL reach the package only through an owner-only file in the private folder, deleted once read, and SHALL NOT appear in any log. The restore SHALL run before any Zigbee2MQTT starts, keep what it replaces in the private folder, make the passphrase the NAS backup passphrase, and report its outcome on the Gateway page.

#### Scenario: New NAS from Hyper Backup
- **WHEN** the owner restores the SynBee shared folder with Hyper Backup and installs SynBee with both restore options ticked, a new admin password and the backup passphrase
- **THEN** the hub starts with its devices, rooms and automations, every gateway's Zigbee2MQTT starts on the restored network, and no device has to be paired again

#### Scenario: Wrong passphrase
- **WHEN** the passphrase in the wizard is wrong
- **THEN** nothing is restored, the passphrase file is deleted, and the Gateway page says the restore failed

### Requirement: Safety copies around upgrades
Before migrating a database that has data, the hub SHALL copy it next to itself in the private folder (`hub.db.before-v<version>-<time>`), and the package SHALL copy each gateway's Zigbee2MQTT data into the private folder before every upgrade; the last 3 copies of each SHALL be kept. When a gateway's data can't be copied, the upgrade SHALL stop.

#### Scenario: No room for the copy
- **WHEN** a gateway's Zigbee2MQTT data can't be copied before an upgrade
- **THEN** the upgrade stops, says so, and nothing is changed

### Requirement: Database upgrades can be undone
Migrations SHALL run in order, each all or nothing, and be logged. The Status page SHALL show the database version, the recent upgrades, the copies (downloadable without secrets) and how to go back.

#### Scenario: A wrong upgrade
- **WHEN** an upgrade leaves the hub misbehaving
- **THEN** the owner can download `hub.db.before-v17-…` from the Status page, put it in the data folder as `hub-backup.db`, and install the previous package with "Restore the database from hub-backup.db", with every device, room, action and rule as before the upgrade
