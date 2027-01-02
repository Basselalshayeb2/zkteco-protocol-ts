# Protocol evidence and compatibility

## E001 | Device time payload | 2026-12-18

**Documented** — The [community terminal notes](https://github.com/adrobinoga/zk-protocol/blob/abe68e85f3a0acfc53d27720af29edf79102e6e8/sections/terminal.md#get-time) describe CMD_GET_TIME, a CMD_ACK_OK response and a little-endian four-byte integer. The calendar uses twelve months with 31 slots per month. E002 compares the manual and implementations.

**Implementation observed** — Installed pyzk 0.9 under Python 3.10 sends an empty command payload in get_time and passes the first four response data bytes to __decode_time on success. Its decoder uses year 2000 as a base. The following synthetic values were checked offline against that decoder.

| Bytes in wire order, hex | Day slots since base | Python result at midnight |
| --- | ---: | --- |
| 00 00 00 00 | 0 | 2000-01-01 |
| 80 DE 28 00 | 31 | 2000-02-01 |
| 00 1A 4F 00 | 60 | ValueError, February 30 |
| 00 BD 51 00 | 62 | 2000-03-01 |

**Independent derivation** — March 1 starts at slot 2 × 31. Multiply 62 by 86,400 to obtain 5,356,800, or 0x0051BD00. Reverse byte order for the payload above. In leap year 2000, only 60 real days separate January 1 from March 1. Treating the integer as ordinary elapsed seconds therefore produces the wrong answer.

**Reproduce** — With pyzk 0.9 installed, run this Python snippet once per row. It invokes a private method for offline comparison only.

```python
from zk import ZK
payload = bytes.fromhex("00 BD 51 00")
print(ZK._ZK__decode_time(None, payload))
```

**Additional offline checks** — Rechecked all four rows. For March 1 at 01:02:03 add 3,723 seconds to 5,356,800. The result is 0x0051CB8B, sent as `8B CB 51 00`. The same decoder returned 2000-03-01 01:02:03. Removing the last byte yielded struct.error. A missing high byte cannot safely be assumed zero.

**Project decision** — [Decision 0002](decisions/0002-device-time-fields.md) preserves February 30 in the core. The Python exception above is a comparison result.

**Open questions** — E004 checks pyzk's century assumption. How does target firmware handle the boundary? The encoding discards the century and supplies no UTC offset.

## E002 | Read time in an established session | 2026-12-18

Sources are the [2006-12-01 manual](https://www.scribd.com/document/54798939/Communication-Protocol-Manual-CMD) (indexed transcription, page references from contents), [F19 packet notes](https://github.com/adrobinoga/zk-protocol/blob/abe68e85f3a0acfc53d27720af29edf79102e6e8/protocol.md#regular-packet-payload) and E001's Get Time section at the same revision. Installed pyzk 0.9 on Python 3.10 has SHA-256 hashes `5147ae5de5b6b1366a39057aceecba35a04cafce92d61faef954ff36822de656` (base.py) and `86b00976d95f91286e9d69c42c5aa4013b367d7302320403e6ea32d11885c3ee` (const.py).

| Question | Manual | F19 notes | Installed pyzk |
| --- | --- | --- | --- |
| What travels each way? | §1 command list, §2 GET_TIME p.14. Read 201, four bytes with E001 formula. 2000 means success. | Get Time shows empty request and ACK_OK with four little-endian bytes. | const.py 49,74 and base.py 262–269,309–336,727–737. Generic success also accepts PREPARE_DATA and DATA. Reads only first four bytes as unsigned little-endian. |
| What surrounds the data? | §1 p.3 gives four two-byte fields. Communication methods describe UDP. | Regular packet fields are little-endian inside an eight-byte wrapper. | base.py 178–198,244–264. TCP adds magic and little-endian inner length. UDP sends inner bytes alone. |
| What is checked? | §1 covers header and data. §2 describes word accumulation and complement. | Regular packet table locates checksum at inner offset 2. | base.py 186–224 calculates before wrapping and incrementing reply number. Receive path 244–269 stores reply number without validating checksum or matching IDs. |

**Synthetic TCP example** — Assume session 0x1234 and reply number 5 echoed for this exchange. Neither transport nor echo behavior is confirmed for F18.

    magic       inner bytes  code   check  session reply  time
    50 50 82 7D 08 00 00 00  C9 00  FD EC  34 12   05 00
    50 50 82 7D 0C 00 00 00  D0 07  1A 1A  34 12   05 00  8B CB 51 00

**Independent check** — With the checksum zeroed, the request words sum to 0x00C9 + 0x1234 + 5 = 0x1302. The response gives 0x07D0 + 0x1234 + 5 + 0xCB8B + 0x0051 = 0xE5E5. Subtract each from 0xFFFF. Both complete inner sums were checked offline against 0xFFFF. Calling pyzk's private header and TCP builders with prior counter 4 produced both rows, using the outbound builder to simulate the reply. Its complement adjustment compensates for incrementing the counter here. These examples cannot settle carry folding, odd lengths, wraparound or actual device replies.

## E003 | Time payload length | 2026-12-19

[Decision 0005](decisions/0005-device-time-length.md) requires exactly four data bytes. This is a project rule. F18 behavior remains unverified.

**Planned core tests** — Use E001's five four-byte examples, including raw February 30 fields. Also test every prefix of `8B CB 51 00 FF AA` from zero to six bytes. Only the four-byte prefix should decode, yielding the E001 non-midnight fields. Short inputs lack required bytes. Longer inputs contain unexplained data.

**Offline comparison** — Recomputed all five E001 integers from their day slots and seconds. Used Python 3.10 with `struct.unpack("<I", payload)` to check width and the E002 pyzk build (base.py 727–737) with a stubbed successful send and synthetic response data. Both rejected lengths 0–3. The unpack operation rejected lengths 5 and 6. pyzk returned the same time for lengths 4, 5 and 6. It rejected February 30 when constructing a calendar date. No project codec has run yet.

**SDK comparison** — With the same stub, calling pyzk's public `get_time()` on `00 BD 51 00` returned midnight on March 1, 2000. For `00 1A 4F 00`, the datetime constructor (base.py 334) raised a built-in `ValueError` that reached the caller unchanged. Its only argument was the message and it exposed no decoded fields. [Decision 0002](decisions/0002-device-time-fields.md) specifies a dedicated SDK error with those fields.

## E004 | Century and time zone | 2026-12-19

**Offline observation** — Used the installed pyzk 0.9 build identified in E002. Called the private encoder (base.py 347–357) on synthetic dates, converted each integer to four little-endian bytes and called the decoder (309–336). The encoder uses year modulo 100. The decoder adds 2000 to the year count.

| Encoder input | Wire bytes | Decoder result |
| --- | --- | --- |
| 1999-01-01 | 00 8A A8 BD | 2099-01-01 |
| 2000-01-01 | 00 00 00 00 | 2000-01-01 |
| 2099-12-31 23:59:59 | FF F7 92 BF | 2099-12-31 23:59:59 |
| 2100-01-01 | 00 00 00 00 | 2000-01-01 |

**Boundary check** — The documented formula spans 100 × 12 × 31 × 86,400 values. Feeding the first value outside that range (3,214,080,000 or `00 F8 92 BF`) directly to the decoder returned 2100-01-01. The encoder cannot produce this value. This synthetic input shows why assuming a base year and enforcing a range are separate decisions.

**Time zone check** — Noon on 2026-01-01 at UTC and at UTC+03:00 encoded identically. Decoded values had no time zone. These checks establish library behavior only. No device clock was read or changed.

## E005 | Offline unsigned payload reader | 2026-12-19

The [reader](../src/protocol/device-time.ts) and [tests](../test/device-time.test.js) cover the integer step of E001, E003 and E004. A clean install and `npm run check` passed on Node 22.23.4 with npm 10.9.9 and TypeScript 7.1.2. All 14 tests passed in UTC and America/Los_Angeles, including a view starting one byte into a larger buffer.

In separate runs on a temporary build, switching the read to signed broke both century boundary tests. Switching to big-endian broke seven tests. These checks cover byte interpretation only. Calendar conversion and actual F18 replies remain untested.

## E006 | Device-time fields | 2026-12-19

The [core decoder](../src/protocol/device-time.ts) applies the 2000 base and 31-slot months from E001 and E004. The [22 offline tests](../test/device-time.test.js) cover 15 fixed payloads, a view into a larger buffer and six malformed lengths. In particular, `FF BC 51 00` decodes to February 31 at 23:59:59, one encoded second before March 1. Both that impossible date and the year 2100 survive decoding as required by [decision 0006](decisions/0006-device-calendar.md).

**Verification** — A clean copy passed `npm ci --offline --no-audit` from the local cache and `npm run check` in UTC. The same suite passed in America/Los_Angeles and Asia/Kathmandu. In isolated builds, changing the month divisor to 30 failed seven tests and wrapping the year count modulo 100 failed two.

**Additional one-off checks** — Enumerated years from 2000, months 1–12 and day slots 1–31, advancing by 86,400 per slot. Checked each representable first and last second within the unsigned 32-bit range (99,421 checks). Also checked every second of slot 60 against nested hour, minute and second counters (86,400 checks). All matched. These are synthetic inputs. They establish no firmware support.

## E007 | TCP envelope boundaries | 2026-12-19

**Basis** — Rechecked the installed E002 pyzk build (base.py 178–184, 226–235). The two little-endian constants 0x5050 and 0x7D82 give wire bytes `50 50 82 7D`. The next four bytes count the enclosed packet. [Decision 0008](decisions/0008-tcp-envelope.md) defines the local bounds and handling of partial input.

**Offline results** — The [envelope tests](../test/tcp-frame.test.js) compare [the codec](../src/protocol/tcp-frame.ts) with both fixed E002 frames. All proper prefixes were incomplete and full frames consumed 16 and 20 bytes respectively. Removing the last reply byte left one byte outstanding. Also changing the declared length to 11 completed that envelope at byte 19. Its three data bytes failed time decoding without consuming the next frame. The test bypasses inner checksum and command validation.

A clean offline install and `npm run check` passed all 32 tests. Reading the length as 16 bits in a temporary build failed the high-bit test. Consuming the entire input failed four tests.

**One-off stream check** — Repeated the E002 request and reply pair 1,000 times and fed the stream at each fixed chunk width from 1 to 64 bytes. A test loop retained each incomplete prefix and advanced by the reported count. All 128,000 packet extractions matched, with at most 19 unconsumed bytes after draining each chunk and none at the end. No session, socket or hardware was involved.

## E008 | Checksum and ReplyID order | 2026-12-19

**Documented** — The [2006 manual](https://www.scribd.com/document/54798939/Communication-Protocol-Manual-CMD), indexed transcription, p. 3 and p. 8 under CMD_CONNECT, includes header and data in the checksum. It describes unsigned word addition, one's complement and an advancing command counter. The overflow wording is ambiguous. No instruction was found on when to increment ReplyID, its wrap point or odd trailing bytes.

**Implementation observed** — Installed E002 pyzk 0.9, base.py 186–224, and [pinned upstream source](https://github.com/fananimi/pyzk/blob/1af361a00a662fafa56700e6bc5806afe0199c3c/zk/base.py#L173-L208) calculate with the previous counter and then increment it modulo 65,535. For E002, the old word sum is 0x1301. Python's unbounded complement gives −0x1302. Adding 0xFFFF produces 0xECFD, the same as complementing the transmitted sum 0x1302 in 16 bits.

**Independent offline check** — Called the installed header builder on a little-endian host for command 201, session 0x1234, empty data and every previous counter from 0 through 65,534. Checked the transmitted ID separately. Zeroed the checksum word, summed the final little-endian inner words, repeatedly added high bits back into the low 16 bits, then subtracted from 0xFFFF. All 65,535 matched, including a zero checksum and counter wrap.

| Synthetic case | Previous ID | Inner bytes including checksum |
| --- | ---: | --- |
| Carry, session 0xFFFE | 4 | C9 00 32 FF FE FF 05 00 |
| Odd byte as low byte of last word | 4 | C9 00 FC EC 34 12 05 00 01 |
| Counter wrap | 65534 | C9 00 02 ED 34 12 00 00 |
| Zero checksum | 60673 | C9 00 00 00 34 12 02 ED |

The odd-byte case exercises arithmetic only. A real time request has empty data. This supports calculating directly on the final header for these examples. It does not establish the author's intent, device enforcement or reply generation.

## E009 | Inner packet codec | 2026-12-19

The [packet tests](../test/packet.test.js) check [decision 0009](decisions/0009-inner-checksum.md) against E008. The [TCP tests](../test/tcp-frame.test.js) assemble E002's request from fields and decode its fixed reply through the time decoder. A clean offline install and `npm run check` passed 45 tests. Removing carry folding in a temporary build failed two tests. Incrementing the provided ReplyID failed five.

**One-off comparison** — For each previous ID from 0 to 65,534, passed (previous + 1) modulo 65,535 to the compiled TypeScript encoder and the previous ID to the installed E002 pyzk header builder. All 65,535 eight-byte headers matched for command 201, session 0x1234 and empty data. TypeScript decoded each transmitted ID correctly. This verifies the arithmetic for those inputs. The caller selected the IDs.

**Failure cases** — All 96 individual bit flips in the E002 inner reply failed checksum validation. Removing the last zero data byte and reducing the envelope length to 11 leaves the checksum valid because of odd-byte padding. The four-byte time decoder rejected the remaining three bytes. This is why the length check in [decision 0005](decisions/0005-device-time-length.md) is still required.

## E010 | Scripted time read | 2026-12-19

**Basis** — [E002](#e002--read-time-in-an-established-session--2026-12-18) supplies both fixed frames. The same installed pyzk build defines codes 201, 500, 1501, 2000 and 2001 in const.py lines 49–51, 71 and 74–75. Its live_capture checks for code 500 at base.py 1292. The synthetic code 500 header tests classification only. Echoed IDs and deadline behavior are [offline assumptions](decisions/0010-scripted-time-read.md).

**Method** — The [scripted peer](../test/time-read.test.js) compares emitted bytes with a [fixed request](../test/fixtures/time-exchange.js) and delivers synthetic chunks at controlled times to [one attempt](../src/session/time-read-attempt.ts). Alternate packets use independently calculated checksums. For example, an ACK with session 0x1234, reply 6 and zero data words sums to 0x1A0A before complementing, giving 0xE5F5. Incrementing the session instead of the reply gives the same sum and tests the other ID separately.

**Results** — Clean offline install and `npm run check` passed 61 tests. The E002 reply decoded to 2000-03-01 01:02:03. A complete reply at 99 ms succeeded against a synthetic 100 ms deadline. At 100 ms it timed out. A valid rejection, an unexpected code, malformed data, silence and partial EOF produced distinct outcomes. In four temporary builds, omitting either ID check, allowing equality at the deadline or disabling the code 500 filter each failed two tests.

**Additional one-off checks** — Enumerating all subsets of the 19 interior boundaries of the 20-byte reply produced 524,288 ordered chunkings. Each stayed pending until the final chunk and returned the expected fields. One input containing 100,000 unrelated frames, the matching reply and another unrelated frame consumed exactly 2,000,020 bytes and left 20 bytes. All data was synthetic. No socket or hardware was used.

## E011 | Session establishment | 2026-12-19

The [2006 manual](https://www.scribd.com/document/54798939/Communication-Protocol-Manual-CMD) lists 1000 and 1001, describes session assignment under CMD_CONNECT on p. 8 and mentions UDP in its communication methods. The [F19 notes](https://github.com/adrobinoga/zk-protocol/blob/abe68e85f3a0acfc53d27720af29edf79102e6e8/sections/terminal.md#L45-L79) describe TCP port 4370, initial zero IDs, an assigned session ID and an acknowledged EXIT. The installed E002 pyzk build (base.py 359–401, 186–198) can use TCP, sets the previous counter to 65,534 before CONNECT and records the received session ID. It has an authentication branch. Our SDK reports `auth-required` on 2005 and stops.

The [fixed session frames](../test/fixtures/session.js) are synthetic. Compute each checksum independently by summing the final words as in E008. For CONNECT the sole nonzero word is 0x03E8, giving 0xFC17. The chosen session 0x1234 and reply 1 give GET_TIME checksum 0xED01. E002 used reply 5 in an already established session.

**Verification** — 88 offline tests passed at this step, including every CONNECT acknowledgement split, two clock reads on one socket, EXIT, refusal, mid-read disconnect, abort, timeout, late response on a retired connection and repeated close. The real-time checks use only ephemeral IPv4 loopback ports. A separate consumer installed a local tarball, ran the [example](../examples/loopback.mjs) and type-checked both entry points. The packed file list was limited to package metadata, README and compiled code with declarations.

**One-off stress check** — With one shared cancellation signal, 500 sequential clients each connected, read once and called close twice. The peer saw 1,500 requests and no remaining connections. No abort listeners remained after each read. Node reported no remaining TCP handles at the end. This is a finite loopback check. Firmware, transport and credential requirements remain unknown.

## E012 | Users and attendance | 2026-12-19

**Sources** — At the pinned F19 revision, [users lines 65–114](https://github.com/adrobinoga/zk-protocol/blob/abe68e85f3a0acfc53d27720af29edf79102e6e8/sections/data-user.md#L65-L114) and [attendance lines 38–80](https://github.com/adrobinoga/zk-protocol/blob/abe68e85f3a0acfc53d27720af29edf79102e6e8/sections/data-record.md#L38-L80) describe 72- and 40-byte rows, respectively. Both use a four-byte little-endian byte count excluding the prefix. Both describe nine bytes for ID followed by fifteen zeros. Installed E002 pyzk base.py 1080–1111 and 1553–1599 instead read a 24-byte field and also handle 28-byte users and 8- or 16-byte attendance. The [core tests](../test/records.test.js) exercise explicit layouts, leading zeros and IDs with different values. We support a 24-byte window on the wide layouts and make no claim that every length is accepted by firmware.

**Transfer** — [Large dataset notes lines 23–69](https://github.com/adrobinoga/zk-protocol/blob/abe68e85f3a0acfc53d27720af29edf79102e6e8/sections/ex_data.md#L23-L69) describe matching IDs across PREPARE, DATA and ACK and question whether both size fields are always equal. Installed pyzk base.py 1413–1448 and 1477–1538 accepts direct DATA, reads one size and requests ranges of up to 0xFFC0 bytes. Our [policy](decisions/0012-records-and-transfers.md) requires equal announced sizes. These variants need device confirmation.

**Offline verification** — 115 tests passed at this step. [Loopback tests](../test/dataset.test.js) check fixed command 1503 selectors, range command 1504 and FREE_DATA 1502. A 65,524-byte synthetic user dataset crossed a row boundary between ranges of 65,472 and 52 bytes. It yielded 910 records. Conflicting sizes, excessive lengths, early ACK, repeated preparation, overflow, cancellation and release failure produced no successful partial result.

## E013 | Live attendance | 2026-12-19

**Sources** — The [2006 manual](https://www.scribd.com/document/54798939/Communication-Protocol-Manual-CMD), §4 p. 19, uses the session word for an event type and describes a legacy payload with a two-byte serial number. The [F19 header notes](https://github.com/adrobinoga/zk-protocol/blob/abe68e85f3a0acfc53d27720af29edf79102e6e8/protocol.md#L339-L397) describe a separate event type and reply zero. The [live operations notes](https://github.com/adrobinoga/zk-protocol/blob/abe68e85f3a0acfc53d27720af29edf79102e6e8/sections/realtime.md#L30-L107) describe acknowledgements with the assigned session ID, a broad registration mask, a string ID and six time bytes. Those notes interpret the two bytes at offset 24 as a single verification field.

Installed E002 pyzk base.py 275–285, 338–345, 1152–1160, 1274–1314 and 1330 and const.py 86 instead support the narrower attendance registration, split status and punch bytes and 12/32/36/52-byte payloads. We follow that split and expose raw values. We do not implement the older manual's layout or guess how to split multiple events inside a payload. [Decision 0013](decisions/0013-live-attendance.md) documents the assumptions.

**Verification** — 128 offline tests passed at this step. [Event tests](../test/events.test.js) check fragmentation and coalescing across registration, duplicates, zero-padded external IDs, acknowledgement bytes, bounded overflow, cancellation, invalid dates and fresh subscription after interruption. A four-second [stress run](../scripts/stress-events.mjs) delivered and acknowledged 2,048 synthetic events on four successive connections. The peer finished with no sockets and no cancellation listeners.

**Additional comparison** — The [community checksum and counter notes](https://github.com/adrobinoga/zk-protocol/blob/abe68e85f3a0acfc53d27720af29edf79102e6e8/protocol.md#L286-L354) explicitly pad odd input with zero and illustrate echoed counters. Their example folds once at the end. Our accumulator folds after every word to handle repeated carries. These observations supplement E008 and E009.

## E014 | Enrollment and voice simulation | 2026-12-19

**Sources** — The [2006 manual](https://www.scribd.com/document/54798939/Communication-Protocol-Manual-CMD), §2 under CMD_STARTENROLL, describes capture setup and returning to verification. CMD_TESTVOICE mentions hardware-dependent variants. The [community enrollment event](https://github.com/adrobinoga/zk-protocol/blob/abe68e85f3a0acfc53d27720af29edf79102e6e8/sections/realtime.md#L119-L132) describes a later result with fewer fields on failure. Installed E002 pyzk base.py 1172–1263 handles a multi-step enrollment and performs cleanup near the end. Its test_voice at 837–845 observes command status. These sources do not prove rollback, restored state or audible playback on the target.

**Simulation only** — The [lab tests](../lab/enrollment.test.js) passed 21 cases, covering slot preservation, distinct IDs, overlap, refusal, failure, cancellation before and after dispatch, an unmatched result, lost confirmations, cleanup failure and separate voice outcomes. When completion was lost after changing the simulated slot, the coordinator returned unknown and blocked another attempt. The model assumes a fake peer with observable state and carries no biometric data. See [decision 0014](decisions/0014-enrollment-lab.md).

## E015 | Independent comparisons and regression checks | 2026-12-19

**Checksum** — For each of the [two community examples at lines 315 and 329](https://github.com/adrobinoga/zk-protocol/blob/abe68e85f3a0acfc53d27720af29edf79102e6e8/protocol.md#L315-L329), read the checksum as a little-endian word, zero offsets 2 and 3, then call `checksum16` on the inner packet. The 22-byte and 9-byte examples matched 0x175a and 0x6a29. Neither example resolves every possible carry or counter boundary.

**Records** — Compared synthetic rows with the installed E002 pyzk using stubbed reads. Shared fields agreed across both user widths and all three attendance widths. Comparison excludes identifiers reconstructed by lookup or fallback. Our [layout tests](../test/records.test.js) check the distinction between absent IDs and wire values.

**Local checks** — [Seeded cases](../test/properties.test.js) cover 10,000 calendar tuples, checksum carries, varied chunking and every proper prefix of a maximum bulk frame. [SDK tests](../test/sdk.test.js) reproduce a malformed signal leaving a reused connection unusable. [Listener tests](../test/events.test.js) reproduce partial registration EOF and array coercion of a layout. Signal and layout validation now run before dispatch, and a partial registration reply ends in `truncated`. Rejected unsubscribe and EXIT replies reject close and release the local socket. Simulated ACK backpressure stops processing the rest of the batch.

**Counter rollover** — [Read stress test](../scripts/stress-reads.mjs) passed on one loopback socket. After 65,533 clock reads the attendance request used 65,534 and the first range used zero. The peer checked 65,666 commands after CONNECT, including 127 ranges, two successful releases, a subsequent clock read and EXIT. All 100,000 attendance rows and 58,254 wide users retained their synthetic IDs in order. This validates the SDK against the chosen counter policy. A real device may handle rollover differently.

## E016 | Listener soak and recovery | 2026-12-20

**Long run** — On December 19, `npm run stress:events -- 16200 500` used the [loopback peer](../scripts/stress-events.mjs) with batches of eight ordered events and a fresh subscription approximately every 15 minutes. All 253,304 events were delivered and acknowledged across 18 connections. The longest measured batch took 23 ms from the local peer's write to delivery. There were 55 samples, including startup and shutdown. Sampled heap after forced collection ranged from 5,116,032 to 6,128,040 bytes and resident memory from 50,704,384 to 53,604,352 bytes. All active samples had one peer socket and one cancellation listener. Both counts were zero at the end.

Samples can precede receipt of the latest eight ACKs. Equality was checked at each close. The run started before the malformed-signal, partial-registration and layout validation fixes. These observations cannot rule out every leak or predict device latency.

**Post-fix run** — `npm run stress:events -- 120 5` delivered and acknowledged all 61,576 events on four connections. The longest measured batch took 13 ms. Final peer socket and cancellation listener counts were zero. A four-second rerun with the shared event fixture passed with 2,048 events and four connections.

**Fault injection** — [Recovery test](../scripts/stress-recovery.mjs) ran 100 rounds each of truncated frames, disconnection, queue overflow, corrupt checksums, wrong event reply IDs and unsolicited control replies. The original 600 streams failed as expected. Each of 600 fresh subscriptions received a distinct new event and exited cleanly. The peer counted 700 ACKs, including the first accepted event before each overflow. Final socket and cancellation listener counts were zero. No continuity across an interruption is assumed.

## E017 | Clean consumer and runtime checks | 2026-12-20

The [verification command](RELEASE.md) passed 140 protocol, session and SDK tests and 21 lab tests. It checked the 44-file local package, compiled both consumers and ran the loopback example. A separate clean copy built with offline npm installation also passed. Adding an extra file to its build output caused the archive check to reject the package as expected. The version and file count describe this private build only.

The compiled suites and demo passed with Node 22.14.0, 22.23.4, 24.11.1 and 25.2.1 on Windows. The matrix tests existing output. It does not establish a clean install on every runtime or operating system.

## E018 | Independent TCP comparison and alpha packaging | 2026-12-20

The [optional runner](../scripts/test-simulator.mjs) exercised the unmodified TCP engine of [zkteco-simulator-app at 7d561ff](https://github.com/samananias/zkteco-simulator-app/tree/7d561ff8d8498dee93555ec4a46d4f4bc47dd7cd). Five checks passed, including expected failures. Direct time, 72-byte users and 40-byte attendance worked on one connection. A challenged handshake ended and a rejected clock command recovered on a fresh session. The nine-byte transfer offer failed. One event arrived with a different punch interpretation, then the simulator reported command 2000 as unhandled and the stream failed. The [comparison notes](SIMULATORS.md) record reproduction steps and source lines. This is simulator evidence only.

A fresh npm cache exposed a package check failure after successful locked installation. Reinstalling Node types by version required registry metadata unavailable offline. The consumer now installs only the local archive and uses the pinned development types for its SDK compilation. Repeating the empty-cache check succeeded. The alpha includes the API reference, security guidance and runnable clock example.

## E019 | First npm alpha | 2026-12-22

The [registry version](https://registry.npmjs.org/zkteco-protocol-ts/0.1.0-alpha.0) was submitted with public access and `--tag alpha`. The registry temporarily returned a staging placeholder. After processing, both `alpha` and `latest` resolved to `0.1.0-alpha.0`. These tags can move.

Verification passed 140 library tests and 21 simulator lab tests before publication. Two new projects installed the tagged and unqualified package from the public registry with lifecycle scripts disabled. For each installation the lockfile integrity matched the release tarball, all 48 installed files matched byte for byte, and both entry points imported successfully. The bundled demo returned March 1, 2000 at 01:02:03. The core decoded the four-byte example and rejected a three-byte input. No hardware was contacted.

Published SHA-512 integrity is `sha512-mSVE9B4wus9yACu5TRcPxCpMCZB9bWsrxmnM2wX0Y0T3y68zWFDIjHsbbAd9dZ2aKfI/mWjpLh5C2qk9raBgQQ==`.

## E020 | Live event acknowledgements | 2026-12-23

**Documented.** The [2006-12-01 manual](https://www.scribd.com/document/54798939/Communication-Protocol-Manual-CMD), §4, p. 19 in the indexed transcription, identifies the incoming session word as the event type and calls for a success reply. The outgoing IDs are clearer in the [community F19 exchange](https://github.com/adrobinoga/zk-protocol/blob/abe68e85f3a0acfc53d27720af29edf79102e6e8/sections/realtime.md#L35-L40). It uses `CMD_ACK_OK`, the assigned session ID and reply zero.

**Implementation comparison.** [Upstream pyzk's ACK builder](https://github.com/fananimi/pyzk/blob/1af361a00a662fafa56700e6bc5806afe0199c3c/zk/base.py#L254-L267) and [live receive loop](https://github.com/fananimi/pyzk/blob/1af361a00a662fafa56700e6bc5806afe0199c3c/zk/base.py#L1270-L1283) support sending a reply. In a one-off Python 3.10 experiment with installed pyzk 0.9 (E002 hash, `base.py` lines 275–285 and 1282–1294), a fake socket supplied one synthetic frame per receive. With assigned session `0x1234`, two events yielded two IDs and two writes matching the [fixed ACK fixture](../test/fixtures/session.js), `5050827d08000000d007fbe534120000`. Command 65535 followed by one event yielded only one ID but still two identical writes. This demonstrates a risk in acknowledging every receive before classifying it.

In the integrity-checked npm archives of node-zklib [1.0.0](https://registry.npmjs.org/node-zklib/1.0.0) and [1.3.0](https://registry.npmjs.org/node-zklib/1.3.0), `zklibtcp.js` lines 423–439 and 472–489 respectively, `getRealTimeLogs` writes registration and calls a callback without a per-event ACK. This is source inspection only. Neither live implementation establishes how stored log reads or enrollment behave.

**Reproduced.** The [independent peer](SIMULATORS.md) at `7d561ff8d8498dee93555ec4a46d4f4bc47dd7cd` rejected command 2000 after one event. The new sequential test first failed with `unexpected-event`. Changing only the stream's ACK policy to `'omit'` allowed 100 distinct events in order, no unhandled commands and successful close. All six peer checks passed, including expected refusals. The live punch discrepancy and nine-byte transfer rejection remain.

The [loopback regressions](../test/events.test.js) include a peer that withholds event two until the exact ACK arrives, events around registration, strict unsolicited reply handling in omit mode and invalid options before connection. On Windows with Node 22.23.4, `npm run verify` passed 143 library and 21 lab tests, 48 packed files, both TypeScript consumers and the demo. Default mode passed `npm run stress:recovery` with 600 interruptions and `npm run stress:events -- 4 5` with 2,080 deliveries and matching ACKs.

**Limit.** [Decision 0017](decisions/0017-event-ack.md) keeps the default. Firmware might wait for an ACK or repeat an event. No physical terminal was tested.

## E021 | Buffered downloads | 2026-12-23

**Sources.** The [2006 manual](https://www.scribd.com/document/54798939/Communication-Protocol-Manual-CMD), pp. 9–10, describes PREPARE, DATA and FREE_DATA. Searches of the indexed copy for 1503, 1504 and CMD_DATA_WRRQ did not establish the offer layout. The [F19 notes](https://github.com/adrobinoga/zk-protocol/blob/abe68e85f3a0acfc53d27720af29edf79102e6e8/sections/ex_data.md#L23-L69) describe a 13-byte offer with two observed equal sizes and a final unknown word. Their eight-byte preparation payload arrives as a separate command before DATA and an empty ACK. Equality of both sizes on every firmware remains unproven.

**Why the Node library comparison is inconclusive.** The [simulator targets node-zklib 1.3.0](https://github.com/samananias/zkteco-simulator-app/blob/7d561ff8d8498dee93555ec4a46d4f4bc47dd7cd/README.md#L44-L47). In the [integrity-checked npm archive](https://registry.npmjs.org/node-zklib/1.3.0), `zklibtcp.js` lines 240–318 read only the first size, accumulate packet payloads and remove eight bytes from the accumulated range. See also the [upstream collector](https://github.com/caobo171/node-zklib/blob/bd9788bf05a6a10ae1b4f5cd33b8414cd6ec0aa8/zklibtcp.js#L267-L320). That algorithm could count a separate PREPARE payload or a prefix inside DATA. It cannot prove which packet boundaries a terminal uses.

**Loopback observations.** The [optional runner](../scripts/test-simulator.mjs) used the unmodified [engine at 7d561ff](https://github.com/samananias/zkteco-simulator-app/blob/7d561ff8d8498dee93555ec4a46d4f4bc47dd7cd/src/core/engine.ts#L547-L571). The SDK rejected the nine-byte offer for both reads. The [fixed-size probes](SIMULATORS.md#why-the-discrepancies-matter) continued below the SDK's offer check. A 65,472-byte request produced a 65,480-byte payload and failed the packet limit. Reserving eight bytes for each prefix allowed reconstruction of two 65,524-byte datasets. All 910 users and 1,638 attendance rows matched, including rows split between packets. The peer acknowledged an early release but still served the tail, then rejected another range. Its [FREE_DATA handler](https://github.com/samananias/zkteco-simulator-app/blob/7d561ff8d8498dee93555ec4a46d4f4bc47dd7cd/src/core/engine.ts#L619-L621) resets write state. The final range clears read state. A release ACK alone cannot demonstrate cleanup on this peer.

**Independent client.** One-off Python 3.10 run using installed pyzk 0.9 (E002 hash, `base.py` lines 1413–1428 and 1477–1539) against the same ephemeral loopback engine with ping disabled. Called `read_with_buffer(9, 5)` then `read_with_buffer(13, 0)` over TCP, followed by disconnect. These measurements cover the raw transfer before row decoding. Compare [upstream pyzk](https://github.com/fananimi/pyzk/blob/1af361a00a662fafa56700e6bc5806afe0199c3c/zk/base.py#L1484-L1528).

| Peer response | Reported bytes, users / attendance | Returned bytes, users / attendance |
| --- | --- | --- |
| Direct, one row | 76 / 44 | 76 / 44 |
| One prefixed range, one row | 76 / 44 | 84 / 52 |
| Two prefixed ranges, 910 users / 1,638 records | 65,524 / 65,524 | 65,540 / 65,540 |

The extra bytes matched one length and one zero word per range. With a synthetic command stub supplying unprefixed DATA, pyzk returned the exact 65,524 bytes with either offer length. Varying only the range prefix reproduced the 16-byte surplus.

**Conclusion.** Keep [0012](decisions/0012-records-and-transfers.md) unchanged. Offer length alone cannot establish where range data begins. Retain the probes until independent evidence warrants a second format. Any implementation must validate the complete offer and every range, preserve limits and reject inconsistent sizes or failed release without exposing partial rows. No hardware evidence.

**Checks.** All nine simulator cases and 19 dataset tests passed. `npm run verify` passed 143 library and 21 lab tests and the 48-file package check. `npm run stress:reads` exercised the existing format across 127 ranges, two releases, 100,000 attendance records and 58,254 users.

## E022 | Live and stored attendance fields | 2026-12-23

**Question.** Can a live `event32` payload recover the state stored in an `attendance40` record for the same scan?

**Published descriptions.** The [2006 manual](https://www.scribd.com/document/54798939/Communication-Protocol-Manual-CMD), §4 p. 19, describes a two-byte user serial number followed by a matching method and a byte combining validity and attendance state. Applying that bit mask to a 32-byte payload has no support in this section. The F19 notes describe [separate history fields](https://github.com/adrobinoga/zk-protocol/blob/abe68e85f3a0acfc53d27720af29edf79102e6e8/sections/data-record.md#L69-L99) at offsets 26 and 31 and [one little-endian live verification field](https://github.com/adrobinoga/zk-protocol/blob/abe68e85f3a0acfc53d27720af29edf79102e6e8/sections/realtime.md#L85-L97) spanning offsets 24–25. The latter description leaves no separate state byte.

**Implementation comparison.** Installed pyzk 0.9 (E002 hash, `base.py` lines 1298–1321 and 1597–1602) splits both formats into status and punch. [Upstream live decoding](https://github.com/fananimi/pyzk/blob/1af361a00a662fafa56700e6bc5806afe0199c3c/zk/base.py#L1286-L1307) also reads two single bytes. In the integrity-checked node-zklib [1.0.0](https://registry.npmjs.org/node-zklib/1.0.0) and [1.3.0](https://registry.npmjs.org/node-zklib/1.3.0) archives, `utils.js` lines 146–157 and 173–188 return identifiers and time for these history and live paths. Neither decoder exposes the two fields, so a successful read there cannot settle their meaning.

**Experiment.** The [optional runner](../scripts/test-simulator.mjs) compares the [pinned encoders](https://github.com/samananias/zkteco-simulator-app/blob/7d561ff8d8498dee93555ec4a46d4f4bc47dd7cd/src/protocol/records.ts#L87-L129) with both public SDK paths. The [four cases](SIMULATORS.md#comparing-history-and-live-fields) vary state, verification and the high verification byte independently. With ID, time and verification fixed, states 0 and 1 produced identical 32-byte payloads. A synthetic verification of 258 yielded live bytes `02 01` even though stored state was 5.

**One-off cross-checks.** A Python 3.10 stub supplied the simulator's four encoded rows to pyzk's `get_attendance()` and one framed payload per fake socket receive to `live_capture()`. All eight decoded pairs matched the SDK. With verification fixed at 2, sweeping states 0–255 through the simulator produced 256 distinct stored rows and one distinct live payload. For each of the four SDK event layouts, all 65,536 possible byte pairs round-tripped through the decoder as two unsigned values. These are byte-level checks. They do not establish which codes a terminal emits.

**Conclusion.** Preserve the [raw byte contract](API.md#listen-for-events). The bytes alone cannot distinguish a split pair from one 16-bit value. Automatically interpreting zero as check-in, masking bits or inferring state from a nearby timestamp could assign the wrong direction. The simulator omits state. F18 semantics remain unknown. Revisit after a designated device demonstrates controlled changes of state and verification separately in history and live events.

**Checks.** `npm run verify` passed 144 library and 21 lab tests, 48 packed files, both TypeScript consumers and the demo. All ten independent simulator cases passed, including expected failures.

## E023 | Live acknowledgement prerelease | 2026-12-23

[GitHub prerelease v0.1.0-alpha.1](https://github.com/Basselalshayeb2/zkteco-protocol-ts/releases/tag/v0.1.0-alpha.1) points to `00967e2d6ad62fe08517d29952fad99608c804a8`. [Main CI](https://github.com/Basselalshayeb2/zkteco-protocol-ts/actions/runs/51306230518) and [tag CI](https://github.com/Basselalshayeb2/zkteco-protocol-ts/actions/runs/51306552384) passed. Local verification of the clean source passed 144 library, 21 lab and ten simulator cases. The package was built from an isolated copy with the private flag removed. A clean local install checked all 48 files, both imports, a rejected acknowledgement mode and the clock example. An anonymous download of the attached archive matched SHA-256 `86a9e491ad5e309968342d2e71164ddf7523df6d007b2d5eb4ab8f53998da6cb`.

Separate fresh projects installed the GitHub asset and [npm version 0.1.0-alpha.1](https://registry.npmjs.org/zkteco-protocol-ts/0.1.0-alpha.1) via `@alpha`. Both lockfiles matched the archive integrity and all 48 installed files matched byte for byte. All ten simulator cases passed against each installation after adjusting only the test runner's relative internal module paths. [CI for the GitHub installation notes](https://github.com/Basselalshayeb2/zkteco-protocol-ts/actions/runs/51308807467) passed.

The registry recorded publication at 2026-12-23 22:03:35 UTC (December 24 in Moscow). `alpha` advanced to this release while `latest` stayed at `0.1.0-alpha.0`. Registry SHA-512 integrity is `sha512-nkdvypYXeX+8BYu2ZAszXSWeFT2NbOpgXZZOxyGRBtaAzlF92TuggmZVqw1zT6oCQqNFL6SpX+YBR5XqjgLGCQ==`.

## E024 | Device information | 2026-12-23

**Sources.** The [2006 manual](https://www.scribd.com/document/54798939/Communication-Protocol-Manual-CMD) lists GET_VERSION 1100, OPTIONS_RRQ 11 and GET_FREE_SIZES 50 in its command table. The F19 notes show [NUL-terminated firmware](https://github.com/adrobinoga/zk-protocol/blob/abe68e85f3a0acfc53d27720af29edf79102e6e8/sections/terminal.md#L394-L402), [keyed option replies](https://github.com/adrobinoga/zk-protocol/blob/abe68e85f3a0acfc53d27720af29edf79102e6e8/sections/terminal.md#L189-L242) and [92-byte status with input disabled](https://github.com/adrobinoga/zk-protocol/blob/abe68e85f3a0acfc53d27720af29edf79102e6e8/sections/terminal.md#L84-L125). The compared [pyzk text reads](https://github.com/fananimi/pyzk/blob/1af361a00a662fafa56700e6bc5806afe0199c3c/zk/base.py#L399-L465) and [size read](https://github.com/fananimi/pyzk/blob/1af361a00a662fafa56700e6bc5806afe0199c3c/zk/base.py#L601-L631) use individual commands. Installed pyzk 0.9 (E002 hash, `base.py` lines 429–469, 486–501 and 652–682) handles a base of 20 signed integers and an optional three-word extension. [Decision 0018](decisions/0018-device-info.md) describes the SDK's stricter size and text policies.

**Independent comparison.** The [pinned TCP engine](https://github.com/samananias/zkteco-simulator-app/blob/7d561ff8d8498dee93555ec4a46d4f4bc47dd7cd/src/core/engine.ts#L413-L451) returns bare option values and unsigned counts. A one-off pyzk 0.9 TCP session with ping disabled matched the SDK's firmware, name, platform, zero-padded synthetic serial and all nine 80-byte counters on the same configured engine. No client disabled input. The [runner](../scripts/test-simulator.mjs) exercises these replies without Python. A separate [scripted peer](../test/device-info.test.js) covers keyed values, exact requests, fragmentation, malformed replies, redacted errors, cancellation, refusal, unsupported commands and the 92-byte extension. The synthetic rows use distinct counters to catch offset mistakes.

**Verification.** All 156 library tests, 21 lab tests and twelve simulator cases passed, as did the 54-file package check, both TypeScript consumers and the three loopback examples. No physical device or protected terminal was accessed.

## E025 | Challenge handling | 2026-12-23

**Sources.** The [2006 manual](https://www.scribd.com/document/54798939/Communication-Protocol-Manual-CMD), p. 9, identifies the connection authorization operation. The [community command list](https://github.com/adrobinoga/zk-protocol/blob/abe68e85f3a0acfc53d27720af29edf79102e6e8/protocol.md#L206) identifies AUTH 1102. The compared pyzk [response function](https://github.com/fananimi/pyzk/blob/1af361a00a662fafa56700e6bc5806afe0199c3c/zk/base.py#L20-L53) and [connect sequence](https://github.com/fananimi/pyzk/blob/1af361a00a662fafa56700e6bc5806afe0199c3c/zk/base.py#L339-L360) provide the implementation baseline. The manual alone does not establish response bytes.

**Scripted comparison.** Installed pyzk 0.9 (E002 hash, `base.py` functions starting at lines 23 and 359) ran against a temporary loopback peer using a synthetic key and session 0x1234. One CONNECT, AUTH, firmware read and EXIT used reply IDs 0, 1, 2 and 3. The [SDK tests](../test/auth.test.js) check the same complete AUTH frame, a second synthetic session ID, normal unchallenged success, default refusal without a key, cancellation, malformed data and explicit rejection. The scripted stream checks registration, event acknowledgement and shutdown IDs separately.

**Independent mismatch.** With the same synthetic setting on both ends, pyzk failed during connection and the [pinned engine](https://github.com/samananias/zkteco-simulator-app/blob/7d561ff8d8498dee93555ec4a46d4f4bc47dd7cd/src/core/engine.ts#L380-L397) logged a failed authorization. Its [response computation](https://github.com/samananias/zkteco-simulator-app/blob/7d561ff8d8498dee93555ec4a46d4f4bc47dd7cd/src/core/engine.ts#L43-L57) differs from pyzk. The SDK also received rejection 2001 and stopped. [Decision 0019](decisions/0019-session-auth.md) retains the single pyzk-compatible response and makes no hardware support claim.

**Final offline checks for the local preview.** A clean copy on Windows with Node 22.23.4 passed 166 library and 21 lab tests, 13 independent simulator checks including expected refusals, both TypeScript consumers, three loopback examples and the 56-file tarball check. A separate install of that archive passed all 22 new information and authentication tests. Node 24.11.1 passed all 187 compiled tests and the 13 simulator checks. Stress reruns completed 600 listener interruptions and a 127-range transfer test with 100,000 attendance rows and 58,254 users. This is local verification only.

## E026 | Device information prerelease | 2026-12-24

[Commit 35395e7](https://github.com/Basselalshayeb2/zkteco-protocol-ts/commit/35395e731fb66c7e07c17e6901db85f844273395) passed [main](https://github.com/Basselalshayeb2/zkteco-protocol-ts/actions/runs/51451442932) and [tag](https://github.com/Basselalshayeb2/zkteco-protocol-ts/actions/runs/51451452442) verification on Windows and Ubuntu with Node 22 and 24. A clean local archive passed 166 library tests, 21 lab tests and all 13 independent simulator checks on Node 22.23.4 and 24.11.1. The checks include expected refusals. Removing only the private flag in a separate build left the other 55 files unchanged.

Clean installations from the GitHub asset, npm `alpha` and the exact npm version matched all 56 files, imported both entry points, ran the clock example, rejected an invalid acknowledgement mode and passed the simulator comparison. Both public downloads matched the [release checksum](RELEASE.md). The registry reported `sha512-WRd+vLZUlWZcs8inI2vk2/luykCQGCVN9lUMxwGlYBMOn679E7kP4pCsPpgT3V8FAS1sg+XvqluTs/Exxkl8gQ==`. These checks establish distribution integrity and offline behavior only.

## E027 | Attendance recovery | 2026-12-24

[Decision 0020](decisions/0020-attendance-recovery.md) defines SDK policy. [Loopback tests](../test/watch-attendance.test.js) check fresh registration, duplicate preservation, final gap, a shared retry limit, cancellation during setup, backoff and listening, cleanup failures and terminal protocol errors. A refused local socket produced only the `network` category in the gap and exhaustion error. The signal listener count returned to zero.

With the [pinned engine](SIMULATORS.md), the [restart test](../scripts/test-simulator.mjs) stopped the listener, emitted a synthetic punch while it was down, then dropped command 500 during the next registration. Attempts 1 and 2 reported gaps. Attempt 3 registered and delivered the repeated live event. This demonstrates re-registration on the simulator. The test does not model persistent device history.

On Windows and Node 22.23.4, `npm run stress:recovery` passed 100 interruptions within one watch, 101 deliveries and ACKs, and the original 600 manual recoveries. Both left zero open peer sockets. `npm run stress:reads` returned 100,000 attendance records and 58,254 users across 127 ranges. A four-second event smoke run delivered and acknowledged 2,040 events. No hardware evidence or guarantee of continuous delivery follows from these checks.

## E028 | Identity and capture comparisons | 2026-12-24

The installed pyzk 0.9 `base.py` hash was rechecked against E002. Lines 1181–1193 resolve an external ID and send a fixed-width TCP ID, finger index and a final 1. Lines 1194–1263 distinguish multiple event reads, a final result and cleanup. The [F19 notes](https://github.com/adrobinoga/zk-protocol/blob/abe68e85f3a0acfc53d27720af29edf79102e6e8/sections/realtime.md#L119-L150) describe a two-byte error or a 14-byte success, a separate touch and a separate score. The [parser tests](../lab/enrollment-result.test.js) apply only to that result layout. A score of 100 cannot confirm persistence.

Seven [opt-in comparisons](../scripts/test-simulator-enrollment.mjs) ran against the [pinned simulator](https://github.com/samananias/zkteco-simulator-app/blob/7d561ff8d8498dee93555ec4a46d4f4bc47dd7cd/src/core/engine.ts#L637-L784). A new synthetic user round-tripped through the SDK reader. A full directory refused creation. External ID `000007` resolved to UID 42 when present. Removing that record made the same request select UID 7, whose external ID was `7`. The zero flag prevented an occupied-slot write. The value 1 permitted scheduling, which the probe cancelled. An uncancelled request with a 200 ms delay reached the mock store after disconnect. Cancellation before a scheduled 300 ms save left no change over 600 ms. The mock records only slot metadata. The [disconnect handler](https://github.com/samananias/zkteco-simulator-app/blob/7d561ff8d8498dee93555ec4a46d4f4bc47dd7cd/src/core/engine.ts#L232-L238) keeps pending work alive.

[Decision 0021](decisions/0021-enrollment-evidence.md) tightens the lab contract. The simulator schedules synthetic state changes and supplies no physical capture evidence. The comparison cannot identify why an earlier client failed, establish F18 flag semantics or justify a device write.

## E029 | Datagram clock experiment | 2026-12-24

[E002](#e002--read-time-in-an-established-session--2026-12-18) records the manual's UDP description and pyzk 0.9 transport comparison. [Decision 0022](decisions/0022-udp-experiment.md) defines a local experiment. The [driver](../scripts/test-udp.mjs) uses actual UDP sockets restricted to loopback and compares all three requests with the inner portions of [fixed synthetic fixtures](../test/fixtures/session.js).

All ten cases passed on Windows with Node 22.23.4. CONNECT, GET_TIME and EXIT matched. Wrong IDs, early and duplicate packets, a reply from another source port and a missing matching response could not complete a later exchange. Split or combined packets, a TCP wrapper, a bad checksum, an empty clock reply and a refusal all stopped the exchange. No automatic retry or fallback was attempted. This demonstrates local framing and policy only. The F18 transport remains unknown.

## E030 | One-read procedure rehearsal | 2026-12-24

The [CLI tests](../test/cli/clock-check.test.js) launched the [clock helper](../scripts/clock-check.mjs) against local scripted TCP peers. Missing opt-in, a non-IP host, a missing first observation or February 30 prevented any connection. The success case sent exactly CONNECT, GET_TIME and EXIT once across a synthetic leap-day boundary. A challenge stopped after CONNECT. A silent clock expired after one request without retry. Date validation and close failure were reported separately. A failed EXIT could not turn into a successful check even when the displayed interval matched. The test output omitted endpoints and display values.

The [device procedure](CLOCK-CHECK.md) remains pending. Operator timing, clock behavior, firmware and cleanup on real hardware are unverified.

## E031 | Short TCP writes | 2026-12-24

The original 600-interruption [recovery stress test](../scripts/stress-recovery.mjs) exceeded its 60 s budget twice under Ubuntu on WSL with Node 22.23.4. The second run recorded a test timeout after 60,002 ms. It completed on Windows. The 100 automatic reconnects passed in both environments.

For a diagnostic run, reduce the manual test's round count from 100 to 5 in a disposable copy. Run the six faults per round and vary [TCP_NODELAY](https://github.com/nodejs/node/blob/v22.23.4/doc/api/net.md#socketsetnodelaynodelay) before connecting the client and on connection acceptance by the test peer. Durations for the resulting 30 interruptions were 3.78 s with both sockets unchanged, 1.60 s with only the peer changed, 2.40 s with only the client changed and 0.27 s with both changed. Each is a single local observation. The timing differences support a contribution from small-write buffering. They do not measure terminal latency or isolate every factor.

[Decision 0023](decisions/0023-tcp-write-latency.md) changes the SDK client only. With the original peer, count and timeout, the manual test passed in 45.95 s on Node 22.23.4 and 46.08 s on 24.11.1 under WSL. It took 1.75 s on Windows with Node 22.23.4. The Windows read stress test returned 100,000 attendance rows and 58,254 users. A four-second event run delivered and acknowledged 2,024 events, ending with no open sockets or abort listeners.

Clean source checks on both systems with both Node versions passed 188 library tests, 33 lab tests, 14 simulator comparisons, seven isolated enrollment comparisons and ten UDP experiments. The 58-file private candidate passed installed-package checks on Windows and Ubuntu. On Ubuntu, both Node versions also passed 37 tests of the installed recovery, information and challenge APIs. No hardware was contacted.

## E032 | Attendance recovery prerelease | 2026-12-24

[Commit ad0c51c](https://github.com/Basselalshayeb2/zkteco-protocol-ts/commit/ad0c51cb25c0f8ee69c2db61d1c902850e9c4e55) passed the [main](https://github.com/Basselalshayeb2/zkteco-protocol-ts/actions/runs/51568371192) and [tag](https://github.com/Basselalshayeb2/zkteco-protocol-ts/actions/runs/51568371735) CI matrices on Windows and Ubuntu with Node 22 and 24. A clean local archive passed 188 library tests, 33 lab tests, 14 simulator comparisons, seven enrollment experiments, ten UDP tests and both recovery stress cases. All experiments used synthetic data. No physical device was involved.

The release archive differs from the private candidate in the README, API guide and removal of the private flag. All compiled files are identical. A fresh installation from the [GitHub prerelease](https://github.com/Basselalshayeb2/zkteco-protocol-ts/releases/tag/v0.1.0-alpha.3) matched all 58 files. Both entry points loaded, a pre-aborted watch rejected as expected, the clock example ran and all 14 simulator comparisons passed. A second clean installation also passed 37 tests covering recovery, device information and challenge handling. The anonymous download matched the [published checksum](https://github.com/Basselalshayeb2/zkteco-protocol-ts/releases/download/v0.1.0-alpha.3/SHA256SUMS.txt).

The npm `alpha` tag moved to `0.1.0-alpha.3` while `latest` stayed at `0.1.0-alpha.0`. Separate clean installations of `@alpha` and `@0.1.0-alpha.3` each matched all 58 files, loaded both entry points, ran the clock example and passed 37 installed API tests and 14 simulator comparisons. The npm and GitHub downloads had the same [SHA-256 checksum](RELEASE.md). The registry reported `sha512-lCF8Z7t0vwN0RZPjEYw/rdHJaBNEPW2duyyaGKswCmf1Zb/YiHC7wVMlrsTRdKyySgk7SV0RceYmzjdh+TIEbw==`.

## E033 | Ordinary user creation | 2026-12-24

**Documented** — The [2006-12-01 manual](https://www.scribd.com/document/54798939/Communication-Protocol-Manual-CMD) lists user upload (8, p. 10) and internal data refresh (1013, p. 9) in the indexed transcription. It does not establish an atomic create operation or this exact 72-byte profile. The [F19 user notes](https://github.com/adrobinoga/zk-protocol/blob/abe68e85f3a0acfc53d27720af29edf79102e6e8/sections/data-user.md) describe creating or overwriting an entry and disabling input around write and refresh.

**Implementation comparison** — Installed pyzk 0.9 identified in E002, `zk/base.py` lines 847–888, selects a 28- or 72-byte record. Its wide `set_user` sends a plain row then requests refresh without disabling input itself. For the [fixed vector](../test/user-write.test.js), use a disconnected stub with 72-byte mode, UTF-8, a successful command recorder and a refresh recorder. Calling `ZK.set_user` with UID 4660, external ID `000007`, name `Demo` and ordinary defaults produced command 8 with 72 bytes (SHA-256 `d6cd306794199040ad0f1fa78391ef8162b387ad4a2a8865dde604caa6c052bc`) followed by refresh. The core produced identical bytes.

Compared npm sources statically from integrity-checked archives. [zklib-ts 1.0.8](https://registry.npmjs.org/zklib-ts/1.0.8) `dist/index.es.js` lines 798–819 writes UID zero. [zklib-js 1.3.5](https://registry.npmjs.org/zklib-js/1.3.5) `zklibtcp.js` lines 611–634 uses an explicit UID and calls `userId.toString(9)`, which can change numeric IDs. [zkteco-js 1.7.2](https://registry.npmjs.org/zkteco-js/1.7.2) `src/ztcp.js` lines 982–1008 uses an explicit UID, a 24-byte name and nine bytes for the ID. pyzk's wide ID field allows more bytes. We chose the narrower width and require a string. No evidence here establishes safe automatic UID allocation.

**Offline observations** — The pinned [simulator codec](https://github.com/samananias/zkteco-simulator-app/blob/7d561ff8d8498dee93555ec4a46d4f4bc47dd7cd/src/protocol/records.ts#L47-L84) accepts plain and tagged rows. Its [handler](https://github.com/samananias/zkteco-simulator-app/blob/7d561ff8d8498dee93555ec4a46d4f4bc47dd7cd/src/core/engine.ts#L637-L655) can replace an existing UID. All six [independent checks](../scripts/test-simulator-users.mjs) passed with synthetic in-memory users. They covered empty and populated directories, duplicate and alias refusal, capacity, command rejection and refresh failure. After a successful write and failed refresh the new entry was visible on a new session. The SDK reported `unknown` and blocked a further creation.

All 31 [loopback checks](../test/writes/create-user.test.js) passed, including a lost reply, cancellation before and after dispatch, conflicting identifiers and changed privilege bytes at readback. See [reproduction steps](SIMULATORS.md#separate-user-creation-checks) and [0024](decisions/0024-user-creation.md). F18 field widths, ID normalization, refresh timing, concurrent writers, persistence and input availability remain unverified.

## E034 | Vendor SDK interface | 2026-12-24

**Source and method** — [ZKTeco Standalone SDK](https://github.com/ZKTeco/Standalone-SDK/tree/5d490fea35a9f8548feb7c739a10e86bc8ce8944), 32-bit version 6.2.4.11, `sdk/zkemkeeper.dll`, SHA-256 `134d58586597746c788c37997d0ff64056bfac97e6cc73ca29a5a004eccd47b5`. Examined the public declarations for a name-only operation and enrollment identifiers. Read the PE resource directory, extracted TYPELIB 1 (language 0x0409) as data and enumerated the standalone type library with registration disabled. No vendor code ran. Numbers below are COM dispatch IDs within each interface. They do not identify TCP commands.

| Interface | Observed declaration | Implication for our tests |
| --- | --- | --- |
| IZKEM 41–42, 147, 151 | `SetUserInfo` and `GetUserInfo` use a numeric enrollment number. The corresponding `SSR_` methods use a string. Both setters take name, password, privilege and enabled state. | Keep leading zeros. Test a rename against a synthetic row with nondefault fields, including bytes our public user model omits. |
| IZKEM 101–103 | `GetUserIDByPIN2`, `PINWidth` and `GetPIN2` expose a width and two conversion operations. | Keep testing unrelated internal and external identifiers. These declarations alone cannot map each identifier to a field in a 72-byte row. |
| IZKEM 88, 203 | `StartEnroll` accepts a numeric user ID and finger index. `StartEnrollEx` accepts a string user ID, finger index and integer flag. Both return a Boolean. | The flag's meaning is unresolved. The [simulator behavior](#e028--identity-and-capture-comparisons--2026-12-24) cannot establish its meaning here. |
| _IZKEMEvents 3, 18 | `OnEnrollFinger` and `OnEnrollFingerEx` report numeric and string enrollment numbers respectively, plus finger index, action result and template length. | Test initiation and completion separately. A matching report still leaves persistence to verify. |

**Limits** — No dedicated rename method was found in this interface. The generic `SSR_SetDeviceData` (IZKEM 254) accepts a table name, data and options. Its signature does not establish support for partial updates. Keep the [creation encoder](../src/protocol/user-write.ts) separate from any rename experiment. This inspection establishes neither the packet sequence nor which methods a particular F18 firmware supports.

## E035 | Name-only user updates | 2026-12-28

**Question** — Can a client change the name in the 72-byte profile from [E033](#e033--ordinary-user-creation--2026-12-24) while preserving every other byte? [E034](#e034--vendor-sdk-interface--2026-12-24) leaves partial writes unconfirmed. We tested the full-row approach in [0025](decisions/0025-user-rename.md).

**Synthetic observations** — [Core checks](../test/rename-user.test.js) replaced names of lengths 1 through 24 in rows with nonzero surrounding bytes, including values 0, 1 and 7 at offset 39. The original buffer remained intact. The new row changed only within offsets 11 through 34. [Scripted TCP checks](../test/writes/rename-user.test.js) independently compared the outgoing row, allowed reordering and stopped on changes between reads. After dispatch, a one-byte difference even in an unrelated row returned `unknown` and blocked both writes.

**Independent comparison** — The [pinned codec](https://github.com/samananias/zkteco-simulator-app/blob/7d561ff8d8498dee93555ec4a46d4f4bc47dd7cd/src/protocol/records.ts#L47-L66) models role, password and card but omits some opaque bytes. A rename in a full directory preserved a synthetic password, card and second ordinary record. With a nonzero role, the first run instead returned a verification mismatch. The [refresh handler](https://github.com/samananias/zkteco-simulator-app/blob/7d561ff8d8498dee93555ec4a46d4f4bc47dd7cd/src/core/engine.ts#L783-L798) shares the clear-admin implementation and sets positive roles to zero.

With a different user holding role 14, the test store recorded two updates for one command 8 followed by refresh. The requested change was present and the other role became zero. The earlier creation check incorrectly returned `created` because both existing identifiers survived. After requiring all prior row bytes to match, creation and rename each returned `unknown` at `verify` with `verification-mismatch`. All 11 [simulator checks](../scripts/test-simulator-users.mjs) passed on Node 22 and 24. See [reproduction steps](SIMULATORS.md#separate-user-rename-checks).

**Limits** — The role change is specific to the tested simulator revision. No physical device was contacted. The checks cannot establish firmware normalization, persistence, the meaning of byte 39 or whether refreshed access rights and templates remain intact.

## E036 | Group byte and refresh | 2026-12-28

**Question** — Do the references agree on the group field of a plain 72-byte user row, its default, and the need for refresh?

**Documented** — The [2006 protocol transcription](https://www.scribd.com/document/54798939/Communication-Protocol-Manual-CMD), printed p. 15, lists a one-byte group after a five-byte card field in a shorter structure. Its offsets do not transfer to the wide layout. The [F19 record table](https://github.com/adrobinoga/zk-protocol/blob/abe68e85f3a0acfc53d27720af29edf79102e6e8/sections/data-user.md#L99-L112) places the group at offset 39 and a time-zone selector and three values at 40–47. Its [upload sequence](https://github.com/adrobinoga/zk-protocol/blob/abe68e85f3a0acfc53d27720af29edf79102e6e8/sections/data-user.md#L219-L227) refreshes after the write.

Two vendor SDK manuals describe group 1 when no group is supplied to the setter, and refresh after uploading a user to apply changes immediately. See the [ZK communication SDK manual, revision 6.1](https://ptc2003.hostilla.pl/biofinger.pl/download/ZKTeco/Manuals/zkemsdk_manual_V6.12.pdf), printed pp. 45 and 79, sections 4.1.1.5 and 6.1, and the [Standalone SDK Development Manual, version 2.2 Rev. A.3, 2020-12-16](https://www.scribd.com/document/873502124/ZKTeco-Standalone), sections AccGroup (3.1) and RefreshData. These are indexed third-party copies. The older PDF URL returned 404 when fetched directly. Neither manual establishes the device interpretation of an explicit zero on the wire.

**Reproduced offline** — Run `py -3.10 -B scripts/compare-pyzk-users.py` with the pyzk 0.9 installation identified in [E002](#e002--read-time-in-an-established-session--2026-12-18). The [recorder](../scripts/compare-pyzk-users.py) checks file hashes, invokes unbound methods on synthetic data and creates no device client. Sources are `base.py` lines 768–774, 847–892, 926 and 1107–1115 and `user.py` at line 31, SHA-256 `810af32dd895d520b76bc8c02999645b739621b265c2b5a698663f3267ba824e`.

| pyzk input string | Direct set_user byte 39 | repack73 row byte 39 after removing tag | Both rows at 40–47, hex |
| --- | --- | --- | --- |
| Empty | 0 | 1 | `0000000000000000` |
| `1` | 0 | 1 | `3100000000000000` |
| `7` | 0 | 1 | `3700000000000000` |
| `12` | 0 | 1 | `3132000000000000` |

Changing byte 39 independently to 0, 1 or 7 in each synthetic row never changed pyzk's decoded group string. Its wide reader and direct writer agree with one another at the wrong offset for the F19 profile. A round trip through one library therefore cannot validate group membership. The direct write sent 8 then empty 1013. A refused write skipped refresh. Refusal at either stage raised a pyzk error without replay.

**Decision** — Keep the narrow, zero-initialized [E033](#e033--ordinary-user-creation--2026-12-24) vector as an experiment for disposable peers. Assigning group 1 could grant a configured access schedule. Zero has no demonstrated safety advantage. Expose no group setter. Preserve all bytes outside the name during rename. Keep explicit refresh and compare every returned row as in [E035](#e035--name-only-user-updates--2026-12-28). A change caused by refresh can only be detected after it happens. Revisit with separately approved device evidence for the exact layout, normalization and effective access configuration.

## E037 | Enrollment identity and restoration | 2026-12-28

**Question** — Can converting a selected PIN to a number redirect enrollment while the original identity is still present? Can an acknowledged cleanup leave the wrong state?

**Independent simulator** — The [pinned resolver](https://github.com/samananias/zkteco-simulator-app/blob/7d561ff8d8498dee93555ec4a46d4f4bc47dd7cd/src/core/engine.ts#L694-L734) first matches text and can then look up a numeric UID. The [additional experiment](../scripts/test-simulator-enrollment.mjs) used fresh instances, retained UID 42 with ID `000007` and marked every slot occupied. Sending the exact ID caused a lookup for UID 42. Sending `7` selected UID 15 when that user had ID `7`. In a directory with no such external ID, the narrowed request selected UID 7 with ID `990`. All four starts were refused. No save took place. All eight simulator experiments passed. This is separate from the missing original identity tested in [E028](#e028--identity-and-capture-comparisons--2026-12-24).

**Synthetic lab** — Two new checks originally returned `confirmed` despite conflicting identities. The [revised policy](decisions/0026-enrollment-verification.md) stopped setup or dispatch when ambiguity was visible in time and required review when ambiguity appeared after dispatch. The [result parser](../lab/enrollment-result.test.js) also refused to correlate a success with an ambiguous selection.

The [coordinator tests](../lab/enrollment.test.js) detected silent subscription failure, acknowledged restoration without a state change, a changed identity, lost final inspection and contradictory slot observations. An unsigned mask with its high bit set survived setup and restoration. The coordinator stayed busy during final inspection. All 42 lab checks passed. The lab uses synthetic metadata. There is no hardware enrollment implementation or proof that a device exposes these observations.

## E038 | Read-only user previews | 2026-12-28

**Question** — Can a caller check a proposed change and see a warning about the role issue in [E035](#e035--name-only-user-updates--2026-12-28) without granting write permission or causing a refresh?

**Scripted comparison** — The [loopback tests](../test/user-preview.test.js) allowed only connection, capacity, direct directory reads and exit. A creation preview read the directory once and rename read it twice. Byte 2 values 0, 1, 14 and 255 yielded the expected aggregate flag. Neither result exposed raw rows, synthetic credentials or identities. On the same read-only client both write attempts still failed locally. A write-enabled client refused changed identity and name evidence after earlier successful previews. The [example](../examples/create-user.mjs) reproduces the read-only path with `npm run demo:preview-users`.

**Independent comparison** — The [pinned simulator](SIMULATORS.md#separate-user-rename-checks) retained a different user's nonzero role across both previews. The test store saw no changes. All 12 [user comparisons](../scripts/test-simulator-users.mjs) passed. This covers one in-memory peer. A false warning flag means only that every observed row had byte 2 equal to zero. See [0027](decisions/0027-user-previews.md) for the disclosure boundary and remaining risks.

## E039 | User management package rehearsal | 2026-12-28

**Scope** — Local, private `0.2.0-alpha.0` candidate, Windows x64, Node 22.23.4 and 24.11.1, npm 10.9.9. Builds in separate clean source directories used the locked development dependencies with scripts disabled. The two 38,392-byte archives had identical SHA-256 `7449510e6714c1a15d9a1e902c7330c8f6d81830f716e44375112dc56491e236`. The [package check](../scripts/check-package.mjs) verified the 68 permitted files, both TypeScript consumers and the clock demo. Both installed packages matched their source files byte for byte. There were no removals from the 58-file alpha.3 archive. The ten added files are five JavaScript modules and their declarations.

**Checkout sensitivity** — Initially, a fresh checkout with `core.autocrlf=true` produced a different digest. Comparing tar entries showed only CRLF differences in six directly shipped text files. [Git attributes](../.gitattributes) now request LF for those files. Packing two fresh checkout trees on the same host with conversion enabled and disabled reproduced the digest above. Cross-platform or cross-npm reproducibility remains untested.

**Read and write checks** — [Both write suites](SIMULATORS.md#separate-user-rename-checks), preview checks and codecs passed 56 tests against the installed package on each runtime. [Buffered rename tests](../test/writes/rename-user.test.js) injected a refusal to release the peer buffer during each of three directory reads. Either preflight failure rejected before dispatch and allowed a fresh attempt. A failed release at verification returned `unknown` and prevented replay even after the expected bytes arrived.

A first full installation rehearsal copied the installed modules to a second path. Two class identity checks correctly failed as the test process loaded separate copies of the error constructors. Pointing the internal test imports to the same installed directory through a local directory junction preserved the assertions. Both runtimes then passed all 245 library and write tests including the [seeded 65,536-pair preservation check](../test/properties.test.js). That test covers byte preservation, not validity of the field values. The separate lab passed 42 checks. The independent simulator passed 14 general, 12 user and 8 enrollment checks. The UDP lab passed 10 checks. The [bulk test](../scripts/stress-reads.mjs) read 100,000 attendance records and 58,254 users across 127 ranges, and both [recovery stress tests](../scripts/stress-recovery.mjs) passed on each installed build.

**Compatibility** — The two consumer fixtures and all 188 library tests from [alpha.3](https://github.com/Basselalshayeb2/zkteco-protocol-ts/tree/ad0c51cb25c0f8ee69c2db61d1c902850e9c4e55/test) compiled or ran against the candidate on each runtime. Code exhaustively matching session errors must account for the new `writes-disabled` case. These checks cover known consumers only. No live terminal, cloud workflow, publish or migration was part of this rehearsal.

## E040 | Sustained user writes and attendance | 2026-12-29

**Method** — On Windows x64, run the [user stress script](../scripts/stress-users.mjs) on loopback with garbage collection exposed. Use `npm run stress:users -- 17666 200` for direct renames and `npm run stress:users -- 16602 250 --preview` to preview each rename. Each run uses one connection and changes the synthetic directory between operations. The two-row directory uses direct replies. The 911-row case splits the selected name between two transfer ranges. A 58,254-row directory exercises the maximum whole row count within 4 MiB.

The Node 22 process started before the preview refactor. The Node 24 process included the refactor and both the preview and write paths. These were overlapping source runs. The separate installed-package checks in [E039](#e039--user-management-package-rehearsal--2026-12-28) cover the final archive.

| Observation | Node 22.23.4 | Node 24.11.1 |
| --- | ---: | ---: |
| Duration | 4 h 54 min 26 s | 4 h 36 min 42 s |
| Successful renames | 82,299 | 61,472 |
| Read-only previews | 0 | 61,472 |
| Stale-name requests refused | 1,646 | 1,230 |
| Write commands and matching refreshes, each | 82,299 | 61,472 |
| Commands after connection, including exit | 686,243 | 792,556 |
| Reply counter rollovers | 10 | 12 |
| Ranges / releases | 127,385 / 61,771 | 159,935 / 76,912 |
| Maximum-size directory reads | 61 | 97 |
| Highest sampled heap after GC | 5.49 MiB | 5.49 MiB |
| Highest sampled resident memory | 144.36 MiB | 258.45 MiB |

**Checks** — All 296 and 278 counter samples balanced. Each rename used six commands, each preview three and each stale attempt two, plus the range and release commands for buffered reads and a final exit. Each buffered read took two ranges or 65 at maximum size. No abort listener remained on the shared signal after any complete iteration. Memory figures include the in-process peer. Samples taken roughly once per minute can miss transient peaks. Different operation mixes and delays preclude a runtime speed comparison.

**Attendance** — On Node 24.11.1 the [attendance stress script](../scripts/stress-events.mjs) ran against the installed candidate for 7,200 seconds with 250 ms between eight-event batches. All 229,096 synthetic events were delivered in order and acknowledged over eight deliberately opened connections. The longest observed batch took 41 ms. Zero peer sockets and zero abort listeners remained after shutdown.

**Limits** — The peers are synthetic and use local TCP. No physical device, real user records or biometric data were involved. These results establish neither firmware behavior nor durability, exclusive access or recovery of events during a real outage.

## E041 | User management prerelease | 2026-12-29

[Commit d7f80d1](https://github.com/Basselalshayeb2/zkteco-protocol-ts/commit/d7f80d16d374561d7f7c74589073bfd3fe8b57c7) passed the [main](https://github.com/Basselalshayeb2/zkteco-protocol-ts/actions/runs/52429957300) and [tag](https://github.com/Basselalshayeb2/zkteco-protocol-ts/actions/runs/52430252640) checks on Windows and Ubuntu, each with Node 22 and 24. The default matrix skips opt-in writes. A [separate run on the tag](https://github.com/Basselalshayeb2/zkteco-protocol-ts/actions/runs/52430583167) passed the experimental user write step on all four combinations using disposable loopback peers. The local verification ran 201 library checks and 42 lab checks. The [release archive](https://github.com/Basselalshayeb2/zkteco-protocol-ts/releases/download/v0.2.0-alpha.0/zkteco-protocol-ts-0.2.0-alpha.0.tgz) differs from the private candidate in E039 only in the README, API guide and removal of the private manifest flag. The compiled files are identical.

An anonymous download of both [GitHub assets](https://github.com/Basselalshayeb2/zkteco-protocol-ts/releases/tag/v0.2.0-alpha.0) matched the uploaded files. The archive is 38,439 bytes with [SHA-256](https://github.com/Basselalshayeb2/zkteco-protocol-ts/releases/download/v0.2.0-alpha.0/SHA256SUMS.txt) `9d3e805b701b20555c7559aa3045d6d5c03767d4a1929dd7f714636ca6d4cc71`. Separate clean installations from the GitHub URL on Windows with Node 22.23.4 and 24.11.1 matched all 68 files. Each ran the clock example, 56 user management checks and 12 independent simulator comparisons. No hardware operation was performed.

The [npm release](https://www.npmjs.com/package/zkteco-protocol-ts/v/0.2.0-alpha.0) moved `alpha` to `0.2.0-alpha.0` and left `latest` at `0.1.0-alpha.0`. The public registry download matched the GitHub SHA-256 above. Fresh Windows installs of `@alpha` on Node 22.23.4 and `@0.2.0-alpha.0` on Node 24.11.1 each matched all 68 release files, ran the loopback example and passed 56 user management tests and 12 simulator checks. The registry integrity value matched the local archive, `sha512-FLj3m5Z9FMYPLvM93ggcFeg4QuXkII3qKk7XQJNlE5kUNhKb7Xq93byV332UWCDEfxuR+4D45A/SIseu2YvvLw==`.

## E042 | Bounded enrollment events | 2026-12-29

**Question** — Can progress or silence prevent cleanup, and can a reply be attributed to the selected user and finger? [E028](#e028--identity-and-capture-comparisons--2026-12-24) records the source revisions for the F19 result layout and pyzk comparison. [Decision 0028](decisions/0028-enrollment-events.md) sets the lab policy.

**Before** — At `db646b1` the coordinator awaited one synthetic completion. Three new [tests](../lab/enrollment.test.js) failed because progress, a two-byte error and a raw success without a slot change all took the same unmatched path. A separate regression reproduced a synthetic failure for a missing target being accepted as a known failure.

**After** — The [reader](../lab/capture.ts) accepted a matching report at 999 ms with a simulated 1,000 ms budget and declined it at 1,000 and 1,001 ms, even after progress at 700 ms. A result at event 64 could proceed to slot readback. A 64th progress event stopped the attempt. A silent read detached on timeout or cancellation before cleanup. The lab required review after an uncorrelated failure, an unmatched result or a missing slot change. No further capture was dispatched.

**Verification** — On Windows, Node 22.23.4 passed `npm run verify` with 201 library tests, 52 lab tests, 68 package files, both TypeScript consumers and the loopback example. Node 24.11.1 also passed the 52 lab tests. Both passed all eight [independent simulator checks](SIMULATORS.md#separate-enrollment-experiments) at `7d561ff8d8498dee93555ec4a46d4f4bc47dd7cd`. That simulator comparison covers addressing and scheduled changes. Only the synthetic lab supplied the progress and completion sequence.

A separate in-memory stress check on each runtime cancelled 1,000 pending reads after zero to 63 progress events, alternating late successful results and late rejections. Across 32,020 reads per runtime each attempt started once, detached once, cancelled once and blocked another attempt. The caller retained no abort listener. No hardware, biometric data or public SDK operation was involved in the capture tests.

## E043 | Enrollment interruptions | 2026-12-29

**Question** — What happens if an acknowledgement is delayed, restoration stalls or the slot changes after a lost result? The earlier [capture budget](#e042--bounded-enrollment-events--2026-12-29) began after acceptance. An unresolved start exceeded a 500 ms test limit. Seven new assertions failed because the coordinator omitted the last slot observation after unknown outcomes.

**Experiment** — The [recovery tests](../lab/recovery.test.js) interrupted each of ten calls from initial inspection to final verification. The [updated coordinator](decisions/0029-enrollment-recovery.md) stopped at the stalled call, recorded skipped restoration and refused another attempt. Replies at or after the simulated deadline were late even before the timer callback ran. A deferred start changed the synthetic slot after the coordinator had returned. No late cleanup ran.

A separate comparison on a blocked coordinator observed an empty slot followed by an occupied one and changed settings. The original outcome remained unknown. Both the initial observation and the block survived. An ambiguous identity prevented attributing a slot. The tests use complete synthetic directories except where deliberately withholding evidence. They cannot establish freshness, persistence or device-side exclusion.

## E044 | Simulator cancellation boundaries | 2026-12-29

**Source** — The pinned [reply path](https://github.com/samananias/zkteco-simulator-app/blob/7d561ff8d8498dee93555ec4a46d4f4bc47dd7cd/src/core/engine.ts#L265-L307) injects latency after processing a command. The [enrollment timer](https://github.com/samananias/zkteco-simulator-app/blob/7d561ff8d8498dee93555ec4a46d4f4bc47dd7cd/src/core/engine.ts#L746-L779) belongs to one session. The timer reference clears before the asynchronous save completes.

**Observed** — All twelve [loopback experiments](../scripts/test-simulator-enrollment.mjs) passed on Windows with Node 22.23.4 and 24.11.1. Four new cases extend [E028](#e028--identity-and-capture-comparisons--2026-12-24).

| Condition | Observed order |
| --- | --- |
| 20 ms save delay and 300 ms reply latency | Storage changed before the start acknowledgement arrived |
| 350 ms client deadline and 800 ms reply latency | The mock held a save across timeout and disconnect, then recorded it once released |
| Original connection closed with a one-second pending timer | A new session acknowledged cancellation, then the original timer saved the slot |
| Same session, save already in progress | Cancellation succeeded, then the released save completed |

The fixture recorded only synthetic UID and finger index. Acknowledging a cancellation does not prove rollback in this simulator. These results cannot establish F18 behavior or the cause of an earlier client failure.

## E045 | Enrollment frame boundaries | 2026-12-29

**Question** — Does changing read boundaries alter how a synthetic enrollment is interpreted? [Decision 0030](decisions/0030-enrollment-replay.md) pins the F19 sources and explains the restricted event profile. Both clients used the [same five synthetic frames](../lab/enrollment-frames.txt). The successful sequence uses three touches, each followed by a score, then one result. That sequence is a fixture choice.

**Python comparison** — The [recorder](../scripts/compare-pyzk-enrollment.py) called the installed pyzk 0.9 method on a disconnected stand-in. The `base.py` hash matched E002. Lines 1170–1263 perform separate reads and acknowledge them. The recorder raises a synthetic timeout when another read is requested after the script ends. Cleanup means the final timeout setting, event mask request, cancellation and verification calls were all recorded. No device state was inspected.

| Input | Python return or stop | Recorded acknowledgements | Cleanup sequence |
| --- | --- | --- | --- |
| Seven separate events | True | 7 | Yes |
| Six progress events joined, then result | Input exhausted | 2 | No |
| All seven events joined | Input exhausted | 1 | No |
| First score split before its last byte | Input exhausted | 8 | No |
| Two-byte error instead of success | False | 7 | Yes |
| Result for a different slot | True | 7 | Yes |
| No final result | Input exhausted | 6 | No |

**TypeScript comparison** — The [six replay tests](../scripts/test-enrollment-events.mjs) passed on Windows with Node 22.23.4 and 24.11.1. All 8,256 one- and two-cut partitions of the 129-byte stream produced identical observations. Five complete replays through the coordinator, including single-byte delivery, each constructed seven acknowledgements and required slot readback. Missing, mismatched and corrupt results required review. A receipt records framing in the experiment and cannot confirm the write.

This compares a particular Python version with a deliberately restricted lab profile. The scripted reader does not establish how any real socket segmented the data, why a particular client failed or which messages an F18 delivers.

## E046 | Start acknowledgements and aggregate counts | 2026-12-29

**Scripted control and events** — The [replay](../scripts/test-enrollment-events.mjs) also fed a synthetic start response and seven events through the same packet reader. The [existing control matcher](../src/session/attempt.ts) checked the assigned session and expected reply. All 146 cut positions of the 145-byte stream, including the two ends, preserved the matching result. A refusal stopped before reading further events. Missing, mismatched and duplicate acknowledgements and events preceding acceptance all required review. These three additional tests bring the replay total to nine on both Node versions. Refusing early events is a conservative lab choice. This experiment does not send a start request.

**Independent comparison** — A thirteenth [simulator check](../scripts/test-simulator-enrollment.mjs) used three separate instances of [the pinned engine](https://github.com/samananias/zkteco-simulator-app/blob/7d561ff8d8498dee93555ec4a46d4f4bc47dd7cd/src/core/engine.ts#L413-L441). Each began with the same two synthetic users and no slots occupied. The mock tracked distinct pairs of UID and slot. The three saves changed different pairs. The SDK observed the same before and after capacity reports and identical user directories across all three runs. All thirteen checks passed with Node 22.23.4 and 24.11.1 on Windows.

Aggregate counts cannot identify the changed slot. A per-user, per-slot observation from an independent source remains necessary. The simulator mock knew the pair internally. No read of template contents or physical device was involved.

## E047 | Sustained enrollment and final verification | 2026-12-30

**Question** — Do repeated interruptions leave an active reader, trigger an extra start or silently clear review? The [in-memory stress script](../scripts/stress-enrollment.mjs) at the time cycled through ten scenarios with a fresh simulated peer for each attempt. It checks a matching result, an uncorrelated error, a lost result, cancellation, silence, refusal, a progress flood, a stalled start, failed restoration and loss of a slot change during restoration.

Two concurrent Windows runs on December 29 each lasted 17,251 seconds. Both exited successfully with strict unhandled rejection handling. Each completed the ten scenarios equally often. The eight scenarios per cycle designed to require review blocked reuse. These counts reflect the chosen cases and do not estimate real-world failure rates.

| Runtime | Attempts | Review required | Calls to read an event | Reader detachments |
| --- | ---: | ---: | ---: | ---: |
| Node 22.23.4 | 198,460 | 158,768 | 5,783,891 | 158,768 |
| Node 24.11.1 | 198,390 | 158,712 | 5,782,848 | 158,712 |

The runs began before the external observation comparison, the simulated busy-mode label change and the frame replay work. They exercised the capture and deadline code from [E042](#e042--bounded-enrollment-events--2026-12-29) and [E043](#e043--enrollment-interruptions--2026-12-29). No sockets, template data or physical devices were used in these runs.

**Verification on December 30** — On Node 22 a 15-second file limit interrupted the [clock helper suite](../test/cli/clock-check.test.js) after six checks. An isolated run finished all seven in 15.77 seconds. The CLI file now has its own 45-second test budget. The helper's device deadline, per-process timeout, single-attempt behavior and the remaining SDK tests' limits are unchanged.

On both Node versions, `npm run verify` passed 194 SDK tests, seven clock CLI tests, 75 lab tests and nine replay tests. Both checked the 68-file package, TypeScript consumers and bundled example. The [source-only demo](../examples/enrollment.mjs), ten UDP tests, fourteen general simulator checks and thirteen separate simulator enrollment experiments also passed on each version. A fresh stress check on the revised coordinator completed 880 attempts in 76 seconds on each runtime, including 704 cases requiring review and 22,292 event reads. The [hardware matrix](#hardware-matrix) remains unchanged.

## E048 | Slot metadata and pending saves | 2026-12-30

**Question** — Can a selected slot be verified without requesting template contents? The [F19 procedure](https://github.com/adrobinoga/zk-protocol/blob/abe68e85f3a0acfc53d27720af29edf79102e6e8/sections/data-user.md#L299-L320) describes a template transfer on success. The [pinned simulator](https://github.com/samananias/zkteco-simulator-app/blob/7d561ff8d8498dee93555ec4a46d4f4bc47dd7cd/src/core/engine.ts#L573-L583) also returns template data for an occupied slot. The [Standalone SDK Development Manual 2.2 Rev. A.3](https://www.scribd.com/document/873502124/ZKTeco-Standalone), p. 106, describes template output from `GetUserTmpExStr`. The installed pyzk 0.9 `get_user_template` in `base.py` lines 1016–1042 reads a chunk into a fingerprint object. Its SHA-256 matched E002. None of those operations is suitable for the lab's metadata-only check. No such read was issued.

**Lab** — Six initial [tests](../lab/slots.test.js) failed with the earlier single occupancy flag. A matching event could be confirmed despite a pending save or a change to another position. [Decision 0031](decisions/0031-slot-metadata.md) now requires an independent complete inventory and explicit pending-work information. Testing all 1,024 inventories against ten selections covered 10,240 combinations. Invalid indices, duplicates, partial lists, unavailable save status and a mutated input array could not authorize a new capture or silently change the baseline.

**Independent simulator** — The [instrumented mock](../scripts/test-simulator-enrollment.mjs) tracked UID and slot in its own set. Each instance had at most one start. The store could distinguish the three changes with identical capacity reports in [E046](#e046--start-acknowledgements-and-aggregate-counts--2026-12-29). While a held save was in progress, cancellation was acknowledged and the slot still appeared empty. Releasing the save made it occupied. With a timer cancelled before any save callback, the observer deliberately reported unknown pending work. Those states came from test instrumentation. The TCP client did not receive a storage snapshot.

**Verification** — On Windows with Node 22.23.4 and 24.11.1, each `npm run verify` passed 194 SDK tests, seven clock CLI tests, 84 lab tests, nine replay tests, 68 package files, both TypeScript consumers and the bundled example. The source demo, ten UDP tests, fourteen general simulator checks and fifteen enrollment comparisons passed on each runtime. The updated twelve-case stress run completed 936 attempts and 24,657 event reads per runtime in 75 seconds. The 780 expected review cases on each runtime blocked another attempt. The earlier sustained runs in [E047](#e047--sustained-enrollment-and-final-verification--2026-12-30) predate this change.

No F18 observation method for complete slot metadata and pending saves has been verified. No physical device or facility system was contacted.

## E049 | Concurrent enrollment | 2026-12-30

**Question** — Can a different coordinator or session start another capture before a prior one is resolved?

**Coordinator experiment** — In [01354d0](https://github.com/Basselalshayeb2/zkteco-protocol-ts/commit/01354d0177b04c469e142f093a2a32f69d7335b6) two simultaneous coordinators sharing one simulated peer both reached dispatch. Both returned unknown after two starts. A newly constructed coordinator could also dispatch again after a lost reply. Three of four [regression cases](../lab/exclusivity.test.js) failed. Under [decision 0032](decisions/0032-enrollment-exclusion.md), the competing coordinator sees busy through final inspection, and a fresh instance respects an outstanding review. A clean rejection permits a later explicit attempt. Independent peers remain usable.

**Simulator experiment** — The [pinned engine](https://github.com/samananias/zkteco-simulator-app/blob/7d561ff8d8498dee93555ec4a46d4f4bc47dd7cd/src/core/engine.ts#L725-L770) checks the stored slot before scheduling a per-session timer. The [sixteenth loopback experiment](../scripts/test-simulator-enrollment.mjs) held the first save inside the mock store and issued a start on a second session for the same synthetic user and slot. The zero flag was used throughout. Both checks saw an empty slot. Both starts were acknowledged. The second callback committed before the first was released. A subsequent start saw the stored slot and was refused.

The mock recorded callback order and slot identifiers only. Two callbacks for the same pair are enough to disprove exclusive scheduling in this simulator. The experiment cannot establish replacement semantics or firmware behavior on an F18. Module-local protection does not extend to separate sessions.

**Verification** — Node 22.23.4 and 24.11.1 each passed 88 lab cases, nine framing checks and 16 enrollment simulator experiments. Each five-minute [stress run](../scripts/stress-enrollment.mjs) completed 3,216 attempts across 12 scenarios. All 3,216 concurrent calls were refused while busy. All 2,680 cases requiring review per runtime remained blocked through a fresh coordinator. No hardware was involved.

## E050 | Final inspection after interrupted setup | 2026-12-30

**Question** — Can the lab skip identity and selected-slot verification when it never sent a start?

**Reproduction** — With [188a728](https://github.com/Basselalshayeb2/zkteco-protocol-ts/commit/188a728055a7e1f48040ab61fd89e780735ace26), change the simulated peer while verification is paused. Occupying another slot required review. Occupying the selected slot, losing the owner or returning an incomplete inventory stopped dispatch but left the review flag clear. The same gap appeared if the caller cancelled during setup and the slot changed during restoration. All four new [regressions](../lab/slots.test.js) failed. One [earlier assertion](../lab/enrollment.test.js) explicitly allowed a conflicting identity after interrupted setup.

**Resolution** — Apply [0031](decisions/0031-slot-metadata.md) to every final inspection with an established baseline. Retain the original reason the attempt stopped. Report failure to verify the identity or empty slot separately and preserve the review block. A clean final inspection after a refused setup still permits another explicit attempt. The [stress script](../scripts/stress-enrollment.mjs) now includes all four cases, each with zero starts, zero event reads and a competing coordinator.

These checks compare synthetic snapshots. A change does not establish who caused it. No hardware observation or public API change is implied.

## E051 | Concurrent user changes | 2026-12-30

**Question** — Can two clients both report a successful change to the same UID and still lose one of their changes?

**Method** — Run `npm run test:simulator:users -- ../zk-test-peer` against the [pinned engine](https://github.com/samananias/zkteco-simulator-app/blob/7d561ff8d8498dee93555ec4a46d4f4bc47dd7cd/src/core/engine.ts#L638-L656). Its handler looks up the UID, checks capacity for a new user and calls the store without an expected prior value. The two concurrent [tests](../scripts/test-simulator-users.mjs) deliberately break the single-writer assumption. Hold the first store callback. Let the second connection finish writing, refreshing and verifying, and read the row again. Release the first callback and let its client verify. Read the directory from the second connection once more. This controls the order without depending on network timing.

| Operation | Second client before release | First client after release | Same second request without overlap |
| --- | --- | --- | --- |
| Create with the same UID and different external IDs | `created`, its own identity visible | `created`, first identity replaces second | `identity-conflict` |
| Rename with the same expected name | `renamed`, its own name visible | `renamed`, first name replaces second | `name-mismatch` |

Both experiments ended with one row and two store writes. The last request in each control reached no write. Node 22.23.4 and 24.11.1 each passed all 14 simulator cases and 56 installed user checks. No device or persistent store was used.

**Interpretation** — A clean full-directory comparison describes that read. A pending write can still replace the result. A third preflight read would move the race to a later point and increase transfer costs. Keep [0024](decisions/0024-user-creation.md) and [0025](decisions/0025-user-rename.md) restricted to a single writer. These tests establish a possible ordering in the simulator with a controlled store. They do not measure its frequency or establish firmware behavior.

## E052 | Delayed user writes after interruption | 2026-12-30

**Question** — Does an unchanged directory after a lost reply establish that a write had no effect?

**Scripted peer** — The [installed-package test](../test/writes/create-user.test.js) closes the connection after receiving one command 8 without sending a reply. The result is `unknown` at `write` with reason `disconnected`. The client opens a fresh session for reads. The first directory is empty. The next contains the exact requested public fields. The peer sees two connections, one write, no refresh and no additional commands from blocked previews or creation attempts. Run [the example](EXAMPLES.md#review-an-interrupted-user-write) to see this sequence.

**Independent simulator** — The [pinned command handler](https://github.com/samananias/zkteco-simulator-app/blob/7d561ff8d8498dee93555ec4a46d4f4bc47dd7cd/src/core/engine.ts#L638-L656) awaits storage before returning its acknowledgement. The [controlled store](../scripts/test-simulator-users.mjs) suspends that callback. Cancel the SDK call after dispatch, await `unknown` at `write` with reason `cancelled`, then read with the same client. Creation shows no row and rename shows the prior name. Release the store and await its commit. Both operations now show the requested user fields. Only one write reached each store. Both previews and the original operation remain blocked before and after the change becomes visible.

**Conclusion** — Neither observation clears the review block. A matching public row omits fields needed to compare the full original record. The example controls the timing and gives no bound on a real device. Node 22.23.4 and 24.11.1 each passed 57 installed user checks, all 16 user simulator experiments and the lost-reply demo. No device was involved.

## E053 | Live event validation during shutdown | 2026-12-30

**Question** — Can a live event with a valid packet checksum receive a success acknowledgement even though its payload is invalid?

**Reproduction** — With [9db14c3](https://github.com/Basselalshayeb2/zkteco-protocol-ts/commit/9db14c3cc24c9aa126f4d9d55ce5008e220eac90), send one event immediately before the unregistration or EXIT reply on loopback. Use a valid 32-byte event, a 36-byte payload on a 32-byte subscription or a 32-byte event dated February 30. Repeat in both acknowledgement modes. All eight invalid cases returned a clean close. In default mode the peer recorded one success acknowledgement for February 30 at each shutdown step. The delivery callback had returned before checking the payload.

**Change** — [Decision 0033](decisions/0033-live-event-shutdown.md) keeps validation ahead of the discard. The [12 stream cases](../test/events.test.js) check the full outgoing command order and pending iterator result. All malformed cases fail close with `unexpected-event` and send zero event acknowledgements. Valid in-flight frames still receive one acknowledgement in send mode and none in omit mode. A [watch regression](../test/watch-attendance.test.js) checks that cleanup failure does not reconnect or leave an abort listener.

**Measurement** — The [loopback stress script](../scripts/stress-events.mjs) can inject two valid events per closing session. An initial run counted 137 acknowledgements against 138 expected when sampled immediately after local close. The final count now waits for the peer socket to close. Both Node 22.23.4 and 24.11.1 passed the 12 stream cases and the watch regression. No terminal behavior during shutdown has been established.

## E054 | Sustained enrollment checks by revision | 2026-12-30

**Method** — Run the [in-memory lab](EXAMPLES.md#offline-enrollment-lab) on Windows x64 under Node 22.23.4 and 24.11.1. Use `npm run stress:enrollment -- 17527` at [01354d0](https://github.com/Basselalshayeb2/zkteco-protocol-ts/commit/01354d0177b04c469e142f093a2a32f69d7335b6) and `npm run stress:enrollment -- 16854` at [9febc6f](https://github.com/Basselalshayeb2/zkteco-protocol-ts/commit/9febc6fe318fd8e1e45fc526b8a38fb9e2ec2a3e). Each run finishes its current cycle. The two revisions ran concurrently in separate processes. Rebuilding each revision reproduced all recorded input hashes.

| Revision | Runtime | Elapsed seconds | Attempts | Required review | Event reads | Readers detached |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| 01354d0 | Node 22 | 17,528 | 187,212 | 156,010 | 5,558,449 | 156,010 |
| 01354d0 | Node 24 | 17,528 | 187,224 | 156,020 | 5,558,963 | 156,020 |
| 9febc6f | Node 22 | 16,854 | 195,952 | 171,458 | 4,361,812 | 122,470 |
| 9febc6f | Node 24 | 16,854 | 195,968 | 171,472 | 4,362,092 | 122,480 |

**Coverage** — The first revision covered 12 scenarios. Only the expanded revision checked the [peer guard](decisions/0032-enrollment-exclusion.md) on every attempt and included the four [interrupted setup cases](#e050--final-inspection-after-interrupted-setup--2026-12-30). In each expanded cycle 14 of 16 attempts deliberately require review. Ten attach an event reader. The four setup interruptions, rejection and stalled start do not. All 391,920 competing calls were blocked. All 342,930 review cases remained blocked through a new coordinator.

All four processes exited successfully. Scenario counts stayed equal within each run. These are scripted outcomes on disposable peers. Review counts do not estimate a failure rate on a terminal. No socket, hardware or biometric material was used.

## E055 | Sustained attendance shutdown checks | 2026-12-30

**Method** — At [a20c068](https://github.com/Basselalshayeb2/zkteco-protocol-ts/commit/a20c0680402d4c2d5beea423dae28087234f8307) run `npm run build` then `npm run stress:events -- 16000 50 --during-close` on Windows x64. The [loopback script](../scripts/stress-events.mjs) splits batches of eight numbered events at varying byte boundaries. Each session ends with one extra valid event before the unregistration reply and another before the EXIT reply. The script waits for the peer to close before comparing counts.

| Runtime | Seconds | Connections | Delivered in order | During close | Acknowledgements | Final sockets / abort listeners |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Node 22.23.4 | 16,000 | 18 | 2,027,808 | 36 | 2,027,844 | 0 / 0 |
| Node 24.11.1 | 16,000 | 18 | 2,027,792 | 36 | 2,027,828 | 0 / 0 |

Both processes exited successfully. The difference between acknowledgements and deliveries was exactly two per session, as expected from [0033](decisions/0033-live-event-shutdown.md). This shows why an application cannot use transport acknowledgement totals as a count of received scans. [E053](#e053--live-event-validation-during-shutdown--2026-12-30) covers malformed frames separately. These runs exercised valid events and default acknowledgement mode on loopback. They cannot establish firmware behavior or application persistence.

## E056 | Installed attendance regressions | 2027-01-01

**Question** — Can the installed archive detect the shutdown problem from [E053](#e053--live-event-validation-during-shutdown--2026-12-30) through its public exports alone?

**Method** — The [package check](../scripts/check-package.mjs) installs the local archive in a temporary consumer. Copy the [stream](../test/events.test.js) and [watch](../test/watch-attendance.test.js) tests and their synthetic loopback fixtures into that consumer. They import the installed SDK and core by package name. Keep the [internal backpressure assertion](../test/event-reader.test.js) in the source suite because it needs direct access to the internal event reader. Neither the tests nor fixtures ship in the archive.

**Negative control** — Build and pack [9db14c3](https://github.com/Basselalshayeb2/zkteco-protocol-ts/commit/9db14c3cc24c9aa126f4d9d55ce5008e220eac90) in an isolated directory and run the current 50 public tests against that installation. On both Windows x64 runtimes, 41 passed and exactly nine failed. The failures were the eight malformed event cases during unregistration or EXIT, plus watch cleanup after a malformed event. This comparison used a local build of the older commit. It made no registry requests.

**Current result** — With the SDK fix from [a20c068](https://github.com/Basselalshayeb2/zkteco-protocol-ts/commit/a20c0680402d4c2d5beea423dae28087234f8307), Node 22.23.4 and 24.11.1 each passed all 50 installed attendance checks under `npm run verify`. The separate `npm run verify:users` installation passed 107 checks per runtime, including the same 50 and 57 user checks. Both installations retained 68 archive files, both TypeScript consumers and the clock demo. No version was published. These are local loopback results.

## E057 | Attendance shutdown release candidate | 2027-01-01

**Scope** — Rehearse `0.2.0-alpha.1` with the [shutdown fix](#e053--live-event-validation-during-shutdown--2026-12-30) and [installed attendance checks](#e056--installed-attendance-regressions--2027-01-01). The source manifest remains private. Remove only the private flag in a separate package copy, then pack with lifecycle scripts disabled. The npm dry run used public access and the `alpha` tag.

**Archive comparison** — The 39,177-byte candidate has SHA-256 `a24da273003d78e02a7ce024287026421208c457fcf1979cec94cab734f723df`. Compare the extracted files with the [verified previous archive](#e041--user-management-prerelease--2026-12-29). All 68 paths and all 31 TypeScript declaration files match. Only `dist/sdk/attendance-stream.js`, the manifest, README and API guide changed. The export map, Node minimum and dependency lists are unchanged.

**Rehearsal** — On Windows x64, install the candidate in a fresh temporary project and in another project after installing the exact previous archive. Repeat on Node 22.23.4 and 24.11.1. All four installations matched the 68 staging files byte for byte. Each passed the clock demo, 107 installed tests and 16 user simulator experiments. The 107 include the 50 public attendance checks.

Both runtimes also passed 207 library tests, seven CLI tests, 92 lab tests, nine enrollment replays, ten UDP tests, 14 general simulator comparisons and 16 enrollment simulator experiments. The [enrollment demo](EXAMPLES.md#offline-enrollment-lab) ran on both. All checks used local disposable peers or synthetic data. Physical terminal support remains unverified.

## E058 | Attendance shutdown prerelease | 2027-01-01

[Commit a9fb75e](https://github.com/Basselalshayeb2/zkteco-protocol-ts/commit/a9fb75e9db311e9141ad75aa804dcc9f86cb6f5a) passed the [main checks](https://github.com/Basselalshayeb2/zkteco-protocol-ts/actions/runs/53061351070) and [separate opt-in run](https://github.com/Basselalshayeb2/zkteco-protocol-ts/actions/runs/53061387377). The [tag checks](https://github.com/Basselalshayeb2/zkteco-protocol-ts/actions/runs/53144489393) and [opt-in tag checks](https://github.com/Basselalshayeb2/zkteco-protocol-ts/actions/runs/53144528217) passed on Windows and Ubuntu, each with Node 22 and 24. The default runs skipped synthetic user writes. The separate runs included them on all four combinations.

**GitHub** — Rebuilding from the tagged source reproduced the exact [candidate](#e057--attendance-shutdown-release-candidate--2027-01-01). Anonymous downloads of the [archive](https://github.com/Basselalshayeb2/zkteco-protocol-ts/releases/download/v0.2.0-alpha.1/zkteco-protocol-ts-0.2.0-alpha.1.tgz) and [checksums](https://github.com/Basselalshayeb2/zkteco-protocol-ts/releases/download/v0.2.0-alpha.1/SHA256SUMS.txt) matched the staged files. The archive is 39,177 bytes with SHA-256 `a24da273003d78e02a7ce024287026421208c457fcf1979cec94cab734f723df`. Fresh installations from the GitHub URL on Windows x64 with Node 22.23.4 and 24.11.1 each matched all 68 files. The clock demo, 107 installed tests and 16 user simulator experiments passed on each runtime. No physical terminal was involved.

**npm** — The [npm release](https://www.npmjs.com/package/zkteco-protocol-ts/v/0.2.0-alpha.1) moved `alpha` to `0.2.0-alpha.1` and left `latest` at `0.1.0-alpha.0`. The first install saw a cached 404 for the tarball after the version appeared in the registry. After that entry expired, the standard registry URL returned the same archive as GitHub. Its SHA-256 matched the value above and its SHA-512 matched the registry integrity value `sha512-Vc/nec7DvjKsYoL2I0mlfxzGrzNhJm/5rSkMVfofmATAzCDf3VAFnf6ZRoQXNmZKevXL9eutSXKvneVqwgOPcA==`. With separate empty caches, Node 22.23.4 installed `zkteco-protocol-ts@alpha` and Node 24.11.1 installed `zkteco-protocol-ts@0.2.0-alpha.1`. Both installations matched all 68 files, ran the clock example and passed 107 installed tests and 16 user simulator comparisons.

## E059 | Count-based layout inspection and redacted reports | 2027-01-01

**Question** — How much can we learn about the layout without guessing or printing a record?

The [supported layouts](decisions/0012-records-and-transfers.md) and [capacity fields](decisions/0018-device-info.md) supply independent inputs. In [synthetic tests](../test/layout.test.js), the same 80 bytes suggest three different attendance layouts with counts 2, 5 and 10. The same 504 user bytes suggest 72-byte rows with count 7 or 28-byte rows with count 18. Even deliberately invalid row contents can produce a candidate. The [width check](decisions/0034-compatibility-diagnostics.md) establishes no field meanings.

The [TCP checks](../test/layout.test.js) stopped on changed or inconsistent counts, skipped transfers for empty or excessive counts, released the buffered dataset before checking again and sent no retry on cancellation. The [pinned peer](SIMULATORS.md) with one synthetic row per dataset returned candidates `user72` and `attendance40`. [CLI tests](../test/cli/diagnose.test.js) check explicit approval, redaction of synthetic labels, counters, IDs and addresses, challenge handling, explicit layouts, both live ACK modes, silence, invalid calendar fields and failed shutdown. No terminal was contacted.

## E060 | Indexed voice requests | 2027-01-01

**Documented** — The [2006 manual](https://www.scribd.com/document/54798939/Communication-Protocol-Manual-CMD), command table and §2 CMD_TESTVOICE, p. 9, lists 1017 and distinguishes indexed playback from a chip-specific address and length. It leaves the portable index width and model mapping unresolved.

**Compared offline** — [pyzk test_voice](https://github.com/fananimi/pyzk/blob/1af361a00a662fafa56700e6bc5806afe0199c3c/zk/base.py#L776-L845) uses native unsigned integer packing. The [disconnected recorder](../scripts/compare-pyzk-voice.py) checks SHA-256 for E002 pyzk 0.9 base.py and const.py. On Windows with Python 3.10 it recorded 1017 and payloads `00000000`, `0a000000`, `37000000` and `78563412` for 0, 10, 55 and 0x12345678, each with both simulated statuses. The last case tests byte order only.

**Negative control** — The [pinned handler](https://github.com/samananias/zkteco-simulator-app/blob/7d561ff8d8498dee93555ec4a46d4f4bc47dd7cd/src/core/engine.ts#L798-L808) accepted empty, single-byte and four-byte requests. Both [simulator tests](../scripts/test-simulator-voice.mjs) and eight [loopback checks](../test/writes/voice.test.js) passed. This covers encoding, correlation, refusal and uncertainty handling. The peer cannot validate the variant or audible effect. See [decision 0035](decisions/0035-indexed-voice.md).

## E061 | Coordinated enrollment with a simulator store | 2027-01-01

**Disconnected comparison** — The [recorder](../scripts/compare-pyzk-enrollment.py) with E002 pyzk 0.9 base.py lines 1172–1200 passed five selection checks and the seven E045 cases. With no visible ID, pyzk picked the first duplicate UID and declined a missing UID. With an explicit PIN, it sent a start without looking up a mismatched UID. TCP preserved `000007` and sent flag 1. UDP represented both `000007` and `7` as the same integer. The five selection checks stop at the send boundary or earlier. Preserve the exact pair and decline ambiguous targets.

**Observed in isolation** — The [pinned engine](https://github.com/samananias/zkteco-simulator-app/blob/7d561ff8d8498dee93555ec4a46d4f4bc47dd7cd/src/core/engine.ts#L696-L782) defaults an omitted overwrite flag to 1. A timer saves to the mock and emits an internal notification. Its [network event path](https://github.com/samananias/zkteco-simulator-app/blob/7d561ff8d8498dee93555ec4a46d4f4bc47dd7cd/src/core/engine.ts#L328-L349) handles attendance. The [22 simulator experiments](../scripts/test-simulator-enrollment.mjs) passed, including six coordinating the lab with a separate TCP directory read, mask changes, capture control and store metadata. The [restricted encoder](../lab/enrollment-start.ts) always supplies flag 0.

| Observation | Coordinator outcome |
| --- | --- |
| Ambiguous identity or occupied slot | Stop before registration |
| Save without an injected result | Timeout, occupied, review required |
| Matching replay and settled save | Confirmed in lab |
| Wrong-slot replay and settled save | Unknown, occupied, review required |
| Matching replay or cancellation during held save | Unknown, still pending after cleanup, later occupied, retry blocked |

**Limits** — The lab supplies the result frames, bookkeeping for mode and mask, and independent store visibility. No firmware event or real slot data was observed. See [decision 0036](decisions/0036-coordinated-enrollment.md).

## E062 | UDP cancellation and delayed answers | 2027-01-01

**Loopback only** — All 15 [datagram tests](../scripts/test-udp.mjs) passed. The driver now enforces the one-exchange policy in [decision 0022](decisions/0022-udp-experiment.md). It refuses concurrent use, session changes, equal or decreasing reply IDs and wrap on one socket. A pre-aborted request sent no datagram. In the delayed-reply case the server triggered cancellation before answering. A separate observer received the valid matching bytes after cancellation, while the driver removed its listeners and refused another send. Repeated unrelated traffic every 5 ms could not renew a 250 ms budget.

**Limits** — The clock profile permits 8–12 bytes including the header. No experiment established a safe delay before operating-system port reuse, uniqueness of firmware-assigned sessions, support for bulk datagrams or a need for UDP on the target. [E061](#e061--coordinated-enrollment-with-a-simulator-store--2027-01-01) shows a transport-specific identity difference in pyzk. Keep transport selection explicit and the SDK TCP-only.

## E063 | Pre-hardware verification | 2027-01-01

**Scope** — Windows, Node 22.23.4 and 24.11.1. Tested source and package inputs recorded in 2d86a55, including layout inspection (5cc0484), indexed voice (955c59d), coordinated enrollment (4e48001) and UDP (af08553). All counts below are per runtime. Installed suites overlap. No remote CI run or release is implied.

| Check | Result on each runtime |
| --- | --- |
| `npm run verify` | 215 library, 13 CLI, 94 lab, 9 replay and 58 installed tests passed |
| `npm run verify:users` and `npm run verify:voice` | 115 and 66 installed tests passed, including their common 58 cases |
| Installed archive | 70 expected files, both TypeScript consumers compiled, loopback demo passed |
| [Pinned simulator](SIMULATORS.md) at 7d561ff8d8498dee93555ec4a46d4f4bc47dd7cd | 15 general, 22 enrollment, 16 user and 2 voice tests passed |
| `npm run test:udp` | 15 loopback cases passed |
| `scripts/stress-reads.mjs`, `scripts/stress-recovery.mjs` | 65,666 commands, 127 ranges, two releases, 100,000 attendance rows and 58,254 users. Both 100 consecutive interruptions and 600 fresh subscriptions passed |
| `scripts/stress-enrollment.mjs 8` | 112 synthetic attempts across 16 scenarios, 98 reviews, 700 reads and 70 detachments |

Two short `scripts/stress-events.mjs 2 5` runs per runtime exercised ordinary delivery and `--during-close`. Node 22 delivered 2,456 and 2,424 events. Node 24 delivered 2,544 and 2,536. Each shutdown run acknowledged eight additional events. Final socket and abort listener counts were zero. These are regression checks. See E055 for sustained runs.

Clock, information, attendance, recovery, preview, user write, voice and enrollment examples ran on synthetic peers. The Python comparisons in E060 and E061 ran disconnected. The [device checklist](HARDWARE-READINESS.md) separates reproducible local outcomes from questions that require an authorized terminal.

## E064 | Record layout and voice prerelease | 2027-01-02

**Source** — [Commit 0d30760](https://github.com/Basselalshayeb2/zkteco-protocol-ts/commit/0d307608168526bbd039eabdbf3975ddb152e313) passed the [main workflow](https://github.com/Basselalshayeb2/zkteco-protocol-ts/actions/runs/53219920823), [tag workflow](https://github.com/Basselalshayeb2/zkteco-protocol-ts/actions/runs/53220114279) and [opt-in tag workflow](https://github.com/Basselalshayeb2/zkteco-protocol-ts/actions/runs/53220114278) on Windows and Ubuntu, each with Node 22 and 24. The opt-in workflow ran both synthetic user writes and indexed voice checks on all four combinations.

**Local rehearsal** — A clean Git archive on Windows with Node 22.23.4 and 24.11.1 passed `verify`, `verify:users`, `verify:voice`, the enrollment demo, 15 UDP cases and 55 pinned simulator checks on each runtime. The source manifest remains private. The isolated package copy omits the private flag. Relative to the E058 archive, the only new paths are the indexed voice module and its declaration. The npm dry run used public access and the `alpha` tag.

**Publication** — The [GitHub download](https://github.com/Basselalshayeb2/zkteco-protocol-ts/releases/download/v0.2.0-alpha.2/zkteco-protocol-ts-0.2.0-alpha.2.tgz) and [checksum](https://github.com/Basselalshayeb2/zkteco-protocol-ts/releases/download/v0.2.0-alpha.2/SHA256SUMS.txt) matched the staged files. The [npm release](https://www.npmjs.com/package/zkteco-protocol-ts/v/0.2.0-alpha.2) moved `alpha` to `0.2.0-alpha.2` and left `latest` at `0.1.0-alpha.0` after a short registry delay. Both 42,045-byte archives have SHA-256 `fc58f7d8a1f3de28b67f4afdfde0f315368470528dcc9edb4a14c254487ce4e3`. The npm archive also matched registry integrity `sha512-uCzIM8IvQHg9kcjISzRPCz3Y1/ak+gqOGJcw/vcLEwYQ24tru8Ek+0YlzhFTqfmZqtSNz2KT1FkjDjad/yfxHA==`.

**Consumption** — On each runtime, upgrade from the previous local archive, install from the public GitHub URL and install from npm in separate directories with empty caches. Node 22 used `@alpha` and Node 24 used the exact npm version. Each of the six installations matched all 70 files, ran the clock demo and passed 123 installed tests and 16 user simulator checks. The simulator used the compiler from the clean source checkout. All peers were synthetic. No physical terminal was involved.

## Hardware matrix

The [first clock check](CLOCK-CHECK.md) remains pending explicit device and operation approval.

| Model | Firmware | Transport | Operation | Status | Evidence |
| --- | --- | --- | --- | --- | --- |
| F18 | Unknown | Unverified | Read device time | Pending | E001–E011 and E030 are offline only |
| F18 | Unknown | Unverified | Read device information | Pending | E024 is offline only |
| F18 | Unknown | Unverified | Connection authentication | Pending | E025 is offline only |
| F18 | Unknown | Unverified | Read users and attendance | Pending | E012 is synthetic only |
| F18 | Unknown | Unverified | Live attendance | Pending | E013, E020, E022, E027, E040, E053, E055 and E056 are offline only |
| F18 | Unknown | Unverified | Preview user changes | Pending | E038 is offline only |
| F18 | Unknown | Unverified | Create ordinary user | Pending separate approval | E033, E051 and E052 are offline only |
| F18 | Unknown | Unverified | Rename existing user | Pending separate approval | E035, E040, E051 and E052 are offline only |
| F18 | Unknown | Unverified | Enrollment | Lab only | E014, E028, E037, E042–E050, E054 and E061 are offline only |
| F18 | Unknown | Unverified | Indexed voice | Experimental | E060 covers command status only |

## Adding evidence

Assign a stable ID. Record the date, precise claim, source revision or page, method, expected and actual outcomes, alternative explanations and remaining questions. Distinguish documented statements, implementation observations, synthetic tests and hardware observations. Include model, firmware, transport and operation for hardware. Keep disagreements visible and link the regression test when one exists. Exclude real member data and device identifiers.
