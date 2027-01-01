# ZKTeco TypeScript SDK for Node.js

[![npm alpha version](https://img.shields.io/npm/v/zkteco-protocol-ts/alpha?label=npm)](https://www.npmjs.com/package/zkteco-protocol-ts)
[![MIT license](https://img.shields.io/npm/l/zkteco-protocol-ts)](LICENSE)
[![Verify SDK](https://github.com/Basselalshayeb2/zkteco-protocol-ts/actions/workflows/verify.yml/badge.svg?branch=main)](https://github.com/Basselalshayeb2/zkteco-protocol-ts/actions/workflows/verify.yml)

`zkteco-protocol-ts` is an independent SDK for the ZKTeco standalone TCP protocol. Read attendance logs, listen for live attendance events, list users and check the device clock. Use `zkteco-protocol-ts/core` to decode packets without opening a socket.

**Alpha preview · Node.js 22+ · ESM · Zero runtime dependencies**

Tested with local peers and an independent simulator. Physical terminal compatibility is unverified, including the F18. Biometric enrollment remains outside the SDK.

**New in `0.2.0-alpha.2`** — [Inspect record widths](docs/API.md#inspect-a-record-layout) before choosing a user or attendance layout. [Indexed voice playback](docs/API.md#request-an-indexed-prompt) requires a separate opt-in. A command acknowledgement leaves audible playback unverified.

**Live attendance since `0.2.0-alpha.1`** validates events while a subscription is closing. Await `close()` and handle `unexpected-event` if a malformed event arrives before the unregistration or EXIT reply. [See the shutdown behavior](docs/API.md#listen-for-events).

**User management since `0.2.0-alpha.0`** includes [read-only previews](docs/API.md#preview-a-user-change) and experimental [creation](docs/API.md#create-an-ordinary-user) and [rename](docs/API.md#rename-an-existing-user). Each write requires a separate opt-in. Use only a disposable test peer with a single writer. A rename retransmits the full user record, including credential fields, over unencrypted TCP. The [pinned simulator](docs/SIMULATORS.md#separate-user-rename-checks) can clear unrelated roles on refresh. Run `npm run demo:preview-users` from source to check a synthetic change without enabling writes.

## Install the alpha

Install the [npm alpha](https://www.npmjs.com/package/zkteco-protocol-ts/v/0.2.0-alpha.2) in a Node.js project and run its bundled example without hardware.

```sh
npm install zkteco-protocol-ts@alpha
node node_modules/zkteco-protocol-ts/examples/loopback.mjs
```

The example starts a temporary local peer and reads March 1, 2000 at 01:02:03. To stay on the earlier read-only release with live recovery, use `npm install zkteco-protocol-ts@0.1.0-alpha.3`. See the [release notes](docs/RELEASE.md) for verified versions and package checks.

## Compatibility reports

The [source diagnostics](docs/COMPATIBILITY.md) check a single authorized operation and omit device addresses and record contents from the report. Record-width candidates require independent confirmation. The [clock procedure](docs/CLOCK-CHECK.md) is the first hardware check.

## Run from source

From a source checkout, run these commands with npm.

```sh
npm ci
npm run demo
npm run demo:attendance
npm run demo:info
npm run demo:recovery
```

The second example matches an attendance record to a user while preserving both the internal UID `4660` and the external ID `"000007"`. The third demonstrates the `0.1.0-alpha.2` device information reads and keeps the serial number out of the output. The fourth demonstrates [opt-in recovery](docs/API.md#recover-live-attendance) with `AttendanceWatch`. Each example starts and closes its own loopback peer. To create a local tarball, run `npm run verify` followed by `npm pack --ignore-scripts`.

## Read from a local test peer

```js
import { TcpDevice } from 'zkteco-protocol-ts';

export async function readHistory(port, signal) {
  const device = new TcpDevice({ host: '127.0.0.1', port });
  try {
    return await device.getAttendance({ layout: 'attendance40', signal });
  } finally {
    await device.close();
  }
}
```

The caller supplies the peer's port. Select the layout from evidence about the device. A byte count alone cannot identify a record format. See the [API reference](docs/API.md) for all layouts, failure codes, retry limits and live stream cleanup.

## Decode bytes without opening a socket

```js
import { decodeDeviceTime } from 'zkteco-protocol-ts/core';

const fields = decodeDeviceTime(Uint8Array.of(0x8b, 0xcb, 0x51, 0x00));
// { year: 2000, month: 3, day: 1, hour: 1, minute: 2, second: 3 }
```

The protocol reserves 31 slots for every month. The core preserves even February 30 so developers can inspect the wire value. The SDK rejects impossible dates and exposes the original fields through `InvalidDeviceTimeError`.

## Compatibility

| Operation | Local scripted peers | Independent TCP simulator |
| --- | --- | --- |
| Connect, read clock and exit | Passed | Passed |
| Device information (alpha.2) | Keyed and bare values, 80- and 92-byte capacity | Bare values and 80-byte capacity passed |
| Communication key (alpha.2) | Scripted reads and live setup matched the pyzk-style handshake | Rejected both pyzk and the SDK with the same configured test key |
| Direct user and attendance reads | Passed | Passed for 72-byte users and 40-byte attendance |
| Buffered transfers | Passed for the supported format | Different chunk format rejected |
| User previews, creation and rename (0.2.0-alpha.0) | Synthetic checks passed, including full-row verification | Previews preserved flags. Writes detected unexpected role changes on refresh |
| Live attendance | Passed including interruption and recovery | Default ACK interrupts the stream after one event. With `eventAck: 'omit'`, the stream delivered 100 events. Live packets omit punch state |

Do not treat transport acknowledgements as proof of durable event storage. A disconnected listener can miss events. A fresh subscription may receive duplicates. Since `0.1.0-alpha.3`, `AttendanceWatch` can reconnect and report gaps. `AttendanceStream` still uses a single connection. Reconciliation remains the caller's responsibility. Read [security guidance](SECURITY.md) before considering device access.

## Help test the preview

Run `npm run verify` in the source checkout. It checks types, tests, package contents, consumer imports and the installed demo. The optional external simulator is separate from the default tests.

The most useful feedback is a reproducible difference for one operation. Report the model and firmware or simulator revision, layout, expected outcome and SDK error code. Use synthetic values and omit captures, credentials and personal information.

### In the source repository

- [Examples and stress checks](docs/EXAMPLES.md) · [Simulator instructions](docs/SIMULATORS.md)
- [Contributing](CONTRIBUTING.md) · [Protocol evidence](docs/EVIDENCE.md) · [Sources](docs/REFERENCES.md)
- [Architecture](docs/ARCHITECTURE.md) · [Roadmap](docs/PLAN.md#public-sdk-roadmap) · [Changelog](CHANGELOG.md) · [Release status](docs/RELEASE.md)

## License

[MIT](LICENSE) © 2026 zkteco-protocol-ts contributors.
