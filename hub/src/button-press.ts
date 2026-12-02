// The hub's names for a press on a remote's button. A leaf module, so the ports and every adapter can use it.

export type PressType = 'single_click' | 'double_click' | 'long_press';

export interface ButtonPress {
  button: number;
  press: PressType;
}

/** One event a remote can send: the value its network reports, and the button and press when it maps to them. */
export interface ButtonEvent {
  /** The value the network reports (for Zigbee2MQTT, the `action`). */
  raw: string;
  /** Set when the value maps to a button and press type; otherwise rules use the raw value. */
  button?: number;
  press?: PressType;
}
