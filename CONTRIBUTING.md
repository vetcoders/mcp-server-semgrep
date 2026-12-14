# Contributing

## Setup

Node.js 22 or newer.

```bash
git clone https://github.com/vetcoders/mcp-server-semgrep.git
cd mcp-server-semgrep
npm ci
```

A scanner is optional for the unit tests. `scan_directory` needs `semgrep` or `opengrep` on `PATH` only when you actually scan. This repository does not install one for you.

## Checks

```bash
npm run lint
npm run typecheck
npm test
npm run test:coverage
npm run audit:high
```

## Layout

- `src/index.ts` starts the stdio server
- `src/handlers.ts` defines the tools
- `src/scan.ts` builds the scanner argv and runs it
- `src/findings/` normalizes Semgrep JSON and SARIF
- `src/loctree/client.ts` calls the Loctree CLI
- `src/security/` holds path, exec, regex, YAML, and limit checks
- `agent/` is an opt-in skill and hook pack
- `tests/` is Vitest

## Security

- Pass child processes an argument array. Do not use `child_process.exec`, `execSync`, or `shell: true`.
- Keep reads and writes inside `validateAbsolutePath`.
- Do not put `SEMGREP_APP_TOKEN` on argv.
- Do not copy Loctree source into this repository. Call `loct` or `loctree` as a separate process and describe Loctree as source-available (BUSL-1.1).
- Do not vendor OpenGrep. It is LGPL-2.1 and stays an external binary.
- Do not commit secrets. Do not dispatch `.github/workflows/release.yml` from a pull request. Publishing is a tag or a manual dispatch after the setup in `docs/PUBLISHING.md`.

CI owner settings, including why gitleaks uses the CLI and why the CodeQL workflow does not upload, are in [docs/CI.md](docs/CI.md).

## Pull requests

Use a branch and open a pull request. The template asks you to note security impact, tests, secrets, and whether the publish workflow was left unrun.
