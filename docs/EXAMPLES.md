# Examples and stress checks

Use Node.js 22+ and run `npm ci` and `npm run build` in the source checkout first. For a local attendance example with two synthetic datasets, run `npm run demo:attendance`.

## Decode a device-time payload

After building, run this example from the project root in a Node.js ES module.

```js
import { decodeDeviceTime } from 'zkteco-protocol-ts/core';

const payload = Uint8Array.of(0x8b, 0xcb, 0x51, 0x00);
console.log(decodeDeviceTime(payload));
// { year: 2000, month: 3, day: 1, hour: 1, minute: 2, second: 3 }
```

The [decoder](../src/protocol/device-time.ts) takes the four data bytes of a successful time reply. Other lengths throw `RangeError`. It assumes a base year of 2000 and returns device-local fields without a time zone. Every month has 31 slots, so callers must validate the fields before using them as calendar dates. See the [synthetic examples](../test/device-time.test.js) and [calendar policy](decisions/0006-device-calendar.md).

## Inspect a TCP envelope

The [frame codec](../src/protocol/tcp-frame.ts) wraps or extracts one inner packet. `readTcpFrame` reports incomplete, invalid or complete input. On completion, advance by `consumed` bytes before inspecting the next envelope. The [offline examples](../test/tcp-frame.test.js) use an 8–12 byte inner packet limit for the first time read.

The [packet codec](../src/protocol/packet.ts) computes the checksum using the final ReplyID supplied by the caller. To reproduce the [synthetic request](EVIDENCE.md#e002--read-time-in-an-established-session--2026-12-18) after building, run this ES module from the project root.

```js
import { encodePacket, encodeTcpFrame } from 'zkteco-protocol-ts/core';

const request = encodePacket({
  code: 201, sessionId: 0x1234, replyId: 5, data: new Uint8Array(),
});
console.log(encodeTcpFrame(request));
```

On receipt, `decodePacket` checks the inner length and checksum. A valid result still requires command, ID and payload checks.

## Exercise a complete time read offline

Run the [scripted peer](../test/time-read.test.js) after installing dependencies.

```sh
npm run build
node --test test/time-read.test.js
```

The peer checks the emitted request against fixed bytes. It delivers fragmented replies, unrelated frames and faults to a [single read attempt](../src/session/time-read-attempt.ts) using a simulated clock. The attempt assumes an established session and echoed IDs. The driver supplies the deadline and advances time during silence. See the [matching rules](decisions/0010-scripted-time-read.md) for limitations.

## Use the SDK locally

The [loopback example](../examples/loopback.mjs) starts a peer, opens a session, reads its clock and closes both ends. The SDK imports from `zkteco-protocol-ts`. Pure codecs import from `zkteco-protocol-ts/core`. Both are local ESM entry points.

```js
import { TcpDevice } from 'zkteco-protocol-ts';

async function readLoopback(port, signal) {
  const device = new TcpDevice({ host: '127.0.0.1', port });
  try {
    return await device.getTime({ signal });
  } finally {
    await device.close();
  }
}
```

The first read opens TCP lazily. Pass an explicit host. The port defaults to 4370 and `timeoutMs` to 5000. With `retryOnTimeout` enabled by default, the first half covers setup and the initial read. One timed-out read can retry within the remaining budget on a fresh socket. Overlapping calls fail with `busy`. Close is terminal and idempotent.

`InvalidDeviceTimeError.fields` preserves impossible dates and years outside 2000–2099. `SessionError.code` distinguishes timeouts, cancellation, connection errors and device failures. The example omits credentials and stops with `auth-required` on challenge. See the [communication key contract](API.md#communication-key) and [synthetic handshake tests](../test/auth.test.js) for the opt-in behavior.

## Read device information

In the source checkout for `0.1.0-alpha.2` or later, run `npm run demo:info`. The [loopback example](../examples/device-info.mjs) reads all five fields in order. It checks the synthetic serial without printing it. In an application, request only the fields you need.

```js
import { TcpDevice } from 'zkteco-protocol-ts';

export async function inspectLocalPeer(port, signal) {
  const device = new TcpDevice({ host: '127.0.0.1', port });
  try {
    const firmware = await device.getFirmwareVersion({ signal });
    const { users } = await device.getDeviceCapacity({ signal });
    return { firmware, users };
  } finally {
    await device.close();
  }
}
```

See the [capacity and identity contracts](API.md#device-information) for supported formats and limitations.

## Read records and events

Choose the layout from evidence about the target firmware. The same byte count can match several layouts. See [record limits](decisions/0012-records-and-transfers.md) and the [loopback tests](../test/dataset.test.js).

| Method | Required layout | Returned fields |
| --- | --- | --- |
| `device.getUsers({ layout, encoding, signal })` | `user72`, `user28` | UID, external user ID, name |
| `device.getAttendance({ layout, signal })` | `attendance40`, `attendance16`, `attendance8` | Available IDs, raw verification and punch bytes, local time |
| `AttendanceStream.open({ host, port, layout, capacity, signal, eventAck })` | `event12`, `event32`, `event36`, `event52` | Async iterator of external ID, verification, punch and local time. See [live ACK option](API.md#listen-for-events) |

Name encoding defaults to strict UTF-8. Text IDs are printable ASCII. Numeric ID layouts cannot preserve leading zeros. Invalid records raise `RecordFormatError`. History and user reads use the full timeout once. They never disable the device. Buffered transfers request remote buffer release before returning data. Cleanup after a lost connection is uncertain.

The [live listener](decisions/0013-live-attendance.md) uses its own connection. It preserves duplicates. An interrupted or overflowing stream fails and discards its queue. Open a new subscription to resume and account for a possible gap. Close it in a `finally` block. See [event tests](../test/events.test.js) for complete local examples.

After building, `npm run stress:events -- 10 25` runs a local ten-second listener check with 25 ms between batches. It checks ordering and ACK counts, samples memory and checks cleanup. It accepts no device address.

Add `--during-close` after the two numbers to send a valid in-flight event before each unregistration and EXIT reply. `closingEvents` counts these frames separately. At shutdown, `delivered` must equal `sent`, and `acknowledged` must equal `sent + closingEvents`. The script waits for the peer to finish reading the final acknowledgement. See [shutdown behavior](decisions/0033-live-event-shutdown.md).

`npm run stress:reads` uses one loopback connection for 65,533 clock reads followed by two bulk transfers, another clock read and EXIT. The first range request crosses the reply counter rollover. The peer checks each command, range and checksum.

`npm run stress:recovery` interrupts 600 subscriptions and explicitly reopens each one. The test checks the first event after each interruption, acknowledgements and cleanup. All three stress scripts use the last build.

## Recovery on loopback

Run `npm run demo:recovery` in a source checkout of `0.1.0-alpha.3` or later. The [example](../examples/recovery.mjs) deliberately ends the first connection after one event. The [watch](API.md#recover-live-attendance) reports a gap, opens a second subscription and preserves a duplicate. Only the delivery count and connection notices are printed.

## Preview user changes

Run `npm run demo:preview-users` from this checkout. The [loopback example](../examples/create-user.mjs) seeds a row with nonzero flags and [previews both changes](API.md#preview-a-user-change) on a read-only client. Its peer refuses any write or refresh command. The output contains no identity or raw data.

## Create a synthetic user

Run `npm run demo:create-user` in this source checkout. The [example](../examples/create-user.mjs) starts a temporary local peer, creates one ordinary user and attempts the same identity with a different name. It prints `created` then `not-started already-exists` and verifies that the peer received one write. It takes no device address. See [outcomes](API.md#create-an-ordinary-user) and the [optional comparison](SIMULATORS.md#separate-user-creation-checks).

## Rename a synthetic user

Run `npm run demo:rename-user`. The [same loopback example](../examples/create-user.mjs) starts with one synthetic row and enables only [rename](API.md#rename-an-existing-user). It prints `renamed` and then `not-started name-mismatch` when a second request supplies the old name. The peer checks the exact row, including a nonzero byte outside the name, and accepts only one write.

## Review an interrupted user write

Run `npm run demo:review-user` from source. The [loopback peer](../examples/create-user.mjs) accepts a single creation request, drops its reply and delays the save. The SDK returns `unknown` and reconnects for reads.

```text
Connection lost during write. Outcome unknown
First read is empty. Review still required.
Later read matches. Review still required. One write sent.
```

Only the test peer releases the delayed change. A preview with the same client remains blocked after each read. Neither observation authorizes a retry. The [independent simulator](EVIDENCE.md#e052--delayed-user-writes-after-interruption--2026-12-30) also covers cancellation during rename.

## UDP experiment on loopback

Run `npm run test:udp` to check a synthetic clock session, loss, reordered and duplicate datagrams and framing failures. The [experiment](decisions/0022-udp-experiment.md) takes no endpoint and exposes no SDK transport.

## Offline enrollment lab

`npm run check` also replays the [synthetic event frames](../lab/enrollment-frames.txt) through the packet reader and coordinator. For the optional Python comparison, run `py -3.10 scripts/compare-pyzk-enrollment.py` on Windows with the pinned pyzk 0.9 installation described in [E002](EVIDENCE.md). The [comparison table](EVIDENCE.md#e045--enrollment-frame-boundaries--2026-12-29) separates read boundaries from identity checks.

`npm run test:lab` exercises the [enrollment and voice model](decisions/0014-enrollment-lab.md) using only simulated state. It has no hardware adapter. Its output stays outside the SDK distribution. The [separate peer comparison](SIMULATORS.md#separate-enrollment-experiments) tests identity selection, cancellation and synthetic slot changes. [Decision 0026](decisions/0026-enrollment-verification.md) explains why exact identifiers and a final check of restored state both matter.

The [event tests](../lab/enrollment.test.js) include progress followed by a result, a silent peer, a late reply and cancellation. [Decision 0028](decisions/0028-enrollment-events.md) explains why a high score only counts as progress and an error without a target requires review.

Run `npm run demo:enrollment` to see a confirmed capture preserving two other slots, then an empty slot with a pending save that later becomes occupied. [Decision 0031](decisions/0031-slot-metadata.md) explains the independent observations. The [example](../examples/enrollment.mjs) accepts no arguments. [Decision 0029](decisions/0029-enrollment-recovery.md) explains why the second attempt stays blocked.

For repeated in-memory trials, run `npm run stress:enrollment -- 60`. The argument is a duration in seconds from 1 to 86,400. The [script](../scripts/stress-enrollment.mjs) completes its current sixteen-case cycle before stopping. It checks delayed starts, progress floods, aborts, late replies, failed restoration, pending saves, unrelated slot changes and four cases that stop during setup. Every attempt also checks that a second coordinator for the same simulated peer is blocked while the first is active. The script rechecks unresolved outcomes through a new coordinator. Output contains aggregate counts and heap samples.

## Indexed voice without hardware

Run `npm run demo:voice` for [one synthetic command](../examples/voice.mjs) with no audio output. Run `npm run test:voice` for the [loopback cases](../test/writes/voice.test.js) or `npm run verify:voice` for the installed package. The optional `py -3.10 scripts/compare-pyzk-voice.py` compares native packing in a disconnected recorder. The [independent simulator](SIMULATORS.md#indexed-voice-comparison) has no audible output. See the [API example](API.md#request-an-indexed-prompt) for the status contract.
