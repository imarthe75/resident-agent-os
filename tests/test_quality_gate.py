"""scripts/quality_gate.py: la compuerta no puede dejar pasar líneas nuevas por cómo git escribe el diff, ni aprobar sin comprobar nada."""
import json
import shutil
import subprocess
import sys
from pathlib import Path

import pytest

GATE = Path(__file__).resolve().parent.parent / "scripts" / "quality_gate.py"
TEMPLATE = Path(__file__).resolve().parent.parent / "templates" / "quality-gate" / "quality-gate.json"

pytestmark = pytest.mark.skipif(shutil.which("git") is None, reason="git no está instalado")


def _git(repo, *args):
    subprocess.run(["git", "-c", "user.email=t@t", "-c", "user.name=t", *args], cwd=repo, check=True, capture_output=True)


def _repo(tmp_path, cfg=None):
    (tmp_path / ".agent").mkdir()
    if cfg is None:
        shutil.copy(TEMPLATE, tmp_path / ".agent" / "quality-gate.json")
    else:
        (tmp_path / ".agent" / "quality-gate.json").write_text(json.dumps(cfg), encoding="utf-8")
    _git(tmp_path, "init", "-q", "-b", "main")
    _git(tmp_path, "add", "-A")
    _git(tmp_path, "commit", "-qm", "base")
    return tmp_path


def _gate(repo, *args):
    p = subprocess.run([sys.executable, str(GATE), "--raiz", str(repo), *args], capture_output=True, text=True)
    return p.returncode, p.stdout + p.stderr


def _write(repo, rel, text):
    f = repo / rel
    f.parent.mkdir(parents=True, exist_ok=True)
    f.write_text(text, encoding="utf-8")


def test_paths_git_quotes_are_still_checked(tmp_path):
    """Acentos, espacios y comillas en el nombre: git puede citar la ruta; la compuerta debe revisarla igual."""
    repo = _repo(tmp_path)
    for name in ("src/configuración.py", "src/con espacio.py", 'src/comilla"rara.py'):
        _write(repo, name, "# TODO: calcular\n")
    _git(repo, "add", "-A")
    rc, out = _gate(repo, "--staged")
    assert rc == 1
    for name in ("src/configuración.py", "src/con espacio.py", 'src/comilla"rara.py'):
        assert f"{name}:1 [PENDIENTE]" in out, out


def test_added_line_that_looks_like_a_diff_header_does_not_hide_the_rest(tmp_path):
    repo = _repo(tmp_path)
    _write(repo, "src/b.py", "x = 1\n++ y\n+++ z\n@@ w\n# TODO: calcular\n")
    _git(repo, "add", "-A")
    rc, out = _gate(repo, "--staged")
    assert rc == 1 and "src/b.py:5 [PENDIENTE]" in out, out


def test_line_numbers_follow_each_hunk(tmp_path):
    repo = _repo(tmp_path)
    _write(repo, "src/c.py", "".join(f"l{i}\n" for i in range(1, 21)))
    _git(repo, "add", "-A")
    _git(repo, "commit", "-qm", "c")
    lines = [f"l{i}\n" for i in range(1, 21)]
    lines[2] = "# TODO: uno\n"
    lines[15] = "# TODO: dos\n"
    _write(repo, "src/c.py", "".join(lines))
    rc, out = _gate(repo)
    assert rc == 1 and "src/c.py:3 [PENDIENTE]" in out and "src/c.py:16 [PENDIENTE]" in out, out


def test_base_counts_only_what_the_branch_brings(tmp_path):
    """--base mide la rama desde su base de fusión: lo que avanzó la rama destino no se le cobra a la rama."""
    repo = _repo(tmp_path)
    _git(repo, "checkout", "-qb", "rama")
    _write(repo, "src/rama.py", "# TODO: de la rama\n")
    _git(repo, "add", "-A")
    _git(repo, "commit", "-qm", "rama")
    _git(repo, "checkout", "-q", "main")
    _write(repo, "src/destino.py", "x = 1\n")
    _git(repo, "add", "-A")
    _git(repo, "commit", "-qm", "destino")
    _git(repo, "checkout", "-q", "rama")
    rc, out = _gate(repo, "--base", "main")
    assert rc == 1 and "src/rama.py:1 [PENDIENTE]" in out and "destino.py" not in out, out


def test_untracked_files_count_in_working_tree_mode(tmp_path):
    repo = _repo(tmp_path)
    _write(repo, "src/nuevo archivo.py", "# TODO: calcular\n")
    rc, out = _gate(repo)
    assert rc == 1 and "src/nuevo archivo.py:1 [PENDIENTE]" in out, out


def test_clean_change_passes_and_failing_command_rejects(tmp_path):
    repo = _repo(tmp_path)
    _write(repo, "src/ok.py", "x = 1\n")
    _git(repo, "add", "-A")
    assert _gate(repo, "--staged")[0] == 0
    rc, out = _gate(repo, "--staged", "--completo")   # la plantilla trae `false` como comando de pruebas a sustituir
    assert rc == 1 and "COMPUERTA RECHAZADA" in out


def test_zero_checks_is_not_an_approval(tmp_path):
    repo = _repo(tmp_path, cfg={"reglas": [], "comandos": {}})
    rc, out = _gate(repo)
    assert rc != 0 and "cero comprobaciones" in out


def test_autoprueba_rejects_a_rule_without_its_example(tmp_path):
    cfg = json.loads(TEMPLATE.read_text(encoding="utf-8"))
    del cfg["reglas"][0]["debe_rechazar"]
    repo = _repo(tmp_path, cfg=cfg)
    rc, out = _gate(repo, "--autoprueba")
    assert rc == 1 and cfg["reglas"][0]["id"] in out, out
