# 0008 | Parse one bounded TCP envelope at a time

Accepted for the offline time-read example, 2026-12-19.

The [E002 examples](../EVIDENCE.md#e002--read-time-in-an-established-session--2026-12-18) have an eight-byte envelope. Its unsigned little-endian length counts the inner packet, including the eight-byte command header. For this first read, accept inner lengths from 8 through 12 bytes. The upper bound is a local policy derived from the four-byte time field. A larger reply or unsolicited event could exceed it. Revisit before handling other messages or connecting to hardware.

The pure reader inspects offset zero. An incomplete result tells the caller how many bytes remain to finish the header or the declared packet. The caller owns buffering and decides when silence or end-of-stream means failure. A complete result gives the total byte count consumed. Copying at most 12 bytes lets the caller reuse its input buffer immediately.

Reject a mismatched prefix or unsupported length. Scanning for the next magic sequence could mistake payload bytes for a boundary. A complete envelope says nothing about checksum, command, correlation or calendar validity. Requiring exactly 12 bytes here would also reject the request and conflate a short payload with a framing failure.
