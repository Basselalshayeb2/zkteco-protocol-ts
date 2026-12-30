# 0031 | Require independent slot metadata and settled storage

Accepted for offline experiments, 2026-12-30. Extends [0029](0029-enrollment-recovery.md). See [E048](../EVIDENCE.md#e048--slot-metadata-and-pending-saves--2026-12-30).

## Decision

The lab requires a complete list of occupied finger indices for the selected user and a separate indication of pending storage work. A pending save includes a scheduled change as well as a write already in progress. The peer must explicitly report that neither is pending before the coordinator can start or confirm a capture.

The [metadata check](../../lab/slots.ts) matches the UID, original external ID and requested index against the selected target and checks for directory ambiguity. Each listed index must be a unique integer from 0 through 9. Missing or partial metadata cannot establish an empty slot. The coordinator stores the other nine positions as a number for order-independent comparisons. That number has no device encoding.

| Phase | Evidence required |
| --- | --- |
| Before changing settings | Selected slot empty, complete inventory, no pending save |
| Immediately before dispatch | Same owner, same empty slot, same other positions, no pending save |
| After a matching capture result | Only the requested slot became occupied, no pending save |
| After restoration | Check identity, expected slot state, other positions, pending work, verification mode and event mask |
| Later review | Compare an independent snapshot without sending a command or authorizing another attempt |

A discrepancy after dispatch leaves the outcome unknown. A discrepancy first seen during restoration retains the primary outcome and requires review. A failed or rejected attempt cannot explain a newly occupied slot. A known pending save and an unavailable save status are separate findings.

[E050](../EVIDENCE.md#e050--final-inspection-after-interrupted-setup--2026-12-30) clarifies the restoration rule when setup stops before dispatch. Once settings may have changed, compare the final snapshot with the baseline even on cancellation. Skipping the selected slot in this case hid both changes and missing evidence. The expected slot remains empty. Preserve the reason for stopping and require review for any unresolved difference. An initial refusal before changing settings needs no restoration.

## Why these checks

[Aggregate counters](../EVIDENCE.md#e046--start-acknowledgements-and-aggregate-counts--2026-12-29) cannot identify the affected slot. Downloading a template just to test its existence would transfer biometric data. An empty observation immediately after cancellation cannot rule out a delayed save. Waiting longer or repeating that observation cannot establish an upper bound on the delay.

## Limits

The lab can obtain independent observations from its controlled fixture. The simulator tests instrument their local store. No hardware observation method is established. The comparison can detect occupancy changes for one user. It cannot detect replacement within a continuously occupied slot, changes to other users, or a stale snapshot that appears complete. Revisit with documented metadata-only observations, credible evidence of pending work and a way to exclude other writers. Keep physical enrollment out of the SDK until then.
