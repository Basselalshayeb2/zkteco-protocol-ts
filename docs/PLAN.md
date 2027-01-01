# Work plan

Work in small increments. End each milestone with a reproducible result and a short note on what remains unknown. These are engineering checkpoints, not release promises.

## Public SDK roadmap

**[0.2.0-alpha.1 published](RELEASE.md) — live attendance shutdown fix.** [Release verification](EVIDENCE.md#e058--attendance-shutdown-prerelease--2027-01-01) covers the GitHub and npm archives. The [candidate checks](EVIDENCE.md#e057--attendance-shutdown-release-candidate--2027-01-01) include upgrades from 0.2.0-alpha.0 on Node 22 and 24. Later versions are planning targets. Each release needs a separate review and publication decision.

### Offline completion before device validation

Use the [readiness checklist](HARDWARE-READINESS.md) to reproduce the [offline checks](EVIDENCE.md#e063--pre-hardware-verification--2027-01-01) and choose the first approved trial. The local source adds layout inspection and indexed voice playback after the published alpha. The independent enrollment coordinator and UDP driver remain test-only.

The [compatibility procedure](COMPATIBILITY.md) covers individual reads and a bounded live observation. [Decision 0034](decisions/0034-compatibility-diagnostics.md) specifies how independent counts constrain a layout candidate. [E059](EVIDENCE.md#e059--count-based-layout-inspection-and-redacted-reports--2027-01-01) records the first comparison. Keep explicit field verification and device claims separate.

### 0.2.0-alpha.0 user management | published

The [creation operation](API.md#create-an-ordinary-user) is limited to disposable test peers. [Decision 0024](decisions/0024-user-creation.md) explains the single-writer assumption. [E033](EVIDENCE.md#e033--ordinary-user-creation--2026-12-24) records the comparison and failure cases. [Rename](API.md#rename-an-existing-user) now preserves unrelated bytes in the outgoing row. Both operations verify the complete directory after refresh. [E051](EVIDENCE.md#e051--concurrent-user-changes--2026-12-30) shows how two writers can both verify successfully and still lose a change. [E052](EVIDENCE.md#e052--delayed-user-writes-after-interruption--2026-12-30) demonstrates delayed storage after cancellation. [Decision 0025](decisions/0025-user-rename.md) and [E035](EVIDENCE.md#e035--name-only-user-updates--2026-12-28) explain the simulator role change that prompted stricter verification.

[E036](EVIDENCE.md#e036--group-byte-and-refresh--2026-12-28) records conflicting group defaults. Retain the existing synthetic vector and make no access-rights claim. [E037](EVIDENCE.md#e037--enrollment-identity-and-restoration--2026-12-28) covers PIN normalization and restoration checks in the isolated enrollment lab. [Read-only previews](API.md#preview-a-user-change) share the same checks as creation and rename. [Decision 0027](decisions/0027-user-previews.md) records the warning and limits. Keep deletion and enrollment separate from the public SDK. Physical writes require a designated disposable target and operation approval.

The [local package rehearsal](EVIDENCE.md#e039--user-management-package-rehearsal--2026-12-28) includes installation and previous-release regressions. [Sustained tests](EVIDENCE.md#e040--sustained-user-writes-and-attendance--2026-12-29) passed on synthetic peers. A hardware enrollment API remains outside this preview.

### 0.1.0-alpha.1 compatibility investigations

1. **Live attendance acknowledgements — implemented offline.** Keep the documented success reply by default. Allow an explicit opt-out for the [pinned simulator](SIMULATORS.md). Verify continued delivery, rejection of stray replies and clean shutdown in both modes. [Decision 0033](decisions/0033-live-event-shutdown.md) covers validation of events received during unregistration and EXIT. [E055](EVIDENCE.md#e055--sustained-attendance-shutdown-checks--2026-12-30) compares delivery and acknowledgement totals across 36 loopback sessions. The [archive check](EVIDENCE.md#e056--installed-attendance-regressions--2027-01-01) exercises the same public APIs after installation. See [decision 0017](decisions/0017-event-ack.md).
2. **Buffered downloads — investigated offline.** The [session probes](SIMULATORS.md) reproduced the simulator's nine-byte offer and prefixed ranges for both datasets. The public SDK still rejects that variant. [E021](EVIDENCE.md#e021--buffered-downloads--2026-12-23) records the limits of the evidence. Revisit support with an independent implementation or a designated device showing the same packet boundaries.
3. **Live field meanings — investigated offline.** The simulator omits state in live events. The SDK preserves both raw bytes as pyzk does. [E022](EVIDENCE.md#e022--live-and-stored-attendance-fields--2026-12-23) records the comparison. Verify direction separately for each model, firmware and operation.

**Exit** — Each disagreement has a reproducible test and a documented support boundary. Recheck the original formats, run the independent peer comparison and verify the packed SDK. An unsupported variant may remain a documented rejection.

### [0.1.0-alpha.2 published](RELEASE.md)

Five [device information reads](API.md#device-information) passed offline checks. See [0018](decisions/0018-device-info.md) for the read-only policy and [E024](EVIDENCE.md#e024--device-information--2026-12-23) for evidence. The [opt-in handshake](decisions/0019-session-auth.md) matched the pyzk exchange on a scripted peer. [E025](EVIDENCE.md#e025--challenge-handling--2026-12-23) records the independent simulator's refusal.

### 0.1.0-alpha.3 live attendance recovery

The [recovery iterator](decisions/0020-attendance-recovery.md) exposes gaps, bounds retries across registrations and supports cancellation. The [simulator restart test](SIMULATORS.md) covers a dropped registration and a subsequent recovery.

| Target | Scope | Evidence needed |
| --- | --- | --- |
| 0.1.0-alpha.2 | Device information and authentication | Test authorized authentication separately, including missing or rejected credentials and cancellation. Keep challenges explicit. |
| 0.1.0-alpha.3 | Connection recovery and diagnostics | Demonstrate bounded, cancellable reconnect, re-registration and visible gaps under repeated interruptions. Keep diagnostics opt-in and redact identifiers, credentials and packet contents. |
| 0.2.0-alpha.0 | User management preview and isolated enrollment study | Start in the [isolated lab](decisions/0014-enrollment-lab.md). Compare internal UID and external ID resolution, capture stages, acknowledgements, cancellation, uncertain completion and recovery. Preserve existing templates. Require separate approval and disposable identities for hardware writes. |
| 0.3.0-alpha.0 | UDP transport | Demonstrate a device need. Share pure codecs and test datagram boundaries, loss, reordering and duplicates independently of TCP. Keep transport selection explicit. |
| 1.0.0 | Stable SDK | Publish a supported model, firmware, transport and operation matrix backed by designated hardware, tested recovery and cleanup, a stable API contract and upgrade guidance. |

### Ongoing release and community work

- Give each supported operation a runnable example, actionable errors and a compatibility entry. Update the [changelog](../CHANGELOG.md) with behavior changes, migration steps and known limitations before tagging.
- Triage [compatibility reports](../.github/ISSUE_TEMPLATE/compatibility.md) by operation. Separate stored history, live delivery and enrollment even on the same terminal. Ask for the exact library version, transport and last successful step. Keep unconfirmed reports separate from the [hardware matrix](EVIDENCE.md#hardware-matrix).
- Keep a public issue backlog as feedback arrives. Good first issues include a synthetic example or a regression fixture with independently documented expected bytes. Application adapters and migrations stay outside this SDK.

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

## 5. Controlled writes and enrollment | offline experiments, hardware pending

[Decision 0014](decisions/0014-enrollment-lab.md) records the simulator's outcome and recovery contract. [Decision 0021](decisions/0021-enrollment-evidence.md) adds exact identity checks and independent slot readback. The [peer comparison](SIMULATORS.md#separate-enrollment-experiments) includes user creation in memory. Enrollment stays in the lab. [Indexed voice playback](API.md#request-an-indexed-prompt) is an opt-in source experiment.

[Decision 0028](decisions/0028-enrollment-events.md) bounds progress and completion after acceptance. [E042](EVIDENCE.md#e042--bounded-enrollment-events--2026-12-29) covers silent and late replies, event floods and cancellation. [Decision 0029](decisions/0029-enrollment-recovery.md) covers stalled starts, interrupted restoration and independent review. [E044](EVIDENCE.md#e044--simulator-cancellation-boundaries--2026-12-29) shows why even acknowledged cancellation cannot establish rollback. [E045](EVIDENCE.md#e045--enrollment-frame-boundaries--2026-12-29) compares the lab and pyzk on the same event bytes across different read boundaries.

[E046](EVIDENCE.md#e046--start-acknowledgements-and-aggregate-counts--2026-12-29) rules out aggregate counts as a substitute for slot inspection. Preserve occupied slots and keep uncertain writes blocked for review. Use disposable test identities on designated hardware for approved writes. Verify audible playback separately from the command status. Keep biometric template export out of the initial scope.

The [sustained checks](EVIDENCE.md#e047--sustained-enrollment-and-final-verification--2026-12-30) exercise interruption and recovery on disposable peers. Run the [enrollment demo](EXAMPLES.md#offline-enrollment-lab) to see a later slot change after a lost reply. [Decision 0031](decisions/0031-slot-metadata.md) and [E048](EVIDENCE.md#e048--slot-metadata-and-pending-saves--2026-12-30) cover metadata from a controlled store. [Decision 0032](decisions/0032-enrollment-exclusion.md) prevents overlap for one simulated peer object. [E049](EVIDENCE.md#e049--concurrent-enrollment--2026-12-30) demonstrates that independent sessions can still race. [E050](EVIDENCE.md#e050--final-inspection-after-interrupted-setup--2026-12-30) covers changes during setup even when no start was sent. [E054](EVIDENCE.md#e054--sustained-enrollment-checks-by-revision--2026-12-30) records the long runs before and after the guard. [E061](EVIDENCE.md#e061--coordinated-enrollment-with-a-simulator-store--2027-01-01) combines the coordinator with the independent store and explicitly injected events. Remaining requirements for physical enrollment include exclusive access and verified slot and pending-save observations without retrieving templates.

**Exit** — Document failure outcomes and verify recovery on test hardware before recommending writes. No facility rollout is implied.

## 6. Public preview | first alpha published

See [release status and verification](RELEASE.md) for evidence and outstanding decisions.

The [preview decision](decisions/0015-preview.md) separates requests for public feedback from device support. The package contains a TCP SDK with reads enabled by default, individually gated experiments and a pure protocol core. Its [independent simulator checks](SIMULATORS.md) record both agreements and known incompatibilities. The [API reference](API.md), local examples and contribution guide let reviewers try it without a device.

The [source repository](https://github.com/Basselalshayeb2/zkteco-protocol-ts) is public under the [MIT license](../LICENSE). [Private security reporting](../SECURITY.md) is enabled. The [first npm alpha](https://www.npmjs.com/package/zkteco-protocol-ts/v/0.1.0-alpha.0) passed [clean registry installation checks](EVIDENCE.md#e019--first-npm-alpha--2026-12-22). Keep future publication separate from verification.

## UDP feasibility | offline only

The [datagram experiment](decisions/0022-udp-experiment.md) tests clock framing and loss on loopback. [E062](EVIDENCE.md#e062--udp-cancellation-and-delayed-answers--2027-01-01) adds cancellation, reply ID reuse and deadline checks. Keep the public SDK TCP-only until a real device need and matching response behavior are established.

## 7. Device validation | deferred

The [one-read helper](CLOCK-CHECK.md#optional-one-read-helper) passed [loopback rehearsal](EVIDENCE.md#e030--one-read-procedure-rehearsal--2026-12-24). When a test terminal is available, begin with the [one-read procedure](CLOCK-CHECK.md). Verify each operation independently before claiming compatibility. Revisit mismatched transfer headers and event acknowledgements with independent evidence. Use a second device to validate capability boundaries before adding general configuration machinery.
