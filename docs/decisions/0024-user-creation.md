# 0024 | Create one ordinary user with explicit consent and readback

Accepted for offline experiments, 2026-12-24. See [E033](../EVIDENCE.md#e033--ordinary-user-creation--2026-12-24).

Command 8 can replace an existing record. Our public read model deliberately omits credential and privilege fields. Serializing that model over an existing record could erase data. Keep creation separate from any future update, deletion or enrollment operation. Leave creation off by default.

[0025](0025-user-rename.md) strengthens verification of existing users and extends the review block to both write operations.

## Decision

Require exclusive control of a disposable test peer throughout the operation. Require an explicit internal UID, external decimal ID and 72-byte layout. Allocating the next UID from a count fails with gaps. Deriving it from the external ID loses information. Use the narrow field widths shared by the compared implementations and refuse truncation. Preserve leading zeros on the wire and treat numeric aliases as collisions.

Read capacity and the complete directory first. Refuse ambiguous identities and insufficient space. Send a single plain row with empty credentials and role zero. Use the pyzk order of write then refresh. The F19 notes also disable and enable the device. We omit those operations because losing a connection could leave input disabled and the tested peer accepts writes without them. Never assume another firmware accepts this sequence.

Confirm the exact new row and previous UID to ID mappings in a fresh directory read. This costs two directory transfers. It avoids reporting success on a bare acknowledgement and limits exposure of credential fields. It cannot prove durability, preservation of every other field or exclusive access. Another writer can race between the check and command 8. The SDK's single-operation rule protects only one client instance.

## Failure and review

Mark dispatch immediately before handing bytes to TCP. Once dispatched, an explicit empty refusal of command 8 is distinct from silence or a failed refresh. Treat ambiguous outcomes as unknown. Retire that session and block creation on the same client. Allow reads for reconciliation. Never retry automatically or compensate with deletion. A new process or instance has no memory of this block. Applications must retain unresolved outcomes across restarts.

[E051](../EVIDENCE.md#e051--concurrent-user-changes--2026-12-30) demonstrates lost updates with two writers. [E052](../EVIDENCE.md#e052--delayed-user-writes-after-interruption--2026-12-30) shows why even a single writer must preserve the review block after an unchanged read.

Revisit with evidence of a conditional create command, independent encoding or layout examples, or a separately approved disposable-device test. Before introducing updates, demonstrate that changing only a name preserves every other byte, including opaque fields. A general-purpose upsert is out of scope.
