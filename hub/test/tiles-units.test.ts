import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { LATEST_SCHEMA, openDatabase } from '../src/db.js';
import { DeviceViews } from '../src/device-views.js';
import { Devices } from '../src/devices.js';
import { LightGroups } from '../src/groups.js';
import { Members } from '../src/members.js';
import { Rooms } from '../src/rooms.js';
import { statusTiles } from '../src/status-tiles.js';
import { DeviceTiles } from '../src/tiles.js';
import { inUnit, setTemperatureUnit, temperatureColor, toFahrenheit } from '../src/units.js';
import { FakeDevices } from './fake-devices.js';

// Number tiles, the owner's words on yes/no tiles, the temperature unit, and who sees which tile.
/** The schema version that made new tiles follow each member's choice for new items. */
const TILES_SCHEMA = LATEST_SCHEMA;
const DOOR = '0x00158d0000000101';
const CLIMATE = '0x00158d0000000107';

function setup() {
  const db = openDatabase(':memory:');
  const fake = new FakeDevices();
  const devices = new Devices(db);
  for (const d of fake.knownDevices()) devices.addPaired(d.id, d.name);
  const rooms = new Rooms(db);
  const views = new DeviceViews(db, fake, new LightGroups(db, fake), rooms);
  const deviceTiles = new DeviceTiles(db);
  return { db, fake, views, deviceTiles, tiles: () => statusTiles({ db, views, deviceTiles }) };
}

describe('units', () => {
  it('converts Celsius in texts and colours temperatures', () => {
    expect(toFahrenheit(21.4)).toBe(70.5);
    expect(inUnit('21.4 °C · 48 %', 'F')).toBe('70.5 °F · 48 %');
    expect(inUnit('21.4 °C', 'C')).toBe('21.4 °C');
    expect(temperatureColor(5)).toBe('#3b82f6');
    expect(temperatureColor(21)).toBe('#4aba6a');
    expect(temperatureColor(35)).toBe('#e5534b');
  });
});

describe('device tiles', () => {
  it('shows a number with its unit and colour, and a yes/no reading in the owner words', () => {
    const { db, fake, deviceTiles, tiles } = setup();
    fake.report(CLIMATE, { temperature: 18.5, humidity: 48 });
    fake.report(DOOR, { contact: false });
    deviceTiles.set(CLIMATE, true, 'temperature');
    deviceTiles.set(DOOR, true, 'contact', { active: 'Otwarte', inactive: 'Zamknięte' });
    let [climate, door] = tiles();
    expect(climate).toMatchObject({ text: '18.5 °C', color: temperatureColor(18.5) });
    expect(door).toMatchObject({ text: 'Otwarte', level: 'warning' });
    setTemperatureUnit(db, 'F');
    fake.report(DOOR, { contact: true });
    [climate, door] = tiles();
    expect(climate!.text).toBe('65.3 °F');
    expect(door).toMatchObject({ text: 'Zamknięte', level: 'fine' });
  });

  it('lets the owner hide a tile from some members', () => {
    const { db } = setup();
    const members = new Members(db);
    const anna = members.create({ name: 'Anna' });
    const tom = members.create({ name: 'Tom' });
    expect(members.tileAllowed(anna.id, 'sensors:1')).toBe(true);
    members.setTileAccess('sensors:1', [anna.id]);
    expect(members.tileAllowed(anna.id, 'sensors:1')).toBe(true);
    expect(members.tileAllowed(tom.id, 'sensors:1')).toBe(false);
    expect(members.tileAccess('sensors:1').map((m) => [m.name, m.allowed])).toEqual([['Anna', true], ['Tom', false]]);
    expect(() => members.setTileAccess('nonsense', [])).toThrow(/Unknown tile/);
  });

  it('hides new tiles from members whose new items are hidden, and keeps existing ones as they were', () => {
    const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'synbee-tiles-')), 'hub.db');
    const old = openDatabase(file, TILES_SCHEMA - 1);
    old.exec(`INSERT INTO members (name, new_items_allowed) VALUES ('Anna', 0), ('Kasia', 1);
      INSERT INTO sensor_groups (name, kind) VALUES ('Windows', 'contact');`);
    old.close();
    const db = openDatabase(file);
    const members = new Members(db);
    const [anna, kasia] = members.list().map((m) => m.id) as [number, number];
    const sees = (tile: string) => [members.tileAllowed(anna, tile), members.tileAllowed(kasia, tile)];
    expect(sees('sensors:1')).toEqual([true, true]);
    db.exec("INSERT INTO sensor_groups (name, kind, tile) VALUES ('Doors', 'contact', 0)");
    db.exec("INSERT INTO checks (name, if_json, true_text, true_level, false_text, false_level) VALUES ('Ready', '{}', 'a', 'fine', 'b', 'info')");
    const tiles = new DeviceTiles(db);
    tiles.set(DOOR, true, 'contact');
    for (const tile of ['sensors:2', 'check:1', `device:${DOOR}`]) expect(sees(tile)).toEqual([false, true]);
    // Once allowed, changing the tile doesn't hide it again.
    members.setTileAccess(`device:${DOOR}`, [anna, kasia]);
    tiles.set(DOOR, true, null);
    expect(sees(`device:${DOOR}`)).toEqual([true, true]);
    // A deleted item's choices don't pass to the next one with its id.
    members.setTileAccess('sensors:2', []);
    db.exec("DELETE FROM sensor_groups WHERE id = 2; INSERT INTO sensor_groups (name, kind) VALUES ('Gates', 'contact')");
    expect(sees('sensors:2')).toEqual([false, true]);
    db.close();
  });
});
