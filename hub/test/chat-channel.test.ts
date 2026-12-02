import fs from 'node:fs';
import https from 'node:https';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { defaultPost, defaultProbe, SynologyChat, type ChatPost, type ChatProbe } from '../src/chat-channel.js';
import { ensureTlsIdentity, rotateTlsIdentity } from '../src/tls.js';
import type { Notification } from '../src/notifications.js';

// Alerts through Synology Chat: only Chat webhook addresses, the token kept privately, levels, and Chat's refusals.
const URL_OK = 'https://192.168.1.20:5001/webapi/entry.cgi?api=SYNO.Chat.External&method=incoming&version=2&token=%22abc123%22';
const note = (level: Notification['level'], title: string): Notification => ({ id: 1, at: 0, level, title, body: '', ieee: null, ruleId: null, repeats: 0, read: false });

function setup(answer = { status: 200, text: '{"success":true}' }) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'synbee-chat-'));
  const posts: Array<{ url: string; body: string; pin: string | null }> = [];
  const post: ChatPost = async (url, body, pin) => (posts.push({ url, body, pin }), answer);
  return { dir, posts, chat: new SynologyChat(dir, post, undefined, probe) };
}
const probe: ChatProbe = async () => 'PIN=';

describe('Synology Chat channel', () => {
  it('accepts only incoming webhook addresses, keeps them owner-only and shows them without the token', async () => {
    const { dir, chat } = setup();
    expect(chat.view()).toEqual({ configured: false, address: null, minLevel: 'warning' });
    await expect(chat.save({ url: 'https://example.com/hook' })).rejects.toThrow(/incoming webhook/);
    await expect(chat.save({ url: 'not a url' })).rejects.toThrow(/web address/);
    expect(await chat.save({ url: URL_OK, minLevel: 'alarm' })).toEqual({ configured: true, address: 'https://192.168.1.20:5001/webapi/entry.cgi', minLevel: 'alarm' });
    expect(JSON.stringify(chat.view())).not.toContain('abc123');
    expect(fs.statSync(path.join(dir, 'synology-chat.json')).mode & 0o777).toBe(0o600);
    expect(chat.settings()!.pin).toBe('PIN=');
    // Changing only the level keeps the address.
    expect((await chat.save({ minLevel: 'info' })).minLevel).toBe('info');
    expect(chat.settings()!.url).toContain('abc123');
    chat.clear();
    expect(chat.view().configured).toBe(false);
  });

  it('posts notifications at or above the chosen level, form-encoded as Chat expects', async () => {
    const { chat, posts } = setup();
    await chat.save({ url: URL_OK, minLevel: 'warning' });
    await chat.deliver(note('info', 'Just so you know'));
    await chat.deliver(note('warning', 'Balcony door is open'));
    expect(posts).toHaveLength(1);
    expect(posts[0]!.url).toBe(URL_OK.replace('%22abc123%22', '%22abc123%22'));
    expect(JSON.parse(decodeURIComponent(posts[0]!.body.replace(/^payload=/, '')))).toEqual({ text: '⚠️ Balcony door is open' });
    expect(posts[0]!.pin).toBe('PIN=');
  });

  it('pins the certificate on the first post when settings were saved without a pin', async () => {
    const { dir, chat, posts } = setup();
    fs.writeFileSync(path.join(dir, 'synology-chat.json'), JSON.stringify({ url: URL_OK, minLevel: 'info' }));
    await chat.send('x');
    expect(posts[0]!.pin).toBe('PIN=');
    expect(chat.settings()!.pin).toBe('PIN=');
  });

  it("reports Chat's refusal", async () => {
    const { chat } = setup({ status: 200, text: '{"success":false,"error":{"code":404}}' });
    await chat.save({ url: URL_OK });
    await expect(chat.send('x')).rejects.toThrow(/refused it \(error 404\)/);
    await expect(new SynologyChat(fs.mkdtempSync(path.join(os.tmpdir(), 'synbee-chat-'))).send('x')).rejects.toThrow(/not set up/);
  });
});

describe('pausing alerts', () => {
  it('holds back Chat posts while paused, and resumes', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'synbee-chat-'));
    const posts: string[] = [];
    let paused: { by: string } | null = { by: 'Anna (Pixel)' };
    const chat = new SynologyChat(dir, async (_u, body) => (posts.push(body), { status: 200, text: '{"success":true}' }), () => paused, probe);
    await chat.save({ url: URL_OK, minLevel: 'info' });
    await chat.deliver(note('alarm', 'Leak'));
    expect(posts).toHaveLength(0);
    paused = null;
    await chat.deliver(note('alarm', 'Leak'));
    expect(posts).toHaveLength(1);
  });
});

describe('the pinned connection to Chat', () => {
  it("records a self-signed server's key, posts while it stays, and refuses a different one", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'synbee-chat-tls-'));
    const identity = await ensureTlsIdentity(dir);
    const bodies: string[] = [];
    const server = https.createServer({ key: identity.key, cert: identity.cert }, (req, res) => {
      let b = '';
      req.on('data', (c) => (b += c));
      req.on('end', () => (bodies.push(b), res.end('{"success":true}')));
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    const url = `https://127.0.0.1:${(server.address() as AddressInfo).port}/webapi/entry.cgi?api=SYNO.Chat.External&method=incoming&version=2&token=x`;
    try {
      const pin = await defaultProbe(url);
      expect(pin).toBe(identity.fingerprint);
      expect((await defaultPost(url, 'payload=hello', pin)).status).toBe(200);
      expect(bodies).toEqual(['payload=hello']);
      // Without a pin, a certificate no CA vouches for is refused.
      await expect(defaultPost(url, 'payload=x', null)).rejects.toThrow(/self-signed|certificate/);
      // A new key on the server: refused, and nothing is sent.
      const other = await rotateTlsIdentity(dir);
      server.setSecureContext({ key: other.key, cert: other.cert });
      await expect(defaultPost(url, 'payload=secret', pin)).rejects.toThrow(/certificate has changed/);
      expect(bodies).toEqual(['payload=hello']);
    } finally {
      server.close();
    }
  });
});
