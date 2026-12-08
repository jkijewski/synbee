# Setting up the gateway

How to prepare a new network Zigbee coordinator ("the gateway") for SynBee, from unpacking it to SynBee showing it as **connected**. The steps are written for SMLIGHT SLZB-06M, SLZB-06MU and SLZB-MR5U gateways, which run the SLZB-OS web interface. Other network coordinators with a Silicon Labs chip and EmberZNet firmware work the same way; their menus differ.

> SynBee is provided "as is", without any warranty, and its authors accept no responsibility for it under any circumstances. See [DISCLAIMER](../DISCLAIMER.md).

Throughout this guide, **`ip-assigned-to-device`** stands for the address your router gives the gateway, for example `192.168.1.30`. Replace it with your own.

Menu names below follow the [SLZB-OS manual](https://smlight.tech/support/manuals/books/slzb-os) as of December 2026. SMLIGHT changes the interface from time to time, so a label may differ slightly on your unit.

## What you need

- An **SLZB-06M or SLZB-06MU** (Silicon Labs EFR32MG21 chip). The SLZB-06 and SLZB-06P7 without the "M" have a Texas Instruments chip; they work too, with the `zstack` adapter type instead of `ember`.
- Or an **SLZB-MR5U**, which has two Silicon Labs EFR32MG24 radios. SynBee uses one of them, as the Zigbee coordinator; the other can stay unused (it is meant for Thread). Each radio has its own mode, firmware and network port in SLZB-OS, so the steps below apply to the radio you use for Zigbee. Out of the box both radios are Zigbee coordinators over Ethernet: **radio 1 on port 6638**, radio 2 on port 7638. Use radio 1. The other SLZB-MR models pair a Texas Instruments radio with a Silicon Labs one: use the Silicon Labs one with `ember`.
- An **Ethernet cable** to your router or switch, and power: PoE from the switch, or a USB-C power supply.
- A computer or phone on the same home network, with a browser.
- SynBee installed on the NAS ([Installation](installation.md)), or ready to install.

Place the gateway centrally in your home, away from the NAS, the Wi-Fi router and USB 3 devices, which disturb 2.4 GHz radio. A short Ethernet cable is fine; it's the radio that needs a good spot.

## 1. Connect it and give it a fixed address

1. Plug the gateway into your router or a switch with the Ethernet cable, and power it.
2. Find its address in your router's list of connected devices (often called "DHCP clients" or "DHCP leases"). It appears with a name starting with `SLZB`.
3. In the same router page, **reserve that address** for the gateway (a "DHCP reservation" or "static lease", tied to its MAC address). SynBee connects to the gateway by address, so the address must never change.

Leave **DHCP** switched on in the gateway's own **Network** page. A reservation on the router keeps all addresses in one place; a static address typed into the gateway itself works too, but is easy to forget when the network changes.

> **Can't find it?** If the gateway has no network connection, it opens its own **fallback Wi-Fi access point** for setup. Join that Wi-Fi from a phone or laptop, open the address the SLZB manual gives for it, and set up the network from there.

## 2. Open its web page and update SLZB-OS

1. Open `http://ip-assigned-to-device` in a browser. The **Dashboard** of SLZB-OS appears, with the model, firmware version, network status and the state of the Zigbee radio.
2. Open **Settings and Tools → Firmware update**. Under **SLZB-OS**, choose **Check for updates** and install the latest stable version. The gateway restarts by itself after a minute or two; reload the page.

Updating SLZB-OS (the gateway's own system) doesn't touch the Zigbee radio or any Zigbee network.

## 3. Set it up as a Zigbee coordinator

The gateway's radio can do several jobs. SynBee needs it as a **Zigbee coordinator**, reachable **over Ethernet**.

### Choose the mode

1. Open **Mode**.
2. Under the radio mode (Radio SoC mode), choose **Zigbee Coordinator**.
   - Not **Zigbee Router**: a router only extends an existing Zigbee network and joins it over the air like any other device. It never answers on the network port, so SynBee can't use it.
   - Not **Zigbee Hub**: in that mode the gateway runs its own Zigbee software, and its network port for outside software is switched off.
   - Not Thread or OpenThread Border Router: those are for Matter-over-Thread devices.
3. Under the connection mode, choose **Ethernet** (the coordinator is offered on the network as `tcp://ip-assigned-to-device:6638`). Not USB, and not Wi-Fi.
4. Leave the additional features (Wi-Fi bridge, Bluetooth proxy) off. SynBee doesn't need them.
5. Choose **Save**, and restart the gateway if it asks.

If the gateway was in another mode before, changing to Zigbee Coordinator flashes the coordinator firmware to the radio. Wait until it says it's done.

**Two radios (SLZB-MR5U and other SLZB-MR models):** SLZB-OS shows the mode and settings once per radio. Set one radio to Zigbee Coordinator, and leave the other unused or in a Thread mode; never both as Zigbee coordinators for SynBee. Note which radio is the Zigbee one: its network port, below, is the one SynBee uses.

### Update the Zigbee radio firmware

The radio chip has its own firmware, separate from SLZB-OS. For SynBee it must be the **EmberZNet coordinator** firmware: Zigbee2MQTT's `ember` adapter needs EmberZNet 7.4 or newer, and a current 8.x version is best.

1. Open **Settings and Tools → Firmware update** again.
2. In the Zigbee section, choose the **stable** update channel, and check for Zigbee firmware updates.
3. Pick the newest **coordinator** firmware for your model. Firmware labelled **router** turns the gateway into a Zigbee router (see above); don't choose it.
4. Start the update and wait until it finishes. Don't unplug the gateway meanwhile.

> **Erasing the radio's memory.** For Silicon Labs radios, the firmware update dialog offers to **clear the radio's memory (NVM)**, ticked by default. On a new gateway that's what you want. On a gateway already running your SynBee network, clearing it removes the network from the radio: first download a backup in SynBee (**Gateway → Backup**), stop SynBee in Package Center, and update; when SynBee starts again, Zigbee2MQTT writes the network back onto the radio from the backup on the NAS. If in doubt, untick it.

Leave **Enable Zigbee Automatic Updates** (under Settings and Tools) **off**. An automatic update restarts the radio at a time you didn't choose, and is best done after downloading a backup.

### Check the network port

1. Open **Zigbee2MQTT / ZHA Settings** (shown as Z2M and ZHA in the menu). The **configuration generator** there shows the values to use. For an SLZB-06M/MU they are:

   | Setting | Value |
   | --- | --- |
   | Port | `tcp://ip-assigned-to-device:6638` |
   | Adapter | `ember` (EZSP, Silicon Labs) |
   | Baud rate | `115200` (not used over the network) |
   | Flow control (RTS/CTS) | off (`rtscts: false`) |

2. Under **Serial port**, the socket port should be **6638**, the default. If you change it, use the same port in SynBee. On a two-radio gateway each radio has its own port, often 6638 and 7638: use the Zigbee radio's.
3. In the advanced socket options, leave **Allow multi-threaded socket connection** off. Only one program may talk to the radio at a time.
4. Check from a computer on the network that the port answers, before you limit who may connect (step 4):

   ```bash
   nc -vz ip-assigned-to-device 6638
   ```

   It should say the connection succeeded. On Windows, use `Test-NetConnection ip-assigned-to-device -Port 6638` in PowerShell. Don't keep a program connected: the port is SynBee's.

## 4. Secure it

A network coordinator obeys whoever connects to its port, network key included, and its web page has no password out of the box. Open **Security** in SLZB-OS:

1. **Web server authentication:** tick **Enable web server authentication**, and set a **Login** and a strong **Password**. Keep them in your password manager.
2. **Fallback Wi-Fi AP password:** tick **Activate password for Fallback Wi-Fi AP**, and set a password. Without it, anyone nearby can join the gateway's own setup Wi-Fi while it is cut off from your network.
3. **IP whitelist for socket:** tick **Enable IP whitelist for socket**, and set **Allowed IP** to your **NAS's address**. From then on, only the NAS can talk to the radio. If the NAS's address is wrong here, SynBee can't connect; also reserve the NAS's address on your router.
4. **Web-server when socket is connected** (optional, strictest): **Disable** turns the gateway's web page off while SynBee is connected. To change settings later, stop SynBee in Package Center first.
5. Choose **Save**.

You can also do steps 2 to 4 later from SynBee, which checks them for you: set the web login (step 1) on the gateway, then enter it under **Administration → Gateway → Harden gateway security**. SynBee switches the protections on, and undoes the IP whitelist by itself if it loses the gateway afterwards. See [Keep your gateway safe](user-guide.md#15-keep-your-gateway-safe).

Also leave the gateway's own MQTT and Home Assistant features off. SynBee doesn't use them.

**Keep it on a network your guests and smart gadgets can't reach.** The socket on port 6638 has no login of its own, and the IP whitelist checks only the sender's address, which another device on the same network can pretend to have. If your router has a guest network or VLANs, put the gateway and the NAS on the main (trusted) network, or on a VLAN or router port of their own, and keep guests and Wi-Fi gadgets (TVs, cameras, smart plugs) on another one that can't reach them.

## 5. Connect SynBee

SynBee runs Zigbee2MQTT for you; you don't edit its configuration file. You give SynBee the address, and it starts Zigbee2MQTT with `tcp://ip-assigned-to-device:6638`, adapter `ember` and flow control off.

1. Enter the gateway's address as **`ip-assigned-to-device:6638`** (address and port, without `tcp://`):
   - while installing, in the wizard's **Zigbee coordinator** field, or
   - later, on **Administration → Gateway**: type it, or choose **Find on the network**, which lists gateways that announce themselves, then **Use this address**.
2. On **Administration → Gateway**, under **Settings**, check that **Adapter type** is **Silicon Labs, EmberZNet (SLZB-06M/MU, SkyConnect)** and **Hardware flow control (RTS/CTS)** is off. These are the defaults. (For an SLZB-06 or SLZB-06P7, choose **Texas Instruments, Z-Stack**, and enter the admin password.)
3. Within a minute, the Gateway page shows **connected** in green, with the radio's firmware and its Zigbee network. The **Gateway** light in the top right corner turns green. **Status** shows the address in use, as `tcp://ip-assigned-to-device:6638`.

If it stays red, check, in this order: the address and port; that the gateway's mode is Zigbee Coordinator over Ethernet; that **Allowed IP** is the NAS's address; that nothing else (Home Assistant, another Zigbee2MQTT, a test system) is connected to the gateway. Then choose **Restart Zigbee connection**.

## 6. A new network, or your existing one

What comes next depends on whether this gateway starts a new Zigbee network or takes over an existing SynBee network.

### A new network: pair devices

On the first connection, SynBee creates a new Zigbee network on the gateway, on channel 25 (a second gateway gets channel 20). Then:

1. **Set the backup passphrase right away:** **Administration → Gateway → Include SynBee in your Synology backup**. SynBee then writes your network, encrypted, into its shared folder every day, for Hyper Backup. Keep the passphrase off the NAS; with it, a broken gateway or NAS can be replaced without pairing again. You can also download the backup as a file under **Download coordinator backup to your computer**.
2. **Pair devices:** **Administration → Add devices**, then put each device in pairing mode. Start with mains-powered devices near the gateway. See [Add devices](user-guide.md#6-add-devices).
3. After adding many devices, check that the NAS backup was written (it is, every day), or download the backup again.

### Moving your network to a new gateway

A new gateway can take over your network without pairing devices again, for a newer model (for example from an SLZB-06MU to an SLZB-MR5U) or because the old one failed. It must have the **same chip family**: Silicon Labs with EmberZNet firmware. It must also carry your network's **coordinator address (IEEE)**: devices know their coordinator by it, and contact and water-leak sensors send their alarms to it. SynBee writes the network onto the new radio by itself, but the address has to be written in the gateway's own web page.

**If the old gateway still works** (the usual case for an upgrade):

1. Prepare the new gateway as in steps 1 to 3 of this guide: connected by Ethernet, its address reserved on the router, SLZB-OS updated, its Zigbee radio in **Zigbee Coordinator** mode with current EmberZNet coordinator firmware. Don't connect SynBee to it yet. Leave the security settings (step 4) for the end: with the web login on, you can still use the page; with the IP whitelist on, you can't check the port from your computer.
2. On **Administration → Gateway**, under **Replace the gateway**, enter the admin password and choose **Pause Zigbee for the swap**. SynBee stops Zigbee2MQTT while the old gateway is still connected, so it writes the backup as it stops, up to the minute, and shows the network's address to copy, such as `88:77:66:55:44:33:22:11`. Wait for the tick **Fresh backup written**. From now on devices can't be switched or heard until you finish.
3. **Unplug the old gateway** (power and cable). Keep it as it is, without a reset, until the new one works: it is your way back.
4. In the new gateway's web page, open **Z2M and ZHA**, then **ADVANCED: Adapter IEEE address change**. For the Zigbee radio (the first one on an SLZB-MR5U), enter the address SynBee shows, such as `0x8877665544332211`, under **Flash custom IEEE address**, and choose **Write IEEE address**; the page answers "IEEE write done". Then choose **Read current IEEE**: it must show the same address. The tool only works while nothing is connected to the radio, as now.
5. Back on SynBee's Gateway page, enter the new address (`ip-assigned-to-device:6638`, with the Zigbee radio's port) or find it on the network, tick that the old gateway is unplugged, that the new one carries the network's address and has the same chip family, enter the admin password, and choose **Use the new gateway**.
6. Zigbee2MQTT starts on the new gateway and writes your network onto its radio. When it reports, SynBee checks the address: with the network's address the swap is done, and a notification says so. With another one, SynBee pauses Zigbee again at once, with an alarm: write the address (step 4) and choose **Use the new gateway** again.
7. Check a few devices: mains-powered ones answer within minutes; battery sensors and remotes when they next wake up (press a remote's button, open the door with the contact sensor). A device that stops reporting can be set up again from its page, without pairing. Then secure the new gateway (step 4 of this guide, or **Harden gateway security** in SynBee, with the new gateway's web login).
8. Keep the old gateway unplugged. Before using it again for anything, erase its Zigbee network (a factory reset, or new coordinator firmware with **clear the radio's memory** ticked): it still holds your network and must never run next to the new one.

**Not enough network ports for both gateways?** Do step 2 with only the old gateway plugged in, then unplug it (step 3) and plug the new one into the same port, and prepare it (step 1) while Zigbee is paused. Devices are paused a little longer, usually 20 to 30 minutes in all.

Until step 5 you can **Cancel the swap**: plug the old gateway back in first, and Zigbee2MQTT starts on it again. Going back after the new gateway has run is a replacement the other way round, and needs the old radio's memory erased first.

**If the old gateway has failed:**

1. **Disconnect the old gateway for good.** Two coordinators with the same network break it.
2. Prepare the new one as in steps 1 to 3 of this guide, and write the network's coordinator address onto its Zigbee radio as above. The address is on the Gateway page under **Coordinator address (IEEE)** while the old gateway worked; keep a note of it.
3. On **Administration → Gateway**, under **Replace the gateway → The gateway has failed**, enter the new address or find it on the network, tick that the old gateway is disconnected and that the new one has the same chip family, enter the admin password, and choose **Use the new gateway**.
4. SynBee restarts Zigbee2MQTT on the new gateway, which writes your network onto the new radio from the backup kept on the NAS. The page shows whether the network's coordinator address carried over. Devices carry on; mains-powered ones may take a few minutes to find the new gateway.

In both cases SynBee raises the network's frame counter in the backup before the new radio starts. Devices ignore frames that don't count on from the last ones they heard, and the old gateway may have sent some after the backup was written.

**On a new or reinstalled NAS,** restore SynBee's shared folder from Hyper Backup and tick **Restore the Zigbee network from network-backup.synbee** in the install wizard ([Restoring from a backup](installation.md#restoring-from-a-backup)). Without a NAS backup, use your downloaded one: enter the new gateway's address on the Gateway page first (the restore section appears once an address is set), then, under **Replace the gateway → Restore a downloaded backup**, choose the file, enter its passphrase and your admin password, and restore. SynBee puts the network data in place and restarts Zigbee2MQTT, which writes your network onto the radio.

## Later

- **Firmware updates:** the Gateway page links to the gateway's own web page, where firmware is updated. SynBee never updates gateway firmware. Download a backup first, and update the Zigbee radio only when an update fixes something you need.
- **Changing settings** with the web page off while SynBee is connected: stop SynBee in Package Center, change the setting on the gateway, and start SynBee again.
- **Factory reset:** see the SLZB manual for your model. A reset erases the security settings above; set them again.
