# 0028 | Bound the wait for an enrollment result

Accepted for offline experiments, 2026-12-29. Extends [0021](0021-enrollment-evidence.md) and [0026](0026-enrollment-verification.md). See [E042](../EVIDENCE.md#e042--bounded-enrollment-events--2026-12-29).

## Decision

After a simulated peer accepts a start, [read one event at a time](../../lab/capture.ts). Give the entire sequence one monotonic deadline and a maximum of 64 events, including the result. The lab defaults to 30 seconds. Both limits are local test policy. Neither establishes the timing or number of touches on any terminal.

A touch or score can consume the budget without extending it. A timer wakes a silent wait. Check elapsed time again when an event arrives because a late result can run before a delayed timer callback. Expiry includes the deadline itself. The event limit also bounds a peer that always has another progress event ready.

| Observation | Action |
| --- | --- |
| Touch or score | Continue within the same budget |
| Matching F19-style result | Check the selected user and occupied slot independently |
| Two-byte error | Preserve the code, report an unknown outcome and require review |
| Synthetic success or failure with all three identifiers | Require exact UID, external ID and slot. Only this richer peer can report an attributed failure |
| Mismatch, malformed result, lost reply, cancellation after dispatch or exhausted budget | Stop and require review before another attempt |

The [F19 result layout](https://github.com/adrobinoga/zk-protocol/blob/abe68e85f3a0acfc53d27720af29edf79102e6e8/sections/realtime.md#L119-L150) lacks a UID on success and all target fields on error. Keep the existing directory checks and independent readback. A matching result followed by a changed slot still relies on the lab's exclusive access assumption.

## Cancellation and limits

The caller can interrupt a pending event read. On exit, release the timer and caller listener and signal the reader to detach before cancelling capture and restoring state. Cleanup runs independently of caller cancellation. Always inspect the restored mode and mask. Preserve review even if late evidence looks reassuring.

The deadline covers observation after acceptance. [Decision 0029](0029-enrollment-recovery.md) adds separate limits to setup, dispatch, inspection and cleanup. Racing a mutating operation against a timer could leave that operation running while restoration begins. The follow-up experiments model a change after a lost reply.

## Alternatives and revisit criteria

A fresh timeout per touch permits an indefinite wait. Waiting for a fixed number of touches assumes a firmware sequence we have not established. Skipping an unexpected result to find a later match could attribute another attempt to this one. Revisit these choices with independent evidence for event ordering, attempt correlation and cancellation on a designated test device. The lab has no device adapter or template access.
