# Architecture

[Decision 0001](decisions/0001-core-and-sdk.md) fixes the two intended audiences. One ESM package exposes the [SDK](../src/index.ts) and [protocol core](../src/protocol/index.ts). The [consumer checks](../test/package) compile each entry point from the packed artifact.

## Dependency direction

    SDK consumer → TcpDevice or AttendanceStream → session → Node TCP
                               ↓                     ↓
    core consumer ──────────→ protocol core ←─────────┘

The [TCP channel](../src/session/tcp-channel.ts) owns the socket and supplies chunks and clock readings to the [attempt](../src/session/attempt.ts). A scripted peer can drive the same attempt without opening a socket. A core-only import must work without initializing sockets, timers or global state.

| Boundary | Owns | Excludes |
| --- | --- | --- |
| protocol | Pure byte parsing, framing rules, checksums, field codecs, message types, explicit validation errors | I/O, wall clock, retries |
| transport | Opening and closing sockets, incoming chunks or datagrams, write completion and network errors | Command semantics, device models |
| session | One connection lifecycle, pending requests, receive buffer, correlation, deadlines and event routing | Business identities, attendance storage |
| operations | Multi-step procedures, payload selection, capability requirements and cleanup | Socket reads and global retry loops |
| SDK | Ergonomic typed calls, cancellation, event consumption and documented guarantees | Application policy, databases, UI |

These are responsibilities. [Bulk reads](../src/session/dataset.ts) coordinate several requests in the session directory. TCP is the sole implemented transport. Add a transport interface when a second implementation has a demonstrated need. The [enrollment lab](../lab/enrollment.ts) runs separately and has no path to a device.

## First vertical slice

A caller requests device time. The SDK asks the operation to build a read. The session associates the request with its current connection and sends the encoded message through the transport. One reader feeds received bytes to the decoder. The session routes a matching response to the pending request. The operation validates the response and returns calendar fields. Preserve device-local time without inventing UTC or the host time zone.

## Failure behavior to test

- A stream read may contain part of a frame or multiple frames. Consume complete frames, retain a bounded remainder and reject impossible lengths before allocation. Keep datagram boundaries intact. Verify framing separately for each transport.
- Allow one in-flight request per session. A second call fails with `busy`. Only subscriptions queue events. Unsolicited events must not complete requests. If a timeout makes later replies ambiguous, discard the session before the next request. Verify the actual correlation rules before relying on them.
- Model idle → connecting → ready → closing → closed. On failure, settle pending work once and release listeners, timers and buffers. Reconnect with fresh state. Test double close, cancellation and a late reply from an old connection.
- Distinguish invalid data, device rejection, timeout, cancellation, unsupported capability and an unknown write outcome. A local timeout after sending a write does not prove that the device rejected it. Never replay such writes automatically.
- Bound event buffering, report overflow and reconnect gaps, and document ordering. Avoid promising exactly-once delivery. Durable processing belongs to the consuming application.
- Treat enrollment as an exclusive operation until hardware proves concurrency safe. Track any state changed by the operation, attempt restoration on every exit and preserve both primary and cleanup failures. Surface uncertainty if connectivity prevents verification.
- Keep internal UID and external user ID distinct. Preserve leading zeros where the wire representation permits. Validate unknown layouts before choosing a variant. Add a capability rule only with evidence for the relevant model, firmware and operation.
- Treat an indexed voice command as an external effect. [Decision 0035](decisions/0035-indexed-voice.md) separates command acknowledgement, audible confirmation and review after a lost reply. The SDK owns the opt-in and review state. The session owns one encoded request and its correlated response.

## Verification design

Use hand-derived vectors for independent expected values. Round trips alone can hide matching encoder and decoder mistakes. Build a scripted fake transport with deterministic time first. Introduce a loopback simulator when testing real socket boundaries. Neither establishes hardware support. Keep real-device tests opt-in and record outcomes in [the evidence log](EVIDENCE.md).
