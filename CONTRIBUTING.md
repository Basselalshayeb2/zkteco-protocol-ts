# Contributing protocol evidence

Start with one operation and one reproducible difference. Run `npm ci`, then `npm run verify`. No physical terminal is needed. The SDK tests bind to 127.0.0.1 on ephemeral ports. The enrollment lab uses a fake peer with no network adapter.

## Describe a firmware difference

The [simulator guide](docs/SIMULATORS.md) describes a reproducible external comparison. A [compatibility report](.github/ISSUE_TEMPLATE/compatibility.md) can describe a successful operation or an incompatibility.

1. Record model family, firmware revision, transport, operation and the command sequence. Omit serial numbers, addresses and facility details.
2. Link the manual section or exact upstream revision. Distinguish what the source says, what was observed and what is inferred.
3. Reproduce the smallest difference with newly constructed bytes. Use synthetic values for all fields and recompute lengths and checksums. Do not upload captures, screenshots of records, real identifiers, names, credentials, biometric material or network logs.
4. Give expected and actual outcomes. Include a success case and a boundary or failure. A round trip through the same encoder and decoder cannot independently establish the format.
5. Add a test and an [evidence entry](docs/EVIDENCE.md). Record a [decision](docs/decisions) if the change affects the public contract, error handling or supported variants.

Keep fixed examples independent of the codec under test. Exercise fragmented and combined TCP input. For layout differences, include one case with different synthetic internal and external identifiers and one with leading zeros.

## Hardware scope

Keep default examples offline. Before hardware work, identify the designated test terminal and exact operation separately. A read approval does not authorize changing terminal state, enrollment or voice playback. Report unverified behavior openly. For sensitive reports use the [security guidance](SECURITY.md).
