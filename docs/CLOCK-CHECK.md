# First clock check on designated test hardware

Status is pending. This procedure grants no permission to contact a device. All default checks remain on loopback.

## What this can establish

The question is whether one TCP clock read agrees with the local calendar fields shown on a specified terminal and firmware. A terminal set ten minutes ahead of its operator's laptop can pass this check. Accuracy against an external clock, UTC offset, other operations and compatibility across firmware are separate questions.

## Before a run

1. Obtain the maintainer's designation of an isolated test device and approval of one clock session, including CONNECT, GET_TIME and EXIT. Confirm the owner permits a new connection during the test window. Stop if it might displace a running integration.
2. Record the model and firmware from the test setup. Use the supplied TCP endpoint privately. Do not discover endpoints, guess credentials, read device data to identify the terminal or change its settings.
3. Record the source revision, Node version, timeout and display precision. Run `npm run verify` and `npm run demo` locally first. Configure the approved test with `retryOnTimeout: false`. One read should produce at most one GET_TIME request.
4. Choose the comparison rule in advance. Use the inclusive interval between two display readings at the precision actually shown. If the screen hides seconds, compare only through the minute and leave second accuracy unverified. If the date is hidden, record the date comparison as unavailable.

## Observe once

Read the display just before starting the call and just after it settles. Measure call duration with a monotonic clock. Preserve the returned fields as supplied without converting to a JavaScript Date. Attempt close even on failure. Record the read outcome and any close error separately.

For example, the display might change from 23:59:59 on February 29, 2024 to 00:00:01 on March 1. A response of March 1 at 00:00:00 is inside that interval. Compare full displayed tuples in year-to-second order. Subtracting the packed values gives a misleading duration because the codec reserves 31 slots for every month.

| Observation | Record |
| --- | --- |
| Valid fields fall inside the display interval | Agreement at the observed precision for this run |
| Valid fields fall outside the interval | Disagreement. Check display lag, field order and date interpretation before drawing a conclusion |
| Clock moves backwards, resets or crosses a hidden date boundary | Inconclusive display comparison |
| Impossible date or unsupported century | Preserve the error type and synthetic reproduction. Keep the raw calendar policy unchanged |
| Authentication challenge, timeout, malformed reply or disconnection | Stop the run. Record the failing phase if known. No fallback or automatic second attempt |
| Read succeeds and EXIT fails | Record both. Session cleanup remains unverified |

## Record the result

Add a dated entry in the [evidence log](EVIDENCE.md) with the revision, model, firmware, transport, operation, elapsed time, stated precision, comparison outcome, cleanup outcome and remaining uncertainty. Update only the corresponding matrix row. The public entry needs no host address, serial number, credentials, capture, screen image or operational timestamps. If a mismatch warrants a regression test, reproduce it with independently constructed synthetic values.
