#!/usr/bin/env python3
"""Drop SARIF results that carry in-source suppressions.

Semgrep records nosemgrep hits in SARIF with suppressions[]. GitHub code
scanning ignores that field, so those results have to be removed before upload.
"""

from __future__ import annotations

import json
import sys
from pathlib import Path


def drop_suppressed(document: dict) -> dict:
    for run in document.get("runs", []):
        results = run.get("results") or []
        run["results"] = [result for result in results if not result.get("suppressions")]
    return document


def main(argv: list[str]) -> int:
    if len(argv) != 2:
        print("usage: drop-sarif-suppressions.py <sarif-file>", file=sys.stderr)
        return 2
    path = Path(argv[1])
    document = json.loads(path.read_text(encoding="utf-8"))
    path.write_text(json.dumps(drop_suppressed(document)), encoding="utf-8")
    return 0


if __name__ == "__main__":
    raise SystemExit(main(sys.argv))
