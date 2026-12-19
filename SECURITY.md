# Security Policy

## Supported versions

| Version | Status |
| --- | --- |
| 2.0.0 | Current version on this branch. Hardened scanner invocation, SARIF ingest, and optional Loctree blast-radius enrichment. Publish happens only after the owner tags. |
| 1.0.1 | Last published 1.x release. It removed shell-string command execution (CWE-78). The 2.0.0 fixes in CHANGELOG.md are not in that tarball. |
| 1.0.0 | Vulnerable. Do not use. |
| < 1.0.0 | Unsupported. |

## Reporting a vulnerability

Report privately:

- GitHub Security Advisory: <https://github.com/vetcoders/mcp-server-semgrep/security/advisories/new>
- Email: `hello@vetcoders.io`

Include what is wrong, how to reproduce it, the version, and a remediation if you have one. We acknowledge within 72 hours and aim to ship a fix for a critical issue within 14 days. We credit reporters in the changelog and, if you want, in a GHSA.

## What the server does

- Speaks MCP on stdio. Do not expose that transport to an untrusted network without an authenticated proxy.
- Runs `semgrep` or `opengrep` with `execFile`, an argument array, and `shell: false`. It does not install either CLI.
- Keeps `SEMGREP_APP_TOKEN` in the environment. It is not passed as `--oauth-token`. Tool text and logs are redacted.
- Reads and writes only under `MCP_SERVER_SEMGREP_ALLOWED_ROOTS` (default: the working directory). The real path of a symlink must stay inside those roots. The final path component of a read or write is opened with `O_NOFOLLOW` where the platform supports it. This is not a full `openat` walk of every parent directory.
- Caps stdout, file size, finding counts, and command time. See `src/security/limits.ts`.
- Rejects registry configs that contain `..`.
- Runs user regular expressions in a worker file (`src/security/regex-worker.cjs`) with a timeout, after rejecting nested quantifiers. The worker is not started with `eval`.
- Writes rule YAML with quoted scalars, including U+2028 and U+2029.
- Refuses scanner binaries whose names are not `semgrep` or `opengrep`, including `.cmd`, `.bat`, and `.com`.
- Calls Loctree only as a separate `loct` / `loctree` process. Loctree is source-available (BUSL-1.1), not open source, and its code is not in this repository.
- Does not vendor OpenGrep. OpenGrep is LGPL-2.1 and stays an external binary.

The container image (`Dockerfile`) is `node:22.24.0-bookworm-slim`, installs `semgrep==1.161.0` into a venv, and runs as `USER node`. It does not pipe a downloaded script into a shell.

## Known limits

- Semgrep may still follow symlinks inside a tree it scans. This server does not pre-walk the tree.
- The regex guard is a heuristic plus a timeout. A timeout does not instantly stop every expression.
- The Loctree MCP fallback (`loct mcp`, tools `impact`, `loctree_impact`, or `get_impact`) is best-effort and was not checked against a released Loctree binary.
- CI self-scan uses the local rule in `security/self-scan.yml` plus the public `p/ci` ruleset. That is not a full audit of this repository.
