import type { FastifyInstance } from 'fastify';
import { HomeNetwork } from '../src/network.js';

export const TEST_PASSWORD = 'test-password-1234';

// Sets the owner password on a fresh hub and returns the session cookie header.
export async function signIn(app: FastifyInstance): Promise<string> {
  const res = await app.inject({ method: 'POST', url: '/api/auth/setup', payload: { password: TEST_PASSWORD } });
  if (res.statusCode !== 200) throw new Error(`setup failed: ${res.body}`);
  return String(res.headers['set-cookie']).split(';')[0]!;
}

/** A home network that doesn't depend on the test machine: one interface on 192.168.1.0/24. */
export const testHome = (extra: string[] = []) =>
  new HomeNetwork(
    () => extra,
    () => ({ eth0: [{ address: '192.168.1.20', netmask: '255.255.255.0', family: 'IPv4', mac: '00:11:32:00:00:01', internal: false, cidr: '192.168.1.20/24' }] }),
  );
