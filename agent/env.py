"""Lightweight .env loader and Hub port resolution for Resident Agent OS (zero external deps).

Solves two recurring host-side pitfalls:
1. Running `python3 -m agent memory` / `doctor` / `mcp` directly from the shell without manually
   exporting `.env` variables (like `POSTGRES_PASSWORD` or `POSTGRES_HOST_PORT`).
2. Host port collisions when an external PostgreSQL (port 5432) or Redis/Valkey (port 6379) is
   already running on the machine: `.env` sets `POSTGRES_HOST_PORT=55432` (used by `docker-compose.yml`
   to publish `127.0.0.1:${POSTGRES_HOST_PORT:-5432}:5432`) while keeping internal container-to-container
   `POSTGRES_PORT=5432` untouched.
"""

from __future__ import annotations

import logging
import os
from pathlib import Path
from typing import Iterable, Optional

logger = logging.getLogger(__name__)

_LOCAL_HOSTS = frozenset({"127.0.0.1", "localhost", "::1"})


def _parse_dotenv_line(raw_line: str) -> Optional[tuple[str, str]]:
    line = raw_line.strip()
    if not line or line.startswith("#"):
        return None
    if line.startswith("export "):
        line = line[7:].strip()
    if "=" not in line:
        return None
    key, value = line.split("=", 1)
    key = key.strip()
    if not key or not all(ch.isalnum() or ch == "_" for ch in key):
        return None
    value = value.strip()
    if len(value) >= 2 and value[0] == value[-1] and value[0] in ("'", '"'):
        value = value[1:-1]
    elif " #" in value:
        value = value.split(" #", 1)[0].rstrip()
    return key, value


def load_dotenv_if_present(search_dirs: Optional[Iterable[Path | str]] = None) -> list[str]:
    """Load `.env` files into `os.environ` without overwriting variables already set in the shell.

    Checks `Path.cwd()` first, then the framework root, so project-local `.env` takes precedence
    over any fallback while explicit shell environment variables always win.
    """
    candidates: list[Path] = []
    if search_dirs is not None:
        for d in search_dirs:
            candidates.append(Path(d).resolve())
    else:
        candidates.append(Path.cwd().resolve())
        candidates.append(Path(__file__).resolve().parents[1])

    seen: set[Path] = set()
    loaded: list[str] = []
    for base in candidates:
        env_file = base / ".env"
        if env_file in seen or not env_file.is_file():
            continue
        seen.add(env_file)
        try:
            text = env_file.read_text(encoding="utf-8", errors="replace")
        except OSError as exc:
            logger.warning("Could not read %s: %s", env_file, exc, exc_info=True)
            continue
        for raw_line in text.splitlines():
            parsed = _parse_dotenv_line(raw_line)
            if parsed is None:
                continue
            key, val = parsed
            if key not in os.environ:
                os.environ[key] = val
        loaded.append(str(env_file))
    return loaded


def _parse_port(raw: Optional[str], default: int) -> int:
    if raw is None or not str(raw).strip():
        return default
    try:
        port = int(str(raw).strip())
        if 1 <= port <= 65535:
            return port
    except ValueError as exc:
        logger.warning("Invalid TCP port %r (falling back to %d): %s", raw, default, exc)
    return default


def resolve_pg_connection(search_dirs: Optional[Iterable[Path | str]] = None) -> dict[str, object]:
    """Resolve PostgreSQL connection for agent-db, prioritizing `ROS_POSTGRES_*` / `AGENT_PG_PASSWORD` over `POSTGRES_*`.

    Prevents collisions when a consumer project already defines `POSTGRES_*` for its own database.
    Also supports legacy `AGENT_POSTGRES_*` overrides and honors `POSTGRES_HOST_PORT` on localhost.
    """
    load_dotenv_if_present(search_dirs)
    host = (
        os.getenv("ROS_POSTGRES_HOST")
        or os.getenv("AGENT_POSTGRES_HOST")
        or os.getenv("POSTGRES_HOST")
        or "127.0.0.1"
    ).strip() or "127.0.0.1"
    explicit_ros_port = os.getenv("ROS_POSTGRES_PORT")
    if explicit_ros_port:
        port = _parse_port(explicit_ros_port, 5432)
    elif host.lower() in _LOCAL_HOSTS:
        port = _parse_port(
            os.getenv("AGENT_POSTGRES_HOST_PORT")
            or os.getenv("AGENT_POSTGRES_PORT")
            or os.getenv("POSTGRES_HOST_PORT")
            or os.getenv("POSTGRES_PORT"),
            5432,
        )
    else:
        port = _parse_port(os.getenv("AGENT_POSTGRES_PORT") or os.getenv("POSTGRES_PORT"), 5432)
    return {
        "host": host,
        "port": port,
        "user": os.getenv("ROS_POSTGRES_USER") or os.getenv("AGENT_POSTGRES_USER") or os.getenv("POSTGRES_USER", "admin"),
        "database": os.getenv("ROS_POSTGRES_DB") or os.getenv("AGENT_POSTGRES_DB") or os.getenv("POSTGRES_DB", "db_resident_knowledge"),
        "password": (
            os.getenv("ROS_POSTGRES_PASSWORD")
            or os.getenv("AGENT_PG_PASSWORD")
            or os.getenv("AGENT_POSTGRES_PASSWORD")
            or os.getenv("POSTGRES_PASSWORD", "")
        ),
    }


def resolve_valkey_connection(search_dirs: Optional[Iterable[Path | str]] = None) -> dict[str, object]:
    """Resolve Valkey host, port and db, prioritizing `ROS_VALKEY_*` overrides over `VALKEY_*`."""
    load_dotenv_if_present(search_dirs)
    host = (os.getenv("ROS_VALKEY_HOST") or os.getenv("VALKEY_HOST") or "127.0.0.1").strip() or "127.0.0.1"
    explicit_ros_port = os.getenv("ROS_VALKEY_PORT")
    if explicit_ros_port:
        port = _parse_port(explicit_ros_port, 6379)
    elif host.lower() in _LOCAL_HOSTS:
        port = _parse_port(os.getenv("VALKEY_HOST_PORT") or os.getenv("VALKEY_PORT"), 6379)
    else:
        port = _parse_port(os.getenv("VALKEY_PORT"), 6379)
    raw_db = os.getenv("ROS_VALKEY_DB") or os.getenv("VALKEY_DB")
    return {
        "host": host,
        "port": port,
        "db": _parse_port(raw_db, 0) if raw_db else 0,
    }
