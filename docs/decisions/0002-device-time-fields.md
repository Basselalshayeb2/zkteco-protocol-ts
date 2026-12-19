# 0002 | Preserve decoded device-time fields

Accepted for the first time read, 2026-12-18.

The core translates a complete time field into calendar components. It preserves February 30 in [E001](../EVIDENCE.md#e001--device-time-payload--2026-12-18) without normalizing it. The SDK owns calendar validation.

Rejecting impossible dates during decoding would hide useful evidence from core consumers. Returning a validity flag would require the decoder to choose calendar rules. Keeping validation separate lets callers inspect the encoded values, but core consumers must validate them before treating them as real dates.

This decision covers calendar validity only. The decoder still needs enough bytes to identify the value. Revisit if firmware evidence assigns special meanings to unused day slots or multiple consumers need a shared validator.

## SDK decision | 2026-12-19

The SDK rejects an impossible date with an `InvalidDeviceTimeError` carrying the original decoded fields. A successful read therefore always provides usable calendar fields. A result union would make the failure visible in the return type, but every caller would need to branch on validity. With a typed error, callers who need diagnostics must catch it. Revisit if invalid dates become routine on supported devices.
