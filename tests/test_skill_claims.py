"""Lo que las skills, reglas y guías afirman sobre el código existe (extiende test_skill_references.py).

`test_skill_references` comprueba rutas entre skills y nombres de skills. Esta comprueba las demás afirmaciones que se pueden verificar sin
ambigüedad: herramientas MCP `ros_*`, variables `ROS_*`, scripts `scripts/...` y que los hooks registrados existan y estén en las dos
disposiciones (proyecto y plugin). Está acotada a propósito: un chequeo ingenuo de «todo lo que parece una variable» marcó 67 de 76 citas
(eran códigos de eventos) y rutas relativas a la skill; aquí solo se mira lo que tiene un prefijo propio o una forma inequívoca.
CHANGELOG y DECISIONS son historia (citan cosas que ya no existen) y se omiten.
"""
import json
import re
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
DOC_DIRS = ("skills", "rules", "agents", "contexts", "commands", "docs")
HISTORY = {"CHANGELOG.md", "FINAL_SUMMARY.md"}
SOURCE_SUFFIXES = {".py", ".js", ".ts", ".tsx", ".yml", ".yaml", ".sh", ".json", ".mjs"}
SKIP_PARTS = {"node_modules", ".git", ".next", "__pycache__"}


def _docs():
    files = [f for d in DOC_DIRS for f in (ROOT / d).rglob("*.md")] + [f for f in ROOT.glob("*.md") if f.name not in HISTORY]
    for f in files:
        if not SKIP_PARTS & set(f.parts) and "DECISIONS" not in f.parts:
            yield f, f.read_text(encoding="utf-8", errors="ignore")


def _source_text() -> str:
    out = []
    for f in ROOT.rglob("*"):
        if f.suffix in SOURCE_SUFFIXES and f.is_file() and not SKIP_PARTS & set(f.parts) and f.stat().st_size < 2_000_000:
            out.append(f.read_text(encoding="utf-8", errors="ignore"))
    return "\n".join(out)


class SkillClaimsTest(unittest.TestCase):
    def test_cited_mcp_tools_exist(self):
        spec = (ROOT / "agent" / "mcp_server.py").read_text(encoding="utf-8")
        defined = set(re.findall(r'"name":\s*"(ros_[a-z_]+)"', spec))
        bad = sorted({f"{f.relative_to(ROOT)}: {m.group(1)}" for f, t in _docs() for m in re.finditer(r"`(ros_[a-z_]+)`", t) if m.group(1) not in defined})
        self.assertEqual(bad, [])

    def test_cited_ros_environment_variables_exist_in_the_code(self):
        source = _source_text()
        bad = sorted({f"{f.relative_to(ROOT)}: {m.group(1)}" for f, t in _docs() for m in re.finditer(r"`(ROS_[A-Z0-9_]+)(?:=[^`]*)?`", t)
                      if m.group(1) not in source.replace(t, "")})
        self.assertEqual(bad, [])

    def test_cited_scripts_exist(self):
        bad = []
        for f, t in _docs():
            for m in re.finditer(r"`(scripts/[\w./-]+\.(?:py|js|sh))`", t):
                p = m.group(1)
                if not any((base / p).exists() for base in (ROOT, f.parent, f.parent.parent)):
                    bad.append(f"{f.relative_to(ROOT)}: {p}")
        self.assertEqual(sorted(set(bad)), [])

    def test_registered_hooks_exist_and_both_layouts_register_the_same_ones(self):
        def scripts(path):
            data = json.loads(path.read_text(encoding="utf-8"))
            found = set()
            for blocks in data["hooks"].values():
                for blk in blocks:
                    for h in blk["hooks"]:
                        found.update(re.findall(r"scripts/[\w./-]+\.js", h["command"]))
            return found
        project, plugin = scripts(ROOT / ".claude" / "settings.json"), scripts(ROOT / "hooks" / "hooks.json")
        for s in project | plugin:
            self.assertTrue((ROOT / s).exists(), f"hook registrado que no existe: {s}")
        self.assertEqual(project, plugin, "el proyecto y el plugin registran hooks distintos")


if __name__ == "__main__":
    unittest.main()
