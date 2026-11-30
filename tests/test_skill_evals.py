"""Formato de `skills/<skill>/evals/evals.json` (ver evals/skills/README.md): descubribilidad y contenido declarados por skill."""
import json
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
SKILLS = ROOT / "skills"
FILES = sorted(SKILLS.glob("*/evals/evals.json"))


class SkillEvalsFormatTest(unittest.TestCase):
    def test_there_are_evals_for_the_critical_skills(self):
        names = {f.parent.parent.name for f in FILES}
        for s in ("backend-seguridad", "backend-modulo-crud", "frontend-auth-oidc"):
            self.assertIn(s, names)

    def test_each_file_is_well_formed(self):
        skills = {p.name for p in SKILLS.iterdir() if p.is_dir()}
        for f in FILES:
            data = json.loads(f.read_text(encoding="utf-8"))
            skill = f.parent.parent.name
            self.assertEqual(data["skill_name"], skill, f)
            ids = [e["id"] for e in data["evals"]]
            self.assertEqual(len(ids), len(set(ids)), f"ids repetidos en {f}")
            positives = [e for e in data["evals"] if e["should_load"]]
            decoys = [e for e in data["evals"] if not e["should_load"]]
            self.assertGreaterEqual(len(positives), 2, f"{skill}: faltan casos donde SÍ debe cargarse")
            self.assertGreaterEqual(len(decoys), 1, f"{skill}: falta un señuelo donde NO debe cargarse")
            for e in data["evals"]:
                self.assertTrue(e["prompt"].strip() and e["expected_output"].strip(), e["id"])
                self.assertTrue(e["assertions"] and all(isinstance(a, str) and a.strip() for a in e["assertions"]), e["id"])
                if e.get("decoy_skill"):
                    self.assertIn(e["decoy_skill"], skills, f"{e['id']}: la skill señuelo no existe")
                    self.assertNotEqual(e["decoy_skill"], skill)
            for e in decoys:
                self.assertTrue(e.get("decoy_skill"), f"{e['id']}: un señuelo nombra la skill correcta")


if __name__ == "__main__":
    unittest.main()
