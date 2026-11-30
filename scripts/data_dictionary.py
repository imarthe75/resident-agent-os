#!/usr/bin/env python3
"""Genera el diccionario de datos (Markdown) de los .sql de un proyecto: tablas y columnas con su tipo, su COMMENT ON y su clasificación de
datos personales por nombre (verifiers/personal_data.py).   python scripts/data_dictionary.py [--path .] [--out docs/diccionario-datos.md]
Lo que no tiene COMMENT sale como «(sin descripción)»: el verificador `data_dictionary` lo reporta. No lee la base de datos."""
import argparse
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from verifiers import personal_data as pd  # noqa: E402
from verifiers.checks import schema_model  # noqa: E402


def render(root: Path) -> str:
    tables, tcomments, ccomments = schema_model(root)
    clf = pd.Classifier(pd.load_extensions(root))
    out = ["# Diccionario de datos", "", "Generado de las migraciones `.sql` (no de la base viva). La clasificación de datos personales es por nombre de columna.", ""]
    for t in sorted(tables):
        out += [f"## `{t}`", "", tcomments.get(t, "(sin descripción)"), "", "| Columna | Tipo | Descripción | Dato personal |", "|---|---|---|---|"]
        for c, ty, _rel in tables[t]:
            status, cat, sens = clf.classify(t, c)
            flag = (f"{cat}{' (sensible)' if sens else ''}" if status == pd.PII else "")
            desc = ccomments.get((t, c), "(sin descripción)").replace("|", "\\|").replace("\n", " ")
            out.append(f"| `{c}` | {ty} | {desc} | {flag} |")
        out.append("")
    return "\n".join(out)


def main(argv=None) -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--path", default=".")
    ap.add_argument("--out")
    a = ap.parse_args(argv)
    text = render(Path(a.path).resolve())
    if a.out:
        Path(a.out).parent.mkdir(parents=True, exist_ok=True)
        Path(a.out).write_text(text, encoding="utf-8")
    else:
        print(text)
    return 0


if __name__ == "__main__":
    sys.exit(main())
