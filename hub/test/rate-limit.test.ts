import { describe, expect, it } from 'vitest';
import { RateLimiter } from '../src/rate-limit.js';

describe('RateLimiter', () => {
  it('limits a key within its window and lets it go after', () => {
    const r = new RateLimiter(3, 60_000);
    expect([r.take('a', 0), r.take('a', 0), r.take('a', 0)]).toEqual([0, 0, 0]);
    expect(r.take('a', 1000)).toBe(59);
    expect(r.blocked('a', 1000)).toBe(true);
    expect(r.take('a', 60_000)).toBe(0);
    expect(r.blocked('a', 60_000)).toBe(false);
  });

  it('drops expired keys at most once per window', () => {
    const r = new RateLimiter(5, 60_000);
    for (let i = 0; i < 100; i++) r.take(`k${i}`, 0);
    expect(r.size).toBe(100);
    // The window has passed, but the next sweep is due only at 60 s: nothing is scanned before then.
    r.take('late', 59_999);
    expect(r.size).toBe(101);
    r.take('sweep', 60_000);
    // The 100 first keys expired at 60 s; 'late' still runs.
    expect(r.size).toBe(2);
  });

  it('answers a new key as limited when full, while held keys keep working', () => {
    const r = new RateLimiter(5, 60_000, 3);
    expect([r.take('a', 0), r.take('b', 0), r.take('c', 0)]).toEqual([0, 0, 0]);
    expect(r.take('d', 10_000)).toBe(50);
    expect(r.size).toBe(3);
    expect(r.take('a', 10_000)).toBe(0);
    expect(r.blocked('d', 10_000)).toBe(false);
    // Once the sweep frees room, new keys are counted again.
    expect(r.take('d', 60_000)).toBe(0);
    expect(r.size).toBe(1);
  });

  it('lets a held key whose window ended start a new one even when full', () => {
    const r = new RateLimiter(1, 1000, 2);
    r.take('a', 0);
    r.take('b', 500);
    // At 1200 the sweep (due at 1000) drops 'a'; 'b' runs until 1500.
    expect(r.take('a', 1200)).toBe(0);
    expect(r.take('c', 1300)).toBe(1);
    expect(r.take('b', 1600)).toBe(0);
  });
});
