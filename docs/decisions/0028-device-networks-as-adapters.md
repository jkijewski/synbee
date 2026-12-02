# 0028. Device networks as adapters

## Context

SynBee drives Zigbee devices through Zigbee2MQTT. Other device networks will follow, such as Matter over Thread or Wi-Fi, each with its own controller, device descriptions and naming. Rules, actions, rooms, light groups, history, the web interface and the app should work with any of them unchanged, and adding a network should not mean changing the core.

## Decision

- **The ports speak SynBee's language, not a network's** (`hub/src/ports.ts`). The core sees:
  - `Device`: `id`, `name` (its name in its own network), `network` (such as `zigbee`), `role` (`coordinator`, `router`, `end-device` or `other`), `supported`, `interviewed`, `definition`, the `modelId` and `manufacturer` an unrecognised device reports, and its `endpoints` (channels, by number, with their names).
  - `DeviceDefinition`, for a recognised device: `model`, `vendor`, `description`, its `capabilities` in SynBee's capability model, the button `events` it can send, whether it `fades` (takes a `transition`), and the `icon` the hub shows unless the owner chose one.
  - `DeviceGroup`: `id`, `name`, and `members` as `{ deviceId, endpoint }`.
  - `DeviceControl`, `GroupControl` and `DeviceEvents` ([0015](0015-modular-monolith.md)) take and carry a `deviceId`.
- **Device ids keep the registry's form.** A Zigbee device's id is its IEEE address, exactly as before, so the database, the web API and the app API are unchanged. The registry, rules, actions, light groups, sensor groups and tiles accept ids of the form `0x` followed by 16 hexadecimal digits. A network whose devices have other ids maps them into that form (Matter's operational node ids are 64-bit) or widens those checks in one change of its own.
- **SynBee's capability model is its own** (`hub/src/exposes.ts`, [0008](0008-device-capabilities-and-features.md)): a flat list of properties, each with a type, readable and writable flags, range, step, unit, choices, endpoint and category. Its shape comes from Zigbee2MQTT's `exposes`. Every adapter translates its devices into it, using the property names the feature modules know (`state`, `brightness`, `color_temp`, `color`, `temperature`, `occupancy`, …), and the feature modules, commands, groups, rules, history and the user interfaces work only on it.
- **Each network is an adapter folder** under `hub/src/adapters/`. Zigbee2MQTT's is `adapters/zigbee2mqtt/`:
  - `bridge.ts`: `ZigbeeBridge`, which implements the ports over MQTT for one Zigbee2MQTT (one gateway), and offers pairing and bridge information to gateway management;
  - `wire.ts`: Zigbee2MQTT's device and group descriptions (`Z2mDevice`, `Z2mGroup`);
  - `devices.ts`: the translation of those into `Device` and `DeviceGroup`; a device's id is its IEEE address and its role comes from Zigbee2MQTT's device type;
  - `exposes.ts`: Zigbee2MQTT's `exposes`, flattened into the capability model;
  - `buttons.ts`: remote `action` values as button presses;
  - `icons.ts`: the icon from the kinds of features a device exposes;
  - `device-kinds.ts`: friendly names, the `transition` option, and colour fitting for Zigbee2MQTT's converters;
  - `drivers/`: per-model drivers for Zigbee devices ([0009](0009-device-commands.md)).
- **The router joins the adapters** (`device-sources.ts`, [0023](0023-device-sources.md)): each source is one adapter instance behind the ports, and the core sees them all as one.
- **What stays outside the core:** the adapters, the simulator (a stand-in Zigbee2MQTT), the composition root (`index.ts`, which builds the adapters and the router), and Zigbee gateway management, which uses the bridge itself for pairing, bridge information and gateway health: `gateway.ts` and the gateway routes with their context (`routes/gateway.ts`, `routes/context.ts`). The other gateway modules (`networks.ts`, `coordinator.ts`, `backup.ts`, `slzb.ts`, `gateway-hardening.ts`, `gateway-web.ts`) manage Zigbee gateways and Zigbee2MQTT's files without the adapter.
- **Checked by a test:** `hub/test/architecture.test.ts` fails when the core imports from `adapters/`, or when Zigbee2MQTT's wire names (`Z2mDevice`, `ieee_address`, `friendly_name`, …) appear outside its adapter and the simulator. `hub/test/second-network.test.ts` runs a made-up second network beside a Zigbee one: commands, state and button events, a light group across both networks, a rule and the device routes.

## How to add a device network adapter (such as Matter)

1. Make a folder `hub/src/adapters/<network>/` with a class that implements `DeviceControl` and `GroupControl` (`ports.ts`) and emits `DeviceEvents`.
2. Keep the network's own types and naming inside the folder, and translate its devices into `Device`: an id in the registry's form, a `network` name, a role, and a `definition` with capabilities in the capability model, button events, `fades` and an icon. Use the property names the feature modules recognise, so controls, editors and rules work at once.
3. Emit `state` with every report (the whole known state, the previous one and the changed keys), `button` with the press mapped to `ButtonPress` where it can be, `availability`, `device-joined` for a new device after adding it to the registry, and `gateway` when the controller comes or goes.
4. Map groups to `DeviceGroup`. A network without groups can command members one by one in `groupCommand`.
5. Create the adapter in `index.ts` and register it with `DeviceSources` under its own source id.
6. Put anything that manages the network's controller (its setup, pairing, backups) in its own module and routes, listed next to gateway management in `architecture.test.ts`.
7. Test the adapter on its own, and add it to a test like `second-network.test.ts`. Model-specific code goes in the adapter's own drivers.

## Alternatives considered

- **Keep Zigbee2MQTT's types in the ports.** Each new network would have to dress its devices up as Zigbee2MQTT devices.
- **A new capability model.** The Zigbee2MQTT-derived one already describes lights, switches, sensors, locks, covers and climate, and the features and the app are built on it; changing it would change every API.
- **Network-qualified ids** (`zigbee:0x…`). They would change the database and both APIs; the registry's form fits Zigbee and Matter.

## Consequences

- A network is added by writing its adapter and registering it; rules, actions, groups, rooms, history and the user interfaces need no change.
- Some names keep their Zigbee history: the database column `light_groups.z2m_id`, the web API's `z2mName` on light groups and `ieee` for a device's id, and the rule engine's dependency named `zigbee`.
