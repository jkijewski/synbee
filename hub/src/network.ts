import net from 'node:net';
import os from 'node:os';

// What counts as the home network (0005): loopback, the subnets of the NAS's own network interfaces, and any extra
// networks the owner lists in settings. A request that came through a proxy (it carries a forwarding header) is from
// outside, whatever its address: a reverse proxy on the NAS would otherwise make the whole internet look like 127.0.0.1.

// Private addresses: true for loopback, private (RFC 1918), link-local and IPv6 unique-local addresses, including IPv4-mapped IPv6.
export function isLocalAddress(address: string | undefined): boolean {
  if (!address) return false;
  let ip = address;
  if (ip.startsWith('::ffff:') && net.isIPv4(ip.slice(7))) ip = ip.slice(7);
  if (net.isIPv4(ip)) {
    const [a, b] = ip.split('.').map(Number) as [number, number];
    return a === 10 || a === 127 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 169 && b === 254);
  }
  if (net.isIPv6(ip)) {
    const lower = ip.toLowerCase();
    return lower === '::1' || /^f[cd][0-9a-f]{2}:/.test(lower) || /^fe[89ab][0-9a-f]:/.test(lower);
  }
  return false;
}

/** Interfaces that are not the home network: loopback, containers, virtual machines' bridges and VPN tunnels. */
const NOT_HOME_INTERFACE = /^(lo|docker|br-|veth|virbr|tun|tap|wg|tailscale)/;

/** The address without an IPv6 zone and as plain IPv4 when it is IPv4-mapped, or null when it isn't an address. */
export function normaliseAddress(address: string | undefined): { ip: string; family: 'ipv4' | 'ipv6' } | null {
  if (!address) return null;
  let ip = address.replace(/%.*$/, '');
  if (/^::ffff:/i.test(ip) && net.isIPv4(ip.slice(7))) ip = ip.slice(7);
  if (net.isIPv4(ip)) return { ip, family: 'ipv4' };
  if (net.isIPv6(ip)) return { ip, family: 'ipv6' };
  return null;
}

/** A network as address/prefix; a bare address is one host. Null when it isn't one. */
export function parseCidr(text: string): { ip: string; prefix: number; family: 'ipv4' | 'ipv6' } | null {
  const [addr, len, ...rest] = text.trim().split('/');
  if (rest.length) return null;
  const a = normaliseAddress(addr);
  if (!a) return null;
  const max = a.family === 'ipv4' ? 32 : 128;
  const prefix = len === undefined ? max : /^\d{1,3}$/.test(len) ? Number(len) : NaN;
  if (!Number.isInteger(prefix) || prefix < 0 || prefix > max) return null;
  return { ...a, prefix };
}

/** The owner's extra home networks, checked: at most 20, none wider than a /8 (IPv4) or /16 (IPv6). */
export function validateHomeNetworks(input: unknown): string[] {
  if (!Array.isArray(input) || input.length > 20 || !input.every((x) => typeof x === 'string')) throw new Error('List up to 20 networks, such as 192.168.20.0/24');
  const out: string[] = [];
  for (const raw of input as string[]) {
    if (!raw.trim()) continue;
    const c = parseCidr(raw);
    if (!c) throw new Error(`"${raw.trim()}" isn't a network; write it as an address with a prefix, such as 192.168.20.0/24`);
    if (c.prefix < (c.family === 'ipv4' ? 8 : 16)) throw new Error(`${raw.trim()} is too wide to be a home network`);
    out.push(`${c.ip}/${c.prefix}`);
  }
  return [...new Set(out)];
}

/** Whether a request came through a proxy: it then counts as from outside, whatever its address. */
export function viaProxy(headers: Record<string, string | string[] | undefined>): boolean {
  return headers['x-forwarded-for'] !== undefined || headers.forwarded !== undefined || headers['x-real-ip'] !== undefined;
}

/** The subnets of the NAS's own network interfaces, as address/prefix: real interfaces only. */
export function interfaceSubnets(interfaces: NodeJS.Dict<os.NetworkInterfaceInfo[]> = os.networkInterfaces()): string[] {
  const found: string[] = [];
  for (const [name, list] of Object.entries(interfaces)) {
    if (NOT_HOME_INTERFACE.test(name)) continue;
    for (const i of list ?? []) {
      if (i.internal || !i.cidr) continue;
      const c = parseCidr(i.cidr);
      if (!c) continue;
      // The network itself, not the host's address in it: 192.168.1.20/24 is shown as 192.168.1.0/24.
      found.push(`${networkAddress(c.ip, c.prefix, c.family)}/${c.prefix}`);
    }
  }
  return [...new Set(found)];
}

export function networkAddress(ip: string, prefix: number, family: 'ipv4' | 'ipv6'): string {
  if (family === 'ipv4') {
    const n = ip.split('.').reduce((acc, part) => acc * 256 + Number(part), 0);
    const masked = prefix === 0 ? 0 : (n & (0xffffffff << (32 - prefix))) >>> 0;
    return [24, 16, 8, 0].map((s) => (masked >>> s) & 255).join('.');
  }
  // IPv6: expand to 8 groups, clear the host bits, and let the URL parser write it back in short form.
  const [head = '', tail = ''] = ip.split('::');
  const h = head ? head.split(':') : [];
  const t = tail ? tail.split(':') : [];
  const groups = ip.includes('::') ? [...h, ...Array(8 - h.length - t.length).fill('0'), ...t] : h;
  const bits = groups.map((g) => parseInt(g, 16));
  const out = bits.map((g, i) => {
    const keep = Math.max(0, Math.min(16, prefix - i * 16));
    return keep === 0 ? 0 : g & ((0xffff << (16 - keep)) & 0xffff);
  });
  return new URL(`http://[${out.map((g) => g.toString(16)).join(':')}]/`).hostname.slice(1, -1);
}

/**
 * The home network as the two listeners see it. The interfaces are read again at most once a minute (DHCP may change
 * them); `refresh()` applies changed settings at once.
 */
export class HomeNetwork {
  private list: net.BlockList | null = null;
  private builtAt = 0;

  constructor(
    private readonly extra: () => string[] = () => [],
    private readonly interfaces: () => NodeJS.Dict<os.NetworkInterfaceInfo[]> = () => os.networkInterfaces(),
    private readonly now: () => number = Date.now,
  ) {}

  /** The NAS's own subnets, as the owner sees them in settings. */
  detected(): string[] {
    return interfaceSubnets(this.interfaces());
  }

  refresh(): void {
    this.list = null;
  }

  /** Whether an address is on the home network. */
  includes(address: string | undefined, extra?: string[]): boolean {
    const a = normaliseAddress(address);
    if (!a) return false;
    return (extra ? this.build(extra) : this.current()).check(a.ip, a.family);
  }

  /** Whether a request is from the home network: its own address, and no proxy in between. */
  request(req: { socket: { remoteAddress?: string }; headers: Record<string, string | string[] | undefined> }): boolean {
    return !viaProxy(req.headers) && this.includes(req.socket.remoteAddress);
  }

  private current(): net.BlockList {
    if (!this.list || this.now() - this.builtAt > 60_000) {
      this.list = this.build(this.extra());
      this.builtAt = this.now();
    }
    return this.list;
  }

  private build(extra: string[]): net.BlockList {
    const list = new net.BlockList();
    list.addSubnet('127.0.0.0', 8, 'ipv4');
    list.addAddress('::1', 'ipv6');
    for (const cidr of [...this.detected(), ...extra]) {
      const c = parseCidr(cidr);
      if (c) list.addSubnet(c.ip, c.prefix, c.family);
    }
    return list;
  }
}

/** The NAS's home network IPv4 addresses, for the app's pairing code: real interfaces only, 192.168.x first. */
export function homeAddresses(interfaces: NodeJS.Dict<os.NetworkInterfaceInfo[]> = os.networkInterfaces()): string[] {
  const found: string[] = [];
  for (const [name, list] of Object.entries(interfaces)) {
    if (NOT_HOME_INTERFACE.test(name)) continue;
    for (const i of list ?? []) if (i.family === 'IPv4' && !i.internal && isLocalAddress(i.address) && !i.address.startsWith('169.254.')) found.push(i.address);
  }
  const rank = (a: string) => (a.startsWith('192.168.') ? 0 : a.startsWith('10.') ? 1 : 2);
  return [...new Set(found)].sort((a, b) => rank(a) - rank(b));
}

/** This NAS's address as another device on the network sees it: the local end of a connection to that device. */
export function localAddressTowards(host: string, port = 80, timeoutMs = 4000): Promise<string> {
  return new Promise((resolve, reject) => {
    const socket = net.connect({ host, port });
    const done = (fn: () => void) => {
      clearTimeout(timer);
      socket.destroy();
      fn();
    };
    const timer = setTimeout(() => done(() => reject(new Error(`${host} did not answer`))), timeoutMs);
    socket.once('connect', () => {
      const local = socket.localAddress?.replace(/^::ffff:/, '') ?? '';
      done(() => (local ? resolve(local) : reject(new Error('No local address'))));
    });
    socket.once('error', (err) => done(() => reject(err)));
  });
}
