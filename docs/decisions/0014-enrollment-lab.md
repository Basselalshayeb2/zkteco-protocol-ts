# 0014 | Model capture and cleanup independently in an offline lab

Accepted for simulation only, 2026-12-19. See [E014](../EVIDENCE.md#e014--enrollment-and-voice-simulation--2026-12-19).

Keep the [lab](../../lab/enrollment.ts) outside the SDK, package and transport. One coordinator represents one simulated terminal with exclusive access. A real device could have other controllers, and software exclusivity alone cannot guarantee an empty slot stays empty. No template bytes or deletion step belong in this exercise.

| Outcome | Meaning in the simulator | Follow-up |
| --- | --- | --- |
| not-started | The capture command was never dispatched | Check the precondition and any setup cleanup failures |
| rejected | Explicit refusal to start | Restore changed settings without cancelling an unrelated capture |
| failed | A failure completion was received during exclusive capture | Preserve the failure alongside cleanup errors |
| confirmed | A matching completion reported success and [0021](0021-enrollment-evidence.md) requires slot readback | Inspect cleanup separately |
| unknown | Contact lost after dispatch, cancellation after dispatch, or unmatched result | Require external reconciliation before any further attempt |

Reject existing and unknown slot occupancy. Check both identifiers exactly. The simulator requires an explicit slot in 0–9, known capture mode and known event mask. Restore changed state in reverse order. Schedule compensation before each attempted transition since a lost reply can hide a state change. A failed cleanup step cannot suppress later steps or overwrite the primary result.

Ambiguity or a cleanup failure blocks the coordinator. There is no automatic replay or reset. A boolean success flag could hide an installed template after a timeout, or encourage repeating a successful capture after restoration failed. Voice has a separate single-attempt contract. A command acknowledgement alone leaves audible output unverified.

**Limits and revisit criteria** — The fake peer must settle every step. Cancellation is tested at phase boundaries. Real timeouts, exclusive access, observing prior state, reliable completion correlation and verifying restoration need independent evidence. The model's matched completion is stronger than some reported wire layouts. No write operation is recommended for hardware.
