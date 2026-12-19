# 0007 | Build the core with TypeScript and test its JavaScript

Initial development baseline, 2026-12-19.

Use the installed Node 22 line as the minimum and npm with a lockfile. Only Node 22.23.4 has been exercised here. The package stays private. Pin the TypeScript compiler locally so a global installation is unnecessary.

Compile strict TypeScript to ES2022 modules with NodeNext resolution. Restrict ambient types to the language library so accidental dependencies on Node globals or browser APIs fail the core build. Emit declarations alongside JavaScript. One ESM build avoids maintaining two module formats while there are no confirmed CommonJS consumers.

Run JavaScript tests against the compiled output with Node's test runner. This exercises the emitted imports without a loader or additional test dependencies. Tests themselves have no static type checking. Revisit when tests need shared TypeScript fixtures, the SDK needs Node types, or a consumer requires another module format.
