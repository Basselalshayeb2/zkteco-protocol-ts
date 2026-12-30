# 0032 | Share enrollment state for a single peer object

Accepted for offline experiments, 2026-12-30. Extends [0029](0029-enrollment-recovery.md) and [0031](0031-slot-metadata.md). See [E049](../EVIDENCE.md#e049--concurrent-enrollment--2026-12-30).

## Decision

[EnrollmentLab](../../lab/enrollment.ts) uses the simulated peer object as the key in a module-local weak map. Take the busy state before the first asynchronous inspection. Keep it through restoration and final inspection. A competing call returns immediately without contacting the peer. On a clean exit release the entry. When review is required, retain the block and the comparison baseline for any coordinator using the same peer.

The weak map permits collection when the peer is unreachable. The reference inside each coordinator is fixed at construction, so cleanup and state changes always apply to the peer that started the operation.

## Alternatives and limits

A flag per coordinator allowed two starts. Queuing a competing call could silently execute a request after its selection had gone stale. Keying by UID or address could mix unrelated terminals or split one terminal across aliases. Object identity has a narrower, testable meaning.

Two different peer objects, separate module instances and separate processes have no shared lock. Neither a successful preflight nor the simulator's zero overwrite flag reserves an empty slot. In the [two-session experiment](../../scripts/test-simulator-enrollment.mjs), both sessions could schedule a save before either reached storage. Do not rely on this guard to protect an actual terminal.

Revisit when a designated device offers a verified way to exclude competing writers across sessions or to make the empty-slot check and write atomic. An application-side queue alone cannot exclude another controller or keyboard entry.
