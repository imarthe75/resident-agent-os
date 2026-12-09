#!/usr/bin/env python3
"""Compuerta de calidad configurable: el mismo criterio de aceptación para cualquier agente o persona.

Lee `.agent/quality-gate.json`:
    reglas   -> [{id, rutas (regex), patron (regex), ayuda, debe_rechazar: {ruta, linea}}]
    comandos -> {"rapido": [{nombre, cmd: [...]}], "completo": [...]}
    excluir  -> [rutas exactas]

Uso:
    python3 scripts/quality_gate.py                 # árbol de trabajo contra HEAD
    python3 scripts/quality_gate.py --staged        # hook pre-commit
    python3 scripts/quality_gate.py --base <ref>    # CI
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


def lineas_nuevas(raiz: Path, args) -> list[tuple[str, int, str]]:
    rango = ["--cached"] if args.staged else [args.base or "HEAD"]
    salida, ruta, num = [], None, 0
    for l in git(raiz, "diff", *rango, "--unified=0", "--no-color", "--diff-filter=AMR").splitlines():
        if l.startswith("+++ "):
            ruta = l[6:] if l.startswith("+++ b/") else None
        elif l.startswith("@@"):
            num = int(re.search(r"\+(\d+)", l).group(1))
        elif l.startswith("+") and ruta:
            salida.append((ruta, num, l[1:]))
            num += 1
    if not args.staged and not args.base:
        for f in git(raiz, "ls-files", "--others", "--exclude-standard").splitlines():
            try:
                texto = (raiz / f).read_text(encoding="utf-8")
            except (UnicodeDecodeError, OSError):
                continue  # binario: no hay líneas de código que revisar
            salida.extend((f, i, l) for i, l in enumerate(texto.splitlines(), 1))
    return salida


def autoprueba(cfg: dict) -> int:
    fallos = [r["id"] for r in cfg.get("reglas", [])
              if r not in evaluar(cfg, r["debe_rechazar"]["ruta"], r["debe_rechazar"]["linea"])]
    for f in fallos:
        print(f"✗ la regla {f} no rechaza su ejemplo")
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
