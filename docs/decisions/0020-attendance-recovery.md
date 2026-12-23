# 0020 | Make live recovery explicit and bounded

Accepted for offline use, 2026-12-24. Extends [0013](0013-live-attendance.md) and [0017](0017-event-ack.md).

`AttendanceStream` remains a single subscription. `AttendanceWatch` is an opt-in SDK iterator. Each connection uses a fresh stream with the original options and requires a new registration acknowledgement. The consumer controls when to request another update. No connection or timer starts until a pull requests it.

A transparent reconnect would hide possible loss. Emit a gap for each transport interruption, including setup failures. Record only the attempt, retry delay and a fixed error category. Never forward the socket exception, packet, endpoint or credentials in these notices. An attendance item is sensitive application data. No automatic logging, replay, deduplication or history download occurs.

Count retries across the entire watch. Resetting on successful registration would let a device that disconnects immediately stay in a retry loop forever. Wait an exponentially increasing, capped interval after the consumer requests another attempt. The limits are local policy. Jitter may be useful for fleets but needs a separate scheduling policy. Do not retry refusals, malformed replies, overflow, consumer cancellation or cleanup errors. On exhaustion report the final gap and release the signal listener and configuration before the next pull rejects.

A simple async generator queues return behind a pending read. Use explicit close to interrupt setup and waits and allow an established stream to unregister and exit. Caller cancellation destroys the active socket. Neither operation attests to remote cleanup after a lost reply. Silent links can remain undetected. Revisit with hardware evidence of heartbeats, replay semantics, session expiry and evidence for fleet retry behavior.
