# 0018 | Read device information one field at a time

Accepted for offline peers, 2026-12-23. See [E024](../EVIDENCE.md#e024--device-information--2026-12-23).

Use explicit methods for firmware, device name, platform, serial number and capacity. Each issues one command on an established session. A combined identity request could collect a sensitive serial number unnecessarily and obscure which command failed. A generic configuration API would expand the set of fields the SDK can request without evidence about their formats.

Use a separate `info` packet limit of 1,024 data bytes, informed by the compared client's receive budget. The limit is a local policy. Increasing the control limit would change unrelated transactions. Reusing the bulk profile would permit a much larger allocation for a tiny value. Keep the existing session deadline, correlation and cancellation behavior. Use one attempt, including setup, and stop on authentication challenges.

For text, require valid UTF-8, a nonblank value and a NUL terminator with zero padding only. Support both observed option reply shapes. Reject a mismatched key even if its value is otherwise valid. Preserve leading zeros and embedded spaces. The strict policy may reject firmware that omits terminators, uses a legacy encoding or sends a bare value containing an equals sign. Never echo device text in format errors.

For capacity, accept only complete 80- and 92-byte layouts. Report unsigned 32-bit counters independently, including remaining counts. An omitted face extension stays absent. No inference about enrollment support or free space follows from these numbers. The client never disables input to request counters. A terminal requiring that step remains unsupported.

Revisit after a designated device demonstrates a new layout, signed sentinel, encoding or operational prerequisite. Validate each field against controlled observations before expanding the contract.
