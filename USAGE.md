# Usage

The server speaks MCP over stdio. Start it with Node 22 or newer:

```bash
node build/index.js
```

It does not install Semgrep or OpenGrep. If the binary is missing, `scan_directory` returns an error and the process stays up.

## Environment

| Variable | Meaning |
| --- | --- |
| `MCP_SERVER_SEMGREP_ALLOWED_ROOTS` | Absolute directories the server may read and write. Use `:` on macOS and Linux, `;` on Windows. Default: the working directory. |
| `MCP_SAST_ENGINE` | `semgrep` (default) or `opengrep`. |
| `MCP_SAST_BIN` | Absolute path to that engine. The file name must be `semgrep` or `opengrep`, matching the engine. |
| `MCP_SAST_TIMEOUT_MS` | Scanner timeout. Values outside 1000–600000 are clamped. Default: 120000. |
| `LOCTREE_BIN` | Absolute path to `loct` or `loctree`. Otherwise the server searches `PATH`. |
| `SEMGREP_APP_TOKEN` | Left in the environment for the scanner. Never placed on argv. Redacted from tool text and logs. |

## scan_directory

```json
{ "path": "/work/src", "config": "p/security", "engine": "semgrep" }
```

`config` is `auto`, a registry id such as `p/security` or `r/javascript.security`, or an absolute rule file inside an allowed root. `..` segments in a registry id are rejected. The process is `execFile` with argv `scan --json --metrics=off --config <config> <path>`. Exit code 1 with a JSON body is a successful scan that found issues.

## ingest_sarif

Pass exactly one of `results_file` (absolute path) or `document` (inline JSON text). Semgrep JSON (`results` array) and SARIF 2.1 (`version` starting with `2.1`, or a SARIF `$schema`, and a `runs` array) are accepted. Other documents are rejected. Inline text is capped at 1_000_000 characters. The normalized list is capped.

## enrich_findings

Pass exactly one of `findings` or `findings_file`, plus `root` (an allowed directory). Optional `depth` is clamped to 1–5, default 2.

The server runs `loct` or `loctree` as `impact <target> --root <root> --depth <n> --json` with an argument array and no shell. If the CLI is missing, the response still contains the findings and a reason. The JSON marks Loctree as `source-available` and `BUSL-1.1`. A best-effort MCP fallback (`loct mcp`) runs only when the CLI fails and no test runner was injected. That fallback is not verified against a shipping Loctree binary.

## create_rule

`id`, `language`, and `severity` are allowlisted and written as quoted scalars. `pattern` and `message` are quoted so quotes, newlines, and U+2028/U+2029 cannot break out of the scalar. The output path must stay inside an allowed root and must not be a symlink to the outside.

## filter_results

`path_pattern` and `message_pattern` are compiled in a worker thread. Nested quantifiers are rejected before that. The worker is killed after 200ms. This is a limit, not a proof that every expression is safe.

## export_results

`format` is `json`, `sarif`, or `text`. Anything else is an error.

## Post-edit hook

See `agent/hooks/README.md`. The hook is off until you merge its fragment into Claude Code or Cursor settings. `SECURITY_HOOK_STRICT=1` makes it exit 2 when it prints a finding. The default exit code is 0.
