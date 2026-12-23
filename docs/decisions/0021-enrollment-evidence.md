# 0021 | Check identity and slot state around a simulated capture

Accepted for offline experiments, 2026-12-24. Extends [0014](0014-enrollment-lab.md). See [E028](../EVIDENCE.md#e028--identity-and-capture-comparisons--2026-12-24).

A numeric-looking external ID can denote a different person from the corresponding internal UID. Require a complete directory, exact unique pairing of the two identifiers and an explicit empty slot. A vacant pair is a possible creation candidate only. It never authorizes enrollment. Recheck the pairing and slot after setup, before dispatch. This reduces the time between inspection and dispatch. Only device-side exclusion could remove the race.

The isolated [result parser](../../lab/enrollment-result.ts) distinguishes touches, scores, failure codes and a prospective success. The F19 result contains a PIN and finger index but lacks the internal UID. Restrict this experiment to one to nine ASCII digits and zero padding. Reject truncation, nonzero suffixes, ambiguous directory matches, unexpected sizes and zero-size successes. These are laboratory constraints. A report alone never proves persistence. Keep an uncorrelated failure separate from a known failure in the exclusive simulation.

In the richer [lab model](../../lab/enrollment.ts), confirmation requires a matching completion and a second observation of the same identity and occupied slot. Missing, contradictory or late evidence requires review. Cancellation during completion cannot undo a write. Repeating a quarantined request continues to report that review is required. Cleanup errors remain independent of the primary outcome.

Keep the external simulator tests opt-in and separate from the SDK and the normal simulator command. The simulator interprets an extra flag as overwrite permission and can accept an absent PIN by looking up a different UID. Never assume that interpretation on real devices. Revisit only with a documented way to protect existing slots, correlate results, inspect slot metadata without exporting templates, verify restoration and test on an approved disposable identity.
