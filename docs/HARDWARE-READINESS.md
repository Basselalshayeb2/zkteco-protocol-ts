# From offline checks to a device trial

**First trial** — One approved TCP clock read on an isolated test terminal. No model or firmware is verified yet. Keep the existing integration running independently. A passing clock test establishes only one operation on that specific setup.

## Rehearse without a terminal

From a clean source checkout on Node 22 or 24, install with `npm ci --ignore-scripts --no-audit --no-fund`. Record the Git revision and runtime. Unreleased code may share the previous package version.

| Local command | What it exercises |
| --- | --- |
| `npm run verify` | Types, library, diagnostic CLIs, isolated lab, synthetic event replay, package allowlist and installed consumer |
| `npm run demo`, `npm run demo:info` | Clock and device information |
| `npm run demo:attendance`, `npm run demo:recovery` | Live delivery, interruption and visible gaps |
| `npm run demo:preview-users` | A proposed directory change without a write |
| `npm run verify:users` | Separate synthetic creation, rename and interrupted-write review |
| `npm run verify:voice` | Separate indexed request and failure checks, no audio |
| `npm run demo:enrollment` | Simulated confirmation and blocked retry after uncertainty |
| `npm run test:udp` | Datagram clock experiment on loopback only |

Run the [independent comparisons](SIMULATORS.md) with the pinned checkout separately. They accept a checkout path. Never substitute an IP address. For the optional Python comparisons see [enrollment](EXAMPLES.md#offline-enrollment-lab) and [voice](EXAMPLES.md#indexed-voice-without-hardware).

## Collect evidence one operation at a time

Use disposable data, exclusive access and a private network. Obtain authorization separately for each operation. Set the expected result before connecting. Note model, firmware, transport, SDK revision, Node version, selected layout, acknowledgement policy and the last confirmed step. Never put endpoints, keys, identifiers, packet data, biometric material or real directory contents in reports.

| Trial | Independent check | Stop condition |
| --- | --- | --- |
| [Clock](CLOCK-CHECK.md) | Compare against the terminal display interval at its actual precision | Missing date, reset, disagreement, challenge or uncertain close |
| [Information and capacity](COMPATIBILITY.md) | Compare each selected field with the terminal interface in private | Unknown response, inconsistent counts or unsupported authentication |
| [User directory and stored attendance](COMPATIBILITY.md) | Inspect counts and width first. Separately verify an explicit layout against known disposable rows. Use distinct UID and padded visible ID. Check date and raw attendance fields | Empty or changing count, unexplained field, ambiguous ID or unexpected transfer header |
| [Live attendance](COMPATIBILITY.md) | Observe one authorized event and cleanup. Separately check repeated delivery, interruption, recovery gaps and the corresponding stored record | Silence is inconclusive. Stop on lost events, unexpected acknowledgement behavior or uncertain unregistration |
| [User previews](API.md#preview-a-user-change) | Independently confirm the selected row, directory layout and absence of competing writers | Any ambiguous identity, occupied destination, unexpected role or pending review |
| [Creation](API.md#create-an-ordinary-user) or [rename](API.md#rename-an-existing-user) | Require a separate disposable target and operation approval. Compare the complete directory and independently inspect role, group and access settings | Any uncertainty or collateral change. Preserve review across restarts. Never replay a write automatically |
| [Indexed voice](API.md#request-an-indexed-prompt) | First establish support for this variant and an approved index. Record the command result and the operator's audible observation separately | Unknown format, unknown result or a different prompt. Do not try another format automatically |

Use the [redacted diagnostic procedure](COMPATIBILITY.md) only for the reads and live observation it lists. The helpers stop at a challenge. Authorized authentication requires its own separate review and test. A decoded report alone cannot verify the values on the terminal.

## Questions that gate further implementation

- **Enrollment** remains lab-only. Before designing a device adapter, establish the exact identity and non-overwrite format, event registration and result layout, safe verification-mode transitions, restoration checks, exclusive control and independent visibility of each slot and outstanding saves without exporting templates. [Coordinated trials](EVIDENCE.md#e061--coordinated-enrollment-with-a-simulator-store--2027-01-01) show why a save, an acknowledgement or a cancellation alone cannot resolve the outcome. If the device cannot expose the required observations, keep enrollment unsupported.
- **UDP** needs a demonstrated device use case and evidence for port, session and reply reuse, limits and transport-specific identifiers. The [clock experiment](EVIDENCE.md#e062--udp-cancellation-and-delayed-answers--2027-01-01) gives no basis for automatic fallback.
- **Buffered transfers** with the simulator's alternative nine-byte offer remain unsupported. Reopen the [format comparison](EVIDENCE.md#e021--buffered-downloads--2026-12-23) with a second implementation or evidence from a designated device.

After each trial record success, failure or inconclusive evidence separately in the [hardware matrix](EVIDENCE.md#hardware-matrix). Turn discrepancies into synthetic regression tests. Keep support claims specific to the tested model, firmware, transport and operation. A release still needs [package and publication review](RELEASE.md#open-decisions).
