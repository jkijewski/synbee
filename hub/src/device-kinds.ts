import { TRANSITION } from './features/index.js';

// Network-neutral helpers for device commands (0009), used by device network adapters and the features. Pure: no
// network or storage. What one network does differently (its naming, its fade option, its converters' quirks) lives
// in its adapter (adapters/<network>/).

export function withoutFade(values: Record<string, unknown>): Record<string, unknown> {
  const { [TRANSITION]: _fade, ...rest } = values;
  return rest;
}

/**
 * The values to send again after a missed confirmation, or null when that isn't safe: a toggle is replaced by the
 * value it was meant to reach, and a relative step (brightness up by 20 %) would apply twice, so it isn't retried.
 */
export function repeatable(values: Record<string, unknown>, expected: Record<string, unknown>, relative: Map<string, unknown>): Record<string, unknown> | null {
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(values)) {
    if (relative.has(key)) return null;
    if (key === TRANSITION) {
      out[key] = value;
      continue;
    }
    if (!(key in expected) || expected[key] === undefined) return null;
    out[key] = expected[key];
  }
  return out;
}

/** A #rrggbb colour as hue (0–359) and saturation (0–100). */
export function hexToHs(hex: string): { hue: number; saturation: number } | null {
  const m = /^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(hex.trim());
  if (!m) return null;
  const [r, g, b] = [m[1], m[2], m[3]].map((x) => parseInt(x!, 16) / 255) as [number, number, number];
  const max = Math.max(r, g, b);
  const d = max - Math.min(r, g, b);
  let hue = 0;
  if (d > 0) {
    if (max === r) hue = 60 * (((g - b) / d) % 6);
    else if (max === g) hue = 60 * ((b - r) / d + 2);
    else hue = 60 * ((r - g) / d + 4);
  }
  return { hue: Math.round((hue + 360) % 360), saturation: max === 0 ? 0 : Math.round((d / max) * 100) };
}
