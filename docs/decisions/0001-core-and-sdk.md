# 0001 | Provide a protocol core and a device SDK

Accepted scope, 2026-12-18.

The maintainer wants to understand the protocol, use it from Node.js and add support for hardware encountered over time. Existing Python behavior is useful evidence. Maintaining compatibility with the Python API is unnecessary.

Expose a pure TypeScript protocol core for developers who need control over bytes and a higher-level SDK for application developers. Build each feature through both layers as appropriate. Start with the F18.

A sole application wrapper would leave protocol behavior hidden. A core alone would make each application solve session lifecycle and recovery. Separate repositories would add release coordination before there is demand.

The cost is two public contracts to document and test. Begin with one distribution as a proposal. Revisit packaging if consumers need separate runtimes, dependencies or version schedules. Review public exports before the first release.
