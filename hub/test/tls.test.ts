import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import type { AddressInfo } from 'node:net';
import type { TLSSocket } from 'node:tls';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { openDatabase } from '../src/db.js';
import { buildInternalServer } from '../src/server.js';
import { CERT_DAYS, ensureTlsIdentity, renewalDue } from '../src/tls.js';
import { signIn } from './helpers.js';

// The hub's TLS identity (0021) and the web interface over HTTPS (0005).
const DAY = 24 * 3600 * 1000;
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'synbee-tls-'));

describe('TLS certificate', () => {
  it('lasts 825 days, names the NAS and serves as a server certificate', async () => {
    const id = await ensureTlsIdentity(tmp(), { dns: ['nas', 'nas.local', 'not a name'], ip: ['192.168.1.20'] });
    const x = new crypto.X509Certificate(id.cert);
    expect(Math.round((id.notAfter.getTime() - id.notBefore.getTime()) / DAY)).toBe(CERT_DAYS);
    expect(x.subjectAltName).toBe('DNS:nas, DNS:nas.local, IP Address:192.168.1.20');
    expect(x.keyUsage).toContain('1.3.6.1.5.5.7.3.1');
    expect(x.checkIP('192.168.1.20')).toBe('192.168.1.20');
  });

  it('is renewed with the same key when under a year is left, so the app pin stays valid', async () => {
    const dir = tmp();
    const start = new Date('2027-01-01T00:00:00Z');
    const first = await ensureTlsIdentity(dir, undefined, start);
    // Well within its life: kept as it is.
    const later = await ensureTlsIdentity(dir, undefined, new Date(start.getTime() + 300 * DAY));
    expect(later.cert).toBe(first.cert);
    expect(renewalDue(later, new Date(start.getTime() + 300 * DAY))).toBe(false);
    // Under a year left: a new certificate, the same key and pin.
    const when = new Date(start.getTime() + (CERT_DAYS - 364) * DAY);
    expect(renewalDue(first, when)).toBe(true);
    const renewed = await ensureTlsIdentity(dir, undefined, when);
    expect(renewed.cert).not.toBe(first.cert);
    expect(renewed.key).toBe(first.key);
    expect(renewed.fingerprint).toBe(first.fingerprint);
    expect(renewed.notAfter.getTime()).toBeGreaterThan(first.notAfter.getTime());
  });

  it('replaces a certificate that lives longer than browsers accept', () => {
    const now = new Date('2027-01-01T00:00:00Z');
    expect(renewalDue({ notBefore: now, notAfter: new Date(now.getTime() + 3650 * DAY) }, now)).toBe(true);
    expect(renewalDue({ notBefore: now, notAfter: new Date(now.getTime() + CERT_DAYS * DAY) }, now)).toBe(false);
  });
});

describe('web interface over HTTPS', () => {
  it('serves HTTPS with the hub key and answers plain HTTP with a redirect', async () => {
    const id = await ensureTlsIdentity(tmp());
    const app = buildInternalServer({ webSetup: true, db: openDatabase(':memory:'), version: 'test', https: { key: id.key, cert: id.cert } });
    const cookie = await signIn(app);
    await app.listen({ host: '127.0.0.1', port: 0 });
    const port = (app.server.address() as AddressInfo).port;
    try {
      const secure = await new Promise<{ status: number; fingerprint: string; body: string }>((resolve, reject) => {
        https
          .get({ host: '127.0.0.1', port, path: '/api/devices', rejectUnauthorized: false, headers: { cookie, host: `127.0.0.1:${port}` } }, (res) => {
            const peer = (res.socket as TLSSocket).getPeerX509Certificate()!;
            const fingerprint = crypto.createHash('sha256').update(peer.publicKey.export({ type: 'spki', format: 'der' })).digest('base64');
            let body = '';
            res.on('data', (c) => (body += c));
            res.on('end', () => resolve({ status: res.statusCode ?? 0, fingerprint, body }));
          })
          .on('error', reject);
      });
      expect(secure.status).toBe(200);
      expect(secure.fingerprint).toBe(id.fingerprint);
      const plain = await new Promise<{ status: number; location?: string }>((resolve, reject) => {
        http.get({ host: '127.0.0.1', port, path: '/devices?x=1', headers: { host: `nas.local:${port}` } }, (res) => (res.resume(), resolve({ status: res.statusCode ?? 0, location: res.headers.location }))).on('error', reject);
      });
      expect(plain).toEqual({ status: 301, location: `https://nas.local:${port}/devices?x=1` });
      const foreign = await new Promise<number>((resolve, reject) => {
        http.get({ host: '127.0.0.1', port, path: '/', headers: { host: 'evil.example.com' } }, (res) => (res.resume(), resolve(res.statusCode ?? 0))).on('error', reject);
      });
      expect(foreign).toBe(400);
    } finally {
      await app.close();
    }
  });
});
