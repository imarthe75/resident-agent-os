"""Regression tests for the read-only installation comparison."""

import json
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

SCRIPT = Path(__file__).resolve().parents[1] / "scripts" / "compare_project_skills.py"


def write_skill(root, name, text="Instrucciones"):
    directory = root / name
    directory.mkdir(parents=True)
    (directory / "SKILL.md").write_text(
        f"---\nname: {name}\ndescription: Descripción de prueba\n---\n{text}\n", encoding="utf-8"
    )
    return directory


class CompareProjectSkillsTest(unittest.TestCase):
    def test_inventory_compare_and_manifest_rename_without_writes(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            project, distribution = root / "project", root / "kit"
            write_skill(project / ".agents" / "skills", "misma", "Proyecto")
            write_skill(project / ".claude" / "skills", "antigua")
            write_skill(project / ".gemini" / "skills", "propia")
            incoming = write_skill(distribution / "skills", "misma", "Distribución")
            (incoming / "extra.md").write_text("Referencia", encoding="utf-8")
            write_skill(distribution / "skills", "nueva")
            (distribution / "KIT_MANIFEST.json").write_text(
                json.dumps({"renamed_skills": {"antigua": "nueva"}}), encoding="utf-8"
            )
            before = {p.relative_to(root): p.read_bytes() for p in root.rglob("*") if p.is_file()}
            result = subprocess.run(
                [sys.executable, str(SCRIPT), "--project", str(project), "--distribution", str(distribution)],
                check=True, capture_output=True, text=True,
            )
            report = json.loads(result.stdout)
            entries = {item["ruta"]: item for item in report["skills"]}
            same = entries[".agents/skills/misma"]
            self.assertEqual(same["estado"], "DIFERENTE")
            self.assertEqual(same["modificados"], ["SKILL.md"])
            self.assertEqual(same["solo_distribucion"], ["extra.md"])
            self.assertEqual(
                same["cambios"]["SKILL.md"]["rangos"],
                [{"tipo": "cambio", "proyecto": {"desde": 5, "hasta": 5}, "distribucion": {"desde": 5, "hasta": 5}}],
            )
            self.assertNotIn("Proyecto", result.stdout)
            self.assertNotIn("Distribución", result.stdout)
            self.assertEqual(same["formato"], [])
            self.assertIn("NO EVALUADO", same["estandares"])
            self.assertEqual(entries[".claude/skills/antigua"]["equivalente"], "skills/nueva")
            self.assertEqual(entries[".gemini/skills/propia"]["estado"], "SIN_EQUIVALENTE")
            after = {p.relative_to(root): p.read_bytes() for p in root.rglob("*") if p.is_file()}
            self.assertEqual(after, before)

    def test_identical_invalid_metadata_and_symlink_are_reported(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            project, distribution = root / "project", root / "ros"
            existing = write_skill(project / "skills", "igual")
            write_skill(distribution / "skills", "igual")
            (existing / "SKILL.md").write_text("---\nname: incorrecto\n---\n", encoding="utf-8")
            (distribution / "skills" / "igual" / "SKILL.md").write_bytes((existing / "SKILL.md").read_bytes())
            (project / ".claude").mkdir()
            (project / ".claude" / "skills").symlink_to(root, target_is_directory=True)
            result = subprocess.run(
                [sys.executable, str(SCRIPT), "--project", str(project), "--distribution", str(distribution)],
                check=True, capture_output=True, text=True,
            )
            entries = {item["ruta"]: item for item in json.loads(result.stdout)["skills"]}
            self.assertEqual(entries["skills/igual"]["estado"], "IDENTICA")
            self.assertEqual(len(entries["skills/igual"]["formato"]), 2)
            self.assertEqual(entries[".claude/skills"]["estado"], "NO_EVALUADO")

    def test_invalid_manifest_fails_explicitly(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            (root / "project").mkdir()
            (root / "kit" / "skills").mkdir(parents=True)
            (root / "kit" / "KIT_MANIFEST.json").write_text('{"renamed_skills":{"x":"../escape"}}')
            result = subprocess.run(
                [sys.executable, str(SCRIPT), "--project", str(root / "project"), "--distribution", str(root / "kit")],
                capture_output=True, text=True,
            )
            self.assertNotEqual(result.returncode, 0)
            self.assertIn("manifiesto no es válido", result.stderr)


if __name__ == "__main__":
    unittest.main()
