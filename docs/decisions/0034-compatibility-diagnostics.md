# 0034 | Inspect record widths without selecting a decoder

Accepted for offline use, 2027-01-01. Extends [0012](0012-records-and-transfers.md) and [0018](0018-device-info.md).

A transfer of 80 data bytes is consistent with two, five or ten attendance records. Successful parsing of one interpretation cannot eliminate the others. A wrong numeric ID may still look plausible.

## Decision

The pure [width check](../../src/protocol/records.ts) validates the four-byte byte-count prefix and compares the remaining length with an independent record count. Check exact products for the selected dataset only. Do not decode rows, inspect names or dates, or allocate from a reported count.

The [TCP client](../../src/sdk/tcp-device.ts) reads the selected capacity counters before and after a single dataset transfer. Each report must agree internally and the count must stay unchanged. Skip the transfer for an empty dataset, an inconsistent initial report or a count beyond the row limit. Release a buffered transfer before checking again. Share one deadline, cancellation signal and session across the operation. Explicit reads and writes never consume a saved layout.

## Alternatives and limits

Automatically choosing the widest divisor can merge rows. Trying each decoder increases data exposure and can misinterpret valid-looking fields. Asking for an independent count adds two lightweight reads but cannot detect a same-count replacement or consistently stale counters. A candidate establishes only a width hypothesis. An unsupported capacity command prevents this diagnostic even if an explicit layout would work.

The [report tool](../COMPATIBILITY.md) runs only the operation chosen by the operator. Matching a model name to a preset would need firmware-specific evidence. Revisit when a designated device supplies an authoritative layout indicator, or when independent evidence rules out the capacity interpretation.
