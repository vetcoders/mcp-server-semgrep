<p align="center">
  <img src="logo.svg" alt="mcp-server-semgrep — independent open-source MCP server. Not affiliated with Semgrep, Inc." width="640" />
</p>

<h1 align="center">MCP Server Semgrep</h1>

<p align="center">
  Local Semgrep or OpenGrep scans, SARIF ingest, and optional Loctree blast-radius enrichment.
</p>

<p align="center">
  <a href="https://www.npmjs.com/package/mcp-server-semgrep"><img alt="npm version" src="https://img.shields.io/npm/v/mcp-server-semgrep?style=flat-square&labelColor=111111&color=1f1f1f" /></a>
  <a href="LICENSE"><img alt="MIT license" src="https://img.shields.io/npm/l/mcp-server-semgrep?style=flat-square&labelColor=111111&color=1f1f1f" /></a>
  <a href="package.json"><img alt="Node.js 22 or newer" src="https://img.shields.io/node/v/mcp-server-semgrep?style=flat-square&labelColor=111111&color=1f1f1f" /></a>
  <a href="https://modelcontextprotocol.io"><img alt="Model Context Protocol" src="https://img.shields.io/badge/MCP-stdio-1f1f1f?style=flat-square&labelColor=111111" /></a>
  <a href="https://github.com/vetcoders/mcp-server-semgrep/actions/workflows/ci.yml"><img alt="CI" src="https://img.shields.io/github/actions/workflow/status/vetcoders/mcp-server-semgrep/ci.yml?branch=main&style=flat-square&label=CI&labelColor=111111" /></a>
  <a href="https://github.com/vetcoders/mcp-server-semgrep/actions/workflows/semgrep.yml"><img alt="Semgrep" src="https://img.shields.io/github/actions/workflow/status/vetcoders/mcp-server-semgrep/semgrep.yml?branch=main&style=flat-square&label=Semgrep&labelColor=111111" /></a>
  <a href="https://glama.ai/mcp/servers/VetCoders/mcp-server-semgrep"><img alt="mcp-server-semgrep on Glama" src="https://glama.ai/mcp/servers/VetCoders/mcp-server-semgrep/badges/card.svg" /></a>
</p>

Independent open-source MCP server. Not affiliated with Semgrep, Inc.

Local [Model Context Protocol](https://modelcontextprotocol.io) server for version **2.0.0**. It runs a Semgrep or OpenGrep CLI you already installed, reads Semgrep JSON or SARIF, and can attach blast-radius context from the Loctree CLI when that binary is present.

In 2.0.0 the package does not install a scanner, does not phone home, and does not vendor Semgrep, OpenGrep, or Loctree.

## Requirements

- Node.js 22 or newer (current LTS lines: 22, 24, and 26)
- A `semgrep` or `opengrep` binary on `PATH` for scans. Install one yourself. This server will not run `pip install` for you.
- Optional: the `loct` or `loctree` CLI. [Loctree](https://loctree.dev) is source-available under BUSL-1.1. It is not open source, and this MIT package does not copy its code.

OpenGrep is LGPL-2.1. This package only executes a binary you installed. It does not ship OpenGrep source or binaries.

## Install

```bash
npm install -g mcp-server-semgrep
```

Or from a checkout:

```bash
git clone https://github.com/vetcoders/mcp-server-semgrep.git
cd mcp-server-semgrep
npm ci
npm run build
node build/index.js
```

Upgrading from `1.0.1`? Version `2.0.0` is a breaking release: it requires Node.js `>=22`, removes automatic `pip3 install semgrep`, and stops passing `SEMGREP_APP_TOKEN` via `--oauth-token` (Semgrep reads the environment variable directly). See [CHANGELOG.md](CHANGELOG.md) and [docs/PUBLISHING.md](docs/PUBLISHING.md). The Smithery listing for this server returned HTTP 404 on 2026-12-14, so this README does not link to it.

Claude Desktop, or any other stdio MCP client:

```json
{
  "mcpServers": {
    "semgrep": {
      "command": "node",
      "args": ["/absolute/path/to/mcp-server-semgrep/build/index.js"],
      "env": {
        "MCP_SERVER_SEMGREP_ALLOWED_ROOTS": "/absolute/path/to/your/project"
      }
    }
  }
}
```

In 2.0.0, `SEMGREP_APP_TOKEN` stays in the environment if you set it. The server does not put it on the scanner command line. Semgrep reads the variable itself. The server redacts the value from tool text and logs.

## What it can touch

Paths are confined to `MCP_SERVER_SEMGREP_ALLOWED_ROOTS` (path-delimited absolute directories). When that variable is unset, the only root is the process working directory. A symlink whose real path leaves those roots is rejected. Writes use `O_NOFOLLOW` on the final path component (omitted on Windows, where that flag is not available).

## Tools

Existing tools stay available:

| Tool | What it does |
| --- | --- |
| `scan_directory` | Runs `semgrep` or `opengrep` with `scan --json --metrics=off`. Optional `engine`. |
| `list_rules` | Returns a static list of registry ids. No network call. |
| `analyze_results` | Summarizes a Semgrep JSON file. |
| `create_rule` | Writes one rule file. Pattern and message are quoted YAML scalars. |
| `filter_results` | Filters findings. Regexes run in a worker with a timeout. |
| `export_results` | Writes `json`, `sarif`, or `text`. |
| `compare_results` | Diffs two Semgrep JSON files. |

New tools:

| Tool | What it does |
| --- | --- |
| `ingest_sarif` | Normalizes Semgrep JSON or SARIF 2.1 into one finding list. Pass exactly one of `results_file` or `document`. |
| `enrich_findings` | Adds Loctree blast radius for finding paths. Pass exactly one of `findings` or `findings_file`, plus `root`. If Loctree is absent, the tool still returns the findings and says why impact data is missing. |

`scan_directory` uses `semgrep` unless you pass `engine: "opengrep"` or set `MCP_SAST_ENGINE`. `MCP_SAST_BIN` must be an absolute path whose file name is the engine you asked for. `MCP_SAST_TIMEOUT_MS` clamps the scanner timeout between 1s and 600s (default 120s). `LOCTREE_BIN` is an optional absolute path to `loct` or `loctree`.

## Agent pack

`agent/` is opt-in. Nothing in it runs because you cloned the repo.

- `agent/skills/security-findings/SKILL.md` tells an agent how to scan, read SARIF, and ask Loctree for blast radius.
- `agent/hooks/post-edit-scan.mjs` scans a changed file with the local rules in `agent/hooks/rules.yml`. Wire it yourself. See `agent/hooks/README.md`.

## Development

```bash
npm ci
npm run lint
npm run typecheck
npm test
npm run test:coverage
npm run audit:high
```

Coverage thresholds in `vitest.config.ts` are lines 80, statements 80, functions 75, branches 70.

CI runs that matrix on Node 22, 24, and 26, plus CodeQL, Semgrep/OpenGrep, dependency review, and gitleaks. OpenSSF Scorecard runs on `main` and on schedule.

## Security

Report vulnerabilities as described in [SECURITY.md](SECURITY.md). Version `1.0.1` fixed shell-string command injection; full scanner hardening, path confinement, regex worker isolation, and OIDC provenance ship in `2.0.0` (see [CHANGELOG.md](CHANGELOG.md)).

## License

MIT. See [LICENSE](LICENSE).

Loctree, when you install it separately, remains BUSL-1.1. OpenGrep, when you install it separately, remains LGPL-2.1. Semgrep is a separate product from Semgrep, Inc.

## Acknowledgements

- [stefanskiasan/semgrep-mcp-server](https://github.com/stefanskiasan/semgrep-mcp-server) for the original idea
- BruceJin for the CWE-78 report fixed in 1.0.1
- [Semgrep](https://semgrep.dev/) for the scanner this server shells out to

---

Independent open-source MCP server. Not affiliated with Semgrep, Inc.

Vibecrafted with AI Agents by Vetcoders © 2024–2026 LibraxisAI
