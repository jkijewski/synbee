# device-registry Specification

## Purpose

Keeps the hub's record of Zigbee devices: joining, names, rooms, capabilities, controls and readings.

How this is built and why: [0002](../../../docs/decisions/0002-zigbee2mqtt-and-network-coordinator.md), [0008](../../../docs/decisions/0008-device-capabilities-and-features.md), [0009](../../../docs/decisions/0009-device-commands.md), [0012](../../../docs/decisions/0012-rooms.md), [0014](../../../docs/decisions/0014-history-energy-notifications.md), [0027](../../../docs/decisions/0027-end-device-group-members.md), [0028](../../../docs/decisions/0028-device-networks-as-adapters.md).

## Requirements

### Requirement: First use
The owner SHALL sign in with the admin password chosen in the install wizard (see the [package spec](../dsm-package/spec.md)). The coordinator address SHALL come from the install wizard or be set later on the Gateway page, typed in or found on the network.

#### Scenario: No coordinator address at install
- **WHEN** the owner leaves the coordinator address empty in the install wizard
- **THEN** SynBee starts without Zigbee2MQTT, and the Gateway page asks for the address

### Requirement: Zigbee network key stays private
Each gateway's network SHALL have its own Zigbee network key, generated when the network is first made and kept in the package's private folder. It MUST NOT be shown in the hub UI, written to logs or stored in the repository, and SHALL leave the private folder only inside a backup encrypted with the owner's passphrase: a downloaded one, or `network-backup.synbee` in the shared folder.

#### Scenario: Looking for the key
- **WHEN** the shared folder, the hub UI, the logs and the repository are searched for the network key after setup and pairing
- **THEN** it isn't found, and `network-backup.synbee` can't be read without the passphrase

### Requirement: Joining only on request
The hub SHALL only allow device joining when the owner explicitly starts it, and only for a limited time, at most 30 minutes.

#### Scenario: Pairing window expires
- **WHEN** the owner opens a pairing window and the time limit passes
- **THEN** new devices can no longer join until another window is opened

### Requirement: New devices
A device that joins SHALL appear in the hub, and the owner SHALL be able to name it and assign it a room.

#### Scenario: Brand-new device joins
- **GIVEN** a pairing window is open
- **WHEN** a recognised device joins
- **THEN** it appears as a new device, ready to be named and assigned a room

### Requirement: Controls from device data
The hub SHALL build a device's controls, settings screen and action step options from the capabilities and options reported for it, with no per-device code in the hub's pages, actions and rules.

#### Scenario: Recognised device of a new type
- **WHEN** a recognised device with capabilities the hub hasn't seen before joins
- **THEN** its writable capabilities can be controlled and used in action steps, and its readable ones are shown

#### Scenario: Device settings
- **WHEN** the owner opens the settings of a device that reports options such as power-on behaviour or switch type
- **THEN** those settings appear and can be changed

### Requirement: Model quirks in device drivers
What a single device model does differently from its reported capabilities SHALL be handled by a device driver for that model, inside the adapter of its device network. The rest of the hub SHALL reach devices only through the adapter's common interface, so that rules, actions, groups and pages don't depend on Zigbee2MQTT or on a model.

#### Scenario: A light that needs special handling
- **GIVEN** a light model whose commands need special handling, described by its driver
- **WHEN** an action, a rule or the device page sets it
- **THEN** each of them sends the same command, and the driver adapts it for the light

### Requirement: Unrecognised devices are visible
The hub SHALL show when a device has joined but is not recognised or was not fully identified.

#### Scenario: Device missing from the database
- **WHEN** a device joins and no definition matches it
- **THEN** the hub marks it as unrecognised, showing its raw reported information, including model and manufacturer

### Requirement: Definitions stay current
The hub SHALL re-read device definitions whenever Zigbee2MQTT publishes a change, including after an update.

#### Scenario: Definition changes after an update
- **WHEN** Zigbee2MQTT publishes new definitions in which a device has gained a capability
- **THEN** the hub shows the new capability without a hub restart

### Requirement: Device state and commands
The hub SHALL show each device's current state and send commands to it.

#### Scenario: Commanding a channel
- **WHEN** a command turns on channel 1 of a registered switch
- **THEN** the device switches and the hub shows the new state

#### Scenario: Device is unreachable
- **WHEN** a command targets a device that does not respond
- **THEN** the hub reports the command as failed

### Requirement: Rooms
The hub SHALL keep a list of rooms, each with a name, an icon and a place in the order, and SHALL let the owner add, rename, reorder and delete them. On the Rooms page, each room SHALL have up and down arrows on its heading line to move it one place, and the order SHALL be used wherever rooms are listed, including the phone app. Rooms from a Tuya import SHALL be reused rather than duplicated.

#### Scenario: Imported rooms
- **WHEN** the owner imports a Tuya export with the rooms "gabinet" and "salon"
- **THEN** those two rooms exist once each, in Tuya's order, and importing again adds no rooms

#### Scenario: Duplicate name
- **WHEN** the owner adds or renames a room to a name another room has
- **THEN** the hub refuses it

### Requirement: One main room per device
Each device SHALL have at most one main room. The device list SHALL be grouped by main room in the rooms' order, with devices without a room in their own group, and the device page and "Add devices" SHALL offer a single choice of room.

#### Scenario: Choosing a room while adding devices
- **WHEN** a device joins and the owner picks "salon" next to it on the "Add devices" page
- **THEN** "salon" becomes its main room and the device list shows it under that room

### Requirement: Extra rooms
A device SHALL optionally be shown in rooms besides its main room. Those rooms SHALL list it as well, and the main room SHALL stay unchanged. Wherever a device that is in more than one room is listed, in the device list, on the Rooms page and in the device page's header, its rooms SHALL be shown next to it as links, the main room first and marked as main. A device in a single room SHALL show nothing extra.

#### Scenario: A light for two rooms
- **GIVEN** a hall light whose main room is "hall"
- **WHEN** the owner also shows it in "salon"
- **THEN** it is listed under "hall" and under "salon", and in both places shows the rooms "hall" (main) and "salon" as links

#### Scenario: Extra room becomes the main room
- **WHEN** the owner makes one of a device's extra rooms its main room
- **THEN** that room is no longer listed among its extra rooms

### Requirement: Deleting a room
Deleting a room SHALL move the devices whose main room it was to another room the owner chooses, or leave them without a room, and SHALL drop it from every device's extra rooms.

#### Scenario: Deleting with a move
- **WHEN** the owner deletes "gabinet" and chooses to move its devices to "salon"
- **THEN** those devices have "salon" as their main room

### Requirement: Rooms organise, groups switch
Rooms SHALL NOT be targets of actions or rules, and changing a device's rooms SHALL NOT change what any action or rule does. Editors SHALL group device choices by main room. The Rooms page SHALL offer to create a light group from the lights whose main room a room is.

#### Scenario: Light group from a room
- **GIVEN** three joined bulbs whose main room is "salon"
- **WHEN** the owner chooses to make a light group of the room's lights
- **THEN** a light group named "salon" with those three bulbs is created

### Requirement: Moving devices between rooms
Each device listed in a room SHALL have a menu to move it to another main room, existing or new, and to remove it from that room. Removing it from its main room SHALL leave it "Not assigned"; removing it from an extra room SHALL remove only that extra room. Devices that are not assigned SHALL be listed last, under "Not assigned", when there are any. Several devices SHALL be movable at once.

#### Scenario: Remove from the main room
- **WHEN** the owner removes "biurko robocze" from its main room "gabinet"
- **THEN** it is listed under "Not assigned", at the end of the device list and of the Rooms page

#### Scenario: Remove from an extra room
- **GIVEN** the Wireless Switch with main room "gabinet", also shown in "salon"
- **WHEN** the owner removes it from "salon"
- **THEN** its main room is still "gabinet"

#### Scenario: Moving several devices
- **WHEN** the owner selects the three bulbs and moves them to "salon"
- **THEN** all three have "salon" as their main room, and keep their extra rooms

### Requirement: Adding devices to a room
Next to "Move to room…", each device's menu and the selection of several devices SHALL offer "Add to room…", which adds a room without changing the main room; for a device without a main room, the added room SHALL become its main room. Each room on the Rooms page SHALL offer "Add devices…" to choose devices to add to it in the same way.

#### Scenario: Adding a remote to a second room
- **GIVEN** the Wireless Switch with main room "gabinet"
- **WHEN** the owner adds it to "salon"
- **THEN** its main room is still "gabinet", and it is also shown in "salon"

#### Scenario: Adding a device that has no room
- **WHEN** the owner adds a "Not assigned" device to "salon"
- **THEN** "salon" becomes its main room

### Requirement: Room colours
Each room SHALL have a soft colour, used as a tint and an edge on its sections and cards and on its chips, readable in light and dark mode. The owner SHALL be able to choose a palette colour or an own colour, and to go back to automatic.

#### Scenario: Own colour
- **WHEN** the owner chooses a green for "gabinet"
- **THEN** its sections, cards and chips are tinted green, in the web interface and in the app

### Requirement: Automatic room colours
A room without a chosen colour SHALL get one picked automatically to differ in hue from the other rooms' colours. It SHALL be picked once and kept by the hub, so that reordering, adding or deleting rooms, or choosing another room's colour, never changes it.

#### Scenario: Two rooms
- **GIVEN** the rooms "gabinet" and "salon" without chosen colours
- **THEN** their sections have clearly different tints

#### Scenario: Rooms reordered
- **WHEN** the owner moves "salon" before "gabinet" and adds the room "kuchnia"
- **THEN** "salon" and "gabinet" keep their colours

### Requirement: Room photos
The owner SHALL be able to add, replace and remove a photo for each room. The photo SHALL be scaled before it is stored, to a square thumbnail and a phone-sized picture, with its rotation applied and all metadata, including location, removed; the original SHALL NOT be kept. The thumbnail SHALL be shown next to the room's name, and the larger picture SHALL open from it. Photos SHALL be served only to signed-in users.

#### Scenario: Photo from a phone
- **WHEN** the owner adds a 12 MB phone photo taken upright with location data
- **THEN** the hub stores a 192 px square thumbnail and a picture of at most 1080 px, both upright and without location data

### Requirement: Device features
Each device property SHALL be handled by a feature module chosen from Zigbee2MQTT's exposes, which decides how it is shown, controlled, edited in actions and rules, compared, validated, confirmed and imported from Tuya. A property no module claims SHALL be handled by a generic module for its type and SHALL NOT be an error. Adding a feature kind SHALL need only a new module, a registry entry and a test.

#### Scenario: Brightness in percent
- **WHEN** a bulb reports brightness 128 of 254
- **THEN** its page shows 50 % on a dark-to-bright slider, and setting 50 % sends 127 or 128

#### Scenario: Tolerance
- **WHEN** the hub asks for brightness 128 and the bulb reports 129
- **THEN** the command counts as done

#### Scenario: New reading
- **WHEN** a device exposes a numeric property no module claims
- **THEN** it is shown as a plain number and can still be used in rules

### Requirement: Light controls
Lights SHALL offer on/off, brightness in percent, white temperature in Kelvin on a warm-to-cold gradient slider, colour from a picker with favourites, a separate white channel's brightness in percent where the light has one, a fade time defaulting to 1 second, and "change by" steps (brighter, dimmer, warmer, colder), for single lights and for light groups. A colour, brightness, white brightness or white temperature without an on/off value SHALL also switch the light on.

#### Scenario: Dim a group
- **WHEN** an action has the step "Living room lights: brightness down by 20 %"
- **THEN** each light in the group gets 51 dimmer with a 1 second fade

#### Scenario: Colour on a light that is off
- **GIVEN** "salon półka" is off
- **WHEN** the owner chooses red for it
- **THEN** it turns on in red

### Requirement: Fades only where the device has one
A fade SHALL be sent only to devices whose Zigbee2MQTT definition offers it (the `transition` option), and dropped from commands to others instead of failing them. Action and rule editors SHALL offer a fade only for such devices, and for light groups only when every member has one.

#### Scenario: Tuya LED controller
- **WHEN** an action sets "salon regał", a Skydance WZ5, to 40 % brightness
- **THEN** the editor shows no fade, and the command is sent without one and succeeds

### Requirement: Light groups
A light group SHALL be a Zigbee2MQTT group with a name shown in the hub, usable in actions, automations, conditions, rooms and status tiles, and switched from its own card. A group imported from Tuya SHALL exist in the hub, with the devices it probably holds, until it is created in Zigbee2MQTT once its devices have joined.

#### Scenario: New group
- **WHEN** the owner makes the group "salon" of two joined bulbs
- **THEN** Zigbee2MQTT has the group "salon" with both bulbs, and the hub lists it with its controls

#### Scenario: Imported group waits for its bulbs
- **GIVEN** the group "salon światła" imported from Tuya, whose bulbs have not joined yet
- **WHEN** the owner tries to switch it
- **THEN** it is refused as not created yet, and once the bulbs have joined the owner can create it with them

### Requirement: Editing a light group
Each created group's card SHALL offer Edit, which changes its name and its members in one place, and SHALL let the owner remove a member or add one directly on the card. A name SHALL be 1 to 60 characters and SHALL NOT be another group's. A member that doesn't answer a membership change SHALL be named in the error, and the other changes SHALL still be made.

#### Scenario: Name and members at once
- **WHEN** the owner edits "salon", renames it "Salon główny", adds a bulb and saves
- **THEN** the group has the new name and three bulbs

#### Scenario: Name taken
- **WHEN** the owner renames "salon" to "kuchnia", the name of another group
- **THEN** the rename is refused, and "salon" keeps its name

#### Scenario: Member out of reach
- **WHEN** the owner adds two lights to a group and one of them is powered off
- **THEN** the other is added, and the error names the one that is off

### Requirement: A renamed group stays the same group
Renaming a group SHALL keep its id, so the actions, automations, conditions, rooms and tiles that use it SHALL keep working and show the new name. A group created in Zigbee2MQTT SHALL be renamed there to the ASCII form of the new name, on every gateway it has lights on, and SHALL keep its Zigbee2MQTT id and members; while Zigbee2MQTT is not connected, its rename SHALL be refused. A group not created yet SHALL be renamed in the hub only.

#### Scenario: Action keeps its group
- **GIVEN** the action "salon on" switches on the group "salon"
- **WHEN** the owner renames the group "Salon główny"
- **THEN** Zigbee2MQTT's group is named "salon_glowny", and "salon on" shows "Salon główny" and switches its lights on

### Requirement: Group commands
A group command SHALL be one Zigbee group message, except when a member is a Tuya datapoint device (`TS0601`): then each member SHALL get its own part of the command and confirm it, and the error SHALL name the members that didn't.

#### Scenario: Colour on a group of LED controllers
- **GIVEN** "Living room lights" with three WZ5 LED controllers
- **WHEN** the owner chooses blue for the group
- **THEN** all three turn blue, each confirmed

### Requirement: End-device members get their part directly
A member that is a Zigbee end device, which never hears a group message, SHALL also get its part of every group command sent to it, one message per device, without waiting for its confirmation. Zigbee2MQTT's assumed ("optimistic") state after a group command SHALL NOT be taken as the end device's answer.

#### Scenario: Wall switch without neutral in a group
- **GIVEN** a group with the right channel ("Sufit") of an Aqara H1 no-neutral double rocker, an end device
- **WHEN** the owner switches the group off
- **THEN** the group message goes out, the switch gets "right channel off" sent to it, and Sufit switches off

#### Scenario: Routers get only the broadcast
- **GIVEN** a group of two mains-powered bulbs and the H1's right channel
- **WHEN** the owner switches the group on
- **THEN** one group message goes out, and only the H1 gets a message of its own

### Requirement: Light group members
A light group's members SHALL be lights, on/off switches and plugs, and single on/off channels of multi-channel switches. A channel SHALL be a member by its Zigbee endpoint, found from Zigbee2MQTT's endpoint names, and a channel without an endpoint of its own SHALL NOT be offered. A channel SHALL be shown as "<device> · <channel>", with the owner's channel label, else Zigbee2MQTT's channel name. Members SHALL be added, removed and matched by device and endpoint, up to 50 in a group.

#### Scenario: Group of a switch's channels
- **GIVEN** the 3-channel switch "biurko komputerowe" with channels labelled spot, LED and regał
- **WHEN** the owner makes a group of its three channels
- **THEN** the group lists "biurko komputerowe · spot", "biurko komputerowe · LED" and "biurko komputerowe · regał"

#### Scenario: Removing one channel
- **WHEN** the owner removes "biurko komputerowe · LED" from that group
- **THEN** only the LED channel leaves the group, and spot and regał stay

### Requirement: Light group controls
A group SHALL offer every setting any of its members has (on/off, brightness, colour, white temperature), with the ranges of all members together. On/off SHALL go to every member. Any other setting SHALL go only to the members that have it, with the on/off that comes with it, and members without it SHALL NOT change. The group's card on the web Groups page SHALL show, for each setting, which members take it, or "all".

#### Scenario: Plain and dimmable light
- **GIVEN** a group of a plain on/off light and a dimmable light, both off
- **WHEN** the owner switches the group on, then sets its brightness to 30 %
- **THEN** both lights switch on, and only the dimmable light dims to 30 %

#### Scenario: Colour leaves relays alone
- **GIVEN** a group of a colour bulb that is off and two channels of "biurko komputerowe" that are off
- **WHEN** the owner chooses red for the group
- **THEN** the bulb switches on in red, and both channels stay off

#### Scenario: Who takes what
- **WHEN** the owner opens the group of a colour bulb and a dimmable white light
- **THEN** its card shows on/off for all, brightness for both lights, and colour for the colour bulb only

#### Scenario: Switch channels only
- **WHEN** the owner switches off the group of the three channels of "biurko komputerowe"
- **THEN** the group offers only on/off, and all three channels switch off

### Requirement: Each member takes only its part
When a setting other than on/off isn't for every member, the group message SHALL carry no on/off: a brightness SHALL switch on only the lights that dim, and for a colour or white temperature the lights that take it and are off SHALL be switched on one by one before the setting goes to the group. A Tuya datapoint member SHALL get only the values it takes.

#### Scenario: Brightness leaves the plain light alone
- **GIVEN** a group of a plain on/off light and a dimmable light, both off
- **WHEN** the owner sets the group's brightness to 30 % without switching it on first
- **THEN** only the dimmable light switches on, at 30 %, and the plain light stays off

### Requirement: A missed command is sent once more
A command that isn't confirmed in time SHALL be sent once more, if that can't apply twice: a toggle SHALL be repeated as the value it was meant to reach, and relative changes SHALL NOT be repeated. If it still isn't confirmed, the command SHALL fail.

#### Scenario: Toggle missed
- **WHEN** "salon półka" misses a toggle from on to off
- **THEN** the hub sends "off" once more, and reports success when the light confirms it

### Requirement: Reading a device again
For a device that joined but wasn't recognised or not fully read, the device page SHALL offer to read its details again (Zigbee2MQTT's interview).

#### Scenario: Unrecognised after joining
- **WHEN** a device shows as unrecognised after joining, and the owner reads its details again while it's awake
- **THEN** it is recognised, with its controls

### Requirement: Availability after a rename
A device's online or offline state SHALL survive its rename, including the hub's own rename of a newly joined device.

#### Scenario: Joined and renamed
- **WHEN** a device joins and the hub renames it to "salon półka"
- **THEN** it shows as online, not offline

### Requirement: Settings and diagnostics
Device features that Zigbee2MQTT marks as settings (`config`) or diagnostics (`diagnostic`) SHALL be shown in separate collapsible sections after the device's controls, and SHALL be offered in rule and action editors only on request or when already used. Numeric values SHALL respect the device's minimum, maximum and step.

#### Scenario: Radiator valve
- **WHEN** the owner opens a radiator valve with a 0.5 °C setpoint, a child lock and a battery level
- **THEN** the setpoint is a control that steps by 0.5, the child lock is under Settings, and the battery under Diagnostics
- **AND** a setpoint of 21.3 is refused

### Requirement: Sensor words and attention
Yes/no sensors SHALL be shown with words of their meaning (Open / Closed, Motion / Clear, Wet / Dry, Smoke / Clear, Detected / Clear, Low / OK), in device pages and rule editors. Alarms (leak, smoke, carbon monoxide, gas), warnings (tamper, low battery, a lock not fully locked) and offline devices SHALL be listed in a "Needs attention" list on the Devices page, alarms first.

#### Scenario: Leak
- **WHEN** a water leak sensor reports a leak
- **THEN** the Devices page shows "Needs attention" with an alarm: "Water leak: Wet", linking to the sensor

### Requirement: Refresh
For devices whose features can be read on request, the device page SHALL offer Refresh, which asks the device for its current values and shows them, or says that the device didn't answer.

#### Scenario: Refreshing a plug
- **WHEN** the owner presses Refresh on a smart plug's page
- **THEN** the plug is asked for its current values, and the page shows what it answers

#### Scenario: No answer
- **WHEN** the device is off or out of range and the owner presses Refresh
- **THEN** the page says that the device didn't answer

### Requirement: Lock safety
Door locks SHALL be shown as Locked / Unlocked. Unlocking from the device page SHALL ask for confirmation, and the command API SHALL refuse an unlock without it. Action and rule steps that unlock SHALL show a warning in their editors.

#### Scenario: Unlock
- **WHEN** the owner presses Unlocked on the front door lock
- **THEN** the hub asks "This unlocks the door. Unlock it?" and unlocks only on yes

### Requirement: Reading history
The hub SHALL keep numeric and yes/no readings raw for 7 days, as 5-minute averages for 90 days and as hourly averages for 2 years, configurable, with a cap on raw readings, and SHALL show them as graphs for 24 hours, 7 days, 30 days and a year.

#### Scenario: A day of temperatures
- **WHEN** the owner opens a thermometer's graph for 24 hours
- **THEN** it shows every reading of that day

#### Scenario: A year of temperatures
- **WHEN** the owner opens the same graph for a year
- **THEN** it shows hourly averages

### Requirement: Energy totals
For devices with an energy counter, the hub SHALL count kWh per day from the counter's increases, ignoring restarts, replaced devices and implausible jumps, and SHALL show today, this month and the last month per day, for each device and in total.

#### Scenario: Plug restarted
- **GIVEN** a plug whose counter read 12.4 kWh
- **WHEN** it loses power and its counter starts again from 0, then reaches 0.3 kWh
- **THEN** today's total grows by 0.3 kWh, not by a negative amount

### Requirement: Notification inbox and alarms
The web interface SHALL show unread notifications on a bell, red when an alarm is unread, and list them with links to the device or rule. Leak, smoke, carbon monoxide and gas alarms SHALL notify when they start, unless the owner turns that off.

#### Scenario: Leak
- **WHEN** a leak sensor reports water
- **THEN** an alarm notification is sent, and the bell turns red until it is read
