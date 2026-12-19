# Security and sensitive reports

This is an experimental local project. No maintained release or public reporting service exists yet. Before release, the maintainer needs to enable a private reporting channel and verify that it works.

If you encounter a concern, use an established private channel with the maintainer. If no such channel is available, request one without disclosing sensitive details. Do not post device captures or operational information publicly.

Include the affected revision, entry point, expected behavior, observed effect and a minimal synthetic test. Omit real device identifiers, addresses, enrollment data, names, attendance records and credentials.

The TCP implementation sends and receives protocol bytes without transport encryption. Its checksum detects some transmission errors. It cannot authenticate a peer. Authentication challenges stop the client. Never treat a successful acknowledgement as evidence that the remote system is trustworthy.

Treat all returned records and event streams as sensitive. The project examples use synthetic data only. Unexpected unsolicited traffic, dropped connections and queue overflow require investigation before resuming event consumption.
