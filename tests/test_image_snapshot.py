"""scripts/image_snapshot.sh: valida sus argumentos antes de tocar Docker y no restaura sin SHA-256 ni ID."""
import shutil
import subprocess
from pathlib import Path

import pytest

SCRIPT = Path(__file__).resolve().parent.parent / "scripts" / "image_snapshot.sh"
pytestmark = pytest.mark.skipif(shutil.which("bash") is None, reason="bash no está instalado")


def _run(*args, env_dir):
    return subprocess.run(["bash", str(SCRIPT), *args], capture_output=True, text=True, env={"PATH": "/usr/bin:/bin", "IMAGE_BACKUP_DIR": str(env_dir)})


def test_rejects_unsafe_reason_and_bad_usage(tmp_path):
    r = _run("guardar", "app:1", "motivo con espacios; rm -rf /", env_dir=tmp_path)
    assert r.returncode == 1 and "motivo solo con" in r.stderr
    assert _run("otra-cosa", env_dir=tmp_path).returncode == 1


def test_restore_requires_checksum_and_id(tmp_path):
    tar = tmp_path / "x.tar"
    tar.write_bytes(b"no es una imagen")
    r = _run("restaurar", str(tar), env_dir=tmp_path)
    assert r.returncode == 1 and "faltan" in r.stderr
    (tmp_path / "x.tar.sha256").write_text("0" * 64 + "  x.tar\n")
    (tmp_path / "x.tar.id").write_text("sha256:abc\napp:1\n")
    r = _run("restaurar", str(tar), env_dir=tmp_path)
    assert r.returncode == 1 and "SHA-256 no coincide" in r.stderr
