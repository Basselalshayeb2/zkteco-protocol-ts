# 0015 | Invite feedback on a read-only alpha

Accepted for local preparation, 2026-12-20.

Prepare a source snapshot and an installable npm tarball while hardware is unavailable. Use `0.1.0-alpha.0` as a local candidate version. Keep the package private until a separate distribution decision. Include the SDK, core, declarations, API reference, security guidance and clock demo in the npm artifact. Keep development tools, test fixtures and the enrollment model in the source checkout.

Waiting for hardware would delay feedback on the API, independent codecs and build. Claiming production readiness would overstate what loopback tests establish. Each compatibility report must identify the peer, revision, operation and layout. The [simulator comparison](../SIMULATORS.md) records disagreements explicitly.

Do not silently relax validation to make a simulator pass. A second transfer format needs a bounded decoder and evidence for the entire exchange. An unexpected reply to an event acknowledgement needs a correlation rule before it can safely be ignored. Revisit once independent observations support either behavior.

Review the candidate again before public distribution, a device-support claim or a breaking API change. Application-specific migrations stay outside the SDK.
