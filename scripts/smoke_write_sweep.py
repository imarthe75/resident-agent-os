#!/usr/bin/env python3
"""Barrido genérico de escritura sobre endpoints mutantes declarados en OpenAPI.

Envía payloads vacíos (`{}`) y UUIDs inexistentes a POST/PUT/PATCH/DELETE para detectar:
  - errores 500 no controlados (falta de validación o manejador global de excepciones);
  - falsos éxitos 200/204 al modificar o borrar un recurso inexistente ("0 filas = éxito").

Seguridad fail-closed: solo apunta a loopback (127.0.0.1/localhost/::1) salvo que se autorice
explícitamente un entorno de pruebas controlado mediante `--allow-host <host>`.
"""
from __future__ import annotations

import argparse
import ipaddress
import json
import os
import re
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
import uuid
from pathlib import Path
from typing import Any

_LOCAL_HOSTS = frozenset({"127.0.0.1", "localhost", "::1"})
_MUTATING_METHODS = ("POST", "PUT", "PATCH", "DELETE")
_PATH_PARAM_RE = re.compile(r"\{([^}]+)\}")


def is_allowed_target(base_url: str, allowed_hosts: set[str]) -> tuple[bool, str]:
    parsed = urllib.parse.urlparse(base_url)
    if parsed.scheme not in ("http", "https") or not parsed.hostname:
        return False, f"URL base inválida: {base_url!r}"
    host = parsed.hostname.lower()
    if host in _LOCAL_HOSTS or host in allowed_hosts:
        return True, host
    try:
        ip = ipaddress.ip_address(host)
        if ip.is_loopback:
            return True, host
    except ValueError:
        pass
    return False, f"host no autorizado '{host}': solo loopback o --allow-host explícito"


def load_spec(spec_file: str | None, openapi_url: str | None, timeout_s: float) -> dict[str, Any]:
    if spec_file:
        return json.loads(Path(spec_file).read_text(encoding="utf-8"))
    assert openapi_url
    req = urllib.request.Request(openapi_url, headers={"Accept": "application/json"})
    with urllib.request.urlopen(req, timeout=timeout_s) as resp:  # noqa: S310 - checked by caller
        return json.loads(resp.read().decode("utf-8"))


def build_probe_path(path_template: str, fake_uuid: str) -> tuple[str, bool]:
    has_params = bool(_PATH_PARAM_RE.search(path_template))
    concrete = _PATH_PARAM_RE.sub(lambda _m: fake_uuid, path_template)
    return concrete, has_params


def send_probe(
    url: str,
    method: str,
    token: str | None,
    timeout_s: float,
) -> tuple[int, str]:
    headers = {"Content-Type": "application/json", "Accept": "application/json"}
    if token:
        headers["Authorization"] = f"Bearer {token}"
    body = b"{}" if method in ("POST", "PUT", "PATCH") else None
    req = urllib.request.Request(url, data=body, headers=headers, method=method)
    try:
        with urllib.request.urlopen(req, timeout=timeout_s) as resp:  # noqa: S310 - guarded by is_allowed_target
            return int(resp.status), ""
    except urllib.error.HTTPError as err:
        return int(err.code), str(err.reason or "")


def run_sweep(
    spec: dict[str, Any],
    base_url: str,
    *,
    token: str | None = None,
    delay_ms: int = 100,
    timeout_s: float = 5.0,
    exclude_prefixes: tuple[str, ...] = (),
) -> dict[str, Any]:
    paths = spec.get("paths") or {}
    base = base_url.rstrip("/")
    findings: list[dict[str, Any]] = []
    checked = 0

    for raw_path, operations in sorted(paths.items()):
        if not isinstance(operations, dict):
            continue
        if any(raw_path.startswith(pref) for pref in exclude_prefixes):
            continue
        for method in _MUTATING_METHODS:
            op = operations.get(method.lower())
            if not isinstance(op, dict):
                continue
            fake_uuid = str(uuid.uuid4())
            concrete_path, has_id_param = build_probe_path(raw_path, fake_uuid)
            url = f"{base}{concrete_path}"
            status, _reason = send_probe(url, method, token, timeout_s)
            checked += 1
            if status >= 500:
                findings.append({
                    "method": method,
                    "path": raw_path,
                    "status": status,
                    "issue": "SERVER_ERROR_ON_EMPTY_OR_MISSING_ID",
                    "detail": f"{method} {concrete_path} devolvió HTTP {status} en lugar de 4xx.",
                })
            elif has_id_param and method in ("PUT", "PATCH", "DELETE") and 200 <= status < 300:
                findings.append({
                    "method": method,
                    "path": raw_path,
                    "status": status,
                    "issue": "SUCCESS_ON_NONEXISTENT_ID",
                    "detail": f"{method} {concrete_path} devolvió HTTP {status} con UUID inexistente (debe devolver 404/400).",
                })
            if delay_ms > 0:
                time.sleep(delay_ms / 1000.0)

    return {
        "checked": checked,
        "failed": len(findings),
        "ok": checked > 0 and len(findings) == 0,
        "findings": findings,
    }


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--base-url", required=True, help="URL base del servicio bajo prueba (ej. http://127.0.0.1:8000)")
    ap.add_argument("--spec-file", help="Ruta local a openapi.json")
    ap.add_argument("--openapi-url", help="URL local del esquema OpenAPI (ej. http://127.0.0.1:8000/openapi.json)")
    ap.add_argument("--token-env", default="", help="Nombre de variable de entorno con token Bearer (opcional)")
    ap.add_argument("--allow-host", action="append", default=[], help="Host de pruebas autorizado además de loopback")
    ap.add_argument("--exclude-prefix", action="append", default=[], help="Prefijo de ruta a excluir")
    ap.add_argument("--delay-ms", type=int, default=100, help="Espera entre peticiones para respetar rate limiting")
    ap.add_argument("--timeout", type=float, default=5.0)
    ap.add_argument("--json", action="store_true")
    args = ap.parse_args(argv)

    allowed = {h.strip().lower() for h in args.allow_host if h.strip()}
    ok_host, reason = is_allowed_target(args.base_url, allowed)
    if not ok_host:
        print(f"ERROR: {reason}", file=sys.stderr)
        return 2
    if not args.spec_file and not args.openapi_url:
        print("ERROR: indica --spec-file o --openapi-url.", file=sys.stderr)
        return 2
    if args.openapi_url:
        ok_spec, spec_reason = is_allowed_target(args.openapi_url, allowed)
        if not ok_spec:
            print(f"ERROR en --openapi-url: {spec_reason}", file=sys.stderr)
            return 2

    spec = load_spec(args.spec_file, args.openapi_url, args.timeout)
    token = os.getenv(args.token_env) if args.token_env else None
    report = run_sweep(
        spec,
        args.base_url,
        token=token,
        delay_ms=max(0, args.delay_ms),
        timeout_s=args.timeout,
        exclude_prefixes=tuple(args.exclude_prefix),
    )

    if args.json:
        print(json.dumps(report, ensure_ascii=False, indent=2))
    else:
        print(f"Endpoints mutantes probados: {report['checked']} | fallos: {report['failed']}")
        for f in report["findings"]:
            print(f"  - [{f['issue']}] {f['detail']}")

    if report["checked"] == 0:
        return 2
    return 0 if report["ok"] else 1


if __name__ == "__main__":
    sys.exit(main())
