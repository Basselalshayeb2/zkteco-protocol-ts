# 0030 | Replay enrollment at frame boundaries

Accepted for offline experiments, 2026-12-29. See [E045](../EVIDENCE.md#e045--enrollment-frame-boundaries--2026-12-29).

## Decision

Use the existing [packet reader](../../src/session/packet-reader.ts) with its event length limit, framing and checksum checks. In a separate [replay](../../scripts/test-enrollment-events.mjs), feed each complete packet to the [lab decoder](../../lab/enrollment-result.ts). A read can end inside a header or carry several events. Consume one checked frame at a time and preserve any remaining bytes for the next event.

The lab models the [F19 event header](https://github.com/adrobinoga/zk-protocol/blob/abe68e85f3a0acfc53d27720af29edf79102e6e8/protocol.md#L360-L397) and [event payloads](https://github.com/adrobinoga/zk-protocol/blob/abe68e85f3a0acfc53d27720af29edf79102e6e8/sections/realtime.md#L119-L146). Require command 500 and reply zero. Interpret the session word as the event type.

| Event | Payload accepted in this experiment | Interpretation |
| --- | --- | --- |
| 2 | Empty | Touch |
| 256 | One byte, 0 or 100 | Score |
| 8 | Two or fourteen bytes | Pass the result to the existing correlation checks |

Construct an acknowledgement in memory for each accepted event envelope using the assigned session ID and reply zero. The [event exchange](https://github.com/adrobinoga/zk-protocol/blob/abe68e85f3a0acfc53d27720af29edf79102e6e8/sections/realtime.md#L35-L40) motivates this choice. Correlation and slot evidence remain separate. No session is opened. The baseline replay starts after a synthetic acceptance. [E046](../EVIDENCE.md#e046--start-acknowledgements-and-aggregate-counts--2026-12-29) also checks an acknowledgement in the same stream. Require an empty control reply with matching session and reply numbers before processing events. Refuse an early event whose origin cannot be determined. Stop at the first terminal outcome.

## Alternatives and limits

Treating each read as one event changed the disconnected Python comparison when only the chunk boundaries changed. Counting successful samples could miss a terminal failure or declare success prematurely. Neither approach establishes which slot was updated.

Reject unfamiliar codes, score values and sizes under this restricted profile. This may exclude other firmware. Revisit with independent evidence for additional layouts, coalesced start replies, interleaved unrelated events, acknowledgement requirements and safe subscription restoration. No enrollment operation or new event type is exported by the SDK.
