// The hub's names for a press on a remote's button. A leaf module, so the ports, the drivers and buttons.ts can all use it.

export type PressType = 'single_click' | 'double_click' | 'long_press';

export interface ButtonPress {
  button: number;
  press: PressType;
}
