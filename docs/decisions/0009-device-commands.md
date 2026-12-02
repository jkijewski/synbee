# 0009. How commands are sent and confirmed

## Context

Real devices differ from their descriptions. Some lights can't fade, Tuya "datapoint" devices (model `TS0601`) can't take colour or brightness as a group broadcast, devices now and then miss a message, and some lights store a colour sent while off without lighting up.

## Decision

- **A command is confirmed by the device's report,** within a timeout, with each feature's tolerance. A silent device counts as a failure.
- **One retry when a confirmation is missed,** only in a form that can't apply twice: a toggle is repeated as the value it was meant to reach, and relative changes ("brighter by 20 %") are never repeated.
- **Fades only where the device has one** (its definition offers the `transition` option). Otherwise the fade is dropped from the command, and editors don't offer it. Groups offer a fade only when every member has one. The default fade is 1 second.
- **Light groups are Zigbee groups,** switched by one broadcast. When a member is a Tuya datapoint device, each member gets the command itself, with only the settings it supports, and the error names the members that didn't confirm.
- **Group members** are added and removed on the group's card. Each change is a message to the device; one that is off or out of range is named in the error, and the others still change.
- **A group member is a light, a switch or plug, or one channel of a multi-channel switch** (`group-members.ts`). A channel is the device's Zigbee endpoint, found through the endpoint names in Zigbee2MQTT's device list (`l2` is endpoint 2 on a Tuya 3-gang switch, but the number is never guessed from the name); a device that puts every channel on one endpoint can't have its channels in a group. Members are matched by device and endpoint; a member chosen without an endpoint is the whole device, whatever endpoint it joined with. Channels are shown as "device · channel", with the owner's channel label.
- **A group's controls follow its members:** a light's controls (brightness, colour, white temperature) when any member is a light, on/off only otherwise. Switches and channels take a group's on/off as their own (`state_<channel>` for a channel), and a look as "on": a light's look goes out as one level command, which relays don't take, so it is followed by a plain "on" broadcast when the group has switches. A group's look in words and its status in conditions read each channel's own on/off.
- **Commands fit how a device takes them.** A light whose colour is only hue and saturation (`color_hs`) gets a hex colour converted to hue and saturation. A Tuya datapoint light (Skydance WZ5) handles colour, white temperature and both brightnesses with one Zigbee2MQTT converter, which runs once per message, and it ignores a change between colour and white while it is off. It also ignores a colour or white temperature identical to the one it has stored, and then stays in its other mode. So it gets, each in a message of its own: "on" first (skipped when it is already on), then a slightly different colour or white temperature and then the wanted one, then colour and its brightness, or white temperature and the white channel's brightness (a brightness asked together with a white temperature means the white one).
- **Tuya datapoint lights are paced.** Zigbee2MQTT confirms their commands at once from its own cache, so confirmation can't tell when the light has applied a part. The parts go 600 ms apart (700 ms after "on"), and the lights of a group are switched together, each with its own paced messages, 100 ms apart.
- **Light settings switch the light on:** a colour, brightness, white brightness or white temperature without an on/off value also turns the light on.
- **Availability** counts only "online" and "offline", and survives a device's rename.

## Consequences

- A group of Tuya datapoint lights doesn't change in one radio message; its lights may change a fraction of a second apart.
- A command to a device that misses messages can take up to twice the confirmation time before it fails.
