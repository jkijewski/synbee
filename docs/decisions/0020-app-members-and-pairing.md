# 0020. App members, paired by QR code

## Context

The mobile app is for the people who live in the home. It must be simple to set up for a family, must not depend on outside accounts, and must not be able to change how the home is configured.

## Decision

- **Members are SynBee's own,** not DSM users. A member is a name with permissions and paired phones, stored in the hub's database. Nobody needs a DSM account to use the app, and removing a member removes their phones in the same place.
- **No passwords in the app.** A phone proves who it is with a token it receives once, when it is paired. The hub keeps only the token's SHA-256 hash.
- **Pairing by QR code, at home or away.** The owner chooses "Pair a phone" for a member. The QR code (and a short code to type) holds the hub's home addresses, its outside address when the app may be used away from home, the fingerprint of its key, and a one-time code valid for 10 minutes. Pairing is accepted on the home network, and from outside only while "Using the app away from home" is on. The one-time code has 50 bits and is used once, and attempts are limited per address.
- **Away from home per phone.** Each phone has its own "Away from home" switch: off for a phone paired at home, on for one paired away from home, since it is evidently meant to be used there.
- **Permissions are revocations.** A new member may use every existing action and room until the owner revokes one. Devices follow their main room.
- **New actions, rooms and status tiles per member:** "allowed", or "hidden until I allow them", the default for a new member, so a child's phone doesn't gain the garage door the day the owner adds it. For "hidden", database triggers add the revocation whenever an action, a room or a status tile's device tile, sensor group or check is created, by any part of the hub (the web page, the Tuya import). Members from before this choice keep "allowed", which is what they had.
- **No admin in the app.** Members, permissions and phones are managed only in the web interface, behind the owner's sign-in.

## Alternatives considered

- **Google sign-in.** Needs an OAuth project per installation and an allowlist of accounts, and ties the home to an outside account.
- **DSM users.** Every family member would need a DSM account, which can open shared folders; packages can't easily read or check DSM users without root; and phones wouldn't be revoked when a DSM user is deleted.
- **A password per member.** Something to remember and reset, while the phone itself is what should be trusted.

## Consequences

- A new or reinstalled phone is paired again, which takes seconds.
- A stolen phone keeps working until the owner revokes it.
