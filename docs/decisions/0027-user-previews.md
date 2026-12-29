# 0027 | Preview a user change without write permission

Accepted for offline experiments, 2026-12-28. See [E038](../EVIDENCE.md#e038--read-only-user-previews--2026-12-28).

After [E035](../EVIDENCE.md#e035--name-only-user-updates--2026-12-28), checking only after refresh is too late to help a caller decide whether to attempt a write. A read-only operator should be able to inspect a proposed change without enabling mutation or handling a raw row.

## Decision

Use separate preview methods. A switch on a mutating call is easy to omit or misconfigure. A second implementation of conflict checks could drift away from the write path. Both operations instead share their respective preflight functions with the corresponding preview. The preview has no dispatch step. Mutations never accept a prepared plan from a caller and always repeat the checks.

Return the same refusal reasons as a write or a small summary of completed checks. Report whether any existing row has nonzero flags at offset 2. That field may include a disabled state or privileges. Avoid guessing a role or exposing which row triggered the warning. No name, card, password, raw records or access groups are returned. The warning makes a known simulator risk visible without generalizing that simulator's behavior to every device.

## Consequences

The complete directory still crosses the network. The caller must be authorized for that read. A successful preview proves neither absence of access restrictions nor safety, exclusivity, write permission or persistence. It makes no reservation. A concurrent change can occur between any two observations. A client with a pending write review refuses previews. Ordinary reads remain available.

Revisit if device evidence identifies a reliable capability for partial updates, a dedicated validation command or a reason to block specific profiles entirely.
