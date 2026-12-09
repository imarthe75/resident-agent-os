#!/usr/bin/env python3
"""Compuerta de calidad configurable: el mismo criterio de aceptación para cualquier agente o persona.

Lee `.agent/quality-gate.json`:
    reglas   -> [{id, rutas (regex), patron (regex), ayuda, debe_rechazar: {ruta, linea}}]
    comandos -> {"rapido": [{nombre, cmd: [...]}], "completo": [...]}
    excluir  -> [rutas exactas]

Uso:
    python3 scripts/quality_gate.py                 # árbol de trabajo contra HEAD
    python3 scripts/quality_gate.py --staged        # hook pre-commit
    python3 scripts/quality_gate.py --base <ref>    # CI: lo que trae la rama desde su base de fusión con <ref>
    python3 scripts/quality_gate.py --completo      # además los comandos lentos (pruebas, build)
    python3 scripts/quality_gate.py --autoprueba    # cada regla rechaza su ejemplo
"""
from __future__ import annotations

import argparse
import json
import re
import subprocess
import sys
from pathlib import Path


def git(raiz: Path, *args: str) -> str:
    p = subprocess.run(["git", *args], cwd=raiz, capture_output=True, text=True)
    if p.returncode != 0:
        sys.exit(f"git {' '.join(args)}: {p.stderr.strip()}")
    return p.stdout


def evaluar(cfg: dict, ruta: str, linea: str) -> list[dict]:
    if ruta in cfg.get("excluir", []):
        return []
    return [r for r in cfg.get("reglas", [])
            if re.search(r["rutas"], ruta) and re.search(r["patron"], linea)]


def _ruta_git(texto: str) -> str:
    """Ruta tal como la escribe git: entre comillas y con escapes C cuando tiene comillas, barras o caracteres de control."""
    if not (texto.startswith('"') and texto.endswith('"')):
        return texto
    crudo, i, cuerpo = bytearray(), 0, texto[1:-1]
    escapes = {"n": 10, "t": 9, "r": 13, '"': 34, "\\": 92, "a": 7, "b": 8, "f": 12, "v": 11}
    while i < len(cuerpo):
        c = cuerpo[i]
        if c == "\\" and i + 1 < len(cuerpo):
            sig = cuerpo[i + 1]
            if sig in "01234567":
                crudo.append(int(cuerpo[i + 1:i + 4], 8))
                i += 4
                continue
            crudo.append(escapes.get(sig, ord(sig)))
            i += 2
            continue
        crudo.extend(c.encode("utf-8"))
        i += 1
    return crudo.decode("utf-8", errors="replace")


def lineas_nuevas(raiz: Path, args) -> list[tuple[str, int, str]]:
    # --base compara contra la base de fusión (`base...HEAD`): solo cuenta lo que trae la rama, no lo que avanzó la rama destino.
    rango = ["--cached"] if args.staged else ([f"{args.base}...HEAD"] if args.base else ["HEAD"])
    salida, ruta, num, pendientes = [], None, 0, 0
    diff = git(raiz, "-c", "core.quotepath=off", "diff", *rango, "--unified=0", "--no-color", "--no-ext-diff",
               "--diff-filter=AMR")
    for l in diff.splitlines():
        if pendientes > 0:
            # Dentro de un hunk se cuenta por la cabecera @@: una línea agregada que empiece con "++ " o "@@" es contenido, no cabecera.
            if l.startswith("+"):
                if ruta:
                    salida.append((ruta, num, l[1:]))
                num += 1
                pendientes -= 1
            elif l.startswith("\\"):
                pass  # "\ No newline at end of file"
            continue
        if l.startswith("+++ "):
            # git añade un tabulador tras la ruta cuando ésta lleva espacios; una ruta que de verdad termine en tabulador viene citada.
            destino = _ruta_git(l[4:].rstrip("\t"))
            ruta = destino[2:] if destino.startswith("b/") else None
        elif l.startswith("@@"):
            m = re.match(r"@@ -\d+(?:,\d+)? \+(\d+)(?:,(\d+))? @@", l)
            if not m:
                sys.exit(f"Cabecera de diff no reconocida: {l!r}")
            num, pendientes = int(m.group(1)), int(m.group(2) if m.group(2) is not None else 1)
    if not args.staged and not args.base:
        for f in git(raiz, "ls-files", "-z", "--others", "--exclude-standard").split("\0"):
            if not f:
                continue
            try:
                texto = (raiz / f).read_text(encoding="utf-8")
            except (UnicodeDecodeError, OSError):
                continue  # binario o ilegible: no hay líneas de código que revisar
            salida.extend((f, i, l) for i, l in enumerate(texto.splitlines(), 1))
    return salida


def autoprueba(cfg: dict) -> int:
    fallos = [r["id"] for r in cfg.get("reglas", [])
              if not isinstance(r.get("debe_rechazar"), dict)
              or r not in evaluar(cfg, r["debe_rechazar"].get("ruta", ""), r["debe_rechazar"].get("linea", ""))]
    for f in fallos:
        print(f"✗ la regla {f} no rechaza su ejemplo (o no trae debe_rechazar)")
    if not fallos:
        print(f"✓ autoprueba: {len(cfg.get('reglas', []))} reglas rechazan su ejemplo")
    return 1 if fallos else 0


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--staged", action="store_true")
    ap.add_argument("--base")
    ap.add_argument("--completo", action="store_true")
    ap.add_argument("--autoprueba", action="store_true")
    ap.add_argument("--raiz", default=".")
    args = ap.parse_args()

    raiz = Path(args.raiz).resolve()
    archivo = raiz / ".agent" / "quality-gate.json"
    if not archivo.is_file():
        sys.exit(f"Falta {archivo}")
    cfg = json.loads(archivo.read_text(encoding="utf-8"))
    comandos = list(cfg.get("comandos", {}).get("rapido", []))
    if args.completo:
        comandos += cfg.get("comandos", {}).get("completo", [])
    if not cfg.get("reglas") and not comandos:
        sys.exit("La configuración no define reglas ni comandos: cero comprobaciones no es aprobar.")
    if args.autoprueba:
        return autoprueba(cfg)

    hallazgos = [f"{ruta}:{n} [{r['id']}] {r['ayuda']}"
                 for ruta, n, l in lineas_nuevas(raiz, args) for r in evaluar(cfg, ruta, l)]
    print(f"{'✓' if not hallazgos else '✗'} reglas del proyecto")
    for h in hallazgos:
        print("  " + h)
    ok = not hallazgos

    for c in comandos:
        try:
            p = subprocess.run(c["cmd"], cwd=raiz, capture_output=True, text=True)
            codigo, salida = p.returncode, p.stdout + p.stderr
        except FileNotFoundError as exc:
            codigo, salida = 127, str(exc)
        print(f"{'✓' if codigo == 0 else '✗'} {c['nombre']}")
        if codigo != 0:
            print("\n".join(salida.splitlines()[-25:]))
            ok = False

    print("\nCOMPUERTA " + ("APROBADA" if ok else "RECHAZADA")
          + ("" if args.completo else " (modo rápido: sin los comandos de «completo»)"))
    return 0 if ok else 1


if __name__ == "__main__":
    sys.exit(main())
