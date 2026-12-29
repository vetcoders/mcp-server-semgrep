# Changelog

All notable changes to this project are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [2.0.0] - 2026-12-29

Breaking release from 1.0.1. `engines.node` is now `>=22`, and the server no longer installs a scanner. Independent open-source MCP server. Not affiliated with Semgrep, Inc.

### Security

- `scripts/check-semgrep.js` no longer passes a path to `execSync`. It uses `execFileSync` with `shell: false` and an allowlisted file name.
- The server no longer runs `pip3 install semgrep` on startup or when a binary is missing.
- `SEMGREP_APP_TOKEN` is not passed as `--oauth-token`. Semgrep reads the environment variable. Logs and tool text are redacted.
- Registry ids such as `p/../../etc/passwd` are rejected.
- User regular expressions run in `src/security/regex-worker.cjs` with a timeout. Nested quantifiers are rejected. The worker is a file, not `eval`.
- Reads, writes, and scanner stdout are size-capped. Scanner runs have a timeout.
- Symlinks that resolve outside the allowed roots are rejected. The final path component uses `O_NOFOLLOW` where the platform supports it.
- Rule YAML quotes scalars and escapes U+2028 and U+2029. `id`, `language`, and `severity` are quoted too.
- Every tool input is checked at runtime. Unknown export formats and unknown tools fail.
- The image no longer installs tools with `curl | sh`, pins `node:22.24.0-bookworm-slim` by SHA-256 digest, and runs as `USER node` with `semgrep==1.161.0`.
- Removed `test-token.js`, which logged server stderr, and the Smithery manifest.
- Direct dependencies and overrides are updated. `npm audit` reports 0 vulnerabilities on the lockfile in this branch.
- The 1.0.1 note below says `validateNoShellMetacharacters` rejects shell punctuation. Current code rejects control characters (NUL, CR, LF, TAB). `execFile` does not use a shell, so punctuation in file names stays allowed.

### Added

- `ingest_sarif` normalizes Semgrep JSON and SARIF 2.1.
- `enrich_findings` adds Loctree blast radius when `loct` or `loctree` is installed, and degrades when it is not. Loctree is source-available (BUSL-1.1).
- `scan_directory` accepts `engine: opengrep`. OpenGrep is not vendored (LGPL-2.1).
- Opt-in `agent/` skill and post-edit hook.
- CI: Node 22/24/26, typecheck, lint, coverage, `npm audit --audit-level=high`, CodeQL, Semgrep/OpenGrep SARIF with `security/self-scan.yml` and `--config auto`, dependency review, gitleaks, OpenSSF Scorecard, Dependabot, CODEOWNERS, and a PR template.
- `release.yml` publishes with npm OIDC trusted publishing (`--provenance`, no `NPM_TOKEN`). It runs only on a tag push or a manual dispatch.

### Changed

- Bumped version to `2.0.0`.
- Package description, README, and logo now describe the hardened Semgrep/OpenGrep MCP server, SARIF ingest, and optional Loctree enrichment. Independent open-source MCP server. Not affiliated with Semgrep, Inc.

## [1.0.1] - 2026-04-18

### Security

- **Fixed CWE-78 (OS Command Injection)** across all tool handlers in
  `src/index.ts`. User-controlled paths and rule fields are no longer
  interpolated into shell command strings. Reported by **BruceJin**
  (`brucejin@zju.edu.cn`) — see [#12](https://github.com/vetcoders/mcp-server-semgrep/issues/12).
- Replaced `child_process.exec()` with `child_process.execFile()` for every
  external invocation (`semgrep`, `pip3`). Arguments are now passed as arrays
  and never reach a shell.
- Replaced shell `cat`/`echo > file` with `fs.promises.readFile` /
  `fs.promises.writeFile` in `analyze_results`, `filter_results`,
  `export_results`, `compare_results`, and `create_rule`.
- Added defense-in-depth `validateNoShellMetacharacters` invoked from
  `validateAbsolutePath`. Rejects `;`, `|`, `&`, backticks, `$()`, `<>`, `{}`,
  `\`, `!`, `#`, `*`, `?`, `[`, `]`, quotes, `~`, and whitespace control
  characters before any value reaches the filesystem layer.
- Added structured validation for `create_rule`: `id`, `language`, `severity`
  are matched against strict allowlists; `pattern` and `message` are
  YAML-escaped via `JSON.stringify` to defeat YAML injection. (Originally
  flagged by Gemini Code Assist on PR #14.)
- Capped `semgrep` stdout buffer at 50 MiB and explicitly redact
  `SEMGREP_APP_TOKEN` in command-line logs.

### Changed

- Bumped version to `1.0.1`.
- Repository metadata now points at `vetcoders/mcp-server-semgrep`.
- Removed unused `axios` runtime dependency.
- Removed dead `src/config.ts` (was never imported by `src/index.ts`).
- Replaced stale tests (`tests/handlers.test.ts`, `tests/utils.test.ts` —
  imported modules that never existed) with `tests/security.test.ts`,
  including CWE-78 regression coverage and validator unit tests.

### Acknowledgements

- **BruceJin** (`BruceJqs`) — original vulnerability discovery and detailed
  CodeQL report.
- **xyaz1313** ([PR #13](https://github.com/vetcoders/mcp-server-semgrep/pull/13))
  and **karthikeyansundaram2**
  ([PR #14](https://github.com/vetcoders/mcp-server-semgrep/pull/14)) —
  independent fix proposals that informed the final patch.
- **Gemini Code Assist** — flagged token leak regression and YAML injection
  follow-ups in PR review.

## [1.0.0] - 2025-03-20

Initial public release. Now considered vulnerable — please upgrade to 1.0.1.

Vibecrafted with AI Agents (c)2026 Vetcoders
