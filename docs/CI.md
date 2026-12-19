# CI gates

Pull requests run lint, typecheck, tests, coverage, `npm audit --audit-level=high`, Semgrep, gitleaks, dependency review, and CodeQL. OpenSSF Scorecard runs on `main`, not on pull requests. `release.yml` runs only on a `v*` tag or a manual dispatch.

## Gitleaks

`gitleaks/gitleaks-action` stops on organization repositories unless the secret `GITLEAKS_LICENSE` is set. The log on this repo was: `[vetcoders] is an organization. License key is required.`

The workflow installs the MIT gitleaks CLI `8.30.1` (linux x64 tarball, checksum pinned in `.github/workflows/gitleaks.yml`) and runs `gitleaks detect`. Pull requests scan `base..HEAD`. Pushes to `main` scan the full history. No license secret is required for that scan to fail the job when it finds a leak.

A license is only needed if the owner wants the official action and its pull-request comments instead of this CLI step. That license is issued at <https://gitleaks.io>. Store it as a repository or organization secret named `GITLEAKS_LICENSE`. This workflow does not read that secret.

## CodeQL

GitHub CodeQL **default setup** is already enabled on this repository. It publishes `Analyze (javascript-typescript)` and `Analyze (actions)`.

An advanced workflow cannot upload CodeQL SARIF at the same time. The failed upload said: `CodeQL analyses from advanced configurations cannot be processed when the default setup is enabled.`

`.github/workflows/codeql.yml` still runs the pinned `github/codeql-action` analysis for `javascript-typescript`, with `upload: false`, so the job does not collide with default setup. Default setup remains the copy that shows in the security tab.

No owner change is required for that job to pass. To make this pinned workflow the only CodeQL uploader:

1. Settings → Code security and analysis → CodeQL → switch from Default to Advanced (disable default setup).
2. In `.github/workflows/codeql.yml`, set `upload: true`.

## Semgrep

The self-scan does not use Semgrep Cloud and does not read `SEMGREP_APP_TOKEN`. It installs OpenGrep when `pip install opengrep` succeeds, otherwise `semgrep==1.161.0`, then runs `security/self-scan.yml` and `--config auto` with `--error`. Findings fail the job. `--metrics=off` is omitted: Semgrep refuses `--config auto` when metrics are off, and OpenGrep rejects `--metrics`. Semgrep therefore uses its default `metrics=auto` for that registry fetch. SARIF results marked with in-source suppressions are dropped before upload, because GitHub code scanning ignores that SARIF field. SARIF is uploaded with `github/codeql-action/upload-sarif` for same-repository pull requests, and the file is also kept as the `semgrep-sarif` artifact.
