# Testing with a simulator

A peer written independently can expose a shared assumption in our encoder and tests. Only a physical terminal can establish support for its model and firmware.

## Choose a peer

- `npm run demo` and `npm run demo:attendance` start deterministic loopback peers. They use no external source or device.
- The [optional comparison](../scripts/test-simulator.mjs) uses the [standalone TCP simulator](https://github.com/samananias/zkteco-simulator-app/tree/7d561ff8d8498dee93555ec4a46d4f4bc47dd7cd). It exercises a different packet parser, checksum implementation, time codec and command handler.
- [Another simulator's binary mode](https://github.com/chumam2050/zksimulator/blob/0291efd8b4430913c08a78b805ec955fefca2a87/README.md#L118-L171) documents its own framing and JSON payloads. We excluded it from byte-level comparison. A service that emulates HTTP push alone cannot exercise the standalone TCP client.

## Run the optional comparison

Use a separate, trusted checkout. This test executes third-party code locally. Review it before running. The revision check prevents accidental version drift and does not sandbox that code. Run these commands in the SDK source directory after `npm ci`.

```sh
git clone --no-checkout https://github.com/samananias/zkteco-simulator-app.git ../zk-test-peer
git -C ../zk-test-peer checkout --detach 7d561ff8d8498dee93555ec4a46d4f4bc47dd7cd
npm run test:simulator -- ../zk-test-peer
```

The runner compiles the peer's protocol engine in a temporary directory with this project's TypeScript compiler. It starts the engine on an ephemeral port at 127.0.0.1 with strict inbound checks, classic outgoing checksums, a fixed UTC clock, synthetic rows, an in-memory event bus and a minimal test store. It does not install the simulator's dependencies, start its UI or use persistent records. The test only runs when called explicitly. Third-party source is excluded from the SDK and its npm artifact.

## Separate user creation checks

Run `npm run test:create-user` for the [scripted TCP cases](../test/writes/create-user.test.js). To exercise the same cases and the encoder tests against a fresh installation of the local archive, run `npm run check:package -- --create-user`.

For the independent comparison, first review the checkout above, then run `npm run test:simulator:users -- ../zk-test-peer`. The [combined creation and rename checks](../scripts/test-simulator-users.mjs) supply a disposable in-memory store and exercise only the engine they start on loopback. All three commands run separately from `npm run verify` and take no device endpoint.

| Case | Expected and observed |
| --- | --- |
| Empty directory, then same identity with another name | Created once, second attempt refused |
| Existing row plus maximum name and ID widths | New row read back exactly, original user still visible |
| Reused UID, ID or numeric alias | No write |
| Full directory | No creation |
| Command 8 explicitly rejected | No row installed |
| Refresh rejected after write | Unknown result, row present, both writes blocked |

## Separate user rename checks

Use `npm run verify:users` for both write suites and examples. Run `npm run test:rename-user` for the [scripted rename cases](../test/writes/rename-user.test.js). Use `npm run check:package -- --create-user --rename-user` to run both write suites and their core and validation tests against an installed archive.

The same `npm run test:simulator:users -- ../zk-test-peer` command runs 16 checks in total. The read-only previews report nonzero flags without changing the directory. Additional cases include a full directory with synthetic card and password fields, stale names, absent users, conflicting identifiers, unchanged names and refresh failure after rename.

**Two writers.** Two cases delay a store callback while another client completes a creation or rename. Both clients verify their own changes. Only the last commit survives. [E051](EVIDENCE.md#e051--concurrent-user-changes--2026-12-30) includes the same requests without overlap.

**Interrupted writer.** Two further cases cancel creation or rename while the store is paused. A fresh read shows the original directory. Once released, the same pending write commits. The client keeps previews and writes blocked across both reads. See [E052](EVIDENCE.md#e052--delayed-user-writes-after-interruption--2026-12-30).

**Simulator-specific side effect.** On this revision, refresh clears positive roles. Two regression cases seed a different user with a nonzero role before creating or renaming an ordinary user. Both operations must report `unknown` at verification because the other row changed. This is a reason to use disposable data even with a simulator. See [E035](EVIDENCE.md#e035--name-only-user-updates--2026-12-28).

## Repeated rename checks

`npm run stress:users -- 10 200` builds the SDK and runs a separate [loopback test](../scripts/stress-users.mjs) for ten seconds with a 200 ms delay between renames. Supply seconds (1–86400) and milliseconds (1–1000). Add `--preview` after the two numbers to run the read-only checks before each rename. It takes no device endpoint. One session alternates direct and buffered reads, exercises a split name at the first range boundary and uses a 58,254-row directory at startup and every 15 minutes. It checks stale-name refusal, command correlation, complete releases, exact outgoing bytes and signal listener cleanup. Samples contain aggregate counters and memory measurements only. [E040](EVIDENCE.md#e040--sustained-user-writes-and-attendance--2026-12-29) gives observed totals, memory samples and the command-count cross-check.

## Separate enrollment experiments

Only after reviewing the pinned checkout, run `npm run test:simulator:enrollment -- ../zk-test-peer` for the [22 isolated experiments](../scripts/test-simulator-enrollment.mjs). Unlike the regular comparison, these intentionally change synthetic in-memory state. They accept a checkout path only and connect exclusively to the engine they start on loopback. The mock discards generated template contents. No device address or credentials are needed. See [E028](EVIDENCE.md#e028--identity-and-capture-comparisons--2026-12-24) for the risks of numeric ID fallback and overwrite flags. [E037](EVIDENCE.md#e037--enrollment-identity-and-restoration--2026-12-28) compares exact and numerically narrowed IDs while both users remain present.

[E044](EVIDENCE.md#e044--simulator-cancellation-boundaries--2026-12-29) adds delayed acknowledgements, save completion after a timeout, cancellation from a fresh session and cancellation after storage work has started. The mock can hold a save until the test explicitly releases it. The experiment observes which operation finishes first and never reads the generated template. [E046](EVIDENCE.md#e046--start-acknowledgements-and-aggregate-counts--2026-12-29) compares identical capacity and directory reports after three different slot changes. [E048](EVIDENCE.md#e048--slot-metadata-and-pending-saves--2026-12-30) distinguishes those changes using a separate observation of the mock store. Only the test fixture has this view. [E049](EVIDENCE.md#e049--concurrent-enrollment--2026-12-30) exercises two sessions racing for one initially empty slot.

## Interpret the results

The fourteen cases include expected failures. A green run means the observed behavior matches the table. The three transfer probes use the session layer directly on the loopback simulator. They do not add a public SDK mode.

| Case | Expected observation |
| --- | --- |
| Direct clock, users and history | One session reads February 29, 2024 at 10:20:30, UID 42 and user ID `000007` with `user72` and `attendance40` |
| Authentication challenge | `auth-required` ends setup |
| Opt-in communication key (alpha.2) | `auth-rejected` ends setup. The peer rejects both the SDK and pyzk 0.9 even with matching synthetic settings. See [E025](EVIDENCE.md#e025--challenge-handling--2026-12-23) |
| Device information (alpha.2) | Firmware and three bare identity values match the configured peer. Clock reads still work afterwards |
| Capacity (alpha.2) | An 80-byte reply supplies nine counters. The peer omits face counters |
| Injected clock refusal | `device-rejected` followed by a successful read on a new session after removing the fault |
| Chunked user and attendance reads through the SDK | Both reject the simulator's nine-byte offer with `bad-transfer` |
| Probe with the usual 65,472-byte request | The eight extra payload bytes exceed the bulk packet limit. The channel closes with `bad-length` |
| Probe with early FREE_DATA | The peer acknowledges release and still returns the tail. Another range after the tail is rejected |
| Probe with smaller requests | 910 users and 1,638 history rows decode in order on one connection. Both releases and EXIT succeed |
| History and live fields | Switching stored state from 0 to 1 leaves the entire 32-byte live payload identical |
| Live attendance, default | One `event32` reaches the consumer. The simulator treats command 2000 as unhandled. The next iterator call rejects with `unexpected-event` |
| Live attendance, `eventAck: 'omit'` | 100 distinct sequential events arrive in order, followed by successful unregistration and EXIT. No unhandled commands |
| Recovery (alpha.3) | Restart the engine on the same local port and inject a dropped registration. Two gaps precede successful re-registration and a repeated event. A punch emitted during downtime is absent |

The field comparison and 100-event cases require `0.1.0-alpha.1` or later. Version `0.1.0-alpha.0` always sends ACKs. For this simulator only, the runner opens the stream with `AttendanceStream.open({ ...endpoint, layout: 'event32', eventAck: 'omit', signal: t.signal })`. Keep the default for unknown peers. See [decision 0017](decisions/0017-event-ack.md).

### Why the discrepancies matter

The [simulator transfer handler](https://github.com/samananias/zkteco-simulator-app/blob/7d561ff8d8498dee93555ec4a46d4f4bc47dd7cd/src/core/engine.ts#L518-L573) emits direct DATA or a nine-byte offer followed by chunks with an eight-byte prefix. The SDK's buffered path expects a 13-byte offer with two matching sizes. Accepting the shorter offer alone would still leave incompatible range payloads. See [E021](EVIDENCE.md#e021--buffered-downloads--2026-12-23) for the pyzk comparison and [existing transfer policy](decisions/0012-records-and-transfers.md).

Each probe dataset contains 65,520 bytes of records plus a four-byte count. For both layouts, a range boundary splits a row. The following values exclude the TCP and command headers. Integers occupy four bytes in little-endian order unless specified.

| Step | Simulator observation |
| --- | --- |
| REQUEST 1503 → ACK 2000 | `00 f4 ff 00 00 00 00 00 00` holds a one-byte zero, size 65,524 and four zero bytes |
| READ 1504 at offset 0 for 65,464 | One DATA 1501 payload holds the length 65,464, a zero word and 65,464 bytes of the dataset |
| READ 1504 at offset 65,464 for 60 | One DATA payload holds the length 60, a zero word and 60 remaining bytes |
| FREE_DATA 1502 → ACK 2000 | Empty reply. The peer already cleared the pending read on the last range |

The second word of each prefix is zero even for the second request. It cannot confirm the returned offset. The probes check the complete sequence of synthetic IDs after reassembly. Only the eight bytes at the start of **each range** are removed. The four-byte count at the start of the **dataset** is retained for validation by the record decoder.

### Comparing history and live fields

The [simulator encoders](https://github.com/samananias/zkteco-simulator-app/blob/7d561ff8d8498dee93555ec4a46d4f4bc47dd7cd/src/protocol/records.ts#L87-L129) store the state at offset 31 in history. Live events use bytes 24 and 25 for a single verification value. The comparison holds the user ID and clock fixed. Output pairs below are the SDK's raw `verification` and `punch` values.

| Input verification | Input state | History pair | Live bytes in hex | Live pair |
| ---: | ---: | --- | --- | --- |
| 2 | 0 | 2, 0 | `02 00` | 2, 0 |
| 2 | 1 | 2, 1 | `02 00` | 2, 0 |
| 1 | 1 | 1, 1 | `01 00` | 1, 0 |
| 258 | 5 | 2, 5 | `02 01` | 2, 1 |

The last row uses the synthetic pattern `0x0102` to isolate the high byte. It makes no claim that verification method 258 exists. Both zero and nonzero live punch values can mislead on this peer. See [E022](EVIDENCE.md#e022--live-and-stored-attendance-fields--2026-12-23).

The [command dispatcher](https://github.com/samananias/zkteco-simulator-app/blob/7d561ff8d8498dee93555ec4a46d4f4bc47dd7cd/src/core/engine.ts#L276-L308) replies to the client's event ACK with an unknown-command reply. This separate issue affects continued delivery. The SDK cannot assume an unsolicited control reply is safe to discard.

Preserve these cases when adding variants. Record the tested revision, packet structure, cleanup and uncertainty in the [evidence log](EVIDENCE.md).

[E061](EVIDENCE.md#e061--coordinated-enrollment-with-a-simulator-store--2027-01-01) adds a coordinator using the simulator and synthetic events. Storage alone cannot supply completion. A held save can finish after cancellation and cleanup.

## Indexed voice comparison

Run `npm run test:simulator:voice -- <checkout>` separately. The [two checks](../scripts/test-simulator-voice.mjs) use a private loopback peer and synthetic data. Its permissive handler acknowledges even a missing index. A forced error exercises refusal. Neither test plays audio. See [E060](EVIDENCE.md#e060--indexed-voice-requests--2027-01-01).
