# Installing and running SynBee

The short reference for installing, updating and removing SynBee. For a step-by-step introduction with pictures, read the [user guide](user-guide.md).

> SynBee is provided "as is", without any warranty, and its authors accept no responsibility for it under any circumstances. See [DISCLAIMER](../DISCLAIMER.md).

## What you need

- A Synology NAS with **DSM 7.2 or later**, an Intel or AMD model (`x86_64`). A package for 64-bit ARM models (`armv8`) can be built, but it isn't tested on hardware and isn't published.
- A **network Zigbee coordinator** with a fixed address on your LAN, for example an SMLIGHT SLZB-06M with EmberZNet firmware. Note its address and port (often `6638`) from its own web page, and make sure nothing else is connected to it. [Setting up the gateway](gateway-setup.md) prepares a new one step by step.
- About 250 MB of disk space.

## Install

SynBee installs from its own package source, which you add to Package Center once. Package Center then shows SynBee's updates like any other package's.

1. **Add the source.** In DSM, open **Package Center → Settings → Package Sources**, choose **Add**, and enter:
   - **Name:** `SynBee`
   - **Location:** `https://jkijewski.github.io/synbee/index.json`

   Choose **OK**, and **OK** again to close the settings. **Community** now appears in Package Center's left column.
2. **Install.** Open **Community**, choose **SynBee**, then **Install**. Package Center downloads the package and says that it comes from a third party and isn't verified by Synology; agree to continue. SynBee isn't signed by Synology, and DSM 7.2 has no other setting to change for packages from a source.
3. The install wizard asks for:
   - **Before you install:** read the disclaimer and tick the box.
   - **Where to keep data:** a shared folder (default `synbee`). It's created if it doesn't exist; SynBee uses a `synbee` folder inside it.
   - **Ports:** the web interface port (default 8090) and the phone app port (default 8443). A port already in use on the NAS is refused.
   - **Zigbee coordinator:** its address as `host:port`, or empty to set it later on the Gateway page.
   - **Admin password:** the password for SynBee's web interface, twice, at least 10 characters. Only DSM administrators can run this wizard, so nobody else on your network can set it. Leave "Restore the database from hub-backup.db" unticked unless you are [restoring from a backup](#restoring-from-a-backup).
4. When the install finishes, open **SynBee** from the DSM main menu, or go to `https://<NAS address>:8090`, and sign in with that password.
5. **The first time, the browser warns about the certificate** ("Your connection is not private", "Warning: Potential Security Risk Ahead" or "This connection is not private"). SynBee encrypts the connection with its own certificate, made on your NAS, which no public authority has signed. Check that the address is your NAS's, then choose **Advanced → Proceed to …** (Chrome, Edge), **Advanced → Accept the Risk and Continue** (Firefox) or **Show Details → visit this website** (Safari). The browser remembers it. Expect the warning again only in another browser, or if the NAS's address changes.

**Without the source:** download `synbee-<version>-x86_64.spk` from [GitHub releases](https://github.com/jkijewski/synbee/releases), and install it in **Package Center → Manual Install**. The wizard is the same. Updates then come the same way, by installing the next file.

The source offers the package for Intel and AMD models (`x86_64`) only. Package Center may list it on other models too, but the package itself says it is for `x86_64`, so don't install it there.

Open SynBee by the NAS's IP address or its local name (`nas.local`, `nas`, …). If you use another name that points to the NAS, add it to the `HUB_ALLOWED_HOSTS` setting; otherwise SynBee refuses it, as a protection against malicious web pages. An address starting with `http://` is sent on to `https://`.

The web interface opens only from your home network: the networks the NAS itself is on. A computer on another of your networks (another VLAN or subnet) needs its network added under **Status → Home network**, for example `192.168.20.0/24`. SynBee is never reachable through a reverse proxy.

## First steps

1. **Gateway:** check that the coordinator shows "connected". Then download a backup (Gateway → Backup → Download), choose a passphrase, and keep the file off the NAS. To have the NAS's own backups cover the Zigbee network too, set a backup passphrase under **Include SynBee in your Synology backup** on the same page ([Restoring from a backup](#restoring-from-a-backup)). If the NAS is lost, you need one of the two to restore the network.
2. **Import from Tuya** (optional): bring over the names, rooms and automations of devices from a Tuya gateway. See [importing from Tuya](import-from-tuya.md).
3. **Add devices:** open "Add devices", choose how long to wait, and put each device in pairing mode. Joined devices appear with their names; give new ones a name and a room.
4. **Rooms, light groups, actions and automations:** build them in their pages. Test each automation with its Test button.

## Firewall and router

- DSM's firewall lists SynBee's three ports. Allow the web port (8090) and the phone app port (8443) from the home network only. The internal message port (18830) listens on the NAS itself only and needs no rule.
- Forward nothing on the router for the web interface. To use the phone app away from home, forward only the app port (8443); see the [user guide](user-guide.md#using-the-app-away-from-home).

## Phone app

On the **App users** page, add a member for each person, then choose **Pair a phone** and scan the QR code in the SynBee app, at home, or away once **Using the app away from home** is on. A new member can use every action and room that exists, until you take something away there; actions, rooms and status tiles you add later stay hidden from them until you allow them (each member has a "New actions, rooms and status tiles" choice). A lost phone is revoked on the same page.

## Updating

When a new version is out, Package Center lists SynBee under **Installed → Available updates**, with what changed. Package Center reads its sources on its own schedule, not each time you open it, so a new version can take a while to appear. Download a coordinator backup first, then choose **Update**. The upgrade wizard offers to set a new admin password; leave both fields empty to keep the current one. Data, the password and keys are kept, and SynBee saves a copy of its database and Zigbee data before changing them.

Leave **Package Center → Settings → Auto-update** at important versions only (DSM's default), so that you can download a coordinator backup before SynBee is updated.

DSM refuses an older version over a newer one. To go back, follow **Status → Upgrades and safety copies → Going back to an older version**.

## Forgotten password

Run the package's upgrade wizard (install the same or a newer package again) and enter a new password, twice, in its **Admin password** step. Devices, actions and automations are kept; everyone signed in to the web interface is signed out.

## Backups and restoring

SynBee keeps its database, with the admin password and the phones' keys, and the Zigbee network, with its key, in the package's own folder, which no shared folder can reach. Every day it writes two files into its data folder (the `synbee` folder in the shared folder you chose):

- `hub-backup.db`: a copy of the devices, rooms, actions, automations and history, without the password or the phones' keys;
- `network-backup.synbee`: every gateway's Zigbee network (its key, the coordinator backup and Zigbee2MQTT's device list) and the gateway settings (addresses, adapter settings, gateway logins, the Synology Chat webhook), encrypted with a passphrase you choose. It is written only once you have set that passphrase: on the **Gateway** page, under **Include SynBee in your Synology backup**. Until then the Gateway and Status pages remind you.

Back up that shared folder with Hyper Backup or snapshots, like any other. Keep the backup passphrase outside the NAS, for example in a password manager: SynBee keeps only a key made from it, and without the passphrase `network-backup.synbee` is useless. The TLS certificate, the MQTT password and the admin password are not in either file; SynBee creates them again.

### Restoring from a backup

1. Put the `hub-backup.db` and `network-backup.synbee` you want back into the `synbee` folder of SynBee's shared folder, for example with Hyper Backup's restore or File Station.
2. In Package Center, install the SynBee package again (the same or a newer version). In the wizard's **Admin password** step, enter a new admin password, tick **Restore the database from hub-backup.db**, tick **Restore the Zigbee network from network-backup.synbee** and enter the backup passphrase.
3. SynBee puts the Zigbee network back before any gateway connects, then starts with the restored data; the Gateway page shows whether the network restore worked, and the Status page the database restore. Devices carry on without pairing again. What it replaced is kept in the package's folder, for the last 3 restores. Pair the phones again on the **App users** page. If you had added extra home networks, enter them again on the **Status** page, from a computer on the NAS's own network.

Either restore works on its own. The Gateway page's **Include SynBee in your Synology backup** section can also restore `network-backup.synbee` on a running hub, from the data folder or a copy on your computer; if a gateway is already connected, it asks before replacing its network. A single gateway's network can also be restored from a downloaded coordinator backup ([setting up the gateway](gateway-setup.md#moving-your-network-to-a-new-gateway)).

## Uninstalling

The uninstall wizard keeps your data by default, so a later install picks up where you left off. To delete it, choose **Delete data permanently** and type DELETE: this also deletes the keys, safety copies and logs in the package's folder. The shared folder itself is never deleted.
