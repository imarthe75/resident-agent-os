"""scripts/validate_sql_schema.py: extrae SQL nativo literal y PostgreSQL decide, con EXPLAIN, si sus columnas y tablas existen."""
import importlib.util
import os
import sys
import unittest
from pathlib import Path

from tests.test_verifiers import tree

_spec = importlib.util.spec_from_file_location(
    "validate_sql_schema", Path(__file__).resolve().parent.parent / "scripts" / "validate_sql_schema.py")
vss = importlib.util.module_from_spec(_spec)
sys.modules["validate_sql_schema"] = vss   # @dataclass busca su módulo ahí
_spec.loader.exec_module(vss)

JAVA = '''
public interface PedidoRepository extends JpaRepository<Pedido, UUID> {
    @Query(value = "SELECT p.id, COUNT(*) FROM pedido p " +
                   "WHERE p.tienda_id = :tienda GROUP BY p.id", nativeQuery = true)
    List<Object[]> porTienda(@Param("tienda") UUID tienda);

    @Query("SELECT p FROM Pedido p WHERE p.nombre = ?1")
    List<Pedido> jpql(String nombre);

    @Query(nativeQuery = true, value = """
        SELECT nombre FROM pedido WHERE descripcion = 'año: ''x'' fin' AND id = ?1
        """)
    List<String> bloque(UUID id);
}
class Servicio {
    void f(String extra) {
        jdbcTemplate.update("UPDATE pedido SET nombre = ? WHERE id = ?", n, id);
        jdbcTemplate.query("SELECT * FROM pedido WHERE " + extra, mapper);
    }
}
'''

PY = '''
from sqlalchemy import text
def f(conn, tabla):
    conn.execute(text("""
        SELECT c.ref FROM cliente c WHERE c.data::jsonb ?| array['x'] AND c.id = :cid
    """), {"cid": 1})
    conn.execute(f"SELECT * FROM {tabla}")
    cur.execute("INSERT INTO cliente (id, nombre) VALUES (%s, %(n)s)", (1, 2))
'''


class TestExtraction(unittest.TestCase):
    def test_extracts_only_complete_native_literals(self):
        t, root = tree({"src/main/java/PedidoRepository.java": JAVA, "app/db.py": PY,
                        "src/test/java/PedidoRepositoryTest.java": JAVA})
        with t:
            sts = vss.extract(root)
        sqls = [" ".join(s.sql.split()) for s in sts]
        self.assertIn("SELECT p.id, COUNT(*) FROM pedido p WHERE p.tienda_id = :tienda GROUP BY p.id", sqls)
        self.assertIn("SELECT nombre FROM pedido WHERE descripcion = 'año: ''x'' fin' AND id = ?1", sqls)
        self.assertIn("UPDATE pedido SET nombre = ? WHERE id = ?", sqls)
        self.assertIn("SELECT c.ref FROM cliente c WHERE c.data::jsonb ?| array['x'] AND c.id = :cid", sqls)
        self.assertIn("INSERT INTO cliente (id, nombre) VALUES (%s, %(n)s)", sqls)
        self.assertFalse(any("FROM Pedido p" in s for s in sqls), "JPQL no es SQL de PostgreSQL")
        self.assertFalse(any("extra" in s or "{tabla}" in s for s in sqls), "SQL dinámico no se valida")
        self.assertEqual(len(sqls), 5, sqls)                       # los tests no cuentan

    def test_neutralize_keeps_casts_strings_and_jsonb_operators(self):
        self.assertEqual(vss.neutralize("SELECT x::text, 'a:b ?' FROM t WHERE d ?| array['k'] AND id = :id AND n = ?1 AND m = $2"),
                         "SELECT x::text, 'a:b ?' FROM t WHERE d ?| array['k'] AND id = NULL AND n = NULL AND m = NULL")
        self.assertEqual(vss.neutralize("VALUES (%s, %(n)s);"), "VALUES (NULL, NULL)")


class TestSafety(unittest.TestCase):
    def test_several_statements_are_detected_outside_quotes_and_comments(self):
        several = vss.has_several_statements
        self.assertTrue(several("UPDATE a SET x = 1; UPDATE b SET y = 2;"))
        self.assertTrue(several("SELECT 1; DROP TABLE t"))
        self.assertFalse(several("SELECT 1;"))
        self.assertFalse(several("SELECT ';' AS a, \"x;y\" FROM t -- ; comentario\n WHERE b = $$;$$ /* ; */"))
        self.assertFalse(several("SELECT 'it''s; fine' FROM t ;  ;"))

    def test_exclude_skips_code_of_another_database(self):
        t, root = tree({"app/db.py": PY, "libs/otra/mem.py": PY})
        with t:
            self.assertEqual({s.file for s in vss.extract(root, ("libs/otra",))}, {"app/db.py"})


DSN = os.getenv("SQL_SCHEMA_TEST_DSN")


@unittest.skipUnless(DSN, "SQL_SCHEMA_TEST_DSN no definido: requiere un PostgreSQL desechable")
class TestAgainstPostgres(unittest.TestCase):
    """La base solo recibe DDL dentro de una transacción que se revierte; la validación es de solo lectura."""

    def test_reports_missing_column_and_table_only(self):
        import psycopg2
        conn = psycopg2.connect(DSN)
        try:
            cur = conn.cursor()
            cur.execute("CREATE TEMP TABLE pedido (id uuid PRIMARY KEY, nombre text, descripcion text)")
            sts = [vss.Statement("a", 1, "SELECT id FROM pedido WHERE nombre = :n"),
                   vss.Statement("a", 2, "SELECT p.tienda_id FROM pedido p"),
                   vss.Statement("a", 3, "SELECT * FROM inexistente"),
                   vss.Statement("a", 4, "UPDATE pedido SET nombre = ? WHERE id = ?"),
                   vss.Statement("a", 5, "SELECT * FROM pedido WHERE AND")]
            # misma sesión que la tabla temporal (validate() abre su propia conexión y no la vería)
            for st in sts:
                cur.execute("SAVEPOINT v")
                try:
                    cur.execute("EXPLAIN " + vss.neutralize(st.sql))
                    st.status = "ok"
                except psycopg2.Error as exc:
                    st.sqlstate = exc.pgcode
                    st.status = "error_esquema" if exc.pgcode in vss.SCHEMA_ERRORS else "no_validable"
                    cur.execute("ROLLBACK TO SAVEPOINT v")
        finally:
            conn.rollback()
            conn.close()
        self.assertEqual([s.status for s in sts], ["ok", "error_esquema", "error_esquema", "ok", "no_validable"])
        self.assertEqual([s.sqlstate for s in sts[1:3]], ["42703", "42P01"])

    def test_validate_is_read_only_and_never_sends_a_second_statement(self):
        import psycopg2
        conn = psycopg2.connect(DSN)
        conn.autocommit = True
        conn.cursor().execute("CREATE TABLE IF NOT EXISTS vss_centinela (id int, n text)")
        conn.cursor().execute("TRUNCATE vss_centinela")
        conn.cursor().execute("INSERT INTO vss_centinela VALUES (1, 'a')")
        try:
            sts = [vss.Statement("a", 1, "SELECT 1 FROM pg_class WHERE relname = :n"),
                   vss.Statement("a", 2, "SELECT no_existe FROM pg_class"),
                   vss.Statement("a", 3, "SELECT 1; DELETE FROM vss_centinela"),
                   vss.Statement("a", 4, "UPDATE vss_centinela SET n = ? WHERE id = ?")]
            vss.validate(sts, DSN, 5000)
            self.assertEqual([s.status for s in sts], ["ok", "error_esquema", "no_validable", "ok"])
            self.assertTrue(sts[2].message.startswith("varias sentencias"), sts[2].message)   # no llegó al servidor
            cur = conn.cursor()
            cur.execute("SELECT id, n FROM vss_centinela")
            self.assertEqual(cur.fetchall(), [(1, "a")])           # nada se ejecutó
        finally:
            conn.cursor().execute("DROP TABLE vss_centinela")
            conn.close()


if __name__ == "__main__":
    unittest.main()
