---
name: security-findings
description: Scan edited code for security issues via the Semgrep MCP server or the local post-edit hook; read SARIF, enrich impact with Loctree when available, and prefer fixes over ignores.
---

# Security findings workflow

Use this skill after you change code or when reviewing static-analysis output. This repository is a community MCP wrapper around local **semgrep** / **opengrep** CLIs; it is **not** the official Semgrep MCP server from Semgrep, Inc.

## When the MCP server is connected

Prefer these tools (names may appear with your server prefix):

1. **scan_directory** — scan paths inside the allowed workspace roots.
2. **ingest_sarif** — load SARIF from a prior scan or another tool.
3. **enrich_findings** — attach context such as blast radius when Loctree data is available.
4. **compare_results** — diff two Semgrep JSON files (each has a top-level `results` array). It rejects SARIF, `ingest_sarif` findings envelopes, and any file marked `truncated: true` or `input_truncated: true`. This tool does not compare SARIF runs.

Keep every scan path **inside the workspace** the server allows. Do not point tools at system directories or paths outside the project.

## When the MCP server is not connected

1. Ensure the user has opted in to `agent/hooks/post-edit-scan.mjs` (Claude Code or Cursor hooks), or run **opengrep** / **semgrep** locally with `agent/hooks/rules.yml`.
2. Read the hook’s text report (severity, rule id, path, line, message).
3. **Prefer fixing findings** over waiving them. If a finding is a false positive, fix the rule or add a tightly scoped nosemgrep comment with justification—not a blanket ignore.

## Blast radius (optional)

When you need to know what else a change might break:

- Call **enrich_findings** if the MCP server exposes it, or
- Run `loct impact <file> --root <dir> --json` (or `loctree impact …`) when the Loctree CLI is installed.

**Loctree** is **source-available** software licensed under **BUSL-1.1**. Do not describe Loctree as open source. Do not copy Loctree source into this project; invoke `loct` / `loctree` only as an external process. If Loctree is not installed, continue without blast-radius data—do not block the task.

## Agent behavior

- Treat ERROR-level hook or Semgrep findings as high priority; WARNING/INFO as judgment calls.
- After fixing, re-scan or use **compare_results** to confirm the finding cleared. A finding that only moved lines is both removed and added. Check added findings for the same rule and path before treating a removal as a fix.
- Never exfiltrate `SEMGREP_APP_TOKEN` or other secrets in logs or prompts.