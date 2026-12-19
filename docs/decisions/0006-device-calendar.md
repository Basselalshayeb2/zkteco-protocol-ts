# 0006 | Interpret device time as local calendar fields

Accepted for the first time read, 2026-12-19.

The core adds 2000 to the year count and preserves the decoded fields. The SDK accepts only valid dates in 2000–2099 and otherwise raises the [calendar error](0002-device-time-fields.md) with the original fields.

The SDK returns device-local fields without a UTC offset. Using the host clock to pick a century or its time zone to construct a Date would make results depend on the caller's environment.

[E004](../EVIDENCE.md#e004--century-and-time-zone--2026-12-19) shows the limit. When a device encodes 2100 as 00, the reader cannot distinguish it from 2000. SDK range validation only catches years that actually decode outside the supported range. Revisit if firmware supplies century or time zone information.
