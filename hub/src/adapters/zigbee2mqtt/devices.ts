import type { Device, DeviceGroup, DeviceRole } from '../../ports.js';
import { buttonEvents } from './buttons.js';
import { supportsFade } from './device-kinds.js';
import { flattenExposes } from './exposes.js';
import { autoIcon } from './icons.js';
import type { Z2mDevice, Z2mGroup } from './wire.js';

// Zigbee2MQTT's devices and groups as SynBee's (ports.ts): the one place the adapter translates its wire types for
// the core. A device keeps its IEEE address as its id, so the registry, history and APIs are keyed as they always were.

export const NETWORK = 'zigbee';

const ROLES: Record<string, DeviceRole> = { Coordinator: 'coordinator', Router: 'router', EndDevice: 'end-device' };

export function toDevice(z: Z2mDevice): Device {
  const def = z.definition;
  return {
    id: z.ieee_address,
    name: z.friendly_name,
    network: NETWORK,
    role: ROLES[z.type] ?? 'other',
    supported: z.supported,
    ...(z.interview_completed !== undefined ? { interviewed: z.interview_completed } : {}),
    definition: def
      ? {
          model: def.model,
          vendor: def.vendor,
          description: def.description,
          capabilities: flattenExposes(def.exposes),
          events: buttonEvents(def.model, def.exposes),
          fades: supportsFade(z),
          icon: autoIcon(def) ?? 'sensors',
        }
      : null,
    ...(z.model_id !== undefined ? { modelId: z.model_id } : {}),
    ...(z.manufacturer !== undefined ? { manufacturer: z.manufacturer } : {}),
    ...(z.endpoints !== undefined ? { endpoints: z.endpoints } : {}),
  };
}

export function toGroup(g: Z2mGroup): DeviceGroup {
  return { id: g.id, name: g.friendly_name, members: (g.members ?? []).map((m) => ({ deviceId: m.ieee_address, endpoint: m.endpoint })) };
}
