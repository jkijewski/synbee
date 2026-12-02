# 0027. End-device group members get their part of a group command directly

## Context

A light group is a Zigbee group, switched by one broadcast ([0009](0009-device-commands.md)). A broadcast reaches only the devices that listen all the time: routers, such as mains-powered bulbs, relays and plugs. An end device sleeps between polls and fetches the messages addressed to it from its parent when it wakes; a broadcast is never kept for it. Some wall switches are end devices although they switch a light, such as the Aqara H1 no-neutral double rocker. Such a switch accepts group membership, and Zigbee2MQTT lists it as a member, but it never acts on the group's broadcast.

Zigbee2MQTT then reports the group, and each member, as switched: by default it assumes that a group command worked (its "optimistic" state) and publishes the new state for the members without any report from them. On the real network, "Komputerowy all" off switched off the TS0003 channels but not "Sufit", the right channel of an H1, while both Zigbee2MQTT and SynBee showed Sufit as off.

## Decision

- **Each end-device member also gets its part of a group command sent to it,** alongside the broadcast: the values it takes ([0009](0009-device-commands.md): each member takes only what it can do), a channel as its own `state_<channel>`, one message per device even when several of its channels are in the group. Routers still get only the broadcast.
- **End devices are told by Zigbee2MQTT's device type** (`EndDevice`), from its device list, not by model.
- **No wait for confirmation,** like the broadcast: group commands are not confirmed, and a sleeping device may answer only when it next wakes.
- **Zigbee2MQTT's optimistic group state is not taken as an answer.** SynBee does not count it as proof that a member switched; what it relies on for an end device is the message sent to the device itself, which the device acts on and reports.
- The simulator delivers group broadcasts only to routers, so tests see what the real network does.

## Alternatives considered

- **Leave end devices out of groups.** Simple, but a wall switch's channel is exactly what owners want in a group with the lights it switches.
- **Send the whole group command member by member.** Every member would get its own message, as Tuya datapoint groups do, and the lights would no longer change together in one radio message.
- **Turn off Zigbee2MQTT's optimistic state for groups.** The shown state would no longer claim a change that didn't happen, but the end device would still not switch; and many lights don't report a change made by a broadcast unless reporting is set up, so their shown state would stay wrong instead.
- **Bind the switch to the group.** Binding makes a switch's own button control a group; it doesn't make the switch receive the group's commands.

## Consequences

- A group with end-device members sends one more message per such device. An end device switches when it next polls its parent, usually within a second or two, so it may change a moment after the lights.
- Until an end device reports, SynBee may show Zigbee2MQTT's optimistic state for it.
