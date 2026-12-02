import crypto from 'node:crypto';
import fs from 'node:fs';
import { OWNER_USERNAME, type Db } from './db.js';

// Local sign-in for the internal interface: one owner account (MVP), scrypt password hashes, server-side sessions.
// On the NAS the password comes from the package's install or upgrade wizard (0005), which only DSM administrators can
// run; the web page never sets it there.

export const SESSION_COOKIE = 'hub_session';
export const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;
export const MIN_PASSWORD = 10;
const SCRYPT = { N: 16384, r: 8, p: 1 } as const;

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16);
  const hash = crypto.scryptSync(password, salt, 32, SCRYPT);
  return `scrypt$${salt.toString('base64')}$${hash.toString('base64')}`;
}

export function verifyPassword(password: string, stored: string | null): boolean {
  if (!stored) return false;
  const [scheme, salt, hash] = stored.split('$');
  if (scheme !== 'scrypt' || !salt || !hash) return false;
  const expected = Buffer.from(hash, 'base64');
  const actual = crypto.scryptSync(password, Buffer.from(salt, 'base64'), expected.length, SCRYPT);
  return crypto.timingSafeEqual(actual, expected);
}

const sha256 = (s: string) => crypto.createHash('sha256').update(s).digest('hex');

export class Auth {
  // Simple per-address throttle for failed sign-ins.
  private failures = new Map<string, { count: number; until: number }>();

  constructor(private readonly db: Db) {}

  setupRequired(): boolean {
    const row = this.db.prepare('SELECT password_hash FROM users WHERE username = ?').get(OWNER_USERNAME) as { password_hash: string | null };
    return !row.password_hash;
  }

  setOwnerPassword(password: string): void {
    if (password.length < MIN_PASSWORD) throw new AuthError(`Use at least ${MIN_PASSWORD} characters`, 400);
    if (!this.setupRequired()) throw new AuthError('The password is already set', 409);
    this.db.prepare('UPDATE users SET password_hash = ? WHERE username = ?').run(hashPassword(password), OWNER_USERNAME);
  }

  /** Sets a new owner password from the package wizard, signing everyone out. */
  replaceOwnerPassword(password: string): void {
    if (password.length < MIN_PASSWORD) throw new AuthError(`Use at least ${MIN_PASSWORD} characters`, 400);
    this.db.prepare('UPDATE users SET password_hash = ? WHERE username = ?').run(hashPassword(password), OWNER_USERNAME);
    this.db.prepare('DELETE FROM sessions').run();
    this.failures.clear();
  }

  login(password: string, from: string): string {
    const now = Date.now();
    const row = this.checkPassword(password, from, 401);
    const token = crypto.randomBytes(32).toString('base64url');
    this.db.prepare('DELETE FROM sessions WHERE expires_at < ?').run(now);
    this.db.prepare('INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?, ?, ?)').run(sha256(token), row.id, now + SESSION_TTL_MS);
    return token;
  }

  /** Asks for the admin password again before a sensitive step, such as downloading the network key. */
  confirmPassword(password: string, from: string): void {
    this.checkPassword(password, from, 403);
  }

  private checkPassword(password: string, from: string, status: number): { id: number } {
    const now = Date.now();
    const f = this.failures.get(from);
    if (f && f.until > now) throw new AuthError('Too many attempts. Try again in a minute.', 429);
    const row = this.db.prepare('SELECT id, password_hash FROM users WHERE username = ?').get(OWNER_USERNAME) as { id: number; password_hash: string | null };
    if (!verifyPassword(password, row.password_hash)) {
      const count = (f?.count ?? 0) + 1;
      this.failures.set(from, { count, until: count >= 5 ? now + 60000 : 0 });
      throw new AuthError('Wrong password', status);
    }
    this.failures.delete(from);
    return row;
  }

  userForSession(token: string | undefined): number | null {
    if (!token) return null;
    const row = this.db.prepare('SELECT user_id, expires_at FROM sessions WHERE token_hash = ?').get(sha256(token)) as
      | { user_id: number; expires_at: number }
      | undefined;
    return row && row.expires_at > Date.now() ? row.user_id : null;
  }

  logout(token: string | undefined): void {
    if (token) this.db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(sha256(token));
  }
}

/**
 * The password the package wizard left in the private folder (0005): hashed into the database, then the file is
 * deleted, whatever happens. Returns what happened, for the log; the password itself is never logged.
 */
export function takeWizardPassword(auth: Auth, file: string): 'set' | 'too short' | null {
  let password: string;
  try {
    password = fs.readFileSync(file, 'utf8').replace(/\r?\n$/, '');
  } catch {
    return null;
  }
  try {
    auth.replaceOwnerPassword(password);
    return 'set';
  } catch {
    return 'too short';
  } finally {
    fs.rmSync(file, { force: true });
  }
}

export class AuthError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

export function readCookie(header: string | undefined, name: string): string | undefined {
  for (const part of (header ?? '').split(';')) {
    const [k, ...v] = part.trim().split('=');
    if (k === name) return v.join('=');
  }
  return undefined;
}
