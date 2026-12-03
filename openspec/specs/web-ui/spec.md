# web-ui Specification

## Purpose

Cross-cutting rules for the hub's web interface: how items link to each other, what is shown as related, and how deletion warns.

How this is built and why: [0013](../../../docs/decisions/0013-related-items.md).

## Requirements

### Requirement: Linked names
Wherever the web interface names a device, action, automation, light group or room, the name SHALL be a link to that item's own page, including in room lists, light groups, "Add devices", action and automation lists and summaries, related lists and the import report. Each item's page SHALL open from its own address.

#### Scenario: From a light group to a bulb
- **WHEN** the owner clicks "salon regał" among the members of the light group "Living room lights"
- **THEN** the page of the device "salon regał" opens

### Requirement: Related items
The pages of a device, an action and an automation SHALL list the related devices, light groups, actions and automations, each linked. Indirect links SHALL be included and labelled with what they go through ("via light group X", "via action Y"). For automations, each link SHALL show its role: trigger, condition or target. Drafts and disabled automations SHALL be listed and marked. All of these lists SHALL come from one dependency index in the hub.

#### Scenario: Device used through an action
- **GIVEN** an automation where Wireless Switch button 1 runs the action "Desk spot", which toggles channel 1 of "biurko robocze"
- **WHEN** the owner opens "biurko robocze"
- **THEN** the action is listed as switching it, and the automation is listed as a target "via action Desk spot", marked as a draft if it is one

#### Scenario: Remote's automations
- **WHEN** the owner opens the Wireless Switch
- **THEN** its automations are listed with the role "trigger"

### Requirement: Delete warnings
Deleting a device, a light group or an action SHALL first show what uses it directly, from the same dependency index, and SHALL proceed only when the owner confirms. Forgetting a joined device SHALL ask it to leave the Zigbee network; forgetting one that hasn't joined SHALL only remove its entry.

#### Scenario: Deleting a used action
- **WHEN** the owner deletes the action "Desk spot", which an automation runs
- **THEN** the warning names that automation before anything is deleted

### Requirement: Actions and automations by room
The Actions and Automations lists SHALL be grouped by room like the device list, in the rooms' order. An action or automation SHALL appear under every room of the devices it uses, whether as trigger, condition or target, directly or through a light group, sensor group, check or action, and under the room a sensor group or check it uses is shown in. Actions and automations SHALL NOT be moved between rooms; their devices' rooms decide.

#### Scenario: Remote button rule
- **GIVEN** a rule where the Wireless Switch in "gabinet" runs an action switching "biurko robocze" in "gabinet"
- **THEN** the rule is listed under "gabinet"

#### Scenario: Device moves
- **WHEN** the owner moves "biurko robocze" to "salon"
- **THEN** the actions that switch it are listed under "salon" without being edited

### Requirement: Several rooms, or none
An action or automation under more than one room SHALL show those rooms as links. One that uses no device and no sensor group or check with a room SHALL appear under "Not assigned".

#### Scenario: Everything off
- **WHEN** the action "Everything off" switches lights in "salon" and "gabinet"
- **THEN** it is listed under both, each time with links to "salon" and "gabinet"

#### Scenario: Notification only
- **WHEN** a rule only sends a notification at 7:00
- **THEN** it is listed under "Not assigned"

### Requirement: A room's light groups, actions and automations
Each room on the Rooms page SHALL list, one per line and under separate headings with counts, the light groups, actions and automations that use its devices, as links from the dependency index, naming the room's devices each goes through and marking drafts and disabled automations.

#### Scenario: Living room
- **GIVEN** draft actions "Living room red" and "Living room lights on" on the light group of the three living room bulbs
- **WHEN** the owner opens the Rooms page
- **THEN** "Living room" lists both actions, marked as drafts

### Requirement: Folding rooms
On the Devices, Actions, Automations and Light groups pages, each room's part of the list, including "Not assigned", SHALL fold to its heading and unfold again when the owner clicks the heading or its arrow, except on the room's name, which still opens the room. A folded room SHALL show how many items it holds. Each page SHALL remember its folded rooms in the browser between visits, apart from the other pages; a link to a light group SHALL unfold its rooms.

#### Scenario: Folded after a visit
- **GIVEN** the owner folded "Hall" on the Devices page
- **WHEN** they open the Devices page again later in the same browser
- **THEN** "Hall" is still folded, showing its number of devices, and "Hall" on the Actions page is not

### Requirement: Light groups by room
The Light groups list SHALL be grouped by the rooms of each group's devices, like actions and automations, with "Not assigned" for groups without devices, and SHALL NOT allow moving groups between rooms.

#### Scenario: Group across two rooms
- **GIVEN** the group "Parter" with bulbs in "salon" and "kuchnia"
- **WHEN** the owner opens Groups → Light groups
- **THEN** "Parter" is listed under "salon" and under "kuchnia"

### Requirement: Light groups named
Wherever an action or automation targets a light group, the group SHALL be shown by its name, as a link to that group, and SHALL show its new name once it is renamed.

#### Scenario: Group step
- **GIVEN** an action with a step on the group "salon"
- **WHEN** the owner renames the group "Salon główny" and opens the action
- **THEN** the step shows "Salon główny", linking to the group

### Requirement: Bootstrap look
The web interface SHALL use Bootstrap 5 components for its controls and layout: buttons (small, outlined for secondary actions), button groups and toolbars, badges, cards, form controls, navigation pills and tables, served from the hub with no internet access needed. Room colours and Material Symbols icons SHALL be kept. The interface SHALL follow the system's light or dark setting.

#### Scenario: Dark mode
- **WHEN** the computer is set to dark mode
- **THEN** the web interface is dark, with the same room colours and icons

### Requirement: Aligned controls
Buttons in one row SHALL be aligned and of the same height, buttons next to labelled fields SHALL line up with the fields, and badges SHALL keep a small gap from the name they follow.

#### Scenario: Room card toolbar
- **WHEN** the owner opens the Rooms page at desktop or phone width
- **THEN** each room's buttons form one aligned row, wrapping cleanly on a phone

### Requirement: Step editors on a grid
Action and rule steps SHALL be laid out on the Bootstrap grid. Each step SHALL be a card whose first row holds its number, the device or light group (with a link to open it) and "Remove step". Each setting SHALL be one row with the setting, its value and a remove button in fixed columns, so that the settings, values and remove buttons of all rows line up, and SHALL stack on a phone.

#### Scenario: Two steps
- **WHEN** the owner edits an action with a group step (colour, brightness, fade) and a device step (on/off, white temperature)
- **THEN** all setting choices have the same width and start at the same place, and all remove buttons are in one column

### Requirement: Gateway light
The header SHALL show the gateway's connection as a light, as in the [gateway spec](../gateway/spec.md).

#### Scenario: Gateway gone
- **WHEN** the gateway stops answering
- **THEN** the header's light turns red, and it links to the Gateway page

### Requirement: Navigation
The header SHALL list the everyday pages, Devices, Rooms, Actions, Automations, Groups (light groups and sensor groups, switched by two buttons), Checks and App users, and an Administration menu with Add devices, Import from Tuya, Gateway and Status. The tab of the page shown, or Administration while one of its pages is shown, SHALL be highlighted. Addresses of pages (`#sensors`, `#gateway`, …) SHALL keep working.

#### Scenario: Gateway under Administration
- **WHEN** the owner opens `#gateway`
- **THEN** the Gateway page is shown, and Administration is highlighted in the header

#### Scenario: Sensor groups
- **WHEN** the owner opens `#sensors`
- **THEN** the Groups tab is highlighted, showing sensor groups

