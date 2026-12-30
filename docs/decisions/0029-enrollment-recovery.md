# 0029 | Stop on a stalled command and preserve later observations

Accepted for offline experiments, 2026-12-29. Extends [0026](0026-enrollment-verification.md) and [0028](0028-enrollment-events.md). See [E043](../EVIDENCE.md#e043--enrollment-interruptions--2026-12-29) and [E044](../EVIDENCE.md#e044--simulator-cancellation-boundaries--2026-12-29).

## Why a second deadline matters

An event reader can detach. A pending start may still schedule a change. If a caller cancels during dispatch, wait for the bounded start reply. An explicit rejection leaves no capture to cancel. An acceptance or lost reply after cancellation requires review. Never dispatch a second start.

Give each setup, dispatch, inspection and cleanup operation its own monotonic budget. Five seconds is the lab default. The separate capture budget remains 30 seconds. A full success from verifying mode makes at most ten bounded calls in addition to the event wait. These are local choices. A blocked JavaScript event loop can delay any timer.

| What happened | What follows |
| --- | --- |
| A peer call completed with an error before its deadline | Keep the failure and continue applicable cleanup in reverse order |
| The event wait timed out or the caller interrupted it | Detach the reader, try cleanup and check final state |
| A peer call reached its deadline | Report the step, list skipped cleanup, omit further peer calls and require review |
| A cleanup or final inspection failed after confirmation | Preserve confirmation separately from the restoration problem |

A timed-out call may be in flight. Any previously scheduled compensation can itself be unsafe if it overtakes that call. A settlement after the cutoff cannot launch cleanup in the background. This can leave verification paused or a mask changed. The caller must see those skipped steps. A peer that rejects a call must have finished processing that local request. This assumption does not exclude delayed effects in the simulated terminal.

## Review

After an ambiguous result, preserve the observed slot separately. An empty slot may change later. An occupied slot cannot identify which operation wrote it. Mismatched identity, unknown occupancy and an unavailable observation are distinct.

A blocked [coordinator](../../lab/enrollment.ts) retains the original selection, mode and mask as its comparison baseline. [0031](0031-slot-metadata.md) adds the other occupied positions and [0032](0032-enrollment-exclusion.md) shares this block across coordinators for the same peer object. Given an independently supplied snapshot, `reviewObservation` compares the original identifiers, slot and settings without calling the peer. No comparison changes the original outcome, clears the block or starts cleanup. Without a trusted baseline it returns no comparison.

## Alternatives and limits

Waiting forever prevents the caller from learning which step stalled. Starting restoration immediately on every cancellation risks overlap. Reconnecting to send cancellation is unreliable even in the [independent simulator](../SIMULATORS.md#separate-enrollment-experiments). The lab cannot establish that an externally supplied snapshot is fresh or from the same terminal. Revisit automatic recovery only with reliable operation identity, device-side exclusion and evidence of a safe way to observe pending work and verify restoration.
