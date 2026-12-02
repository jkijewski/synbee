// Device icons: Material Symbols names (bundled with the web UI). Each device network adapter picks one from what the
// device can do (DeviceDefinition.icon), the Tuya import gives one for devices that haven't moved yet, and the owner can choose another.

export const ICON_NAME = /^[a-z0-9_]{1,40}$/;
export const UNKNOWN_ICON = 'question_mark';

/** Suggestions offered first in the icon picker. */
export const SUGGESTED_ICONS = [
  'lightbulb', 'light', 'light_group', 'wall_lamp', 'floor_lamp', 'toggle_on', 'switch', 'smart_outlet', 'outlet', 'power',
  'settings_remote', 'remote_gen', 'sensors', 'motion_sensor_active', 'sensor_door', 'window_sensor', 'thermometer',
  'humidity_percentage', 'water_damage', 'detector_smoke', 'co2', 'blinds', 'roller_shades', 'thermostat', 'mode_fan',
  'ac_unit', 'valve', 'lock', 'doorbell', 'siren', 'bolt', UNKNOWN_ICON,
];

// Tuya product categories, for devices imported before they join.
const TUYA: Record<string, string> = {
  dj: 'lightbulb', dd: 'lightbulb', dc: 'lightbulb', fwd: 'lightbulb', xdd: 'lightbulb', tgq: 'lightbulb', tgkg: 'lightbulb',
  kg: 'toggle_on', tdq: 'toggle_on', pc: 'smart_outlet', cz: 'smart_outlet',
  wxkg: 'settings_remote', cl: 'blinds', clkg: 'blinds', mcs: 'sensor_door', pir: 'motion_sensor_active',
  wsdcg: 'thermometer', ywbj: 'detector_smoke', sj: 'water_damage', wk: 'thermostat', wkf: 'thermostat', ms: 'lock',
};

export function tuyaIcon(category: string | undefined): string | null {
  return (category && TUYA[category]) || null;
}
