import http from 'node:http';
import type net from 'node:net';
import type tls from 'node:tls';

// The web interface speaks HTTPS only (0005). A browser that still opens http://nas:8090 (an old bookmark) would get
// an empty answer from a TLS port, so the same port also answers plain HTTP, with nothing but a redirect to HTTPS.
// The first byte of a connection tells them apart: a TLS handshake starts with 0x16.

const TLS_HANDSHAKE = 0x16;

/** Lets `server` (an HTTPS server, not yet listening) send plain-HTTP visitors to `redirectTo(host, path)`, or refuse them when it returns null. */
export function redirectPlainHttp(server: tls.Server, redirectTo: (host: string | undefined, path: string) => string | null): void {
  const plain = http.createServer({ requestTimeout: 10_000 }, (req, res) => {
    const target = redirectTo(req.headers.host, req.url ?? '/');
    if (!target) {
      res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8', Connection: 'close' }).end('Open SynBee with https://');
      return;
    }
    res.writeHead(301, { Location: target, 'Cache-Control': 'no-store', Connection: 'close' }).end();
  });
  const tlsListeners = server.listeners('connection') as Array<(socket: net.Socket) => void>;
  server.removeAllListeners('connection');
  server.on('connection', (socket: net.Socket) => {
    // A connection that never says anything is closed after a while, like the HTTPS server's own handshake timeout.
    socket.setTimeout(15_000, () => socket.destroy());
    socket.once('error', () => socket.destroy());
    socket.once('data', (first: Buffer) => {
      socket.pause();
      socket.setTimeout(0);
      socket.unshift(first);
      if (first[0] === TLS_HANDSHAKE) for (const l of tlsListeners) l.call(server, socket);
      else plain.emit('connection', socket);
      process.nextTick(() => socket.resume());
    });
  });
}
