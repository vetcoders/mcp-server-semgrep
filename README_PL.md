<p align="center">
  <img src="logo.svg" alt="mcp-server-semgrep — niezależny serwer MCP open source. Brak powiązań z Semgrep, Inc." width="640" />
</p>

<h1 align="center">MCP Server Semgrep</h1>

<p align="center">
  Lokalne skany Semgrep albo OpenGrep, wczytywanie SARIF i opcjonalne wzbogacanie o blast radius z Loctree.
</p>

<p align="center">
  <a href="https://www.npmjs.com/package/mcp-server-semgrep"><img alt="wersja npm" src="https://img.shields.io/npm/v/mcp-server-semgrep?style=flat-square&labelColor=111111&color=1f1f1f" /></a>
  <a href="LICENSE"><img alt="licencja MIT" src="https://img.shields.io/npm/l/mcp-server-semgrep?style=flat-square&labelColor=111111&color=1f1f1f" /></a>
  <a href="package.json"><img alt="Node.js 22 albo nowszy" src="https://img.shields.io/node/v/mcp-server-semgrep?style=flat-square&labelColor=111111&color=1f1f1f" /></a>
  <a href="https://modelcontextprotocol.io"><img alt="Model Context Protocol" src="https://img.shields.io/badge/MCP-stdio-1f1f1f?style=flat-square&labelColor=111111" /></a>
  <a href="https://github.com/vetcoders/mcp-server-semgrep/actions/workflows/ci.yml"><img alt="CI" src="https://img.shields.io/github/actions/workflow/status/vetcoders/mcp-server-semgrep/ci.yml?branch=main&style=flat-square&label=CI&labelColor=111111" /></a>
  <a href="https://github.com/vetcoders/mcp-server-semgrep/actions/workflows/semgrep.yml"><img alt="Semgrep" src="https://img.shields.io/github/actions/workflow/status/vetcoders/mcp-server-semgrep/semgrep.yml?branch=main&style=flat-square&label=Semgrep&labelColor=111111" /></a>
  <a href="https://glama.ai/mcp/servers/VetCoders/mcp-server-semgrep"><img alt="mcp-server-semgrep na Glama" src="https://glama.ai/mcp/servers/VetCoders/mcp-server-semgrep/badges/card.svg" /></a>
</p>

Niezależny serwer MCP open source. Brak powiązań z Semgrep, Inc.

Lokalny serwer [Model Context Protocol](https://modelcontextprotocol.io) w wersji **2.0.0**. Uruchamia zainstalowane przez Ciebie CLI Semgrep albo OpenGrep, czyta JSON Semgrepa lub SARIF i może dodać kontekst blast radius z CLI Loctree, jeśli ten program jest dostępny.

W wersji 2.0.0 pakiet nie instaluje skanera, nie wysyła telemetrii i nie zawiera kodu Semgrepa, OpenGrepa ani Loctree.

## Wymagania

- Node.js 22 albo nowszy (aktualne linie LTS: 22, 24 i 26)
- Binarka `semgrep` albo `opengrep` na `PATH`, jeśli chcesz skanować. Serwer sam jej nie doinstaluje (`pip install` przy starcie został usunięty).
- Opcjonalnie CLI `loct` albo `loctree`. [Loctree](https://loctree.dev) jest oprogramowaniem source-available na licencji BUSL-1.1. Nie jest open source. Ten pakiet MIT nie kopiuje jego kodu.

OpenGrep jest na LGPL-2.1. Ten pakiet tylko uruchamia osobny proces, którego sam nie dostarcza.

## Instalacja

```bash
npm install -g mcp-server-semgrep
```

Albo z repozytorium:

```bash
git clone https://github.com/vetcoders/mcp-server-semgrep.git
cd mcp-server-semgrep
npm ci
npm run build
node build/index.js
```

Aktualizujesz z `1.0.1`? Wersja `2.0.0` wprowadza zmiany niekompatybilne wstecz: wymaga Node.js `>=22`, usuwa automatyczne `pip3 install semgrep` i nie przekazuje już `SEMGREP_APP_TOKEN` przez `--oauth-token` (Semgrep czyta zmienną środowiskową sam). Szczegóły: [CHANGELOG.md](CHANGELOG.md) i [docs/PUBLISHING.md](docs/PUBLISHING.md). Listing na Smithery zwracał HTTP 404 (sprawdzone 2026-12-14), więc nie ma tu do niego linku.

Przykład dla klienta stdio:

```json
{
  "mcpServers": {
    "semgrep": {
      "command": "node",
      "args": ["/absolutna/sciezka/do/mcp-server-semgrep/build/index.js"],
      "env": {
        "MCP_SERVER_SEMGREP_ALLOWED_ROOTS": "/absolutna/sciezka/do/projektu"
      }
    }
  }
}
```

W wersji 2.0.0 `SEMGREP_APP_TOKEN`, jeśli go ustawisz, zostaje w środowisku. Serwer nie dokleja go do argumentów procesu. Semgrep czyta tę zmienną sam. Wartość jest wycinana z tekstu narzędzi i logów.

## Zakres plików

Ścieżki muszą leżeć w `MCP_SERVER_SEMGREP_ALLOWED_ROOTS` (absolutne katalogi rozdzielone separatorem systemu). Bez tej zmiennej jedynym korzeniem jest katalog roboczy procesu. Symlink, którego realna ścieżka wychodzi poza te korzenie, jest odrzucany. Zapis używa `O_NOFOLLOW` na ostatnim składniku ścieżki (na Windows ten znacznik nie jest dostępny).

## Narzędzia

Dotychczasowe:

| Narzędzie | Działanie |
| --- | --- |
| `scan_directory` | `semgrep` albo `opengrep` z `scan --json --metrics=off`. Opcjonalny `engine`. |
| `list_rules` | Statyczna lista identyfikatorów rejestru. Bez sieci. |
| `analyze_results` | Podsumowanie pliku JSON Semgrepa. |
| `create_rule` | Zapis jednej reguły. Wzorzec i komunikat są cytowanymi skalarami YAML. |
| `filter_results` | Filtrowanie. Wyrażenia regularne lecą w workerze z limitem czasu. |
| `export_results` | Zapis `json`, `sarif` albo `text`. |
| `compare_results` | Różnica dwóch plików JSON. |

Nowe:

| Narzędzie | Działanie |
| --- | --- |
| `ingest_sarif` | Semgrep JSON albo SARIF 2.1 do jednej listy findingów. Podaj dokładnie jedno z `results_file` albo `document`. |
| `enrich_findings` | Blast radius Loctree dla ścieżek findingów. Podaj dokładnie jedno z `findings` albo `findings_file` oraz `root`. Brak Loctree nie przerywa odpowiedzi: dostajesz findingi i powód braku danych o wpływie. |

Domyślny silnik to `semgrep`. `opengrep` włączysz polem `engine` albo `MCP_SAST_ENGINE`. `MCP_SAST_BIN` musi być absolutną ścieżką, a nazwa pliku musi być nazwą wybranego silnika. `MCP_SAST_TIMEOUT_MS` ogranicza timeout skanu do zakresu 1–600 s (domyślnie 120 s). `LOCTREE_BIN` to opcjonalna absolutna ścieżka do `loct` albo `loctree`.

## Paczka dla agenta

Katalog `agent/` jest opcjonalny. Klonowanie repozytorium niczego samo nie uruchamia.

- `agent/skills/security-findings/SKILL.md` opisuje skan, SARIF i blast radius.
- `agent/hooks/post-edit-scan.mjs` skanuje zmieniony plik regułami z `agent/hooks/rules.yml`. Podłączasz to sam. Patrz `agent/hooks/README.md`.

## Rozwój

```bash
npm ci
npm run lint
npm run typecheck
npm test
npm run test:coverage
npm run audit:high
```

Progi pokrycia w `vitest.config.ts`: linie 80, instrukcje 80, funkcje 75, gałęzie 70.

CI odpala tę macierz na Node 22, 24 i 26 oraz CodeQL, Semgrep/OpenGrep, dependency review i gitleaks. OpenSSF Scorecard uruchamia się na `main` oraz cyklicznie.

## Bezpieczeństwo

Zgłoszenia: [SECURITY.md](SECURITY.md). Wydanie `1.0.1` naprawiło wstrzykiwanie poleceń przez powłokę; pełne utwardzenie skanera, izolacja ścieżek, worker dla wyrażeń regularnych i publikacja OIDC z provenance wchodzą w `2.0.0` (patrz [CHANGELOG.md](CHANGELOG.md)).

## Licencja

MIT. Patrz [LICENSE](LICENSE).

Osobno zainstalowane Loctree zostaje na BUSL-1.1. Osobno zainstalowany OpenGrep zostaje na LGPL-2.1. Semgrep pozostaje osobnym produktem firmy Semgrep, Inc.

## Podziękowania

- [stefanskiasan/semgrep-mcp-server](https://github.com/stefanskiasan/semgrep-mcp-server) za pierwotny pomysł
- BruceJin za zgłoszenie CWE-78 naprawione w 1.0.1
- [Semgrep](https://semgrep.dev/) za skaner, do którego ten serwer się odwołuje

---

Niezależny serwer MCP open source. Brak powiązań z Semgrep, Inc.

Vibecrafted with AI Agents by Vetcoders © 2024–2026 LibraxisAI
