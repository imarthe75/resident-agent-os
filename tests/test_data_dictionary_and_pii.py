"""Verificadores `data_dictionary` y `pii_classified` y el generador del diccionario de datos."""
import sys
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
sys.path.insert(0, str(ROOT / "scripts"))
from verifiers import checks as c  # noqa: E402
from verifiers import personal_data as pd  # noqa: E402
import data_dictionary  # noqa: E402

GOOD = """CREATE TABLE persona (id uuid PRIMARY KEY, nombre text, correo text, numero_tarjeta_token text, created_at timestamptz);
COMMENT ON TABLE persona IS 'Personas atendidas';
COMMENT ON COLUMN persona.nombre IS 'Dato personal (nombre): identificación del solicitante';
COMMENT ON COLUMN persona.correo IS 'Dato personal (contacto): notificaciones';
COMMENT ON COLUMN persona.numero_tarjeta_token IS 'Token del procesador de pagos; dato personal clasificado como financiero';
"""
BAD = """CREATE TABLE persona (id uuid PRIMARY KEY, nombre text, correo text, numero_tarjeta varchar(19), notas text);
COMMENT ON TABLE persona IS 'Personas atendidas';
COMMENT ON COLUMN persona.notas IS 'Notas libres';
"""


def project(sql, ext=None):
    d = Path(tempfile.mkdtemp())
    (d / "db").mkdir()
    (d / "db" / "V1.sql").write_text(sql)
    if ext:
        (d / ".agent").mkdir()
        (d / ".agent" / "personal-data.json").write_text(ext)
    return d


class VerifiersTest(unittest.TestCase):
    def test_a_documented_and_classified_schema_passes_both(self):
        d = project(GOOD)
        self.assertEqual(c.data_dictionary(d).status, c.CUMPLE)
        self.assertEqual(c.pii_classified(d).status, c.CUMPLE)

    def test_missing_comments_and_unclassified_pii_are_reported(self):
        d = project(BAD)
        dd = c.data_dictionary(d)
        self.assertEqual(dd.status, c.NO_CUMPLE)
        self.assertTrue(any("persona.nombre sin COMMENT ON COLUMN" in x for x in dd.detail))
        self.assertFalse(any("persona.id" in x for x in dd.detail), "las columnas que se explican solas no cuentan")
        pi = c.pii_classified(d)
        self.assertEqual(pi.status, c.NO_CUMPLE)
        text = "\n".join(pi.detail)
        for needle in ("persona.nombre", "persona.correo", "persona.numero_tarjeta (payment_card)", "número de tarjeta legible"):
            self.assertIn(needle, text)
        self.assertNotIn("persona.notas", text, "un campo que ninguna regla decide no se marca")

    def test_nothing_to_examine_is_not_a_pass(self):
        d = Path(tempfile.mkdtemp())
        self.assertEqual(c.data_dictionary(d).status, c.NO_EVALUADO)
        self.assertEqual(c.pii_classified(d).status, c.NO_EVALUADO)

    def test_project_extension_adds_national_identifiers(self):
        sql = "CREATE TABLE ciudadano (id uuid PRIMARY KEY, curp varchar(18));\nCOMMENT ON TABLE ciudadano IS 'x';\nCOMMENT ON COLUMN ciudadano.curp IS 'identificador';"
        self.assertEqual(c.pii_classified(project(sql)).status, c.CUMPLE, "sin extensión, curp no es una regla genérica")
        ext = '{"patterns": [{"category": "government_id", "words": "curp|rfc"}]}'
        res = c.pii_classified(project(sql, ext))
        self.assertEqual(res.status, c.NO_CUMPLE)
        self.assertIn("ciudadano.curp (government_id)", res.detail[0])

    def test_registered_and_runnable(self):
        self.assertIn("data_dictionary", c.REGISTRY)
        self.assertIn("pii_classified", c.REGISTRY)


class ClassifierTest(unittest.TestCase):
    def test_names(self):
        clf = pd.Classifier()
        cases = [("persona", "nombre", pd.PII), ("ct_rol", "nombre", pd.REVIEW), ("x", "email", pd.PII), ("x", "email_sent", pd.NOT_PII),
                 ("x", "fingerprint", pd.REVIEW), ("x", "id", pd.REVIEW), ("x", "phone_number", pd.PII), ("paciente", "diagnostico", pd.PII)]
        for t, col, status in cases:
            self.assertEqual(clf.classify(t, col)[0], status, f"{t}.{col}")


class DictionaryTest(unittest.TestCase):
    def test_markdown_lists_tables_comments_and_pii(self):
        md = data_dictionary.render(project(GOOD))
        self.assertIn("## `persona`", md)
        self.assertIn("| `nombre` | text | Dato personal (nombre): identificación del solicitante | person_name |", md)
        self.assertIn("(sin descripción)", data_dictionary.render(project(BAD)))


if __name__ == "__main__":
    unittest.main()
