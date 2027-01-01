# SDK and protocol reference

Alpha preview for Node.js 22+ and ES modules. Both entry points include TypeScript declarations. TypeScript applications using the SDK should have Node types available. The protocol core compiles with ES2022 types alone.

## Read over TCP

```js
import { TcpDevice, SessionError } from 'zkteco-protocol-ts';

// Supply the port of a local test peer. Importing the SDK opens no sockets.
export async function readClock(port, signal) {
  const device = new TcpDevice({ host: '127.0.0.1', port, retryOnTimeout: false });
  try {
    return await device.getTime({ signal });
  } catch (error) {
    if (error instanceof SessionError && error.code === 'auth-required') {
      throw new Error('The peer requires authorization for this read', { cause: error });
    }
    throw error;
  } finally {
    await device.close();
  }
}
```

`new TcpDevice(options)` opens lazily. One client permits one operation at a time. Await each operation before starting the next. Use a separate instance after close.

| Option | Default | Meaning |
| --- | --- | --- |
| `host` | Required | TCP host. No discovery or automatic UDP fallback |
| `port` | 4370 | Integer from 1 through 65535 |
| `timeoutMs` | 5000 | Integer from 1 through 2147483647. Includes setup and protocol exchanges |
| `retryOnTimeout` | true | Reserve the second half of the clock budget for a single fresh-session read retry |
| `allowVoicePlayback` | false | Enable one [indexed prompt](#request-an-indexed-prompt) per explicit call (unreleased) |
| `allowUserCreation` | false | Enable [experimental creation](#create-an-ordinary-user) on an isolated test peer |
| `allowUserRename` | false | Enable [experimental rename](#rename-an-existing-user) independently of creation |
| `commKey` | Omitted | Positive integer through 4,294,967,295. Respond only to a CONNECT challenge |

The initial connection must succeed within the first attempt's budget. A timeout while waiting for GET_TIME can trigger the retry. A handshake failure, malformed reply, disconnect or device refusal stops the operation. Set `retryOnTimeout: false` for one attempt with the full budget. Device information, user and attendance reads always use the full budget once.

| Call | Resolved value |
| --- | --- |
| `getTime({ signal }?)` | Device-local `{ year, month, day, hour, minute, second }` without an assumed time zone |
| `getUsers({ layout, encoding?, signal? })` | Array of `{ uid, userId, name }`. Name encoding defaults to strict UTF-8 |
| `getAttendance({ layout, signal? })` | Array of `{ uid?, userId?, verification, punch, time }` in device order |
| `close()` | Void. Cancels active work or requests EXIT while idle. Repeated calls share the result |

Every optional `signal` is an AbortSignal. Cancelling an in-flight exchange retires that connection. A later call can establish a fresh session. Idle close waits up to one second or the configured timeout, whichever is shorter. It can reject even after a successful read. Record both outcomes independently when diagnosing a device.

## Communication key

Available since `0.1.0-alpha.2`. Earlier versions always stop on a challenge. Both `new TcpDevice({ host, port, commKey })` and `AttendanceStream.open({ host, port, layout, commKey })` accept an optional numeric key. Obtain it from your application's private configuration. Use only a trusted, authorized endpoint. This protocol provides no transport encryption or server authentication.

Without a key, a challenged CONNECT fails with `auth-required`. With a key, the client replies once to a valid challenge on the same connection. It sends nothing about the key if CONNECT succeeds directly. A successful read alone cannot establish that the server required the key. Opening and authentication share one deadline. Rejection, a malformed reply, timeout or cancellation during setup ends the session without trying another key or variant. A fresh connection after a timed-out clock read has its own setup.

The response matches pyzk 0.9 on a scripted peer. The independent simulator rejects both clients even with matching settings. Treat this option as experimental. No physical terminal has been verified.

## Device information

Available since `0.1.0-alpha.2`. Each accepts an optional `{ signal }` and sends one read on the established connection. Await them in sequence. No method disables the terminal or automatically requests other fields.

| Method | Resolved value |
| --- | --- |
| `getFirmwareVersion()` | Firmware label, including original internal spacing |
| `getDeviceName()` | Configured device name |
| `getPlatform()` | Platform label |
| `getSerialNumber()` | Sensitive string with leading zeros preserved. Keep it out of logs and public reports |
| `getDeviceCapacity()` | `DeviceCapacity` with reported counts, limits and remaining space |

Text replies must be nonblank UTF-8 terminated by NUL, with only zero padding afterwards. Control characters are rejected. For the three identity options the peer may return a bare value or echo the exact requested key followed by `=` and the value. A bare value containing `=` is ambiguous and rejected. Values and mismatched keys stay out of format errors.

Capacity includes `users`, `fingerprintTemplates` and `attendanceRecords`. Each has `count`, `capacity` and `remaining`. A 92-byte reply also has `faces` with `count` and `capacity`. This field is absent on 80-byte replies. Treat the unsigned counters as raw device reports. An unfamiliar sentinel or inconsistent total is possible. Never size allocations or infer access rights from them. A change in the fingerprint count cannot identify the user or finger that changed.

Unsupported commands can return `device-rejected` or `unexpected-code`. Invalid text and unsupported capacity lengths raise `RecordFormatError`. A payload exceeding the 1,024-byte information limit fails framing with `bad-length`.

## Choose a record layout

The record width must come from evidence about the source device. Divisibility alone is ambiguous. A wrong layout can interpret unrelated bytes as a name or ID. Do not log raw datasets.

| Layout | Width | Identifiers |
| --- | ---: | --- |
| `user72` | 72 | Numeric UID and textual user ID |
| `user28` | 28 | Numeric UID and numeric user ID rendered as a string |
| `attendance40` | 40 | Numeric UID and textual user ID |
| `attendance16` | 16 | Numeric user ID rendered as a string |
| `attendance8` | 8 | Numeric UID only |
| `event12` | 12 | Numeric user ID rendered as a string |
| `event32`, `event36`, `event52` | 32, 36, 52 | Textual user ID |

Text IDs retain leading zeros and must contain printable ASCII before the first NUL. No lookup fills missing fields. Verification and punch are raw bytes. Do not infer access decisions from them.

| Layout | `verification` offset | `punch` offset |
| --- | ---: | ---: |
| `attendance8` | 2 | 7 |
| `attendance16` | 8 | 9 |
| `attendance40` | 26 | 31 |
| `event12` | 4 | 5 |
| `event32`, `event36`, `event52` | 24 | 25 |

Offsets start at zero within one stored row or live payload. The four-byte history dataset count and packet headers are excluded.

Bulk reads accept at most 4 MiB including the four-byte prefix and at most 100,000 rows. A buffered transfer requires a successful release before returning rows. An interrupted read can leave remote cleanup uncertain. The SDK has no attendance deletion operation.

## Inspect a record layout

**Source preview.** `await client.inspectRecordLayout({ dataset: 'attendance' })` accepts `'users'` or `'attendance'` and an optional `signal`. The client checks the selected capacity counts, downloads the complete dataset if necessary and checks the counts again. One deadline covers these requests. A directory can contain sensitive fields even though this method returns no records.

- `{ status: 'candidate', layout }` identifies a possible supported width. Confirm fields independently. All later calls still require their explicit layouts.
- `{ status: 'inconclusive', reason }` reports `empty`, `row-limit`, `count-changed`, `inconsistent-capacity`, `count-mismatch` or `unsupported-width`. No unsupported layout is substituted.
- Malformed framing, bad prefixes, session failures and cancellation reject the promise.

The core export `inspectRecordLayout(payload, dataset, count)` compares a complete prefixed dataset with a caller-supplied count. It cannot check counter freshness or field contents. For example, 80 attendance bytes with count 5 suggest `attendance16`. Count 2 suggests `attendance40`.

## Preview a user change

**Read-only, available in `0.2.0-alpha.0`.** On an authorized disposable test peer, use `previewUserCreation(options: CreateUserOptions): Promise<CreateUserPreview>` or `previewUserRename(options: RenameUserOptions): Promise<RenameUserPreview>` before deciding whether to enable writes. Run `npm run demo:preview-users` from source.

```js
import { TcpDevice } from 'zkteco-protocol-ts';

export async function inspectRename(port) {
  const client = new TcpDevice({ host: '127.0.0.1', port });
  try {
    return await client.previewUserRename({
      layout: 'user72', uid: 4660, userId: '000007', expectedName: 'Demo', name: 'D',
    });
  } finally {
    await client.close();
  }
}
```

Each method uses the same inputs and preflight checks as [creation](#create-an-ordinary-user) or [rename](#rename-an-existing-user), including cancellation and a single operation deadline. Expect one capacity request and up to one or two complete directory reads respectively. Buffered reads may include range and release commands. No user write or refresh is sent.

- `{ status: 'checked', hasNonzeroUserFlags: boolean }` means the observed records passed the checks. The flag is true if any existing row has a nonzero byte at offset 2. This can include disabled or privileged users. Stop and investigate before considering a write. On the pinned simulator, refresh can clear roles. A false flag gives no assurance about access settings or safety.
- `{ status: 'not-started', reason }` uses the corresponding operation's reasons, including `review-required`. Invalid inputs, malformed records and transport errors reject the promise.

A preview keeps both write permissions unchanged. It reserves no identity. A later write always checks the directory again. Reads still transfer sensitive records over unencrypted TCP.

## Request an indexed prompt

Source only, after 0.2.0-alpha.1. Use only a designated isolated test peer with explicit permission for the prompt. Confirm support for the indexed format independently. The following function expects a disposable local peer.

```js
async function requestPrompt(port, signal) {
  const client = new TcpDevice({ host: '127.0.0.1', port, allowVoicePlayback: true });
  try {
    return await client.playVoice({ variant: 'index32le', index: 10, signal });
  } finally {
    await client.close();
  }
}
```

The integer range 0–55 is an experimental limit. Index 10 has no guaranteed meaning. The SDK sends one little-endian 32-bit index with command 1017. User write permissions are independent. Disabled calls reject with `writes-disabled`. Invalid arguments and pre-dispatch failures reject without sending a prompt.

An empty success or error reply yields `acknowledged` or `rejected`. A timeout, cancellation or invalid response after dispatch yields `unknown` with a reason. Each of these results has `audible: 'unverified'`. There is no automatic replay. After `unknown`, later voice requests on the client return `not-started` with `review-required`. Record the uncertainty across restarts and check with the operator before any new request. See [decision 0035](decisions/0035-indexed-voice.md).

## Create an ordinary user

**Experimental in `0.2.0-alpha.0`.** Use only with a disposable test peer under exclusive control. The published `0.1.0-alpha.3` package does not include this method. Command 8 can overwrite data if another writer races the directory check. A client cannot lock the device or other SDK instances. In the [two-client experiment](https://github.com/Basselalshayeb2/zkteco-protocol-ts/blob/main/docs/EVIDENCE.md#e051--concurrent-user-changes--2026-12-30), two creates both returned `created` for one UID. The last write replaced the other row. Never enable this operation on a production terminal.

```js
// Use inside the loopback example with its temporary peer and TcpDevice import.
const client = new TcpDevice({ host: '127.0.0.1', port: peer.port, allowUserCreation: true });
try {
  const result = await client.createUser({
    layout: 'user72', uid: 4660, userId: '000007', name: 'Demo',
  });
  // Only print the outcome. Keep identity data private.
  console.log(result.status);
} finally {
  await client.close();
}
```

Run `npm run demo:create-user` from the source checkout for a self-contained example. In an application, retain the result separately from any close failure.

`createUser(options: CreateUserOptions): Promise<CreateUserResult>` accepts an optional `signal`. Set `layout` to `'user72'`, `uid` to an integer from 1 through 65535, `userId` to a string of one to nine decimal ASCII digits and `name` to 1–24 printable ASCII characters with at least one non-space character. The SDK preserves leading zeros but treats `7` and `000007` as a collision. There is no automatic ID allocation, truncation, privileged role, password, card, update, deletion or enrollment option.

Creation initializes offsets 39–47 to zero. The [F19 layout](https://github.com/adrobinoga/zk-protocol/blob/abe68e85f3a0acfc53d27720af29edf79102e6e8/sections/data-user.md#L99-L112) associates these bytes with group and time-zone settings. The vendor SDK documents group 1 as its default. Neither value establishes safe access permissions. This method offers no access configuration or verification. A peer can change unrelated roles on refresh even when the SDK sends an ordinary record.

One deadline covers connection, capacity, a full directory read, the write, refresh and a second directory read. No retry or terminal disable command is sent. Existing rows must have unique positive UIDs and unambiguous decimal IDs within the same width. Ordinary reads retain their broader ID support.

| Result | Meaning and response |
| --- | --- |
| `created` | `user` contains the confirmed identity and name. The new row matched all 72 bytes, the count grew by one and every prior row matched byte for byte. Durability after a restart is unverified. |
| `not-started` | No user write was sent. Inspect `reason` for `already-exists`, `identity-conflict`, `capacity-full`, `inconsistent-directory`, `dataset-limit` or `review-required`. An existing identity with a different name is still an existing identity. |
| `rejected` | The peer explicitly refused the write with an empty error acknowledgement. Investigate before proceeding. |
| `unknown` | A change may have happened. Inspect `stage` (`write`, `refresh`, `verify`) and `reason` (session code, `invalid-directory`, `verification-mismatch` or `unexpected-error`). Stop writes and reconcile privately using a fresh read. |

Invalid options, malformed preflight records and session failures before dispatch reject the promise. Cancellation after dispatch may leave an installed user and returns `unknown` when completion cannot be verified. An unknown outcome retires the connection and blocks both creation and rename on this instance. Reads remain available unless the client was closed. Persist unresolved outcomes outside the client across restarts. Never automatically replay the operation or delete a user to compensate.

## Rename an existing user

**Experimental in `0.2.0-alpha.0`.** Enable only on a disposable peer under exclusive control. A rename sends the entire existing row over unencrypted TCP, including any credential fields. Keep packets and directory snapshots out of logs. Run `npm run demo:rename-user` in the source checkout for a synthetic example.

```js
import { TcpDevice } from 'zkteco-protocol-ts';

// The local peer already contains this synthetic user.
export async function renameDemo(port) {
  const client = new TcpDevice({ host: '127.0.0.1', port, allowUserRename: true });
  try {
    return await client.renameUser({
      layout: 'user72', uid: 4660, userId: '000007', expectedName: 'Demo', name: 'D',
    });
  } finally {
    await client.close();
  }
}
```

`renameUser(options: RenameUserOptions): Promise<RenameUserResult>` accepts the same UID, external ID, new name, layout and optional signal as [creation](#create-an-ordinary-user). Supply the exact current `expectedName` as 0–24 printable ASCII characters. Spaces and leading zeros in IDs are significant. The complete old name field must match, including zero padding. The new name must contain a non-space character. Other fields cannot be set.

One deadline covers connection, capacity, two complete directory reads, a single write, refresh and final readback. A full directory is acceptable. The first two snapshots must match by UID and every byte, regardless of row order. The SDK replaces only the 24 name bytes. Another writer can still race the final check. [Two overlapping renames](https://github.com/Basselalshayeb2/zkteco-protocol-ts/blob/main/docs/EVIDENCE.md#e051--concurrent-user-changes--2026-12-30) with the same expected name both returned `renamed` in the simulator. The peer may also change unrelated data during refresh.

| Result | Meaning and response |
| --- | --- |
| `renamed` | The target matched the expected row and every other row matched its original bytes. `user` contains only `uid`, `userId` and `name`. Persistence and access rights remain unverified. |
| `not-started` | No write was sent. Check `reason` for `not-found`, `identity-conflict`, `inconsistent-directory`, `name-mismatch`, `unchanged`, `directory-changed` or `review-required`. Read again and review the selection before making another decision. |
| `rejected` | The peer explicitly refused command 8. |
| `unknown` | The same stages and reasons as creation apply. Even an unrelated row change during verification triggers this outcome. Stop both writes and reconcile privately. A new client cannot remember the block. |

Invalid options, malformed preflight records and session failures before dispatch reject the promise. After dispatch, cancellation can leave the change installed. Neither operation retries automatically. A fresh public user read omits credentials and roles, so it cannot resolve all possible mismatches.

## Review an interrupted user write

When creation or rename returns `unknown`, keep the outcome and stage in your application's private review record. Stop both kinds of writes. Use the same client's `getUsers({ layout: 'user72' })` for authorized observation. It can reconnect for reads while previews and writes stay blocked.

An empty directory or the old name can precede a delayed save. Even a matching public row leaves hidden fields unverified. Keep the unresolved state across client replacement and application restarts. Never replay a write based on a single read. Run `npm run demo:review-user` in the source checkout for a synthetic [lost reply and delayed save](https://github.com/Basselalshayeb2/zkteco-protocol-ts/blob/main/docs/EVIDENCE.md#e052--delayed-user-writes-after-interruption--2026-12-30).

## Listen for events

```js
import { AttendanceStream } from 'zkteco-protocol-ts';

export async function listen(port, signal, onEvent) {
  const stream = await AttendanceStream.open({
    host: '127.0.0.1', port, layout: 'event32', capacity: 64, signal,
  });
  try {
    for await (const event of stream) await onEvent(event);
  } finally {
    await stream.close();
  }
}
```

Use a dedicated connection. The endpoint options above apply except `retryOnTimeout`. The timeout covers opening and closing exchanges. A quiet stream can wait indefinitely. Supply a signal to stop it. A single pending `next()` is allowed. Each event carries `userId`, `verification`, `punch` and `time`.

**Treat live punch direction as unknown until verified for that device and firmware.** The SDK reads two independent bytes, following pyzk. Some peers use both bytes for one little-endian verification value. For example, the tested simulator emits `02 00` for verification 2 with either stored state 0 or 1. In both cases the SDK returns `punch: 0`. Changing the ACK option cannot recover the missing state. Use stored history for direction only after verifying its state codes separately.

Capacity defaults to 64 and accepts 1 through 4096 queued events. An interruption discards the queue and rejects iteration. Clean close discards pending events and requests unregistration and EXIT. An event already in flight can be validated and acknowledged during close without reaching the application. An acknowledgement gives no assurance of delivery to the consumer or durable storage. Preserve duplicates until application-level reconciliation. After an interruption, record a potential gap before explicitly reopening.

**Live acknowledgements.** Since `0.1.0-alpha.1`, `eventAck` defaults to `'send'`, preserving the behavior of `0.1.0-alpha.0`. Set `eventAck: 'omit'` only for a peer known to reject live event ACKs. A peer requiring them may stop sending or repeat events. Other values reject with `TypeError` before connecting. The option affects only this subscription's per-event writes. Registration, shutdown and unexpected control reply checks remain active. There is no automatic mode switch.

**Since `0.2.0-alpha.1`**, the SDK checks layout and calendar fields even while waiting for unregistration or EXIT. An event with the wrong payload size or an invalid date before the pending reply fails close with `unexpected-event` and receives no success acknowledgement. Earlier releases could acknowledge these malformed events during close.

## Recover live attendance

Version `0.1.0-alpha.3` adds `AttendanceWatch`. Construction validates a snapshot of the options synchronously. The first `next()` opens a subscription. Keep the existing `AttendanceStream` for one connection.

```js
import { AttendanceWatch } from 'zkteco-protocol-ts';

async function listen(endpoint, signal, store, recordGap) {
  const watch = new AttendanceWatch({ ...endpoint, layout: 'event32', signal, maxRetries: 3 });
  try {
    for await (const update of watch) {
      if (update.type === 'gap') await recordGap(update);
      if (update.type === 'attendance') await store(update.event);
    }
  } finally {
    await watch.close();
  }
}
```

| Update | Meaning |
| --- | --- |
| `connected` | One-based `attempt` completed registration on a fresh socket |
| `attendance` | `event` has the same sensitive fields as a single subscription. Duplicates are preserved |
| `gap` | Delivery may be incomplete. Includes `attempt`, `code` and `retryInMs`. Initial connection failures also count |

All stream options apply. `maxRetries` defaults to 3 and accepts integers from 0 to 100 for the lifetime of the iterator. After a gap, the next pull waits `initialDelayMs` (default 250), doubling on successive retries up to `maxDelayMs` (default 5000). Both are whole milliseconds from 1 to 60000 and the initial value cannot exceed the maximum. No retry happens until the consumer pulls again. Only `network`, `timeout`, `disconnected` and `truncated` schedule a retry. A final gap has `retryInMs: null`. The following pull rejects with its session code. Other failures reject directly. Treat terminal errors as possible gaps too.

Only one pull can wait at a time. Use `close()` or break out of the loop to stop. Clean shutdown attempts unregistration and EXIT on an established connection. Aborting the signal interrupts setup, backoff or listening with `cancelled`. A quiet connection has no heartbeat or idle timeout. Set a signal deadline to bound the whole operation. Only `connected` and `gap` are safe for diagnostics. Never log the full update stream, credentials or raw errors. Reconcile missed or repeated events with independently verified history in your application.

## Handle failures

| Error | Meaning |
| --- | --- |
| `TypeError` or `RangeError` | Unsupported argument or option |
| `InvalidDeviceTimeError` | Inspect `fields` for impossible calendar or clock fields and years outside 2000–2099 |
| `RecordFormatError` | Invalid layout, row count, length or text encoding |
| `SessionError` | Inspect `code` and optional numeric `responseCode` |

| Session codes | Interpretation |
| --- | --- |
| `writes-disabled` | The requested write lacks its own explicit opt-in |
| `busy`, `closed`, `cancelled` | Overlap, terminal close or caller cancellation |
| `network`, `timeout`, `disconnected`, `truncated` | Network failure, budget expiry, EOF or incomplete frame at EOF |
| `auth-required`, `auth-rejected` | Unanswered challenge or rejected authorization. Check the configured key and peer compatibility before retrying |
| `device-rejected`, `unexpected-code` | Command refusal or unexpected reply |
| `bad-magic`, `bad-length`, `bad-checksum`, `bad-time-length`, `bad-ack-length` | Invalid envelope, packet or response data |
| `bad-transfer`, `dataset-too-large` | Unsupported transfer sequence or excessive announced size |
| `overflow`, `backpressure`, `unexpected-event` | Queue full, ACK write congestion or invalid stream traffic |

## Use the pure core

Import from `zkteco-protocol-ts/core`. Inputs are Uint8Array views, including Node Buffers.

| Export | Contract |
| --- | --- |
| `readDeviceTimeValue(bytes)`, `decodeDeviceTime(bytes)` | Read four little-endian bytes as a number or unpack calendar slots. Raw decoding preserves February 30 |
| `checksum16(bytes)` | One's complement over little-endian words. Zero the checksum field yourself for a manual comparison |
| `encodePacket(packet, profile?)`, `decodePacket(bytes, profile?)` | Packet fields are `code`, `sessionId`, `replyId` and `data`. Decoding yields `valid` or `invalid`. Correlate IDs separately |
| `encodeTcpFrame(bytes, profile?)`, `readTcpFrame(bytes, profile?)` | Wrap an inner packet or read one envelope. On `incomplete` retain the prefix. On `complete` advance by `consumed`. Stop on `invalid` |
| `decodeUsers(bytes, layout)`, `decodeAttendance(bytes, layout)` | Expect the full length-prefixed dataset. Users expose copied `nameBytes`. Attendance includes raw calendar fields |
| `replaceUserName72(row, nameBytes)` | Copy an unprefixed 72-byte row, clear offsets 11–34 and insert 1–24 nonzero bytes. The input and result can contain credentials. The caller handles encoding and identity checks |
| `encodeUser72({ uid, userId, nameBytes })` | One unprefixed 72-byte ordinary row with zeroed credentials. Same ID limits as creation. Supply 1–24 nonzero name bytes. Text encoding belongs to the caller |
| `decodeAttendanceEvent(bytes, layout)` | Expect the payload of one event, without packet headers or a length prefix |
| `decodeDeviceCapacity(bytes)` | Decode an 80- or 92-byte capacity payload, excluding packet headers |

The default `control` profile allows 4 data bytes, `event` allows 52, `info` allows 1,024 and `bulk` allows 65,472. Add eight bytes for the inner header and another eight for the TCP envelope. Use matching profiles for both layers.
