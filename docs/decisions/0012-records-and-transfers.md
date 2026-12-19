# 0012 | Explicit layouts and bounded read-only transfers

Accepted for offline peers, 2026-12-19. See [E012](../EVIDENCE.md#e012--users-and-attendance--2026-12-19).

Select record widths at the call site. A total of 80 bytes can represent two 40-byte rows, five 16-byte rows or ten 8-byte rows. A length check cannot prove the selected layout is correct. Keep numeric UID and external ID separate. Preserve text IDs as printable ASCII up to the first zero byte and reject unsupported encodings. Numeric wire IDs cannot recover leading zeros. Return names as copied bytes in core and decode strictly in the SDK. No password, card, template or whole backing buffer is exposed through a user record.

The control profile keeps its four-byte data limit. Bulk exchanges opt into a 65,472-byte data limit based on pyzk's TCP chunk size. Limit assembled datasets to 4 MiB including the prefix and at most 100,000 rows. These local policies bound allocation. Reject a mismatch between announced sizes or incomplete rows. Revisit for verified larger histories or other layouts.

Request only user metadata or attendance history. The community examples disable the terminal first. The compared pyzk read methods issue the data request without that step. This implementation never disables the terminal, automatically changes transport or retries a transfer. If a reader needs disruption to work, leave it unsupported until a separate maintenance procedure is approved.

For buffered reads, require the requested byte count before accepting completion. Require an empty ACK after a prepared transfer. Release the remote transfer buffer using FREE_DATA after all ranges arrive, before decoding rows. Direct responses require no release. On protocol failure or cancellation, discard the socket. Remote buffer cleanup after an interrupted exchange cannot be guaranteed.
