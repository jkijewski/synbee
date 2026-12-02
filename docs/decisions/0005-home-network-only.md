# 0005. The web interface, on the home network only, over HTTPS

## Context

Setup and automations happen in a browser on the home network. The hub holds the Zigbee network and its key, so it must not be reachable from the internet, and nobody else on the home network (a guest, an IoT device, a page in a browser) may take it over or read the owner's session.

## Decision

- **One HTTPS listener (default 8090)** serves the web interface and its API, with the hub's own key and self-signed certificate ([0021](0021-app-api.md)). The same port answers plain HTTP only with a redirect to HTTPS, so old bookmarks still work; the first byte of a connection tells the two apart.
  - Only the **home network** may use it: loopback, the subnets of the NAS's own network interfaces (not containers, virtual machine bridges or VPN tunnels), and extra networks the owner lists on the Status page (each at most a /8, or a /16 for IPv6; the owner's own computer must stay inside). Other private addresses are not home.
  - A request carrying `X-Forwarded-For`, `Forwarded` or `X-Real-IP` came through a proxy and is refused, whatever its address: a reverse proxy on the NAS would otherwise make the internet look like 127.0.0.1.
  - Every API route except health and sign-in needs the owner's session: a server-side session in a cookie (`HttpOnly`, `Secure`, `SameSite=Strict`, 7 days). The password is stored with scrypt; five wrong passwords lock that address out for a minute.
  - **The admin password comes from the package's install wizard,** which only DSM administrators can run: entered twice, at least 10 characters, checked before anything is installed. The wizard hands it to the hub in an owner-only file in the private folder; the hub hashes it at start and deletes the file. The upgrade wizard sets a new one the same way, signing everyone out. The web page never sets a password on the NAS, so nobody on the network can claim a fresh hub first; first-run setup in the browser exists only in development and the simulator.
  - Only home host names are accepted: an IP address, `localhost`, a single-label name, or a local suffix (`.local`, `.lan`, `.home`, `.home.arpa`, `.internal`, `.localdomain`). This stops DNS-rebinding pages; `HUB_ALLOWED_HOSTS` adds other names.
  - Changes (anything but GET) are refused when the browser's Origin isn't SynBee's own page, because another app on the same NAS counts as the same site for cookies.
  - It must never be forwarded on the router.
- **Access checks use the matched route,** not the raw URL. Fastify decodes the path when routing, so a check on the raw URL could be bypassed with percent-encoding.
- API answers are never cached (`Cache-Control: no-store`) or sniffed (`nosniff`). The web page has a Content Security Policy.
- **The web interface is never reachable from outside.** The phone app has a listener of its own, with its own protection, and only that one may be forwarded ([0021](0021-app-api.md)). It uses the same home network rule.

## Alternatives considered

- **Plain HTTP on the home network.** Anyone on the same Wi-Fi could read the password and the session cookie.
- **The owner's own certificate (for example DSM's Let's Encrypt one).** Needs a public name and renewal hand-over between DSM and the package; the self-signed certificate works on every NAS without setup.
- **DSM's reverse proxy.** Ties SynBee to DSM's web server configuration, and invites forwarding it to the internet.
- **Every private address counts as home.** Simple, but a guest VLAN, a container network or a VPN would then be "home".
- **First-run setup in the browser.** Whoever opens a freshly installed hub first would become its owner.

## Consequences

- The browser warns about the hub's self-signed certificate on the first visit; the owner accepts it once per browser ([installation](../installation.md)).
- The owner opens SynBee by the NAS address or its local name. Another name pointing at the NAS needs `HUB_ALLOWED_HOSTS`. Computers on another subnet need their network added on the Status page.
- A forgotten password is replaced in Package Center's wizard, never in the web page.
- The web interface needs no router setting. Using the app away from home needs one forwarded port, the app's.
