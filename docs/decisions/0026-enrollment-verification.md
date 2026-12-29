# 0026 | Separate enrollment identity, capture and restoration evidence

Accepted for offline experiments, 2026-12-28. Extends [0014](0014-enrollment-lab.md) and [0021](0021-enrollment-evidence.md). See [E037](../EVIDENCE.md#e037--enrollment-identity-and-restoration--2026-12-28).

## Identity

Keep both identifiers when looking up a user. An exact pair alone can be unsafe for an enrollment path that narrows a PIN or falls back to a UID. The simulator can resolve the same input to a different UID depending on which external IDs exist. Converting to an integer earlier in the application can redirect a request even when the exact original pair still exists.

Retain exact matching for ordinary directory queries. In the simulated capture path, require one to nine ASCII digits and an exact, unique pair. Compare the decimal string without leading zeros against other normalized external IDs and other internal UIDs. Use that comparison only to refuse ambiguous targets. Never use it to pick a person. Keep the original text throughout. Repeat the check just before dispatch and on the evidence used to confirm a capture.

Refusing all leading zeros would exclude an unambiguous user. Trusting exact text alone would assume every component preserves it. This conservative policy can refuse identities that a verified text-only device could handle.

## Observation and restoration

The simulated peer declares the event bits it requires. Combine these with the prior unsigned mask. Verify the resulting subscription, idle mode, ownership and empty slot before starting. The mask in the test fixture has no implied meaning on hardware.

Once setup may have changed state, run compensating steps even on cancellation. Read state independently after those steps. Preserve the primary capture outcome, cleanup errors and verification errors separately. A completion and an observed slot change can be followed by failed restoration or loss of the change. A failure report can be followed by an occupied slot. Require review in either case. An unknown outcome stays unknown even if the final inspection looks normal. Keep the coordinator busy through that inspection.

**Limits** — The experiment assumes an exclusive peer, complete observations, bounded operations and metadata-only slot inspection. It models no device command, biometric data, flag semantics or authorization to replace a slot. Revisit when the target's addressing, observation and timing capabilities are independently established.
