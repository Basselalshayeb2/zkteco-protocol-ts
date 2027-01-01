---
name: Device or simulator compatibility
about: Report one operation that worked or behaved differently
title: "[Compatibility] "
---

Please use synthetic examples only. Leave out serial numbers, addresses, real identifiers, names, credentials, device captures and biometric material. See SECURITY.md for sensitive issues.

## Environment

- SDK revision and Node version
- Device model and firmware, or simulator name and exact revision
- Transport, operation and selected record layout
- For live events, ACK mode and how many events arrived before interruption
- If comparing libraries, exact versions and the last successful step for each

If you already ran a [single-operation diagnostic](https://github.com/Basselalshayeb2/zkteco-protocol-ts/blob/main/docs/COMPATIBILITY.md), include only its reviewed JSON. Leave endpoints and terminal logs private. Label any layout candidate as unconfirmed.

## Observation

What did you expect? What happened? Include any SDK error code and whether the operation completed. State which parts you observed directly.

## Reproduction

Give the smallest safe example using made-up data. Mention whether a local scripted peer reproduces it. Please avoid running extra device operations solely to complete this report.
