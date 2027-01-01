# Compatibility checks

Follow the [hardware readiness checklist](HARDWARE-READINESS.md) to distinguish a decoded reply from verified device behavior. These tools run from a source checkout. They never search the network, post reports, switch transports or change records. Run `npm run verify` for offline tests. The diagnostics below require an explicitly designated isolated terminal and approval for the selected operation. First complete the [single clock check](CLOCK-CHECK.md). A new connection can interrupt another integration.

## Run one authorized operation

Use the approved literal IP and port privately in the process environment (`ZK_TEST_HOST` and optional `ZK_TEST_PORT`, default 4370). Do not put an endpoint or a communication key in the arguments. There is no credential input. Stop if authentication is required. Build the checkout first with `npm run build`.

Choose one row per approval. Run `npm run diagnose -- --approved-read <selection>` for read operations. Use a single selection in place of the placeholder.

| Selection | Observation | Data handled privately |
| --- | --- | --- |
| `firmware`, `model`, `platform` | One label decoded | The requested text |
| `capacity` | Capacity response decoded | Storage counters |
| `users`, `attendance` | [Width candidate](API.md#inspect-a-record-layout) or reason for uncertainty | Counters and potentially the whole dataset |
| `user72`, `user28` | Explicit user decode with UTF-8 names | Entire directory including sensitive fields on the wire |
| `attendance40`, `attendance16`, `attendance8` | Explicit stored history decode | Entire attendance history |

For a separately authorized live observation use `npm run diagnose -- --approved-live event32 send`, replacing the layout only with the known event width. The supported choices are `event12`, `event32`, `event36` and `event52`. Use `omit` only with independent evidence the peer rejects event acknowledgements. Registration, one iterator pull and normal unregistration use a dedicated TCP connection. More events can arrive and be acknowledged in the same batch. The observation window is five seconds after registration. Silence is inconclusive. Setup and cleanup have their own five-second budgets.

## Read the report

For JSON alone run `node scripts/diagnose.mjs` with the same arguments after building. Exit 0 means the selected observation completed with a decoded value, received event or width candidate, and close returned. Exit 1 means an inconclusive observation or failure. Exit 2 indicates no usable report. The output shows the source manifest version and a short Git revision when available. A modified checkout may differ from the published version.

The close field records what the SDK returned. It cannot certify remote cleanup after an interruption. If cleanup failed, stop and check the terminal. The tool omits addresses, serials, returned labels, counters, timestamps, identifiers, packet data and exception text. The underlying TCP session still carries private data. Keep the environment and terminal logs private.

Inspect the JSON before sharing it in the [compatibility template](../.github/ISSUE_TEMPLATE/compatibility.md). Add the model and firmware manually only if safe to share. Report one operation per issue. A width candidate does not establish a correct ID mapping, valid dates or verified firmware support.
