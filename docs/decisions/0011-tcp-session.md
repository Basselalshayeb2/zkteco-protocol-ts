# 0011 | TCP session for one clock reader

Accepted for loopback development, 2026-12-19. See [E011](../EVIDENCE.md#e011--session-establishment--2026-12-19).

Use explicit TCP and one lazily opened socket per client. The F19 notes and installed pyzk give us a testable TCP exchange. The older manual covers UDP. Adding transport detection would introduce probes, ambiguous failures and two sets of lifecycle rules. Revisit after a designated device test. A challenge terminates the exchange without attempting authentication.

CONNECT uses zero IDs. Accept a matching empty success acknowledgement and store its assigned session ID. Increment the reply counter modulo 65,535 before each subsequent command, including EXIT. These are working assumptions. No session ID is inferred from a failed response.

Allow one operation with zero queue capacity. A concurrent call fails with `busy`, so callers control scheduling and cancellation. The reader is never reused across sockets. This non-subscribing session retires its socket on unexpected trailing data rather than saving bytes for a future request. The completed reply remains valid. Revisit for subscriptions and bulk operations.

The default five-second call budget includes connection setup. Reserve half for one retry of a timed-out GET_TIME with a fresh connection. Only that read is retried. Disable retries to give one attempt the entire budget. An initial handshake timeout, cancellation, protocol error, rejection or disconnect stops immediately. These defaults are engineering choices, pending latency measurements.

Close cancels pending work. When idle, wait for an EXIT acknowledgement for at most one second or the configured timeout, whichever is shorter. Even if EXIT fails, destroy the socket and preserve the close error. Further close calls return the same promise.

Node types are a development dependency. A separate core type check keeps browser and Node globals out of the byte codecs. Both entry points remain private to this experimental distribution.
