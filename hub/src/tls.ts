import 'reflect-metadata';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import * as x509 from '@peculiar/x509';

// The hub's own TLS identity (0021), for both listeners: an EC P-256 key and a self-signed certificate. The app pins
// the public key, so a new certificate always keeps the same key. Certificates last 825 days, the longest that Apple's
// browsers accept, and the hub issues a new one when less than a year is left: at start and once a day while running.

x509.cryptoProvider.set(crypto.webcrypto as Crypto);

export interface TlsIdentity {
  key: string;
  cert: string;
  /** SHA-256 of the SubjectPublicKeyInfo, base64: what the app pins. */
  fingerprint: string;
  notBefore: Date;
  notAfter: Date;
}

/** The names the web interface is opened by, written into the certificate: host names and IP addresses. */
export interface TlsNames {
  dns: string[];
  ip: string[];
}

const DAY = 24 * 3600 * 1000;
export const CERT_DAYS = 825;
export const RENEW_BEFORE_DAYS = 365;
const ALG = { name: 'ECDSA', namedCurve: 'P-256', hash: 'SHA-256' } as const;
const DEFAULT_NAMES: TlsNames = { dns: ['localhost'], ip: ['127.0.0.1'] };
const files = (dir: string) => ({ key: path.join(dir, 'tls-key.pem'), cert: path.join(dir, 'tls-cert.pem') });

export function spkiFingerprint(certPem: string | crypto.X509Certificate): string {
  const cert = typeof certPem === 'string' ? new crypto.X509Certificate(certPem) : certPem;
  const spki = cert.publicKey.export({ type: 'spki', format: 'der' });
  return crypto.createHash('sha256').update(spki).digest('base64');
}

async function selfSign(keys: CryptoKeyPair, names: TlsNames, now: Date): Promise<string> {
  const dns = [...new Set(names.dns.filter((n) => /^[A-Za-z0-9]([A-Za-z0-9.-]{0,251}[A-Za-z0-9])?$/.test(n)))];
  const ip = [...new Set(names.ip)];
  const cert = await x509.X509CertificateGenerator.createSelfSigned({
    serialNumber: `01${crypto.randomBytes(15).toString('hex')}`,
    name: 'CN=SynBee',
    notBefore: new Date(now.getTime() - 60_000),
    notAfter: new Date(now.getTime() + CERT_DAYS * DAY),
    signingAlgorithm: ALG,
    keys,
    extensions: [
      new x509.BasicConstraintsExtension(false, undefined, true),
      new x509.KeyUsagesExtension(x509.KeyUsageFlags.digitalSignature, true),
      new x509.ExtendedKeyUsageExtension([x509.ExtendedKeyUsage.serverAuth]),
      ...(dns.length + ip.length
        ? [new x509.SubjectAlternativeNameExtension([...dns.map((value) => ({ type: 'dns' as const, value })), ...ip.map((value) => ({ type: 'ip' as const, value }))])]
        : []),
    ],
  });
  return cert.toString('pem');
}

function load(dir: string): TlsIdentity | null {
  const f = files(dir);
  if (!fs.existsSync(f.key) || !fs.existsSync(f.cert)) return null;
  const cert = fs.readFileSync(f.cert, 'utf8');
  const x = new crypto.X509Certificate(cert);
  return { key: fs.readFileSync(f.key, 'utf8'), cert, fingerprint: spkiFingerprint(x), notBefore: new Date(x.validFrom), notAfter: new Date(x.validTo) };
}

/** Writes the certificate under a new name first, then renames it, so a crash never leaves half a file. */
function writeCert(dir: string, cert: string): void {
  const f = files(dir);
  fs.writeFileSync(`${f.cert}.new`, cert, { mode: 0o644 });
  fs.renameSync(`${f.cert}.new`, f.cert);
}

async function create(dir: string, names: TlsNames, now: Date): Promise<TlsIdentity> {
  const keys = (await crypto.webcrypto.subtle.generateKey(ALG, true, ['sign', 'verify'])) as CryptoKeyPair;
  const pkcs8 = Buffer.from(await crypto.webcrypto.subtle.exportKey('pkcs8', keys.privateKey));
  const key = `-----BEGIN PRIVATE KEY-----\n${pkcs8.toString('base64').match(/.{1,64}/g)!.join('\n')}\n-----END PRIVATE KEY-----\n`;
  const cert = await selfSign(keys, names, now);
  fs.writeFileSync(files(dir).key, key, { mode: 0o600 });
  writeCert(dir, cert);
  return load(dir)!;
}

/** Whether the certificate should be replaced: under a year left, or longer-lived than browsers accept. */
export function renewalDue(identity: Pick<TlsIdentity, 'notBefore' | 'notAfter'>, now = new Date()): boolean {
  const left = identity.notAfter.getTime() - now.getTime();
  const lifetime = identity.notAfter.getTime() - identity.notBefore.getTime();
  return left < RENEW_BEFORE_DAYS * DAY || lifetime > (CERT_DAYS + 1) * DAY;
}

/** A new certificate for the existing key, so the app's pin stays valid. */
export async function renewCertificate(dir: string, names: TlsNames = DEFAULT_NAMES, now = new Date()): Promise<TlsIdentity> {
  const current = load(dir);
  if (!current) throw new Error('No TLS key to renew');
  const privateKey = crypto.createPrivateKey(current.key);
  const spki = crypto.createPublicKey(privateKey).export({ type: 'spki', format: 'der' });
  const pkcs8 = privateKey.export({ type: 'pkcs8', format: 'der' });
  const keys = {
    privateKey: await crypto.webcrypto.subtle.importKey('pkcs8', pkcs8, ALG, true, ['sign']),
    publicKey: await crypto.webcrypto.subtle.importKey('spki', spki, ALG, true, ['verify']),
  } as CryptoKeyPair;
  writeCert(dir, await selfSign(keys, names, now));
  return load(dir)!;
}

/** Loads the identity, creating it on first start and renewing its certificate when due. */
export async function ensureTlsIdentity(dir: string, names: TlsNames = DEFAULT_NAMES, now = new Date()): Promise<TlsIdentity> {
  const current = load(dir);
  if (!current) return create(dir, names, now);
  return renewalDue(current, now) ? renewCertificate(dir, names, now) : current;
}

/** Replaces the key pair; paired apps must pair again. */
export async function rotateTlsIdentity(dir: string, names: TlsNames = DEFAULT_NAMES): Promise<TlsIdentity> {
  const f = files(dir);
  fs.rmSync(f.key, { force: true });
  fs.rmSync(f.cert, { force: true });
  return create(dir, names, new Date());
}
