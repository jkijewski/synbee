// Zigbee2MQTT's own descriptions, as it publishes them on bridge/devices and bridge/groups. Only the Zigbee2MQTT
// adapter reads these; the rest of the hub sees SynBee's Device and DeviceGroup (ports.ts, devices.ts here).

/** A device as Zigbee2MQTT describes it. */
export interface Z2mDevice {
  ieee_address: string;
  friendly_name: string;
  /** 'Coordinator', 'Router', 'EndDevice' (or 'GreenPower', 'Unknown'). */
  type: string;
  supported: boolean;
  interview_completed?: boolean;
  definition: { model: string; vendor: string; description: string; exposes: unknown[]; options: unknown[] } | null;
  model_id?: string;
  manufacturer?: string;
  /** The device's Zigbee endpoints by number, with the name its definition gives each (l1, l2…) where it has one. */
  endpoints?: Record<string, { name?: string }>;
}

/** A Zigbee group as Zigbee2MQTT describes it. */
export interface Z2mGroup {
  id: number;
  friendly_name: string;
  members: Array<{ ieee_address: string; endpoint: number }>;
}
