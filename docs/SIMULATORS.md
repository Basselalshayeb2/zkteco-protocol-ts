# Testing with a simulator

A peer written independently can expose a shared assumption in our encoder and tests. Only a physical terminal can establish support for its model and firmware.

## Choose a peer

- `npm run demo` and `npm run demo:attendance` start deterministic loopback peers. They use no external source or device.
- The [optional comparison](../scripts/test-simulator.mjs) uses the [standalone TCP simulator](https://github.com/samananias/zkteco-simulator-app/tree/7d561ff8d8498dee93555ec4a46d4f4bc47dd7cd). It exercises a different packet parser, checksum implementation, time codec and command handler.
- [Another simulator's binary mode](https://github.com/chumam2050/zksimulator/blob/0291efd8b4430913c08a78b805ec955fefca2a87/README.md#L118-L171) documents its own framing and JSON payloads. We excluded it from byte-level comparison. A service that emulates HTTP push alone cannot exercise the standalone TCP client.

## Run the optional comparison

Use a separate, trusted checkout. This test executes third-party code locally. Review it before running. The revision check prevents accidental version drift and does not sandbox that code. Run these commands in the SDK source directory after `npm ci`.

```sh
git clone --no-checkout https://github.com/samananias/zkteco-simulator-app.git ../zk-test-peer
git -C ../zk-test-peer checkout --detach 7d561ff8d8498dee93555ec4a46d4f4bc47dd7cd
npm run test:simulator -- ../zk-test-peer
```

The runner compiles the peer's protocol engine in a temporary directory with this project's TypeScript compiler. It starts the engine on an ephemeral port at 127.0.0.1 with strict inbound checks, classic outgoing checksums, a fixed UTC clock, synthetic rows, an in-memory event bus and a minimal test store. It does not install the simulator's dependencies, start its UI or use persistent records. The test only runs when called explicitly. Third-party source is excluded from the SDK and its npm artifact.

## Interpret the results

The five cases include two expected incompatibilities. A green run means the observed behavior matches the table.

| Case | Expected observation |
| --- | --- |
| Direct clock, users and history | One session reads February 29, 2024 at 10:20:30, UID 42 and user ID `000007` with `user72` and `attendance40` |
| Authentication challenge | `auth-required` ends setup |
| Injected clock refusal | `device-rejected` followed by a successful read on a new session after removing the fault |
| Chunked user read | `bad-transfer` on the simulator's nine-byte offer |
| Live attendance | One `event32` reaches the consumer. The simulator treats command 2000 as unhandled. The next iterator call rejects with `unexpected-event` |

### Why the discrepancies matter

The [simulator transfer handler](https://github.com/samananias/zkteco-simulator-app/blob/7d561ff8d8498dee93555ec4a46d4f4bc47dd7cd/src/core/engine.ts#L518-L573) emits direct DATA or a nine-byte offer followed by chunks with an eight-byte prefix. The SDK's buffered path expects a 13-byte offer with two matching sizes. Accepting the shorter offer alone would still leave incompatible range payloads. We keep the [existing transfer policy](decisions/0012-records-and-transfers.md).

The [event encoder](https://github.com/samananias/zkteco-simulator-app/blob/7d561ff8d8498dee93555ec4a46d4f4bc47dd7cd/src/protocol/records.ts#L116-L129) writes a two-byte verification field. With verification 2 and state 1, our decoder reports verification 2 and punch 0 for the live event. The separate history row reports punch 1. The [command dispatcher](https://github.com/samananias/zkteco-simulator-app/blob/7d561ff8d8498dee93555ec4a46d4f4bc47dd7cd/src/core/engine.ts#L276-L308) replies to the client's event ACK with an unknown-command reply. The test confirms the unhandled command number and subsequent interruption. The SDK cannot assume an unsolicited control reply is safe to discard.

Preserve these cases when adding variants. Record the tested revision, packet structure, cleanup and uncertainty in the [evidence log](EVIDENCE.md).
