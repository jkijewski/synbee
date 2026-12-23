import { networkAddress, normaliseAddress } from './network.js';

/**
 * Whom an address counts as: an IPv4 address itself, and an IPv6 address its /64, since one home or phone has a whole
 * /64 to pick addresses from.
 */
export function clientKey(address: string | undefined): string {
  const a = normaliseAddress(address);
  if (!a) return '';
  return a.family === 'ipv4' ? a.ip : `${networkAddress(a.ip, 64, 'ipv6')}/64`;
}

// Fixed-window request limits per key (the client, see clientKey). Expired keys are dropped at most once per window,
// so a flood of new keys costs no more per request than a single one. The number of keys is capped: when the map is
// full, a new key is answered as over the limit until the next sweep frees room, while keys already held keep working.
export class RateLimiter {
  private hits = new Map<string, { count: number; resetAt: number }>();
  private nextSweep = 0;

  constructor(
    private readonly limit: number,
    private readonly windowMs: number,
    private readonly maxKeys = 20000,
  ) {}

  /** Keys held now, expired ones not yet swept included. */
  get size(): number {
    return this.hits.size;
  }

  /** Returns seconds to wait if over the limit, otherwise 0. */
  take(key: string, now = Date.now()): number {
    if (now >= this.nextSweep) {
      for (const [k, v] of this.hits) if (v.resetAt <= now) this.hits.delete(k);
      this.nextSweep = now + this.windowMs;
    }
    const h = this.hits.get(key);
    if (!h || h.resetAt <= now) {
      if (!h && this.hits.size >= this.maxKeys) return Math.max(1, Math.ceil((this.nextSweep - now) / 1000));
      this.hits.set(key, { count: 1, resetAt: now + this.windowMs });
      return 0;
    }
    h.count += 1;
    return h.count > this.limit ? Math.ceil((h.resetAt - now) / 1000) : 0;
  }

  /** Whether the key is over the limit now, without counting this as a hit. */
  blocked(key: string, now = Date.now()): boolean {
    const h = this.hits.get(key);
    return Boolean(h && h.resetAt > now && h.count >= this.limit);
  }
}
