# MCP Server Semgrep

[![mcp-server-semgrep MCP server](https://glama.ai/mcp/servers/VetCoders/mcp-server-semgrep/badges/card.svg)](https://glama.ai/mcp/servers/VetCoders/mcp-server-semgrep)

Lokalny serwer [Model Context Protocol](https://modelcontextprotocol.io), który uruchamia zainstalowane przez Ciebie CLI Semgrep albo OpenGrep, czyta JSON Semgrepa lub SARIF i może dodać kontekst blast radius z CLI Loctree, jeśli ten program jest dostępny.

To nie jest oficjalny serwer MCP firmy Semgrep, Inc. Pakiet nie instaluje skanera, nie wysyła telemetrii i nie zawiera kodu Semgrepa, OpenGrepa ani Loctree.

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

Opublikowana wersja na npm to wciąż 1.0.1, dopóki właściciel nie otaguje nowego wydania. Szczegóły: [docs/PUBLISHING.md](docs/PUBLISHING.md). Listing na Smithery zwracał HTTP 404 (sprawdzone 2026-12-14), więc nie ma tu do niego linku.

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

`SEMGREP_APP_TOKEN`, jeśli go ustawisz, zostaje w środowisku. Serwer nie dokleja go do argumentów procesu. Semgrep czyta tę zmienną sam. Wartość jest wycinana z tekstu narzędzi i logów.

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

CI na pull requestach odpala to na Node 22, 24 i 26 oraz CodeQL, Semgrep/OpenGrep, dependency review i gitleaks. OpenSSF Scorecard jest zaplanowany na `main` i nie chodzi na pull requestach. Odznak tych bramek nie ma w README, dopóki nie przejdą na domyślnej gałęzi.

## Bezpieczeństwo

Zgłoszenia: [SECURITY.md](SECURITY.md). Wydanie 1.0.1 naprawiło wstrzykiwanie poleceń przez powłokę. Dalsze poprawki są w [CHANGELOG.md](CHANGELOG.md) w sekcji Unreleased i nie ma ich w tarballu 1.0.1.

## Licencja

MIT. Patrz [LICENSE](LICENSE).

Osobno zainstalowane Loctree zostaje na BUSL-1.1. Osobno zainstalowany OpenGrep zostaje na LGPL-2.1.

## Podziękowania

- [stefanskiasan/semgrep-mcp-server](https://github.com/stefanskiasan/semgrep-mcp-server) za pierwotny pomysł
- BruceJin za zgłoszenie CWE-78 naprawione w 1.0.1
- [Semgrep](https://semgrep.dev/) za skaner, do którego ten serwer się odwołuje
