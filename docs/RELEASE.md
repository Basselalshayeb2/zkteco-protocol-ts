# Release status and verification

## 0.2.0-alpha.2 record layout inspection and indexed voice

Install the [npm prerelease](https://www.npmjs.com/package/zkteco-protocol-ts/v/0.2.0-alpha.2) with `npm install zkteco-protocol-ts@0.2.0-alpha.2`. At publication `alpha` selected this version and `latest` stayed on `0.1.0-alpha.0`. The [GitHub prerelease](https://github.com/Basselalshayeb2/zkteco-protocol-ts/releases/tag/v0.2.0-alpha.2) includes the same archive and checksum. Both archives have SHA-256 `fc58f7d8a1f3de28b67f4afdfde0f315368470528dcc9edb4a14c254487ce4e3`. See [release verification](EVIDENCE.md#e064--record-layout-and-voice-prerelease--2027-01-02).

The [readiness checklist](HARDWARE-READINESS.md) covers the operating limits and required device evidence. The two additive API changes are `inspectRecordLayout` and opt-in `playVoice`. Existing callers retain explicit layouts and default to no voice requests. No hardware enrollment API or UDP transport is included. The source diagnostics and enrollment lab remain outside the npm archive.

Use `npm run verify:users` and `npm run verify:voice` separately to test the installed package on synthetic peers. The manual workflow inputs `include_user_writes` and `include_voice` default to false. Normal CI includes no prompt or directory write check against a device.

## 0.2.0-alpha.1 live attendance shutdown

The [GitHub prerelease](https://github.com/Basselalshayeb2/zkteco-protocol-ts/releases/tag/v0.2.0-alpha.1) includes the verified archive and checksum. Install the exact archive with `npm install https://github.com/Basselalshayeb2/zkteco-protocol-ts/releases/download/v0.2.0-alpha.1/zkteco-protocol-ts-0.2.0-alpha.1.tgz`. Its SHA-256 is `a24da273003d78e02a7ce024287026421208c457fcf1979cec94cab734f723df`. See the [release checks](EVIDENCE.md#e058--attendance-shutdown-prerelease--2027-01-01).

Install the [npm release](https://www.npmjs.com/package/zkteco-protocol-ts/v/0.2.0-alpha.1) with `npm install zkteco-protocol-ts@0.2.0-alpha.1`. At publication `alpha` selected this version and `latest` stayed on `0.1.0-alpha.0`. The npm and GitHub archives have identical SHA-256 digests.

The [candidate verification](EVIDENCE.md#e057--attendance-shutdown-release-candidate--2027-01-01) covers clean installations and upgrades on Node 22 and 24.

**Upgrade from `0.2.0-alpha.0`.** There are no changes to method signatures, exports, runtime dependencies or the Node.js 22 minimum. Await `close()` on both `AttendanceStream` and `AttendanceWatch`. Also handle errors when breaking out of a `for await` loop because that path closes the subscription.

If a malformed attendance payload arrives while the SDK waits for unregistration or EXIT, shutdown now rejects with `unexpected-event` and sends no event acknowledgement. Earlier builds could return success for that sequence. Treat the interruption as a possible gap. Avoid automatically restarting a watch after a protocol error. A valid event arriving during close can still receive a transport acknowledgement without reaching your application.

See [the shutdown decision](decisions/0033-live-event-shutdown.md), [loopback evidence](EVIDENCE.md#e053--live-event-validation-during-shutdown--2026-12-30) and [installed-package regression check](EVIDENCE.md#e056--installed-attendance-regressions--2027-01-01). The SDK remains experimental. Enrollment stays in the source-only lab. No physical device compatibility has been verified.

## 0.2.0-alpha.0 user management preview

The [GitHub prerelease](https://github.com/Basselalshayeb2/zkteco-protocol-ts/releases/tag/v0.2.0-alpha.0) includes read-only previews and separately enabled experimental creation and rename. The earlier `0.1.0-alpha.3` remains available for read-only consumers. Enrollment remains a separate simulation. No F18 operation has been verified.

Install the [npm release](https://www.npmjs.com/package/zkteco-protocol-ts/v/0.2.0-alpha.0) with `npm install zkteco-protocol-ts@0.2.0-alpha.0`. At publication `alpha` selected this version and `latest` stayed on `0.1.0-alpha.0`.

Install the identical GitHub package with `npm install https://github.com/Basselalshayeb2/zkteco-protocol-ts/releases/download/v0.2.0-alpha.0/zkteco-protocol-ts-0.2.0-alpha.0.tgz`. Its [SHA-256 checksum](https://github.com/Basselalshayeb2/zkteco-protocol-ts/releases/download/v0.2.0-alpha.0/SHA256SUMS.txt) is `9d3e805b701b20555c7559aa3045d6d5c03767d4a1929dd7f714636ca6d4cc71`. See [E041](EVIDENCE.md#e041--user-management-prerelease--2026-12-29) for the public download and clean installation checks.

1. Run `npm run verify` and `npm run demo:preview-users`. Review the [user API](API.md#preview-a-user-change) and the [refresh side effect](EVIDENCE.md#e035--name-only-user-updates--2026-12-28).
2. Opt into the synthetic writes with `npm run verify:users`. This builds the package, installs a temporary archive, checks the public SDK and core against both suites, then runs the creation, rename and interrupted-write examples. Every peer is local and disposable.
3. For the independent comparison, follow the [simulator instructions](SIMULATORS.md#separate-user-creation-checks). Keep access group assumptions, data retention and differences from pyzk in the release review.
4. A [manual run](https://docs.github.com/en/actions/how-tos/write-workflows/choose-when-workflows-run/trigger-a-workflow) can enable `include_user_writes` across the Node 22 and 24 matrix. Push and pull request runs omit that step. The workflow never accepts a device endpoint.

[E039](EVIDENCE.md#e039--user-management-package-rehearsal--2026-12-28) records the local digest and backwards compatibility tests. [E040](EVIDENCE.md#e040--sustained-user-writes-and-attendance--2026-12-29) records the long-running checks and their limits. Applications matching all possible session errors should handle `writes-disabled`. The source manifest retains `private: true`. A release copy is verified separately with that field removed.

These checks do not publish packages or establish terminal support.

## 0.1.0-alpha.3

Install the [npm release](https://www.npmjs.com/package/zkteco-protocol-ts/v/0.1.0-alpha.3) with `npm install zkteco-protocol-ts@0.1.0-alpha.3`. At publication `alpha` selected this version and `latest` remained on `0.1.0-alpha.0`.

The [GitHub prerelease](https://github.com/Basselalshayeb2/zkteco-protocol-ts/releases/tag/v0.1.0-alpha.3) includes the package and checksum file. SHA-256 for `zkteco-protocol-ts-0.1.0-alpha.3.tgz` is `a9a38f20ba23641a86c69eb3062a9e14e8b06cfa21a26e67137f40665ee243de`. See [E032](EVIDENCE.md#e032--attendance-recovery-prerelease--2026-12-24) for the clean installation checks.

This version adds [opt-in attendance recovery](API.md#recover-live-attendance). The [enrollment experiments](SIMULATORS.md#separate-enrollment-experiments), [UDP checks](decisions/0022-udp-experiment.md) and [one-read helper](CLOCK-CHECK.md) are source-only tools. None is distributed through the SDK. No model or firmware is hardware-verified. [E031](EVIDENCE.md#e031--short-tcp-writes--2026-12-24) records cross-platform checks and the TCP latency fix.

## 0.1.0-alpha.2

Install with `npm install zkteco-protocol-ts@0.1.0-alpha.2`. The [npm release](https://www.npmjs.com/package/zkteco-protocol-ts/v/0.1.0-alpha.2) and the [GitHub prerelease](https://github.com/Basselalshayeb2/zkteco-protocol-ts/releases/tag/v0.1.0-alpha.2) have the same SHA-256 digest, `c41adeb5d5276008324d985354c7d6ed4b00154c7a00c3989ee19633a0e730b4`. The `alpha` tag moved to this version. At publication `latest` still selected `0.1.0-alpha.0`. See [E026](EVIDENCE.md#e026--device-information-prerelease--2026-12-24).

This version adds five device information reads and an experimental response to connection challenges. See [the comparison results](SIMULATORS.md) and [security guidance](../SECURITY.md). The simulator rejected both clients during authentication. No physical device was tested.

## 0.1.0-alpha.1

The [0.1.0-alpha.1 GitHub prerelease](https://github.com/Basselalshayeb2/zkteco-protocol-ts/releases/tag/v0.1.0-alpha.1) adds a per-stream acknowledgement option. See the [changelog](../CHANGELOG.md), [API reference](API.md#listen-for-events) and [independent simulator results](SIMULATORS.md). Physical terminal compatibility remains unverified.

The [npm release](https://www.npmjs.com/package/zkteco-protocol-ts/v/0.1.0-alpha.1) was published under `alpha`. At publication `latest` remained on `0.1.0-alpha.0`. Use the [alpha installation example](../README.md#install-the-alpha) or pin `zkteco-protocol-ts@0.1.0-alpha.1` for reproducibility.

Separate clean installs from npm and the GitHub release URL matched all 48 files. Both entry points imported, the SDK rejected an invalid acknowledgement mode and the clock demo passed. All ten simulator checks passed against each installation, including the expected refusals. The npm registry and GitHub tarballs have identical SHA-256 hashes.

SHA-256 for `zkteco-protocol-ts-0.1.0-alpha.1.tgz` is `86a9e491ad5e309968342d2e71164ddf7523df6d007b2d5eb4ab8f53998da6cb`. See the [main](https://github.com/Basselalshayeb2/zkteco-protocol-ts/actions/runs/51306230518) and [tag](https://github.com/Basselalshayeb2/zkteco-protocol-ts/actions/runs/51306552384) verification runs.

## Project identity

The unscoped npm name is `zkteco-protocol-ts`. Both the SDK and the `/core` entry point ship in one package. For the exact first release, use `npm install zkteco-protocol-ts@0.1.0-alpha.0`. At publication both `alpha` and `latest` resolved to this experimental version. See [E019](EVIDENCE.md#e019--first-npm-alpha--2026-12-22).

The source manifest retains `private: true` to prevent accidental publication. The first release copy used the verified package files with that field removed. The first GitHub prerelease also includes README badges added after npm publication. Verify the first tarball using the [recorded registry integrity value](EVIDENCE.md#e019--first-npm-alpha--2026-12-22).

The GitHub About settings match the package metadata.

- **Description** — Independent ZKTeco SDK for Node.js and TypeScript. Read attendance logs, live events, users and device time over TCP.
- **Topics** — `zkteco`, `zkteco-sdk`, `zk-protocol`, `attendance`, `time-attendance`, `attendance-device`, `time-clock`, `tcp`, `nodejs`, `typescript`

Keep the [npm description and keywords](https://docs.npmjs.com/cli/v11/configuring-npm/package-json/#keywords) and [GitHub topics](https://docs.github.com/en/repositories/managing-your-repositorys-settings-and-features/customizing-your-repository/classifying-your-repository-with-topics) aligned with the implemented operations. Avoid implying official affiliation or verified model support.

## What can be reproduced locally

See the [recorded verification results](EVIDENCE.md#e017--clean-consumer-and-runtime-checks--2026-12-20) and [listener runs](EVIDENCE.md#e016--listener-soak-and-recovery--2026-12-20). Hardware verification remains separate.

From a clean source checkout, run `npm ci` once and then `npm run verify`. Verification uses installed development types and ephemeral IPv4 loopback ports. It runs the core and SDK type checks, tests, isolated simulation, package inspection and external-consumer checks. There are no runtime dependencies. The optional [third-party simulator check](SIMULATORS.md) requires an explicitly supplied checkout.

After verification, `npm pack --ignore-scripts` creates a local tarball. For an independent check, install the tarball in a new directory and run `node node_modules/zkteco-protocol-ts/examples/loopback.mjs`. The [GitHub workflow](../.github/workflows/verify.yml) runs verification on Windows and Linux with Node 22 and 24. It has read-only repository permissions and no publish job.

The [package check](../scripts/check-package.mjs) lists each permitted archive file from the source modules. It rejects missing and extra files, installs the local tarball with lifecycle scripts disabled, compiles consumers of both ESM entry points and runs the clock demo. The [installed attendance checks](EVIDENCE.md#e056--installed-attendance-regressions--2027-01-01) run on fresh loopback sockets using the public exports. They cover registration, delivery, cancellation, recovery and shutdown. Tests and fixtures are copied into the temporary consumer separately. The compiled core consumer uses only ES2022 types. The SDK consumer includes Node types. The archive excludes lab code, tests, private notes, captures and local settings. The README's repository links and development commands refer to the source checkout.

## Provenance

| Material | Role and limits |
| --- | --- |
| [2006 manual](https://www.scribd.com/document/54798939/Communication-Protocol-Manual-CMD) | Historical evidence from an indexed third-party transcription. Do not redistribute a copy. |
| [Community notes](https://github.com/adrobinoga/zk-protocol/tree/abe68e85f3a0acfc53d27720af29edf79102e6e8) | F19 observations for comparison. No reuse grant assumed. |
| [pyzk](https://github.com/fananimi/pyzk/tree/1af361a00a662fafa56700e6bc5806afe0199c3c) | Comparison only. Both [LICENSE](https://github.com/fananimi/pyzk/blob/1af361a00a662fafa56700e6bc5806afe0199c3c/LICENSE) and [LICENSE.txt](https://github.com/fananimi/pyzk/blob/1af361a00a662fafa56700e6bc5806afe0199c3c/LICENSE.txt) contain the GPL version 2 text. Installed comparison hashes are in [E002](EVIDENCE.md#e002--read-time-in-an-established-session--2026-12-18). No Python dependency is shipped. |
| Synthetic frames | Original examples for testing. The [evidence log](EVIDENCE.md) distinguishes local policies from documented and observed behavior. |

The project uses the [MIT license](../LICENSE) under [decision 0016](decisions/0016-license.md). The package check verifies the MIT identifier and compares the installed license with the repository copy. Review third-party sources and terms again before distribution.

## Open decisions

- Review source attribution and check the intended version and distribution tags before a new release.
- Review the two entry points, error codes, operation limits, ESM-only distribution and minimum Node version. Require a release note and new compatibility review before a breaking API change.
- Confirm that the [private reporting link](../SECURITY.md) is current in the packaged security guide.
- Review the [hardware matrix](EVIDENCE.md#hardware-matrix) per operation. Separate a synthetic-only preview from any device-support claim. No second device has been designated.
- Inspect the actual source tree, Git history and final tarball separately. The package filter cannot prevent private material from entering Git. Keep the local handoff and any real captures out of both.
- Keep publication opt-in. No version bump, remote, tag, publication or deployment follows from running the checks.
