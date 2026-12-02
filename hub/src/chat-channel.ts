import fs from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import path from 'node:path';
import tls from 'node:tls';
import { spkiFingerprint } from './tls.js';
import type { Notification, NotificationChannel, NotificationLevel } from './notifications.js';

// Alerts out of the hub through Synology Chat (plan: checks and alerts). DSM keeps its own notification system for
// Synology's packages, so SynBee posts to a Chat channel's incoming webhook instead; the Chat app then pushes it to
// the owner's phone. The webhook address holds a token, so it is kept in the private folder (owner-only) and shown
// only without its token.
//
// Chat on the NAS itself usually has DSM's self-signed certificate, which no CA vouches for. So when the webhook is
// saved, the hub looks at the server's certificate: one a CA trusts is checked normally from then on; any other is
// pinned (the SHA-256 of its public key) and every later post must meet the same key. A changed certificate is refused
// until the owner saves the webhook again.

export interface ChatSettings {
  url: string;
  /** Notifications at this level and above are posted. */
  minLevel: NotificationLevel;
  /**
   * How the server is trusted: null for plain HTTP or a certificate a CA vouches for, else the pinned SHA-256 of its
   * public key (base64). Undefined until it was first looked at (settings saved by an older hub).
   */
  pin?: string | null;
}

export interface ChatView {
  configured: boolean;
  /** The address without its token. */
  address: string | null;
  minLevel: NotificationLevel;
}

export type ChatPost = (url: string, body: string, pin: string | null) => Promise<{ status: number; text: string }>;
/** The pin for a webhook address: null when no pin is needed (plain HTTP, or a certificate a CA trusts). */
export type ChatProbe = (url: string) => Promise<string | null>;

const RANK: Record<NotificationLevel, number> = { info: 0, warning: 1, alarm: 2 };
const MARK: Record<NotificationLevel, string> = { info: 'ℹ️', warning: '⚠️', alarm: '🚨' };

export class ChatError extends Error {
  constructor(
    message: string,
    readonly status = 400,
  ) {
    super(message);
  }
}

const target = (u: URL) => {
  const host = u.hostname.replace(/^\[|\]$/g, '');
  return { host, port: Number(u.port || 443), servername: net.isIP(host) ? undefined : host };
};

/** A TLS connection to the server, with what it presented: whether a CA vouches for it, and its key's SHA-256. */
function connect(u: URL): Promise<{ socket: tls.TLSSocket; trusted: boolean; pin: string }> {
  return new Promise((resolve, reject) => {
    const socket = tls.connect({ ...target(u), rejectUnauthorized: false, timeout: 10_000 }, () => {
      const cert = socket.getPeerX509Certificate();
      if (!cert) {
        socket.destroy();
        reject(new ChatError('Synology Chat presented no certificate', 502));
        return;
      }
      resolve({ socket, trusted: socket.authorized, pin: spkiFingerprint(cert) });
    });
    socket.once('timeout', () => socket.destroy(new Error('Synology Chat did not answer in time')));
    socket.once('error', reject);
  });
}

/** Looks at the server's certificate when the webhook is saved: a CA-trusted one needs no pin. */
export const defaultProbe: ChatProbe = async (url) => {
  const u = new URL(url);
  if (u.protocol !== 'https:') return null;
  const { socket, trusted, pin } = await connect(u).catch((err: Error) => {
    throw new ChatError(`Couldn't reach Synology Chat at ${u.host}: ${err.message}`, 502);
  });
  socket.destroy();
  return trusted ? null : pin;
};

/** Posts form-encoded, as Chat's incoming webhooks expect, over a connection whose certificate meets the pin. */
export const defaultPost: ChatPost = async (url, body, pin) => {
  const u = new URL(url);
  let socket: tls.TLSSocket | undefined;
  if (u.protocol === 'https:' && pin) {
    const c = await connect(u);
    if (c.pin !== pin) {
      c.socket.destroy();
      throw new ChatError("Synology Chat's certificate has changed since the webhook was saved. If you renewed it, save the webhook again on the Notifications page.", 502);
    }
    socket = c.socket;
  }
  return new Promise((resolve, reject) => {
    const lib = u.protocol === 'https:' ? https : http;
    const req = lib.request(
      u,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'Content-Length': Buffer.byteLength(body) },
        timeout: 10_000,
        // The pinned connection, already checked; without a pin, HTTPS checks the certificate as usual.
        ...(socket ? { createConnection: () => socket } : {}),
      },
      (res) => {
        let text = '';
        res.setEncoding('utf8');
        res.on('data', (c: string) => (text += c.slice(0, 2000)));
        res.on('end', () => resolve({ status: res.statusCode ?? 0, text }));
      },
    );
    req.on('timeout', () => req.destroy(new Error('Synology Chat did not answer in time')));
    req.on('error', reject);
    req.end(body);
  });
};

export function chatText(n: Pick<Notification, 'level' | 'title' | 'body'>): string {
  return `${MARK[n.level]} ${n.title}${n.body ? `\n${n.body}` : ''}`.slice(0, 1500);
}

export class SynologyChat implements NotificationChannel {
  readonly name = 'Synology Chat';

  constructor(
    private readonly secretsDir: string,
    private readonly post: ChatPost = defaultPost,
    /** Who paused alerts, while they are paused (an app user the owner allowed). */
    private readonly paused: () => { by: string } | null = () => null,
    private readonly probe: ChatProbe = defaultProbe,
  ) {}

  private file(): string {
    return path.join(this.secretsDir, 'synology-chat.json');
  }

  settings(): ChatSettings | null {
    try {
      const v = JSON.parse(fs.readFileSync(this.file(), 'utf8')) as Partial<ChatSettings>;
      if (typeof v.url !== 'string' || !v.minLevel || !(v.minLevel in RANK)) return null;
      return { url: v.url, minLevel: v.minLevel, ...(v.pin === null || typeof v.pin === 'string' ? { pin: v.pin } : {}) };
    } catch {
      return null;
    }
  }

  view(): ChatView {
    const s = this.settings();
    if (!s) return { configured: false, address: null, minLevel: 'warning' };
    const u = new URL(s.url);
    return { configured: true, address: `${u.protocol}//${u.host}${u.pathname}`, minLevel: s.minLevel };
  }

  /** Checks and keeps the webhook address, with how its server is trusted. Only Chat's incoming webhook addresses are accepted. */
  async save(input: { url?: unknown; minLevel?: unknown }): Promise<ChatView> {
    const current = this.settings();
    const minLevel = typeof input.minLevel === 'string' && input.minLevel in RANK ? (input.minLevel as NotificationLevel) : (current?.minLevel ?? 'warning');
    let url = current?.url ?? '';
    if (typeof input.url === 'string' && input.url.trim()) {
      let u: URL;
      try {
        u = new URL(input.url.trim());
      } catch {
        throw new ChatError("That isn't a web address");
      }
      if (!/^https?:$/.test(u.protocol) || u.searchParams.get('api') !== 'SYNO.Chat.External' || u.searchParams.get('method') !== 'incoming' || !u.searchParams.get('token')) {
        throw new ChatError("Paste the incoming webhook's address from Synology Chat (Integration → Incoming Webhooks); it contains api=SYNO.Chat.External and a token");
      }
      url = u.toString();
    }
    if (!url) throw new ChatError('Paste the incoming webhook address first');
    this.write({ url, minLevel, pin: await this.probe(url) });
    return this.view();
  }

  private write(settings: ChatSettings): void {
    fs.mkdirSync(this.secretsDir, { recursive: true, mode: 0o700 });
    fs.writeFileSync(this.file(), JSON.stringify(settings), { mode: 0o600 });
  }

  clear(): void {
    fs.rmSync(this.file(), { force: true });
  }

  /** Posts a message; throws with Chat's own reason when it refuses. */
  async send(text: string): Promise<void> {
    const s = this.settings();
    if (!s) throw new ChatError('Synology Chat is not set up', 409);
    // Settings saved by an older hub: the certificate is looked at, and pinned, on the first post.
    let pin = s.pin;
    if (pin === undefined) {
      pin = await this.probe(s.url);
      this.write({ ...s, pin });
    }
    const res = await this.post(s.url, `payload=${encodeURIComponent(JSON.stringify({ text }))}`, pin);
    let ok = res.status >= 200 && res.status < 300;
    let reason = `answered ${res.status}`;
    try {
      const j = JSON.parse(res.text) as { success?: boolean; error?: { code?: number; errors?: unknown } };
      if (j.success === false) {
        ok = false;
        reason = `refused it (error ${j.error?.code ?? '?'})`;
      }
    } catch {
      // Not JSON: judged by the status alone.
    }
    if (!ok) throw new ChatError(`Synology Chat ${reason}. Check the webhook in Chat (Integration → Incoming Webhooks).`, 502);
  }

  async deliver(n: Notification): Promise<void> {
    const s = this.settings();
    if (!s || RANK[n.level] < RANK[s.minLevel]) return;
    const pause = this.paused();
    if (pause) {
      console.log(`hub: alert not sent to Synology Chat, paused by ${pause.by}: ${n.title}`);
      return;
    }
    await this.send(chatText(n));
  }
}
