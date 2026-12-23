# 0019 | Respond once to an explicit connection challenge

Accepted for scripted peers, 2026-12-23. Extends [0011](0011-tcp-session.md) and [0013](0013-live-attendance.md). See [E025](../EVIDENCE.md#e025--challenge-handling--2026-12-23).

Keep the default behavior. With no communication key, a challenged connection stops with `auth-required`. An explicit positive unsigned 32-bit `commKey` enables one pyzk-compatible response to a well-formed CONNECT challenge. This input limit is a local policy. Omitting the key represents an unprotected session. A direct success requires no response and cannot establish that the remote terminal enforced a key.

Connection and live stream setup share one session establishment function. An authentication exchange consumes reply ID 1. The next read or registration then starts at 2. Live event ACKs still use zero. Refusal, cancellation, timeout, malformed data or disconnect ends the handshake. Never negotiate another key or silently change variants on rejection. Opening a new connection starts a new session with a fresh response.

The TCP client retains its configured key in a JavaScript private field until close for future connections. The live stream does not keep a key after opening. The application remains responsible for protecting its inputs. This protocol lacks transport encryption and server authentication. Use only a trusted endpoint. See [security guidance](../../SECURITY.md).

The pinned simulator and pyzk disagree. Matching the simulator by default would diverge from the installed client used for comparison. Trying multiple variants after rejection could trigger repeated unauthorized attempts. Keep a single explicit policy and record the refusal. Revisit after independent validation of a designated protected test device, including close and re-registration.
