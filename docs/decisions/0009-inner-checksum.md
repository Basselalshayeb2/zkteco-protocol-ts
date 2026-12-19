# 0009 | Checksum the final inner packet

Accepted for the offline time read, 2026-12-19.

The caller supplies the ReplyID to transmit. The packet encoder writes that ID, the other header fields and data with a zero checksum word. It then inserts the little-endian one's complement checksum. The TCP envelope is added separately. The checksum function has no knowledge of the counter or the header.

Reproducing pyzk's previous-counter adjustment would couple the calculation to the caller's numbering scheme. [E008](../EVIDENCE.md#e008--checksum-and-replyid-order--2026-12-19) supports direct calculation for the time request. Fold carries back into the low word. Treat a final odd byte as the low half of a zero-padded word.

On receipt, recompute on a bounded copy with the checksum word cleared and compare the exact value. Checking only the folded sum can accept both 0x0000 and 0xFFFF when the other words sum to 0xFFFF. We require 0x0000 in that case, matching the encoder. Revisit this rule and the odd-byte convention if actual firmware supplies counterexamples.

A matching checksum cannot establish payload length, request identity or command success. Keep those checks separate. Counter selection and wrap policy remain session decisions.
