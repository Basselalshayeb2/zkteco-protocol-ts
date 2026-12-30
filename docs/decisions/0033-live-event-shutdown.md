# 0033 | Validate attendance events while closing

Accepted for offline peers, 2026-12-30. Extends [0013](0013-live-attendance.md) and [0017](0017-event-ack.md). See [E053](../EVIDENCE.md#e053--live-event-validation-during-shutdown--2026-12-30).

## Decision

A subscription can receive an event while it waits for an unregistration or EXIT reply. The [event reader](../../src/session/event-reader.ts) checks framing, checksum, type and reply ID. The [SDK](../../src/sdk/attendance-stream.ts) must check the chosen layout and calendar fields before returning control to the reader, even after the consumer has stopped.

| Incoming event before a pending shutdown reply | Delivery | Transport response |
| --- | --- | --- |
| Valid, default mode | Discard | Acknowledge once |
| Valid, omit mode | Discard | No acknowledgement |
| Invalid layout or calendar | Discard | No acknowledgement, fail the pending exchange with `unexpected-event` |

The waiting iterator finishes on close. A failed shutdown is visible through the close promise. A watch must not start another registration because cleanup failed. A transport acknowledgement for an event in flight says nothing about whether an application saw or persisted it. Reconcile with separately verified history where available.

## Alternatives and limits

Skipping validation allowed a success acknowledgement for February 30. Suppressing every acknowledgement once close begins would change behavior for peers that require the reply before continuing. Delivering late events after the iterator finished would break its contract. Preserve the existing policy for valid frames and change the order of validation and discard.

The [manual and community examples](../EVIDENCE.md#e020--live-event-acknowledgements--2026-12-23) establish the general acknowledgement convention. They do not establish terminal behavior during shutdown. Revisit with a designated device showing how a pending event affects unregistration or EXIT. This decision covers events processed before a pending control reply. It gives no guarantee of observing traffic after the final reply.
