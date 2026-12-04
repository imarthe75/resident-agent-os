#!/usr/bin/env python3
"""Send a GitLab CI JUnit report to the project-scoped Resident UI endpoint."""

import argparse
import ipaddress
import json
import os
import ssl
import sys
import urllib.error
import urllib.parse
import urllib.request
from datetime import datetime, timezone
from pathlib import Path

MAX_JUNIT_BYTES = 5 * 1024 * 1024
MAX_RESPONSE_BYTES = 64 * 1024
ENDPOINT_PATH = "/api/ci/junit"
STATUS_MAP = {"success": "success", "failed": "failed", "canceled": "canceled"}
INTERNAL_SUFFIXES = (".internal", ".local", ".lan", ".corp", ".home", ".arpa")


class NoRedirectHandler(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, request, response, code, message, headers, new_url):
        return None


def is_internal_host(hostname: str) -> bool:
    host = hostname.strip().lower().strip("[]")
    if not host:
        return False
    if host in {"localhost", "127.0.0.1", "::1"}:
        return True
    try:
        ip = ipaddress.ip_address(host)
        return ip.is_private or ip.is_loopback or ip.is_link_local
    except ValueError:
        pass
    return "." not in host or host.endswith(INTERNAL_SUFFIXES)


def validate_endpoint(value: str, *, allow_internal_http: bool = False) -> str:
    parsed = urllib.parse.urlsplit(value)
    if parsed.scheme not in {"https", "http"} or not parsed.hostname:
        raise ValueError("ROS_CI_INGEST_URL debe ser una URL HTTP(S) absoluta.")
    if parsed.username or parsed.password or parsed.query or parsed.fragment:
        raise ValueError("ROS_CI_INGEST_URL no debe contener credenciales, query ni fragmento.")
    if parsed.path.rstrip("/") != ENDPOINT_PATH:
        raise ValueError(f"ROS_CI_INGEST_URL debe terminar en {ENDPOINT_PATH}.")
    host = parsed.hostname.lower()
    if parsed.scheme != "https":
        if host in {"localhost", "127.0.0.1", "::1"}:
            return value
        if allow_internal_http and is_internal_host(host):
            return value
        raise ValueError("La ingesta remota requiere HTTPS (o HTTP en red interna con --allow-internal-http / ROS_CI_ALLOW_INTERNAL_HTTP=1).")
    return value


def build_payload(junit_path: Path, env: dict[str, str], now: datetime | None = None) -> dict[str, str]:
    required = ("ROS_PROJECT_ID", "CI_PIPELINE_ID", "CI_COMMIT_SHA", "CI_COMMIT_REF_NAME", "CI_JOB_STARTED_AT", "CI_JOB_STATUS")
    missing = [key for key in required if not env.get(key)]
    if missing:
        raise ValueError(f"Faltan variables de CI: {', '.join(missing)}.")

    status = STATUS_MAP.get(env["CI_JOB_STATUS"])
    if status is None:
        raise ValueError("CI_JOB_STATUS debe ser success, failed o canceled.")
    report_path = junit_path.expanduser()
    if report_path.is_symlink() or not report_path.is_file():
        raise ValueError("El reporte JUnit debe ser un archivo regular, no un enlace simbólico.")
    with report_path.open("rb") as report_file:
        raw_xml = report_file.read(MAX_JUNIT_BYTES + 1)
    if len(raw_xml) > MAX_JUNIT_BYTES:
        raise ValueError("El reporte JUnit excede 5 MiB.")
    xml = raw_xml.decode("utf-8-sig")
    started_at = datetime.fromisoformat(env["CI_JOB_STARTED_AT"].replace("Z", "+00:00"))
    if started_at.tzinfo is None:
        raise ValueError("CI_JOB_STARTED_AT debe incluir zona horaria.")
    finished_at = now or datetime.now(timezone.utc)
    if finished_at.tzinfo is None:
        raise ValueError("La hora de finalización debe incluir zona horaria.")
    return {
        "project_id": env["ROS_PROJECT_ID"],
        "pipeline_id": env["CI_PIPELINE_ID"],
        "commit_sha": env["CI_COMMIT_SHA"],
        "ref": env["CI_COMMIT_REF_NAME"],
        "status": status,
        "created_at": started_at.astimezone(timezone.utc).isoformat(),
        "finished_at": finished_at.astimezone(timezone.utc).isoformat(),
        "junit_xml": xml,
    }


def send_payload(endpoint: str, token: str, payload: dict[str, str], *, allow_internal_http: bool = False) -> dict[str, object]:
    validate_endpoint(endpoint, allow_internal_http=allow_internal_http)
    if len(token.encode("utf-8")) < 32:
        raise ValueError("ROS_CI_INGEST_TOKEN debe tener al menos 32 bytes.")
    request = urllib.request.Request(
        endpoint,
        data=json.dumps(payload, ensure_ascii=False).encode("utf-8"),
        headers={"Authorization": f"Bearer {token}", "Content-Type": "application/json"},
        method="POST",
    )
    opener = urllib.request.build_opener(NoRedirectHandler(), urllib.request.HTTPSHandler(context=ssl.create_default_context()))
    try:
        with opener.open(request, timeout=15) as response:
            if response.status not in {200, 201}:
                raise ValueError(f"El endpoint rechazó la ingesta (HTTP {response.status}).")
            raw_response = response.read(MAX_RESPONSE_BYTES + 1)
    except urllib.error.HTTPError as error:
        error.close()
        raise ValueError(f"El endpoint rechazó la ingesta (HTTP {error.code}); no se siguieron redirecciones.") from None
    if len(raw_response) > MAX_RESPONSE_BYTES:
        raise ValueError("La respuesta del endpoint excede el límite.")
    result = json.loads(raw_response)
    if not isinstance(result, dict) or result.get("accepted") is not True:
        raise ValueError("El endpoint no confirmó la aceptación de la evidencia.")
    return result


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--junit", type=Path, default=Path("junit.xml"), help="Ruta del reporte JUnit (por omisión: junit.xml)")
    parser.add_argument(
        "--allow-internal-http",
        action="store_true",
        help="Permite HTTP solo para destinos de red interna (RFC 1918 / .internal / .local). También activable con ROS_CI_ALLOW_INTERNAL_HTTP=1.",
    )
    args = parser.parse_args()
    allow_internal_http = args.allow_internal_http or os.environ.get("ROS_CI_ALLOW_INTERNAL_HTTP", "").strip().lower() in {"1", "true", "yes"}
    try:
        endpoint = validate_endpoint(os.environ.get("ROS_CI_INGEST_URL", ""), allow_internal_http=allow_internal_http)
        token = os.environ.get("ROS_CI_INGEST_TOKEN", "")
        payload = build_payload(args.junit, dict(os.environ))
        result = send_payload(endpoint, token, payload, allow_internal_http=allow_internal_http)
    except (OSError, UnicodeError, urllib.error.URLError, ValueError) as error:
        print(f"No se pudo enviar la evidencia JUnit: {error}", file=sys.stderr)
        return 1
    print(json.dumps({
        "accepted": True,
        "duplicate": result.get("duplicate", False),
        "pipeline_id": payload["pipeline_id"],
        "status": payload["status"],
    }))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
