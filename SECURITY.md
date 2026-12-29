# Security and sensitive reports

This project is an experimental alpha. Physical device compatibility remains unverified.

Use [GitHub private vulnerability reporting](https://github.com/Basselalshayeb2/zkteco-protocol-ts/security/advisories/new) to contact the maintainer. If you cannot access the form, request a private channel without disclosing sensitive details. Do not post device captures or operational information publicly.

Include the affected revision, entry point, expected behavior, observed effect and a minimal synthetic test. Omit real device identifiers, addresses, enrollment data, names, attendance records and credentials.

The TCP implementation sends and receives protocol bytes without transport encryption. Its checksum detects some transmission errors. It cannot authenticate a peer. Never treat a successful acknowledgement as evidence that the remote system is trustworthy.

Starting in `0.1.0-alpha.2`, the SDK answers a CONNECT challenge only if the caller supplies `commKey`. This authorizes a client to a terminal and provides no server authentication. Use only a trusted, explicitly authorized endpoint on an isolated network. A peer can accept CONNECT without requesting authentication, even when a key was supplied.

Keep the key, original options object, serial numbers, authentication messages and network traces out of logs and issue reports. Obtain credentials from a private application-managed source. Never embed them in client-side bundles. Closing the client drops its reference to the key. JavaScript cannot guarantee erasure of every copy. Stop on rejection and confirm the configuration independently.

Keep creation and rename disabled outside an isolated test peer with a single writer. Both send unconditional full-row writes. A rename retransmits any existing credential bytes in cleartext. Concurrent changes may be overwritten. Readback can detect some side effects only after they happen. On an unknown result stop writes, preserve the unresolved outcome privately across process restarts and reconcile the directory before proceeding. Never replay a write automatically.

Treat all returned records and event streams as sensitive. The project examples use synthetic data only. Unexpected unsolicited traffic, dropped connections and queue overflow require investigation before resuming event consumption.
