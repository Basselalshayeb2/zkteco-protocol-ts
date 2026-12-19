# 0003 | Session owns request lifetime

Accepted for the first read, 2026-12-18.

The session enforces deadlines, ends pending requests and decides when to close the connection. The transport performs socket cleanup. The core can report missing bytes without waiting for them.

Putting timers in the core would couple decoding to a clock. Leaving request deadlines to the transport would require it to understand which request an incoming message completes. The session already tracks that relationship.

Test that a partial reply followed by silence expires once and that a late reply cannot complete an expired request. Revisit ownership if multiple sessions ever share one connection.
