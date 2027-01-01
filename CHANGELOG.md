# Changelog

Package versions are `X.Y.Z-NNNN`: the release, and a build number that only goes up.

## 1.4.3 (1 January 2027)

Security fixes.

- Updated Zigbee2MQTT to 2.15.0 (state.json is written safely, so a full disk or a crash can't leave it cut short; fixes for group states and Home Assistant discovery)
- Updated the libraries the hub and Zigbee2MQTT use to talk to the MQTT broker: mqtt to 5.18.1 and ws to 8.23.4, which fixes four ways crafted WebSocket data could overload or crash the receiving process. SynBee doesn't use WebSocket connections, so it wasn't exposed, but the fixed versions ship. Also updated js-yaml to 5.6.2 and @peculiar/x509 to 3.1.1
- The Node.js release keys that check the bundled Node.js are kept in SynBee's repository instead of being downloaded at each build

## 1.4.2 (23 December 2026)

Security fixes.

- Updated Node.js to 22.24.0 (security release, mostly TLS and HTTPS fixes) and Fastify, the hub's web server, to 5.12.10 (fixes for a sign-in check that could be bypassed and for crashing the hub with tiny pieces of request data). Both run on the app port, which is open to the internet when Using the app away from home is on
- Request limits on the app port can't be slowed down by requests from many different addresses: each limit keeps at most 20,000 addresses, and when full, new addresses are asked to try again later while phones already counted keep working
- Switching a gateway protection off (Only this NAS can talk to the radio, the recovery Wi-Fi password, or the web page off while SynBee is connected) asks for the admin password again
- A package built without checking the signature of Node.js's checksums can't be released
- Updated Vite, the tool that builds the web interface, to 8.4.5

## 1.4.1 (8 December 2026)

Security fixes.

- Restoring `hub-backup.db` takes only its data: anything else added to the file in the shared folder, such as a planted sign-in or phone key, is left out. The Status page shows the last restore. Extra home networks aren't restored; enter them again on the Status page
- Restoring a Zigbee backup takes only the network, devices and groups from Zigbee2MQTT's configuration
- Pausing Zigbee for a gateway swap, using a new gateway and changing the adapter type ask for the admin password again
- Phones can be paired from outside the home network only while Using the app away from home is on
- A phone with a refused key no longer blocks other phones behind the same mobile carrier address; request limits count IPv6 by network
- New status tiles are hidden from app users whose new items are hidden, like new actions and rooms. Existing tiles stay as they are
- Uninstalling with Delete data also deletes every gateway's Zigbee data, the safety copies and the logs in the package's folder
- The NAS backup of the Zigbee network includes a gateway address that was entered only in the install wizard, so a restored hub connects by itself
- Automations that start when a sensor group or check changes no longer run after a hub restart or update when nothing changed. A "stays so for" wait under way continues after a restart instead of starting again, and runs once
- Messages under Replace the gateway appear next to the button they answer
- What restores replace is kept for the last 3 restores; start-error.log in the shared folder leaves out lines that may hold a key or password
- Updated Node.js to 22.23.5 (security release) and Zigbee2MQTT to 2.14.4

## 1.4.0 (6 December 2026)

- Moving to a new gateway while the old one still works, for example from an SLZB-06MU to an SLZB-MR5U, without pairing devices again: **Replace the gateway → Pause Zigbee for the swap** stops Zigbee2MQTT while the old gateway is connected, so the backup is up to the minute, and shows the network's coordinator address (IEEE) to copy onto the new gateway. After **Use the new gateway**, SynBee checks that the new gateway carries that address, and pauses Zigbee again with an alarm if it doesn't. The swap can be cancelled until then
- Replacing a gateway raises the network frame counter in the backup before the new radio starts, so devices accept its frames straight away; the saved web login of the old unit is forgotten
- The gateway guide and the user guide cover two-radio gateways (SLZB-MR5U) and moving a network to a new gateway step by step; the adapter list names the SLZB-MR5U
- The Gateway page shows the network's coordinator address in the order to write onto a new gateway; it was shown with its bytes reversed, as the backup file stores it
- Tried on a real network: a home network of 15 devices moved from an SLZB-06MU to an SLZB-MR5U with no device paired again

## 1.3.1 (3 December 2026)

- Rooms on the Devices, Actions, Automations and Light groups pages fold to their heading with a click; each page remembers its folded rooms in your browser
- The arrows that set the order of rooms moved to each room's heading line on the Rooms page, where they are easy to find
- Fixed: moving a room up or down changed the automatic colours of the rooms. A room's automatic colour is now picked once and kept; rooms keep the colours they have now

## 1.3.0 (3 December 2026)

- NAS backups include the Zigbee network: once you set a backup passphrase on the Gateway page (Include SynBee in your Synology backup), SynBee writes `network-backup.synbee` into its shared folder every day, with every gateway's network and the gateway settings, encrypted. A Hyper Backup of the shared folder then brings back the whole hub without pairing devices again
- The install and upgrade wizards can restore the Zigbee network from `network-backup.synbee`, next to restoring the database; the Gateway page can restore it on a running hub, and asks before replacing a connected gateway's network
- The Gateway and Status pages say when the Synology backup doesn't include SynBee's Zigbee network yet; a notification warns when writing the file has failed for more than two days
- Fixed: an automation condition could keep the value of the device it was first set up with, so "switch is ON" was saved as "switch is false" and never met. Changing a condition's device or property now starts from that property's own values, a saved value the property never reports is shown as such, and an automation using one is flagged and can't be enabled
- The Rooms page has Add room on its heading line, as Checks and Groups do
- Upgrading: set the backup passphrase on the Gateway page, and keep it outside the NAS

## 1.2.1 (2 December 2026)

Security fixes.

- The web interface uses HTTPS with SynBee's own certificate; the browser warns once about it, and http:// addresses are sent on to https://
- The admin password is set in the install wizard (and changed in the upgrade wizard), never by whoever opens a new hub first
- The hub's database, with the password hash and the phones' keys, moved out of the shared folder into the package's own folder; the share gets a daily copy without secrets (hub-backup.db), which the wizard can restore
- "Home network" means the NAS's own networks, plus any you add on the Status page; requests through a proxy count as from outside
- Per app user, new actions and rooms are allowed or hidden until you allow them (hidden for new users)
- Synology Chat: the server's certificate is pinned when you save the webhook
- The hub's certificate is renewed with the same key before it expires, so paired phones keep working
- Updated a library (ws) with a security fix
- Upgrading: the browser warns once about SynBee's own certificate on port 8090; accept it, and bookmark the https:// address
- Upgrading: leave the password empty in the upgrade wizard to keep the current one
- Upgrading: if you use SynBee from another subnet or VLAN at home, add it under Status → Home network

## 1.2.0 (2 December 2026)

- Light groups hold switches, plugs and single channels of multi-channel switches, shown as "device · channel"
- A light group offers everything its members can do, and each member takes only its part: a brightness dims only the lights that dim, a colour leaves plain lights and relays alone
- Wall switches that are Zigbee end devices, such as the Aqara H1 without neutral, now switch with their light group
- Edit a light group's name and members in one place; a renamed group keeps working in actions, automations and rooms
- Guides for installing from SynBee's Package Center source and for setting up the gateway, from a new SLZB to SynBee connected

## 1.1.1 (28 November 2026)

- Automations and actions that use a check or a sensor group are listed under the rooms of the devices behind it and the room it's shown in, instead of "Not assigned"

## 1.1.0 (24 November 2026)

- Sensor groups: several yes/no sensors read as one state in your own words ("All closed", "2 of 5 open: Kitchen, Hall")
- Checks: your own named statements from conditions, true or false in your words and colours, explained
- Status tiles in the Android app: devices you pick, sensor groups and checks, per person; temperatures coloured, in °C or °F
- Actions with "Only when": unmet conditions stop the action and say why
- Alerts to Synology Chat, by level; app users you allow can pause them
- Automations start on sensor groups and checks; notification texts with {device}, {state}, {duration}, {check}, {why}
- Header: Groups tab, and an Administration menu for Add devices, Import from Tuya, Gateway and Status

## 1.0.0 (24 November 2026)

- Zigbee devices through Zigbee2MQTT with a network coordinator, with controls built from each device's capabilities
- Rooms, light groups, actions and WHEN / IF / THEN automations
- Several gateways, each its own Zigbee network, with backups and guided coordinator replacement
- Harden gateway security: SynBee checks and sets an SLZB gateway's protections with its login
- App users and the SynBee Android app: pairing by QR code, per-room and per-action access, use away from home when allowed
- App API described as an OpenAPI 3.1 document, generated and checked by tests
- Safety copies before upgrades: the database before each migration, Zigbee2MQTT data before each package upgrade
- History, energy, attention list and notifications; optional import from Tuya
