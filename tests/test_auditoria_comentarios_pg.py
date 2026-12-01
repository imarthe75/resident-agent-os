"""Integración opt-in: AUDITORIA_TEST_DOCKER=1; imagen local postgres:18."""
import os
import re
import shutil
import subprocess
import time
import unittest
import uuid
from pathlib import Path

SQL = Path(__file__).resolve().parents[1] / "sql/auditoria_estandar_completo.sql"
OLD_HASH = "4a5c146f6e00eb7bd9454f5542302a31"


class ComentariosPostgres(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        if os.environ.get("AUDITORIA_TEST_DOCKER") != "1":
            raise unittest.SkipTest("integración Docker desactivada; usar AUDITORIA_TEST_DOCKER=1 en el host")
        if not shutil.which("docker"):
            raise unittest.SkipTest("Docker no está instalado")
        daemon = subprocess.run(["docker", "info", "--format", "{{.ServerVersion}}"],
                                capture_output=True, text=True)
        if daemon.returncode:
            raise unittest.SkipTest("Docker no está disponible en este entorno")
        image = os.environ.get("AUDITORIA_TEST_PG_IMAGE", "postgres:18")
        if subprocess.run(["docker", "image", "inspect", image], capture_output=True).returncode:
            raise unittest.SkipTest(f"imagen local {image} no disponible")
        cls.container = "auditoria-test-" + uuid.uuid4().hex[:12]
        subprocess.run(["docker", "run", "-d", "--rm", "--pull=never", "--network", "none",
                        "--name", cls.container, "-e", "POSTGRES_PASSWORD=temporal",
                        image],
                       check=True, capture_output=True, text=True)
        for _ in range(60):
            logs = subprocess.run(["docker", "logs", cls.container], capture_output=True, text=True)
            if "PostgreSQL init process complete; ready for start up." not in logs.stdout:
                time.sleep(1)
                continue
            probe = subprocess.run(["docker", "exec", cls.container, "psql", "-U", "postgres",
                                    "-d", "postgres", "-Atqc", "SELECT 1"],
                                   capture_output=True, text=True)
            if probe.returncode == 0:
                break
            time.sleep(1)
        else:
            subprocess.run(["docker", "stop", cls.container], check=False, capture_output=True)
            raise RuntimeError("PostgreSQL no inició")

    @classmethod
    def tearDownClass(cls):
        subprocess.run(["docker", "stop", cls.container], check=True, capture_output=True)

    def psql(self, sql):
        p = subprocess.run(["docker", "exec", "-i", self.container, "psql", "-X", "-U", "postgres",
                            "-d", "postgres", "-v", "ON_ERROR_STOP=1", "-At"],
                           input=sql, capture_output=True, text=True)
        self.assertEqual(p.returncode, 0, p.stdout + p.stderr)
        return p.stdout

    def sin_comentarios(self):
        return self.psql("""
            SELECT count(*) FROM pg_inherits i
            JOIN pg_class c ON c.oid=i.inhrelid
            JOIN pg_class padre ON padre.oid=i.inhparent
            JOIN pg_namespace n ON n.oid=c.relnamespace
            WHERE i.inhparent='auditoria.log_auditoria'::regclass
              AND n.nspname='auditoria' AND c.relname ~ '^log_auditoria_p[0-9]{6}$'
              AND c.relowner=padre.relowner
              AND (obj_description(c.oid) IS NULL OR EXISTS (
                  SELECT FROM pg_attribute a WHERE a.attrelid=c.oid AND a.attnum>0
                    AND NOT a.attisdropped AND col_description(c.oid,a.attnum) IS NULL));
        """).strip()

    def test_instalacion_reinstalacion_y_futuro(self):
        instalador = SQL.read_text()
        self.assertIn("estado: nueva", self.psql(instalador))
        self.assertEqual(self.sin_comentarios(), "0", "particiones iniciales sin comentarios")

        # Simula la versión anterior exacta, sin depender de un servidor externo.
        original = self.psql("SELECT pg_get_functiondef('auditoria.fn_crear_particiones(integer,date)'::regprocedure);")
        anterior = re.sub(r"(?ms)^ *-- INICIO COMENTARIOS PARTICION\n.*?^ *-- FIN COMENTARIOS PARTICION\n", "", original)
        self.assertNotEqual(original, anterior)
        self.psql(anterior)
        self.assertEqual(self.psql("SELECT md5(pg_get_functiondef('auditoria.fn_crear_particiones(integer,date)'::regprocedure));").strip(), OLD_HASH)
        self.psql("""
            SET event_triggers=off;
            COMMENT ON COLUMN auditoria.log_auditoria.id IS NULL;
            COMMENT ON COLUMN auditoria.log_auditoria_default.id IS NULL;
            COMMENT ON COLUMN auditoria_control.ancla.id IS NULL;
            DO $$ DECLARE r record; a record; BEGIN
              FOR r IN SELECT c.oid::regclass AS obj FROM pg_inherits i
                JOIN pg_class c ON c.oid=i.inhrelid
                WHERE i.inhparent='auditoria.log_auditoria'::regclass AND c.relname ~ '^log_auditoria_p[0-9]{6}$'
              LOOP
                EXECUTE format('COMMENT ON TABLE %s IS NULL', r.obj);
                FOR a IN SELECT attname FROM pg_attribute WHERE attrelid=r.obj AND attnum>0 AND NOT attisdropped
                LOOP EXECUTE format('COMMENT ON COLUMN %s.%I IS NULL', r.obj, a.attname); END LOOP;
              END LOOP;
            END $$;
            DO $$ DECLARE p regclass; BEGIN
              SELECT inhrelid::regclass INTO p FROM pg_inherits
              WHERE inhparent='auditoria.log_auditoria'::regclass
                AND inhrelid::regclass::text ~ '^auditoria.log_auditoria_p[0-9]{6}$' LIMIT 1;
              EXECUTE format('COMMENT ON COLUMN %s.id IS %L', p, 'personalizado');
            END $$;
            CREATE TABLE auditoria.objeto_ajeno (valor text);
            COMMENT ON TABLE auditoria.objeto_ajeno IS 'ajeno';
            CREATE SCHEMA externo;
            CREATE TABLE externo.log_auditoria_p209901 PARTITION OF auditoria.log_auditoria
              FOR VALUES FROM ('2099-01-01') TO ('2099-02-01');
            COMMENT ON TABLE externo.log_auditoria_p209901 IS 'particion ajena';
            CREATE TABLE auditoria.log_auditoria_p209801 PARTITION OF auditoria.log_auditoria
              FOR VALUES FROM ('2098-01-01') TO ('2098-02-01');
            SELECT auditoria.fn_registrar_evento('prueba','datos','INSERT',NULL,'{}',NULL,'prueba',NULL);
        """)
        antes = self.psql("SELECT count(*), coalesce(max(hash_nuevo),'') FROM auditoria.log_auditoria;").strip()
        diag = self.psql("\\set solo_diagnostico si\n" + instalador)
        self.assertIn("auditoria.fn_crear_particiones", diag)
        self.assertNotEqual(self.sin_comentarios(), "0", "diagnóstico no debe cambiar comentarios")
        self.assertIn("Actualizacion acotada", self.psql(instalador))
        self.assertEqual(self.sin_comentarios(), "0")
        self.assertEqual(self.psql("SELECT count(*), coalesce(max(hash_nuevo),'') FROM auditoria.log_auditoria;").strip(), antes)
        self.assertEqual(self.psql("SELECT obj_description('auditoria.objeto_ajeno'::regclass), obj_description('externo.log_auditoria_p209901'::regclass);").strip(), "ajeno|particion ajena")
        self.assertEqual(self.psql("SELECT pg_get_userbyid(relowner) FROM pg_class WHERE oid='auditoria.objeto_ajeno'::regclass;").strip(), "postgres")
        self.assertEqual(self.psql("SELECT obj_description('auditoria.log_auditoria_p209801'::regclass) IS NULL;").strip(), "t")
        self.assertEqual(self.psql("""SELECT count(*) FROM pg_inherits i JOIN pg_attribute a ON a.attrelid=i.inhrelid
            WHERE i.inhparent='auditoria.log_auditoria'::regclass AND a.attname='id'
            AND col_description(i.inhrelid,a.attnum)='personalizado';""").strip(), "1")
        self.assertEqual(self.psql("SELECT col_description('auditoria.log_auditoria'::regclass,1) IS NOT NULL AND col_description('auditoria.log_auditoria_default'::regclass,1) IS NOT NULL AND col_description('auditoria_control.ancla'::regclass,1) IS NOT NULL;").strip(), "t")
        self.assertEqual(self.psql("SELECT count(*) FROM auditoria.fn_verificar_cadena();").strip(), "0")
        self.assertIn("vigente", self.psql(instalador))
        self.assertEqual(self.psql("SELECT auditoria.fn_crear_particiones(5, (date_trunc('month', current_date) + interval '5 months')::date);").strip(), "1")
        self.assertEqual(self.sin_comentarios(), "0", "partición futura sin comentarios")
        antes_rechazo = self.psql("SELECT count(*), coalesce(max(hash_nuevo),'') FROM auditoria.log_auditoria;").strip()

        # Si hay otra diferencia, no ejecutar la reparación general sobre objetos ajenos.
        trigger_original = self.psql("SELECT pg_get_functiondef('auditoria.asignar_trigger(text)'::regprocedure);")
        self.psql("SET event_triggers=off;\n" + anterior + ";\n" + """
            CREATE OR REPLACE FUNCTION auditoria.asignar_trigger(p_tabla text) RETURNS void
            LANGUAGE plpgsql AS $$ BEGIN NULL; END $$;
        """)
        p = subprocess.run(["docker", "exec", "-i", self.container, "psql", "-X", "-U", "postgres",
                            "-d", "postgres", "-v", "ON_ERROR_STOP=1", "-At"],
                           input=instalador, capture_output=True, text=True)
        self.assertNotEqual(p.returncode, 0)
        self.assertIn("coexiste con otras diferencias", p.stderr)
        self.assertEqual(self.psql("SELECT pg_get_userbyid(relowner) FROM pg_class WHERE oid='auditoria.objeto_ajeno'::regclass;").strip(), "postgres")
        self.assertEqual(self.psql("SELECT count(*), coalesce(max(hash_nuevo),'') FROM auditoria.log_auditoria;").strip(), antes_rechazo)

        # Una tabla de nombre default que ya no es la partición default no es modificable.
        self.psql("SET event_triggers=off;\n" + trigger_original + ";\n"
                  "ALTER TABLE auditoria.log_auditoria DETACH PARTITION auditoria.log_auditoria_default;")
        p = subprocess.run(["docker", "exec", "-i", self.container, "psql", "-X", "-U", "postgres",
                            "-d", "postgres", "-v", "ON_ERROR_STOP=1", "-At"],
                           input=instalador, capture_output=True, text=True)
        self.assertNotEqual(p.returncode, 0)
        self.assertIn("No se pueden identificar los objetos propios", p.stderr)
        self.assertEqual(self.psql("SELECT md5(pg_get_functiondef('auditoria.fn_crear_particiones(integer,date)'::regprocedure));").strip(), OLD_HASH)


if __name__ == "__main__":
    unittest.main()
