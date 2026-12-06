import fs from 'node:fs';
import path from 'node:path';
import { networkSuffix } from './networks.js';

// Swapping a working gateway for a new one (0007), without pairing devices again. Zigbee2MQTT is paused while the
// old gateway is still connected, so it writes a fresh network backup as it stops; the owner unplugs the old gateway,
// copies the network's coordinator address (IEEE) onto the new one in its own web page, and SynBee starts on the new
// one. The state is a file in the private folder, because the supervisor reads it too: while it says "paused", that
// gateway's Zigbee2MQTT does not run (supervisor/z2m.mjs, swapPaused).

const IEEE = /^0x[0-9a-f]{16}$/;
/**
 * How far the network frame counter in the backup is moved up before the new gateway takes the network over. Devices
 * ignore frames whose counter is not above the last one they heard from the coordinator; the old one may have sent
 * some after the backup was written. A counter is 32 bits, so the margin costs nothing.
 */
export const FRAME_COUNTER_MARGIN = 100_000;

export class SwapError extends Error {
  constructor(
    message: string,
    readonly status = 400,
  ) {
    super(message);
  }
}

interface SwapBase {
  /** The network's coordinator address as Zigbee2MQTT showed it: the one to write onto the new gateway. */
  ieee: string;
  oldAddress: string;
  startedAt: string;
  firmware: string | null;
}
export type SwapState =
  | (SwapBase & { state: 'paused'; problem?: { seenIeee: string; at: string } })
  | (SwapBase & { state: 'verifying'; newAddress: string; resumedAt: string });

/** The IEEE address as SMLIGHT's and other gateways' "change IEEE" fields take it: 16 hex digits, or with colons. */
export function ieeeForms(ieee: string): { plain: string; colons: string } {
  const plain = ieee.toLowerCase().replace(/^0x/, '');
  return { plain, colons: (plain.match(/../g) ?? []).join(':') };
}

export class GatewaySwap {
  constructor(
    private readonly secretsDir: string,
    /** Zigbee2MQTT's data folder of this gateway, for the backup's age and frame counter. */
    private readonly z2mDataDir: string | null,
    private readonly network = 1,
    private readonly now: () => Date = () => new Date(),
  ) {}

  private get file(): string {
    return path.join(this.secretsDir, `swap${networkSuffix(this.network)}.json`);
  }

  get(): SwapState | null {
    try {
      const s = JSON.parse(fs.readFileSync(this.file, 'utf8')) as SwapState;
      return (s.state === 'paused' || s.state === 'verifying') && IEEE.test(s.ieee) ? s : null;
    } catch {
      return null;
    }
  }

  private save(state: SwapState | null): void {
    if (!state) {
      fs.rmSync(this.file, { force: true });
      return;
    }
    fs.mkdirSync(this.secretsDir, { recursive: true, mode: 0o700 });
    fs.writeFileSync(this.file, `${JSON.stringify(state)}\n`, { mode: 0o600 });
  }

  /** Whether Zigbee2MQTT wrote its backup after the pause began, i.e. as it stopped on the old gateway. */
  backupFresh(): boolean {
    const s = this.get();
    if (!s || !this.z2mDataDir) return false;
    try {
      return fs.statSync(path.join(this.z2mDataDir, 'coordinator_backup.json')).mtime.getTime() >= Date.parse(s.startedAt) - 1000;
    } catch {
      return false;
    }
  }

  status(): (SwapState & { backupFresh: boolean; ieeeForms: { plain: string; colons: string } }) | null {
    const s = this.get();
    return s ? { ...s, backupFresh: this.backupFresh(), ieeeForms: ieeeForms(s.ieee) } : null;
  }

  /** Step 1: remember the network's coordinator address and pause Zigbee2MQTT while the old gateway still answers. */
  pause(input: { ieee: string | null; online: boolean; address: string; firmware: string | null }): SwapState {
    if (this.get()) throw new SwapError('A gateway swap is already under way', 409);
    if (!input.online) throw new SwapError('The gateway in use must be connected, so Zigbee2MQTT can write a fresh backup as it stops. If it has failed, use the steps for a failed gateway.', 409);
    const ieee = (input.ieee ?? '').toLowerCase();
    if (!IEEE.test(ieee)) throw new SwapError("Zigbee2MQTT hasn't reported the coordinator's address yet; try again in a minute", 409);
    const state: SwapState = { state: 'paused', ieee, oldAddress: input.address, startedAt: this.now().toISOString(), firmware: input.firmware };
    this.save(state);
    return state;
  }

  /** Back to the old gateway: Zigbee2MQTT runs again with the address it had. */
  cancel(): void {
    if (!this.get()) throw new SwapError('No gateway swap is under way', 409);
    this.save(null);
  }

  /** Step 3: the new gateway is ready; Zigbee2MQTT may start on it, and its address is checked when it reports. */
  resume(newAddress: string): SwapState {
    const s = this.get();
    if (!s) throw new SwapError('No gateway swap is under way', 409);
    const next: SwapState = { state: 'verifying', ieee: s.ieee, oldAddress: s.oldAddress, startedAt: s.startedAt, firmware: s.firmware, newAddress, resumedAt: this.now().toISOString() };
    this.save(next);
    return next;
  }

  /**
   * Zigbee2MQTT reported its coordinator. While checking the new gateway: the network's address means the swap is
   * done; another one means the address wasn't copied, so Zigbee2MQTT is paused again before devices get used to it.
   */
  onCoordinator(seenIeee: string | null): 'done' | 'mismatch' | null {
    const s = this.get();
    if (s?.state !== 'verifying' || !seenIeee) return null;
    const seen = seenIeee.toLowerCase();
    if (seen === s.ieee) {
      this.save(null);
      return 'done';
    }
    this.save({ state: 'paused', ieee: s.ieee, oldAddress: s.oldAddress, startedAt: s.startedAt, firmware: s.firmware, problem: { seenIeee: seen, at: this.now().toISOString() } });
    return 'mismatch';
  }
}

/**
 * Moves the network frame counter in the coordinator backup up by FRAME_COUNTER_MARGIN, in a restore staged for the
 * next start if there is one, otherwise in Zigbee2MQTT's own data. Zigbee2MQTT's Ember adapter writes the backup's
 * counter onto a new radio as it is; this keeps the new gateway's frames above the last ones devices heard. The file
 * as it was is kept next to it. Returns the counters, or null when there is no backup to change.
 */
export function raiseFrameCounter(z2mDataDir: string | null, by = FRAME_COUNTER_MARGIN): { from: number; to: number } | null {
  if (!z2mDataDir) return null;
  const staged = path.join(`${z2mDataDir}.restore`, 'coordinator_backup.json');
  const file = fs.existsSync(staged) ? staged : path.join(z2mDataDir, 'coordinator_backup.json');
  let raw: string;
  try {
    raw = fs.readFileSync(file, 'utf8');
  } catch {
    return null;
  }
  const backup = JSON.parse(raw) as { network_key?: { frame_counter?: unknown } };
  const from = backup.network_key?.frame_counter;
  if (typeof from !== 'number' || !Number.isInteger(from) || from < 0) return null;
  // Never past the 32-bit limit, where it would wrap to zero.
  const to = Math.min(from + by, 0xfeeeeeee);
  if (to <= from) return { from, to: from };
  backup.network_key!.frame_counter = to;
  fs.writeFileSync(`${file}.before-replace`, raw, { mode: 0o600 });
  const temp = `${file}.tmp`;
  fs.writeFileSync(temp, JSON.stringify(backup, null, 4), { mode: 0o600 });
  fs.renameSync(temp, file);
  return { from, to };
}
