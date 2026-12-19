# 0013 | One bounded attendance subscription per dedicated connection

Accepted for the loopback peer, 2026-12-19. See [E013](../EVIDENCE.md#e013--live-attendance--2026-12-19).

Use an explicit 12-, 32-, 36- or 52-byte attendance layout and exactly one event per frame. A live time uses six fields. Preserve external IDs as supplied and leave the internal UID absent. Register only for attendance, with a mask of 1, and unregister with zero on normal close. Do not toggle terminal input.

The client uses a dedicated connection. This costs a second socket if history and events are requested together. It separates live acknowledgements from normal command numbering. Some firmware may permit only one connection. Revisit before concurrent hardware use. Accept code 500 with event type 1 and reply number zero. Acknowledge using the assigned session ID and reply zero. A transport ACK does not prove that the consumer stored the event.

Bound the queue to 64 by default and permit one waiting iterator call. Preserve order and duplicates. Fail on overflow or ACK backpressure rather than accumulating data or discarding events silently. A terminal failure discards any queued events and rejects iteration. Clean shutdown discards pending events. An interruption can lose scans before, during and after disconnection. To reconnect, explicitly open a fresh subscription, flag a gap and reconcile with stored history where available. Overlap can duplicate scans. Automatic replay and application deduplication are outside this contract.

The SDK has no heartbeat or automatic recovery. Idle silence can mean either a quiet device or an undetected broken link. Callers may supply an AbortSignal. Revisit after evidence about heartbeat support, event batching and reconnect behavior.
