# Dependency security update: node-forge 1.6.0

2026-12-29. Scope: development dependency resolution only.

## Reason

The previous lock file resolved `node-forge@1.4.3` through the development-only chain:

`web-ext@10.8.0 → @devicefarmer/adbkit@3.3.9 → node-forge@^1.3.1`.

- [GHSA-6jp5-wpxx-g65c / CVE-2026-159083](https://github.com/digitalbazaar/forge/security/advisories/GHSA-6jp5-wpxx-g65c): denial of service in certificate-chain validation, fixed in 1.5.0.
- [GHSA-q5xr-2c22-5qfr / CVE-2026-161164](https://github.com/advisories/GHSA-q5xr-2c22-5qfr): certificate validation issue, fixed in 1.4.6.
- [GHSA-9qhm-wq3j-j774 / CVE-2026-159117](https://github.com/advisories/GHSA-9qhm-wq3j-j774): hostname check issue, fixed in 1.5.0.

[Tagged 1.6.0 release](https://github.com/digitalbazaar/forge/releases/tag/v1.6.0). [Official registry metadata](https://registry.npmjs.org/node-forge/1.6.0) confirms the version, no dependencies, Node >=6.13.0 and unchanged dual license (BSD-3-Clause OR GPL-2.0).

## Resolution and scope

Pin the single transitive package through Bun's root override, not as a new production dependency. 1.6.0 satisfies adbkit's existing ^1.3.1 range. Bun 1.2.5 resolved the lockfile from npm; its SHA-512 integrity matches registry metadata. No other dependency resolution changed. Revisit and remove the override when upstream toolchain resolution guarantees a patched version.

The frozen install resolved 1.6.0 both from the root and from the actual adbkit module path. No second node-forge version was installed. The CLI `web-ext --version` and imports of adbkit and forge passed without connecting to a device.

## Verification

- 946/946 tests (59 files), TypeScript and ESLint.
- Both browser builds, manifest and asset validators, unchanged performance budgets.
- All 37 compiled files per browser (74 total), including manifests and JS, are byte-identical by SHA-256 to their corresponding validated local builds of the prior develop tree (`d51ee2f` / PR #19). Chrome 666,405 B; Firefox 666,522 B. No production source imports node-forge and the updated version has no observable effect on these packaged artifacts.
- No exploit PoC was executed, no ADB/physical hardware connection or deployment made. The previous PR's real Edge acceptance applies to the identical build bytes; no redundant browser session rerun for this development-only change.

Commands: `bun install --frozen-lockfile`, `bun run test:run -- --maxWorkers=2`, `bun run compile`, `bun run lint`, `bun run build`, `bun run build:firefox`, `bun scripts/validate-manifests.mjs`, `bun run assets:validate`, `bun run benchmark:check`.
