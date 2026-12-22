# Security and sensitive reports

This project is an experimental alpha. Physical device compatibility remains unverified.

Use [GitHub private vulnerability reporting](https://github.com/Basselalshayeb2/zkteco-protocol-ts/security/advisories/new) to contact the maintainer. If you cannot access the form, request a private channel without disclosing sensitive details. Do not post device captures or operational information publicly.

Include the affected revision, entry point, expected behavior, observed effect and a minimal synthetic test. Omit real device identifiers, addresses, enrollment data, names, attendance records and credentials.

The TCP implementation sends and receives protocol bytes without transport encryption. Its checksum detects some transmission errors. It cannot authenticate a peer. Authentication challenges stop the client. Never treat a successful acknowledgement as evidence that the remote system is trustworthy.

Treat all returned records and event streams as sensitive. The project examples use synthetic data only. Unexpected unsolicited traffic, dropped connections and queue overflow require investigation before resuming event consumption.
