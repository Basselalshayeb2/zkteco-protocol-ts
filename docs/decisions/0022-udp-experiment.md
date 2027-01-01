# 0022 | Keep the datagram experiment outside the SDK

Accepted for loopback only, 2026-12-24. See [E029](../EVIDENCE.md#e029--datagram-clock-experiment--2026-12-24).

Test one unwrapped inner packet per UDP datagram with the existing protocol core. The local driver binds to loopback, connects to a freshly allocated peer port, permits one exchange in flight and checks reply and session IDs. It ignores valid packets with unrelated IDs. A malformed datagram from the configured peer ends this experiment. Loss expires the original deadline. A split packet cannot be assembled across datagrams. No message is retransmitted.

A stream adapter would obscure message boundaries. Automatically falling back from TCP could repeat a request against a different service, especially after an ambiguous failure. Keep the public SDK TCP-only. A production UDP design needs a demonstrated device use case, proof of reply correlation on the intended firmware, limits on datagram size and a policy for delayed duplicate packets after session or reply ID reuse. The loopback clock experiment does not answer those questions.

## Follow-up, 2027-01-01

The [expanded experiment](../EVIDENCE.md#e062--udp-cancellation-and-delayed-answers--2027-01-01) enforces strictly increasing reply IDs in a single session. Retire the socket on exit or any failed exchange after dispatch. A cancellation before dispatch leaves it available. Keeping a short cache of answers would require an unsupported maximum packet lifetime. Retiring a socket also cannot prevent eventual operating-system port reuse. Revisit with an identified device use case and measured session behavior.
