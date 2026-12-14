# Post-edit security scan (opt-in)

This folder is an **optional** add-on for coding agents. Nothing here runs unless you wire it into your editor or agent settings. No telemetry or metrics are collected by these hooks.

## What it does

After you edit or write a file, the hook runs a local **opengrep** or **semgrep** scan against that file using the bundled `rules.yml`. Findings are printed to the agent’s stdout as short text lines. By default the hook **does not fail** the tool call; it only surfaces issues.

## Claude Code

Merge the fragment in `claude-code.settings.json` into your Claude Code settings (project or user). The example attaches `post-edit-scan.mjs` to **Edit** and **Write** only. Adjust paths if your repo root differs.

## Cursor

Copy or merge `cursor-hooks.json` into your **user** or **project** Cursor hooks configuration (see Cursor docs for hook file location). This repository intentionally does **not** ship a `.cursor/hooks.json` here, so cloning this repo does not enable hooks globally.

Example entry:

```json
"afterFileEdit": [{ "command": "node ./agent/hooks/post-edit-scan.mjs" }]
```

## Scanner requirements

The script looks on `PATH` for `opengrep`, then `semgrep`. You can pin a binary with `MCP_SAST_BIN` (must be an **absolute** path whose basename is `opengrep` or `semgrep`).

If no scanner is installed, the hook prints one line and exits `0`.

## Strict mode

Set `SECURITY_HOOK_STRICT=1` to exit with code **2** when at least one finding is printed. Default is exit **0** even when findings exist.

## Loctree (optional blast radius)

If [Loctree](https://loctree.dev) CLI (`loct` or `loctree`) is on `PATH`, the hook may append up to ten files’ **direct consumer** paths after a scan. Loctree is **source-available** under the Business Source License (BUSL-1.1); it is not open source. If Loctree is not installed, scanning still runs and the hook continues without blast-radius data.

For richer impact analysis when the MCP server is connected, use the `enrich_findings` tool or run `loct impact <file> --root <dir> --json` yourself.

## Offline rules

`rules.yml` ships with this pack so scans work without Semgrep Registry access. Extend or replace it for your project; keep rule `id` values unique.

## Skill

See `agent/skills/security-findings/SKILL.md` for how agents should interpret findings and when to use MCP tools versus this hook.