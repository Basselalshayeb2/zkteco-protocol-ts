# 0017 | Select live attendance acknowledgements per subscription

Accepted for offline peers, 2026-12-23. Extends [0013](0013-live-attendance.md). See [E020](../EVIDENCE.md#e020--live-event-acknowledgements--2026-12-23).

The manual calls for a success reply. Community notes and pyzk support using the assigned session ID and reply zero. The independent simulator treats that reply as an unknown command. Its behavior makes it impossible to sustain a stream with the original policy.

Keep `eventAck: 'send'` as the default. A caller with independent evidence that a peer rejects live ACKs can select `'omit'` when opening that stream. The SDK validates the option before connecting. The session skips only the outgoing per-event write. Registration, packet validation, bounded delivery, unexpected reply errors, unregistration and EXIT keep their existing rules. The pure codec has no peer policy.

## Alternatives and consequences

- Disabling ACKs globally risks a stalled stream or repeated deliveries on a peer expecting acknowledgement.
- Ignoring unknown replies could conceal a protocol error. Retrying automatically in another mode could lose or duplicate scans. A quiet connection cannot establish which behavior a peer requires.
- Patching only the simulator would prevent testing the upstream behavior. An explicit option keeps that comparison reproducible at the cost of one additional SDK setting.

Only the pinned simulator has demonstrated the need for omission here. Never infer an enrollment acknowledgement policy from an attendance test. Revisit the option when the peer changes or a designated terminal provides evidence about ACK timing, repetition and session identifiers.
