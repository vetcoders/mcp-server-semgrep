# Publishing mcp-server-semgrep

Publishing uses npm trusted publishing (GitHub Actions OIDC). The workflow is `.github/workflows/release.yml`. It runs on a `v*` tag push or on `workflow_dispatch` with a `tag` input. It does not run on pull requests. There is no `NPM_TOKEN` secret.

Do not dispatch the workflow until the npm trusted publisher and the GitHub environment below both exist. A tag push will start the workflow, and the publish job will wait for that environment.

## What the workflow does

1. **verify** checks the tag is `vX.Y.Z`, `package.json` `version` is `X.Y.Z`, and `CHANGELOG.md` contains `## [X.Y.Z]`.
2. **gate** runs lint, typecheck, coverage, and `npm audit --audit-level=high` on that tag.
3. **pack** rebuilds and runs `npm pack --ignore-scripts`, then checks the tarball contains `build/index.js` and `build/security/regex-worker.cjs` and does not contain `node_modules`, `.env`, `test-token`, or `smithery`.

The workflow sets `cache-mode: none`. `workflow_dispatch` may otherwise write the default-branch Actions cache, and the selected tag's install scripts would run with that token. Later jobs check out `verified_revision`, the commit id `verify` resolved from the tag.
4. **publish** uses the `npm-publish` environment, `id-token: write`, npm `11.17.0`, and `npm publish ./npm-package/*.tgz --provenance --access public --ignore-scripts`. If that version is already on the registry, the job exits without publishing again.
5. **github-release** runs only after publish and creates or updates the GitHub release notes from the matching changelog section. This job is the only one with `contents: write`.

`contents: read` is the workflow default. `id-token: write` exists only on the publish job.

## npmjs.com, before the first release

On the existing package `mcp-server-semgrep`, add one GitHub Actions trusted publisher. The person who can publish that package has to do this. The values must match the workflow exactly:

| Field | Value |
| --- | --- |
| Trusted publisher | GitHub Actions |
| Organization or user | `vetcoders` |
| Repository | `mcp-server-semgrep` |
| Workflow filename | `release.yml` |
| Environment name | `npm-publish` |
| Allowed actions | `npm publish` |

npm checks the workflow filename of the job that calls `npm publish`. This repo uses one file, `release.yml`, so that is the only filename to register. The environment name is required because the publish job sets `environment: npm-publish`, and npm includes that claim in the OIDC token.

If the form has **Allowed actions**, allow `npm publish`. A new trusted publisher can default to `npm stage publish` only. This workflow calls `npm publish` directly and does not use a staged publish.

Do not create a granular access token or an automation token for this workflow.

After the first OIDC publish succeeds, set the package so publishing requires two-factor authentication and does not accept tokens (npm's "Require two-factor authentication and disallow tokens" publishing access).

## GitHub, before the first release

Create an environment named `npm-publish` on `vetcoders/mcp-server-semgrep`:

- Required reviewers: at least one person who should approve a publish.
- Deployment branches and tags: allow tags matching `v*`. Do not leave the environment open to every branch.
- No `NPM_TOKEN` secret, in the environment or in the repository.

The publish job waits on that environment. The verify, gate, and pack jobs do not, so a reviewer sees a green gate before the publish job starts.

## Version and changelog

This branch sets the package version to `2.0.0`. `1.0.1` is already on npm, so a `v1.0.1` tag would pass the checks and then skip `npm publish`. The 2.0.0 work raises `engines.node` to `>=22` and stops installing Semgrep with pip. Those are breaking changes. `package.json` `version` and `SERVER_VERSION` in `src/version.ts` are both `2.0.0`, and the matching notes live in `## [2.0.0]` in `CHANGELOG.md`. Before tagging:

1. Confirm `package.json` `version`, `SERVER_VERSION`, and the `## [X.Y.Z]` changelog heading are the same value.
2. Keep release notes in the version section. Adding the version heading above Unreleased is not enough: the release notes job copies only the version section, and Unreleased is not a release.
3. Push the tag `vX.Y.Z` from the commit that contains those changes, or run the workflow manually with that tag. The manual ref is `refs/tags/<tag>`, and later jobs check out that tag's commit, not a branch of the same name.

This document does not tag, release, or publish.
