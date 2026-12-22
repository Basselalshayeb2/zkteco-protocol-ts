# Work plan

Work in small increments. End each milestone with a reproducible result and a short note on what remains unknown. These are engineering checkpoints, not release promises.

## 0. Establish the first protocol claim | complete

[E001–E004](EVIDENCE.md) document the synthetic exchange and open hardware questions. [Decision 0006](decisions/0006-device-calendar.md) records the calendar policy.

1. Read [the references](REFERENCES.md) and review [the starter evidence](EVIDENCE.md). Explain why the two March and February examples differ from ordinary elapsed time.
2. Trace the device-time read from request to response on paper. Compare the manual, community notes and installed Python behavior. Record source locations for fields, widths, byte order, acknowledgement, checksum coverage and transport envelope. Flag any missing or conflicting claims.
3. Independently recalculate the sample payloads. Decide whether the core returns raw fields or rejects impossible dates, and what the SDK should expose. Preserve the uncertainty about time zones.
4. Agree on the first offline tests. Begin with the payload, then a complete synthetic frame with independently checked expected bytes. Never label synthetic examples as observed device traffic.

**Exit** — An annotated exchange, at least one valid vector and one negative case with reasons, and a list of unresolved questions. Hardware may remain unverified.

## 1. Bootstrap and implement the first codec | complete

The [device-time decoder](../src/protocol/device-time.ts) and [offline checks](EVIDENCE.md#e006--device-time-fields--2026-12-19) cover the payload through calendar extraction.

- Inspect local tooling. Decide the supported Node range, TypeScript configuration, package manager, module format and test runner. Record rationale and avoid unnecessary dependencies.
- Initialize the independent local repository when starting development. Keep the package private during development. Add strict type checking, build, test and repeatable CI commands. Make the README runnable from a clean checkout.
- Implement the time decoder and tests before broadening scope. Check short inputs, impossible dates, boundary transitions and host time zone independence.

**Exit** — A clean install, type check, tests and build pass. An independent example catches a deliberately incorrect decoder.

## 2. Frame codec and scripted peer | complete

The [scripted time read](EVIDENCE.md#e010--scripted-time-read--2026-12-19) exercises framing, checksum, correlation and deadlines offline. [Seeded tests](../test/properties.test.js) check field and frame boundaries.

- Implement only the message framing and validation needed for the first read. Keep input limits explicit. Add split, coalesced, truncated, malformed and oversized frame tests.
- Script a successful exchange and faults with a fake transport and controllable time. Check emitted bytes against fixed examples. Avoid using the same codec as both implementation and test oracle.

**Exit** — Every split point of the example frame decodes consistently. Invalid data fails predictably without unbounded buffering.

## 3. One session and one SDK read | complete offline

See [session policy](decisions/0011-tcp-session.md) and [E011](EVIDENCE.md#e011--session-establishment--2026-12-19). Hardware remains a separate checkpoint.

- Select the first transport using evidence. Implement connection, request routing, deadlines, cancellation and disposal. Add a local loopback peer.
- Exercise the SDK from a consumer. Disconnect mid-read, deliver a late reply, cancel a pending call and close twice. Confirm no hanging promises or leaked resources.
- On a designated test F18, follow the [clock check procedure](CLOCK-CHECK.md) for one read against the displayed clock. Record firmware, transport and timing tolerance. Leave the clock unchanged.

**Exit** — Offline consumer example passes. Track hardware verification separately and keep the support claim pending until observed.

## 4. Users, attendance and live events | complete offline

See [records and transfers](decisions/0012-records-and-transfers.md), [live attendance](decisions/0013-live-attendance.md) and [listener soak and recovery](EVIDENCE.md#e016--listener-soak-and-recovery--2026-12-20). No terminal support is inferred.

Add read-only user and attendance retrieval incrementally. Test multiple record layouts only as evidence warrants. Cover distinct IDs, text encoding, partial transfers and bounded memory. Then add live events, interruption reporting, cancellation, reconnect behavior and slow-consumer tests.

**Exit** — Synthetic event and response interleaving is reliable. Document what may be missed during disconnection. Verify each supported operation separately.

## 5. Controlled writes and enrollment | simulator complete, hardware pending

[Decision 0014](decisions/0014-enrollment-lab.md) records the simulator's outcome and recovery contract. The SDK has no enrollment or voice operation.

Design write outcome and cleanup contracts first. Test ambiguous success, failed enrollment, existing template preservation, cancellation and restoration failures with the simulator. Use disposable test identities on designated hardware for approved writes. Evaluate voice playback independently. Keep biometric template export out of the initial scope.

**Exit** — Document failure outcomes and verify recovery on test hardware before recommending writes. No facility rollout is implied.

## 6. Public preview | first alpha published

See [release status and verification](RELEASE.md) for evidence and outstanding decisions.

The [preview decision](decisions/0015-preview.md) separates requests for public feedback from device support. The candidate contains a read-only TCP SDK and a pure protocol core. Its [independent simulator checks](SIMULATORS.md) record both agreements and known incompatibilities. The [API reference](API.md), local examples and contribution guide let reviewers try it without a device.

The [source repository](https://github.com/Basselalshayeb2/zkteco-protocol-ts) is public under the [MIT license](../LICENSE). [Private security reporting](../SECURITY.md) is enabled. The [first npm alpha](https://www.npmjs.com/package/zkteco-protocol-ts/v/0.1.0-alpha.0) passed [clean registry installation checks](EVIDENCE.md#e019--first-npm-alpha--2026-12-22). Keep future publication separate from verification.

## 7. Device validation | deferred

When a test terminal is available, begin with the [one-read procedure](CLOCK-CHECK.md). Verify each operation independently before claiming compatibility. Revisit mismatched transfer headers and event acknowledgements with independent evidence. Use a second device to validate capability boundaries before adding general configuration machinery.

## Ideas to revisit

- A second transport, optional diagnostics with redaction, and application-specific adapters maintained outside the SDK.
