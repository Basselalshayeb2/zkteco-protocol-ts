# Changelog

## [0.1.0-alpha.1](https://github.com/Basselalshayeb2/zkteco-protocol-ts/releases/tag/v0.1.0-alpha.1) · 2026-12-23

- Added `eventAck: 'omit'` to `AttendanceStream.open()` for peers known to reject live attendance acknowledgements. Existing callers keep the default `'send'` behavior. The [independent simulator](docs/SIMULATORS.md) delivered 100 sequential events in omit mode. Its buffered transfer format remains unsupported.
- Clarified [raw attendance fields](docs/API.md#listen-for-events). The simulator omits the stored punch state from its live payload. Decoding behavior is unchanged.

## [0.1.0-alpha.0](https://github.com/Basselalshayeb2/zkteco-protocol-ts/releases/tag/v0.1.0-alpha.0) · 2026-12-22

- First public Node.js ESM preview with a standalone protocol core, read-only TCP clock, users, attendance history and a dedicated live event stream. No hardware verification.
- Streams always acknowledge live events. The independent simulator rejects that acknowledgement after the first event.
