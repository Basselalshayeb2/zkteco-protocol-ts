# 0023 | Send short TCP control writes promptly

Accepted for offline use, 2026-12-24. See [E031](../EVIDENCE.md#e031--short-tcp-writes--2026-12-24).

Enable [TCP_NODELAY](https://github.com/nodejs/node/blob/v22.23.4/doc/api/net.md#socketsetnodelaynodelay) on the SDK socket before connecting. A live protocol acknowledgement can be followed by unregistration and EXIT in quick succession. Waiting for transport acknowledgements of prior small writes can slow that exchange. The change leaves application-level acknowledgements, checksums, socket backpressure and deadlines in place.

Increasing the stress-test timeout would leave latency unchanged. Changing only the simulator would hide a delay the client can influence. We can control only the client side at deployment. Keep the stress peer and the original budget unchanged. TCP still provides a byte stream, and the wire decoder must continue handling partial and combined frames.

Sending small requests promptly can increase packet count. Revisit with measurements of bandwidth, power use or performance on an approved device and network. Loopback timings do not predict terminal performance.
