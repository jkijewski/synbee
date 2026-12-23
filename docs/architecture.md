# Architecture

How SynBee is put together. The reasons behind each part are in the [decision records](decisions/README.md).

## Processes

```
 DSM Package Center
        │ start-stop-status
        ▼
 ┌──────────────── supervisor (Node.js) ─────────────────┐
 │  MQTT broker (Aedes), 127.0.0.1:18830, password       │
 │        ▲                         ▲                    │
 │        │ MQTT                    │ MQTT               │
 │  ┌─────┴──────┐           ┌──────┴───────┐            │
 │  │    hub     │           │ Zigbee2MQTT  │── TCP ──▶ coordinator (e.g. SLZB-06M)
 │  └──┬──────┬──┘           └──────────────┘            │
 └─────┼──────┼──────────────────────────────────────────┘
       │      │
   :8090      :8443
   web, TLS   phone app, TLS
   home only  home, and away when allowed
```

- **Supervisor** (`hub/supervisor/`): starts the hub and Zigbee2MQTT, restarts them with backoff, runs the MQTT broker, writes logs and a health file ([0003](decisions/0003-supervisor-and-processes.md)).
- **Hub** (`hub/src/`): the web interface and its API, the app API, the database and the rule engine.
- **Zigbee2MQTT** (pinned in `hub/zigbee2mqtt/`): the radio stack, one per gateway ([0023](decisions/0023-device-sources.md)). Each talks to its coordinator over TCP and to the hub only over MQTT ([0002](decisions/0002-zigbee2mqtt-and-network-coordinator.md)).

## Hub modules

The hub is a modular monolith ([0015](decisions/0015-modular-monolith.md)): one module per area, each owning its tables.

| Area | Module | Owns |
| --- | --- | --- |
| Devices | `devices.ts` | `devices`, `channel_labels` |
| Rooms and photos | `rooms.ts` | `rooms`, `device_rooms`, the room column of `devices` |
| Light groups | `groups.ts` | `light_groups` |
| Actions | `actions.ts` | `actions`, `action_steps` |
| Rules | `rules.ts`, `rule-engine.ts`, `rule-match.ts`, `rule-describe.ts`, `rule-runs.ts`, `rule-durations.ts`, `rule-later.ts` | `rules`, `rule_runs`, `duration_timers`, `later_steps` |
| History | `history.ts` | `readings_raw`, `readings_5m`, `readings_1h`, `value_since` |
| Energy | `energy.ts` | `energy_daily`, `energy_counter` |
| Sensor groups | `sensor-groups.ts` | `sensor_groups`, `sensor_group_members` |
| Checks | `checks.ts` (evaluated by the rule engine; condition types in `conditions.ts`) | `checks` |
| Status tiles | `tiles.ts`, `status-tiles.ts`, `units.ts` | `device_tiles` |
| Notifications and alerts | `notifications.ts`, `chat-channel.ts` (Synology Chat), `alert-pause.ts` | `notifications` |
| Settings | `settings.ts` | `settings` |
| Admin sign-in | `auth.ts` | `users`, `sessions` |
| App members and phones | `members.ts`, `tls.ts` | `members`, `member_revoked_actions`, `member_revoked_rooms`, `member_hidden_tiles`, `member_phones`, `member_pairing_codes` |
| Gateways | `networks.ts`, `gateway.ts`, `coordinator.ts`, `backup.ts`, `zigbee-config.ts`, `network-backup.ts`, `gateway-web.ts` | files in the private folder, per gateway; the encrypted network backup in the share |
| Tuya import | `tuya-import.ts`, `tuya-export.ts` | (writes through the owners) |
| Related items | `related.ts` | (read model) |

- **Composition:** `index.ts` builds everything once. `server.ts` (web listener) registers the route files in `routes/`, one per area, which contain no SQL. `app-server.ts` is the app listener, with only the app API ([0021](decisions/0021-app-api.md)).
- **Ports and adapters** (`ports.ts`, [0023](decisions/0023-device-sources.md), [0028](decisions/0028-device-networks-as-adapters.md)): `DeviceControl` and `GroupControl` are what modules need from devices, in SynBee's own terms (`Device`, `DeviceGroup`); typed `DeviceEvents` (`state`, `button`, `availability`, `device-joined`, `gateway`) are how they hear from them. Each device network is an adapter folder in `adapters/`; each device source is one adapter instance: one Zigbee2MQTT bridge (`adapters/zigbee2mqtt/bridge.ts`) per gateway. The router (`device-sources.ts`) presents them as one to the core, which never imports an adapter. Tests use `test/fake-devices.ts`, and `test/second-network.test.ts` runs a made-up second network beside Zigbee.
- **The Zigbee2MQTT adapter** (`adapters/zigbee2mqtt/`): the bridge, Zigbee2MQTT's wire types (`wire.ts`) and their translation into SynBee's devices and groups (`devices.ts`), `exposes` flattened into the capability model (`exposes.ts`), remote `action` values as presses (`buttons.ts`), icons (`icons.ts`), friendly names, fades and colour fitting (`device-kinds.ts`), and `drivers/`: one device driver per model or family that needs something of its own, such as Tuya datapoint LED controllers and Tuya remotes ([0009](decisions/0009-device-commands.md)). Only the composition root and gateway management (`gateway.ts`, `routes/gateway.ts`, `routes/context.ts`) use the bridge directly.
- **Pure core,** shared with the web UI:
  - `exposes.ts`: SynBee's capability model, which every adapter translates its devices into ([0008](decisions/0008-device-capabilities-and-features.md));
  - `features/`: one module per kind of device property ([0008](decisions/0008-device-capabilities-and-features.md));
  - `button-press.ts`: remote button and press names;
  - `device-kinds.ts`: fades, colour conversion and safe retries ([0009](decisions/0009-device-commands.md));
  - `group-members.ts`: what a light group can hold (lights, switches, single channels of multi-channel switches), its controls, and each member's on/off and look ([0009](decisions/0009-device-commands.md));
  - `device-icons.ts`, `rule-match.ts` and `sun.ts` (sunrise and sunset, computed locally).
- **Watchers** (`device-watchers.ts`) record history and energy from device events, notify about alarms and a lost gateway, and run the hourly roll-up.
- `test/architecture.test.ts` checks these rules on every test run.

## Web interface

React, served by the hub from `hub/dist-web`, one page per area in `hub/web/src/`. The header lists Devices, Rooms, Actions, Automations (`rules/`), Groups (light groups and sensor groups), Checks and App users, and an Administration menu with Add devices, Import from Tuya, Gateway and Status. Data comes through `api.ts` and the `useApi` hook. Device controls and editors come from `web/src/features/`, which wrap the hub's feature modules. Pages open by address (`#devices/<ieee>`, `#actions/<id>`, `#sensors`, `#checks`, …). The header shows the gateway light and the notification bell.

## Data

| What | Where | Why |
| --- | --- | --- |
| Room photos, `hub-backup.db` (a daily copy of the database without the password hash, sessions, pairing codes and phone tokens) and `network-backup.synbee` (the Zigbee network and gateway settings, encrypted with the owner's passphrase) | `synbee` folder in the shared folder chosen at install | Backed up with DSM's tools; no unencrypted secrets |
| Hub database (`hub.db`): devices, rooms, actions, rules, history, and the admin password hash, sessions and phone token hashes | Package's private folder (`/var/packages/synbee/var/hub`) | Accounts not readable or changeable through a share |
| TLS key of both listeners, MQTT password, coordinator address, gateway web logins, the Synology Chat webhook | Package's private folder (`/var/packages/synbee/var/secrets`) | Not readable through a share |
| Safety copies before upgrades: `hub.db.before-v…` next to the database, Zigbee2MQTT data in `…/var/snapshots` | Last 3 of each; the database copies downloadable without secrets on the Status page | A way back from a bad upgrade |
| Zigbee2MQTT data: configuration with the network key, coordinator backup, device database | Package's private folder (`…/var/zigbee2mqtt`) | Every copy of the network key stays private |
| Logs | Package's private folder (`…/var/logs`), shown in the Status page with key lines hidden | |

See [0006](decisions/0006-data-and-secrets.md), [0007](decisions/0007-gateway-backup-and-replacement.md) and [0029](decisions/0029-nas-backups-include-the-zigbee-network.md).

## Security model

- **One listener (8090), HTTPS, home network only:** the hub's own key and certificate, plain HTTP only redirected; the home network is loopback, the NAS's own subnets and networks the owner adds, never a request through a proxy; home host names only (no DNS rebinding); same-origin changes only; owner sign-in (`Secure` cookie) for every API route except health and sign-in, checked on the matched route; the admin password set only in the package wizard ([0005](decisions/0005-home-network-only.md)).
- **App listener (8443):** TLS with the hub's own key, pinned by the app from the pairing QR code, its certificate renewed with the same key; only the app API, described in [`openapi/app-api.json`](../openapi/app-api.json); rate limits; a revocable token per paired phone, stored as a hash; nothing that changes configuration. From outside the home network only when the owner switches on "Using the app away from home" and allows that phone; pairing, with a one-time code, follows the same switch ([0020](decisions/0020-app-members-and-pairing.md), [0021](decisions/0021-app-api.md)).
- **Router:** the web port is never forwarded; the app port only for using the app away from home.
- **Gateways:** SynBee checks and hardens each SLZB gateway's own protections with its web login; switching one off needs the admin password again ([0007](decisions/0007-gateway-backup-and-replacement.md)).
- **Package:** runs as its own unprivileged user; the broker and Zigbee2MQTT listen on 127.0.0.1 only; secrets and the database outside every share.
- **Outgoing:** the Synology Chat webhook's certificate is pinned when saved, unless a CA vouches for it ([0025](decisions/0025-alerts-through-synology-chat.md)).
- **Risky actions:** unlocking asks first; downloading the network backup needs the admin password and a passphrase; changing the Zigbee channel needs a confirmation.

## How a button press becomes a light change

1. The remote's message reaches the coordinator; Zigbee2MQTT publishes it on MQTT.
2. The bridge turns it into a `button` event with a normalised press (`single_click`, …).
3. The rule engine matches enabled rules, checks their conditions and runs their steps.
4. A step calls `DeviceControl.command` or `GroupControl.groupCommand`. The bridge publishes the values, waits for the device's report (retrying once if safe) and the rule's history records the result.

## Repository layout

| Folder | Contents |
| --- | --- |
| `hub/src` | Hub service (TypeScript) |
| `hub/web` | Web interface (React) |
| `hub/supervisor` | Supervisor and Zigbee2MQTT settings |
| `hub/zigbee2mqtt` | Pinned Zigbee2MQTT (`package.json` and lockfile) |
| `hub/test` | Unit and integration tests (Vitest), with the Zigbee2MQTT simulator in `hub/src/sim` |
| `package/synbee-spk` | DSM package build: scripts, wizards, icons, `build.sh` |
| `openspec/specs` | Requirements per capability |
| `openapi` | The app API as an OpenAPI 3.1 document, generated from `hub/src/app-api-schema.ts` |
| `tools/tuya-export` | Read-only exporter of a Tuya configuration, for the import |
| `third-party/sources` | Source of the bundled GPL components |
