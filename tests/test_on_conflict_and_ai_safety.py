"""Pruebas unitarias para los verificadores on_conflict_unique y ai_app_safety."""
import tempfile
import unittest
from pathlib import Path

from verifiers.checks import CUMPLE, NO_CUMPLE, NO_EVALUADO, REGISTRY, ai_app_safety, on_conflict_unique


class OnConflictUniqueTests(unittest.TestCase):
    def test_registered(self) -> None:
        self.assertIn("on_conflict_unique", REGISTRY)

    def test_no_eval_without_on_conflict(self) -> None:
        with tempfile.TemporaryDirectory() as d:
            root = Path(d)
            (root / "db").mkdir()
            (root / "db" / "01.sql").write_text("CREATE TABLE items (id uuid PRIMARY KEY);", encoding="utf-8")
            self.assertEqual(on_conflict_unique(root).status, NO_EVALUADO)

    def test_passes_with_matching_unique_index(self) -> None:
        with tempfile.TemporaryDirectory() as d:
            root = Path(d)
            (root / "db").mkdir()
            (root / "db" / "01.sql").write_text(
                "CREATE TABLE items (id uuid PRIMARY KEY, codigo text NOT NULL);\n"
                "CREATE UNIQUE INDEX uq_items_codigo ON items (codigo);\n"
                "INSERT INTO items (id, codigo) VALUES (gen_random_uuid(), 'A') ON CONFLICT (codigo) DO NOTHING;\n",
                encoding="utf-8",
            )
            r = on_conflict_unique(root)
            self.assertEqual(r.status, CUMPLE, r.detail)

    def test_fails_when_conflict_column_lacks_unique_or_partition_key(self) -> None:
        with tempfile.TemporaryDirectory() as d:
            root = Path(d)
            (root / "db").mkdir()
            (root / "db" / "01.sql").write_text(
                "CREATE TABLE asistencia (id uuid, alumno_id uuid, fecha date) PARTITION BY RANGE (fecha);\n"
                "INSERT INTO asistencia (id, alumno_id, fecha) VALUES (gen_random_uuid(), gen_random_uuid(), '2026-01-01')\n"
                "ON CONFLICT (alumno_id) DO NOTHING;\n",
                encoding="utf-8",
            )
            r = on_conflict_unique(root)
            self.assertEqual(r.status, NO_CUMPLE)
            self.assertTrue(any("partición" in msg for msg in r.detail), r.detail)


class AiAppSafetyTests(unittest.TestCase):
    def test_registered(self) -> None:
        self.assertIn("ai_app_safety", REGISTRY)

    def test_no_eval_without_llm_usage(self) -> None:
        with tempfile.TemporaryDirectory() as d:
            root = Path(d)
            (root / "app.py").write_text("def suma(a, b):\n    return a + b\n", encoding="utf-8")
            self.assertEqual(ai_app_safety(root).status, NO_EVALUADO)

    def test_fails_on_frontend_key_unsafe_eval_and_missing_limits(self) -> None:
        with tempfile.TemporaryDirectory() as d:
            root = Path(d)
            (root / "frontend" / "src").mkdir(parents=True)
            (root / "frontend" / "src" / "env.ts").write_text(
                "export const VITE_OPENAI_KEY = 'OPENAI_API_KEY=sk-test-fake';\n", encoding="utf-8"
            )
            (root / "backend.py").write_text(
                "from openai import OpenAI\n"
                "def ask(client, q):\n"
                "    response = client.chat.completions.create(model='gpt-4o-mini', messages=[{'role':'user','content':q}])\n"
                "    return eval(response)\n",
                encoding="utf-8",
            )
            r = ai_app_safety(root)
            self.assertEqual(r.status, NO_CUMPLE)
            joined = "\n".join(r.detail)
            self.assertIn("OWASP LLM02", joined)
            self.assertIn("OWASP LLM06", joined)
            self.assertIn("max_tokens", joined)
            self.assertIn("timeout", joined)

    def test_frontend_reading_public_llm_env_var_is_flagged(self) -> None:
        # Public env vars are bundled into the browser: reading one is as exposed as a literal (false negative before 1.0.35).
        with tempfile.TemporaryDirectory() as d:
            root = Path(d)
            (root / "frontend" / "src").mkdir(parents=True)
            (root / "frontend" / "src" / "chat.ts").write_text(
                "const key = import.meta.env.VITE_OPENAI_API_KEY;\n"
                "const k2 = process.env.NEXT_PUBLIC_GROQ_KEY;\n"
                "const k3 = 'gsk_abcdefghijklmnopqrstuvwxyz012345';\n"
                "const ok = import.meta.env.VITE_API_BASE_URL;\n",
                encoding="utf-8",
            )
            r = ai_app_safety(root)
            self.assertEqual(r.status, NO_CUMPLE)
            lines = [x for x in r.detail if "LLM02" in x]
            self.assertEqual([x.split(":")[1] for x in lines], ["1", "2", "3"])

    def test_backend_env_read_is_not_a_frontend_leak(self) -> None:
        with tempfile.TemporaryDirectory() as d:
            root = Path(d)
            (root / "backend.py").write_text(
                "import os\nfrom openai import OpenAI\nclient = OpenAI(api_key=os.getenv('OPENAI_API_KEY'), timeout=15)\n"
                "def ask(q):\n    return client.chat.completions.create(model='m', max_tokens=100, messages=[])\n",
                encoding="utf-8",
            )
            self.assertEqual(ai_app_safety(root).status, CUMPLE)

    def test_passes_with_timeout_max_tokens_and_safe_handling(self) -> None:
        with tempfile.TemporaryDirectory() as d:
            root = Path(d)
            (root / "backend.py").write_text(
                "from openai import OpenAI\n"
                "def ask(client, q):\n"
                "    return client.chat.completions.create(\n"
                "        model='gpt-4o-mini', timeout=15, max_tokens=500,\n"
                "        messages=[{'role': 'user', 'content': q}]\n"
                "    )\n",
                encoding="utf-8",
            )
            r = ai_app_safety(root)
            self.assertEqual(r.status, CUMPLE, r.detail)


if __name__ == "__main__":
    unittest.main()
