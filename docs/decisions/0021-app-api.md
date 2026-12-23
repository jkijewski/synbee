# 0021. The app API: its own TLS listener, at home and away

## Decision

- **A second listener (default 8443)** serves only the app API, under `/api/app/v1/`. The web interface's routes don't exist there, and the app's routes don't exist on the web port.
- **TLS with the hub's own key,** an EC P-256 key and a self-signed certificate generated on first start and kept in the package's private folder; the web interface uses the same identity ([0005](0005-home-network-only.md)). The app pins the key's SHA-256 fingerprint from the pairing QR code, so there are no certificate warnings and no domain is needed. A certificate lasts 825 days, the longest Apple's browsers accept, and names the NAS's host name and home addresses. When under a year is left, the hub issues a new one for the same key, at start and in a daily check while running, and both listeners switch to it without a restart; the pin stays valid.
- **Home network by default** (the same home network as the web interface, [0005](0005-home-network-only.md); a request through a proxy counts as from outside); **away from home when the owner allows it,** as Synology Photos does: an address of the home's internet connection (a fixed IP, or a DDNS name such as DSM's own `*.synology.me`) and a port the router forwards to the app port, switched on for the hub and for each phone ([0020](0020-app-members-and-pairing.md)). The app pins the hub's key, so the certificate needs no domain, and a server at the wrong address gets nothing. Ping (which says only that this is a SynBee hub and its API version, not SynBee's version) is accepted from anywhere; pairing from outside only while away-from-home use is on, and everything else then only for allowed phones. A token refused 20 times in 10 minutes is blocked for its address for a while; other phones behind that address keep working, since mobile carriers share one address among many customers. Only the app port is forwarded, never the web interface's.
- **Checks on the matched route,** like the web port ([0005](0005-home-network-only.md)); rate limits per IPv4 address or IPv6 /64, the range one home or phone has to itself (120 requests a minute, 10 pairing attempts a minute), each limit keeping at most 20,000 addresses and dropping expired ones once a window, so a flood of new addresses can neither slow the hub nor fill its memory; small bodies and short timeouts.
- **Versioned contract:** a breaking change gets a new prefix, and the old one stays for a release. The requirements are in [the app API spec](../../openspec/specs/app-api/spec.md).
- **The contract is code, and the document is generated from it.** Every route's request and answer is a JSON Schema in `hub/src/app-api-schema.ts`. The listener serializes answers and checks requests with those schemas and refuses at start a route that isn't in them; `npm run openapi` writes [`openapi/app-api.json`](../../openapi/app-api.json) (OpenAPI 3.1) from them, and a test fails when the committed document is stale. So the document can't drift from what the hub sends.

## Alternatives considered

- **The app on the web port.** Plain HTTP on Wi-Fi would expose the phone's token to anyone on the network, and one listener would mix the owner's and the members' access.
- **A certificate from a public authority.** Needs a domain and renewals, for a hub that is reached by its IP address.

## Consequences

- The package registers a second port, marked as forwardable for away-from-home use.
- Changing the hub's key means pairing every phone again.
