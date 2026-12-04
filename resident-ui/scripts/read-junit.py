#!/usr/bin/env python3
"""Summarize a local JUnit XML report without exposing test output."""

import json
import os
import sys
from datetime import datetime, timezone
from pathlib import Path

from defusedxml import ElementTree as ET
from defusedxml.common import DefusedXmlException

MAX_BYTES = 5 * 1024 * 1024


def classify(case) -> str:
    tags = {child.tag for child in case}
    return "errors" if "error" in tags else "failed" if "failure" in tags else "skipped" if "skipped" in tags else "passed"


def main() -> None:
    data_dir = Path(sys.argv[1])
    if not data_dir.exists():
        print(json.dumps({"available": False}))
        return
    data_dir = data_dir.resolve(strict=True)
    report = data_dir / "qa" / "junit.xml"
    if not report.exists():
        print(json.dumps({"available": False}))
        return
    resolved = report.resolve(strict=True)
    if not resolved.is_relative_to(data_dir) or not resolved.is_file():
        raise ValueError("El reporte debe ser un archivo dentro del directorio de datos")
    with resolved.open("rb") as source:
        modified_at = datetime.fromtimestamp(os.fstat(source.fileno()).st_mtime, timezone.utc).isoformat()
        contents = source.read(MAX_BYTES + 1)
    if len(contents) > MAX_BYTES:
        raise ValueError("El reporte excede el límite o contiene declaraciones XML no permitidas")
    text = contents.decode("utf-8-sig")
    if "<!DOCTYPE" in text.upper() or "<!ENTITY" in text.upper():
        raise ValueError("El reporte excede el límite o contiene declaraciones XML no permitidas")
    root = ET.fromstring(text)
    if root.tag not in ("testsuite", "testsuites"):
        raise ValueError("La raíz no es un reporte JUnit")
    cases = list(root.iter("testcase"))
    for suite in root.iter():
        if suite.tag not in ("testsuite", "testsuites"):
            continue
        suite_cases = list(suite.iter("testcase"))
        totals = {
            "tests": len(suite_cases),
            "failures": sum(classify(case) == "failed" for case in suite_cases),
            "errors": sum(classify(case) == "errors" for case in suite_cases),
            "skipped": sum(classify(case) == "skipped" for case in suite_cases),
        }
        for field, total in totals.items():
            declared = suite.attrib.get(field)
            if declared is not None and (not declared.isdecimal() or int(declared) != total):
                raise ValueError("El total declarado no coincide con los casos del reporte")
    counts = {"passed": 0, "failed": 0, "errors": 0, "skipped": 0}
    for case in cases:
        counts[classify(case)] += 1
    print(json.dumps({"available": True, "file_modified_at": modified_at, "total": len(cases), **counts}))


if __name__ == "__main__":
    try:
        main()
    except (OSError, ValueError, ET.ParseError, DefusedXmlException) as error:
        print(f"No se pudo leer JUnit: {error}", file=sys.stderr)
        sys.exit(1)
