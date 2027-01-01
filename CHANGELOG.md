# Changelog

## [0.2.0-alpha.2](https://github.com/Basselalshayeb2/zkteco-protocol-ts/releases/tag/v0.2.0-alpha.2) - 2027-01-02

- Inspect record-width candidates using counts before and after transfer. Added redacted, operation-specific diagnostics in the source checkout.
- Added opt-in indexed voice requests with explicit unknown outcomes and no automatic replay.
- Expanded simulator enrollment and UDP loopback tests. Both remain source-only experiments. No hardware support claims or changes to existing defaults.

## [0.2.0-alpha.1](https://github.com/Basselalshayeb2/zkteco-protocol-ts/releases/tag/v0.2.0-alpha.1) - 2027-01-01

- Fixed live attendance shutdown. A malformed attendance payload received before an unregistration or EXIT reply now fails `close()` with `unexpected-event`. The client sends no success acknowledgement for that event. This applies to `AttendanceStream` and `AttendanceWatch`.
- Valid events already in flight are still discarded during close. The selected `eventAck` policy still applies. No public type, default or entry point changed.
- Added installed-package attendance checks and a source-only `npm run demo:review-user` example for a lost write reply. Fingerprint enrollment remains in the offline lab.

## [0.2.0-alpha.0](https://github.com/Basselalshayeb2/zkteco-protocol-ts/releases/tag/v0.2.0-alpha.0) - 2026-12-29

- Added read-only `previewUserCreation()` and `previewUserRename()` with an aggregate warning for nonzero user flags. Previews never enable writes. The SDK repeats the checks before dispatch.
- Added experimental `TcpDevice.createUser()` and `encodeUser72()` for ordinary users. Creation requires explicit opt-in and exclusive use of an isolated peer. The SDK checks capacity and identity conflicts, sends once and verifies readback. Unknown outcomes block both write operations on that client.
- Added experimental `TcpDevice.renameUser()` and `replaceUserName72()`. Rename requires its own opt-in, an exact current name and two matching directory snapshots. Both operations now verify every row byte for byte after refresh. See [the simulator role change](docs/EVIDENCE.md#e035--name-only-user-updates--2026-12-28).
- Added the `writes-disabled` session error. Check exhaustive error handlers when upgrading. Hardware support and biometric enrollment remain unverified.

## [0.1.0-alpha.3](https://github.com/Basselalshayeb2/zkteco-protocol-ts/releases/tag/v0.1.0-alpha.3) - 2026-12-24

- Added [AttendanceWatch](docs/API.md#recover-live-attendance) with opt-in live reconnect, bounded delays, gap notices and abortable setup. Existing subscriptions still use one connection. No automatic history replay or deduplication.
- Enabled TCP_NODELAY for small SDK writes after [recovery timing comparisons](docs/decisions/0023-tcp-write-latency.md). The live event ACK option and retry limits are unchanged.

## [0.1.0-alpha.2](https://github.com/Basselalshayeb2/zkteco-protocol-ts/releases/tag/v0.1.0-alpha.2) - 2026-12-24

- Added read-only TCP methods for firmware, device name, platform, serial number and capacity. Each request is explicit. No operation disables the terminal.
- Added optional `commKey` for standard and live sessions. The default still stops on a challenge. The pyzk-style exchange works on a scripted peer. The [independent simulator](docs/SIMULATORS.md) rejects authentication with both clients.
- Added `decodeDeviceCapacity()` for 80- and 92-byte responses and a bounded `info` packet profile. See the [API reference](docs/API.md#device-information).

## [0.1.0-alpha.1](https://github.com/Basselalshayeb2/zkteco-protocol-ts/releases/tag/v0.1.0-alpha.1) · 2026-12-23

- Added `eventAck: 'omit'` to `AttendanceStream.open()` for peers known to reject live attendance acknowledgements. Existing callers keep the default `'send'` behavior. The [independent simulator](docs/SIMULATORS.md) delivered 100 sequential events in omit mode. Its buffered transfer format remains unsupported.
- Clarified [raw attendance fields](docs/API.md#listen-for-events). The simulator omits the stored punch state from its live payload. Decoding behavior is unchanged.

## [0.1.0-alpha.0](https://github.com/Basselalshayeb2/zkteco-protocol-ts/releases/tag/v0.1.0-alpha.0) · 2026-12-22

- First public Node.js ESM preview with a standalone protocol core, read-only TCP clock, users, attendance history and a dedicated live event stream. No hardware verification.
- Streams always acknowledge live events. The independent simulator rejects that acknowledgement after the first event.
