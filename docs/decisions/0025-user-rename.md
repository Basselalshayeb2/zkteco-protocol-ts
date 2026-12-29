# 0025 | Rename an existing user and verify the entire directory

Accepted for offline experiments, 2026-12-28. See [E035](../EVIDENCE.md#e035--name-only-user-updates--2026-12-28). This extends [0024](0024-user-creation.md) and replaces its identity-only check of existing users after creation.

## Why preserve the row

The public user model intentionally omits sensitive fields. Encoding that model as a new ordinary user would zero credentials, role and unknown bytes. The vendor interface in [E034](../EVIDENCE.md#e034--vendor-sdk-interface--2026-12-24) establishes no conditional name-only command. We have evidence for a full row write and no evidence that a partial update is safe.

## Decision

Require independent rename permission, an isolated single-writer peer, a 72-byte layout, exact UID and external ID, and the expected current name. Only accept printable ASCII while device encodings remain unverified. Require canonical zero padding in the old name so hidden suffixes cannot be silently erased. A full directory still has room for an in-place replacement.

Compare two full snapshots by UID before sending. Allow reordered rows. Stop on any byte difference. Copy the original row, clear bytes 11 through 34 and place the new name there. Send once and refresh. Reuse the creation deadline, refusal handling and uncertainty policy. Any unknown outcome blocks both operations on that client.

Compare every row in the final directory with the expected bytes after either operation. The pinned simulator changed a different user's role on refresh while preserving both identifiers. Checking only IDs would report a false success. Keep the refresh sequence from 0024 until there is independent evidence for changing it. The simulator alone cannot establish what firmware needs.

[E036](../EVIDENCE.md#e036--group-byte-and-refresh--2026-12-28) compares the group defaults. A pyzk round trip can miss changes at offset 39. Preserve that byte and the eight following bytes without translating them. Keep creation limited to the tested zero-initialized vector. Neither zero nor the vendor SDK default establishes an access policy.

## Consequences

Rename requires three complete directory reads. Creation still needs two. Each transfer has a 4 MiB limit. Multiple snapshots and indexes can coexist in memory. Treat every row as sensitive. The full row travels over unencrypted TCP. The SDK exposes only the identity and name in a successful result.

Command 8 can still race another writer, including a deletion after the last check. Verification can detect visible side effects after the fact. It cannot undo them, detect changes hidden from reads or establish durability. Even an exact readback gives no assurance about access permissions or enrolled templates outside the row. Keep these operations disabled by default.

Revisit with evidence for a conditional update, a documented partial write, other encodings or separately authorized hardware observations of refresh and readback.
