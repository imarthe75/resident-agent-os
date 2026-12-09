import json
import tempfile
import textwrap
import unittest
from pathlib import Path

from scripts import micro_audit
from verifiers import checks


class FrameworkUpdateTests(unittest.TestCase):
    def test_partition_key_is_not_mistaken_for_non_uuid_business_primary_key(self):
        """Valida REQ-001: llaves primarias UUID en tablas particionadas."""
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            migration = root / "db/migrations/001_events.sql"
            migration.parent.mkdir(parents=True)
            migration.write_text(
                """
                CREATE TABLE public.app_events (
                    id uuid NOT NULL,
                    fecha_creacion timestamptz NOT NULL,
                    PRIMARY KEY (id, fecha_creacion)
                ) PARTITION BY RANGE (fecha_creacion);
                """,
                encoding="utf-8",
            )

            result = checks.pk_uuid(root)
            self.assertEqual(checks.CUMPLE, result.status)
            self.assertEqual(2, result.checked)

    def test_partitioned_table_still_requires_uuid_business_key(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            migration = root / "db/migrations/001_events.sql"
            migration.parent.mkdir(parents=True)
            migration.write_text(
                """
                CREATE TABLE public.app_events (
                    id bigint NOT NULL,
                    fecha_creacion timestamptz NOT NULL,
                    PRIMARY KEY (id, fecha_creacion)
                ) PARTITION BY RANGE (fecha_creacion);
                """,
                encoding="utf-8",
            )

            result = checks.pk_uuid(root)
            self.assertEqual(checks.NO_CUMPLE, result.status)
            self.assertTrue(any("app_events.id" in item for item in result.detail))

    def test_compose_volume_check_ignores_stateless_exporter(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            compose = root / "docker-compose.yml"
            compose.write_text(
                """
                services:
                  postgres:
                    image: pgvector/pgvector:pg18
                    volumes:
                      - ./data/postgres:/var/lib/postgresql/data
                  valkey:
                    image: valkey/valkey:9
                    volumes:
                      - ./data/valkey:/data
                  postgres-exporter:
                    image: prometheuscommunity/postgres-exporter:latest
                """,
                encoding="utf-8",
            )

            result = checks.compose_volumes(root)
            self.assertEqual(checks.CUMPLE, result.status)
            self.assertEqual(2, result.checked)

    def test_compose_volume_check_still_rejects_database_without_bind_mount(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            compose = root / "docker-compose.yml"
            compose.write_text(
                """
                services:
                  postgres:
                    image: pgvector/pgvector:pg18
                  postgres-exporter:
                    image: prometheuscommunity/postgres-exporter:latest
                """,
                encoding="utf-8",
            )

            result = checks.compose_volumes(root)
            self.assertEqual(checks.NO_CUMPLE, result.status)
            self.assertEqual(1, result.checked)

    def test_webhook_check_accepts_centralized_internal_key_and_jwt_auth(self):
        """Valida REQ-003: webhooks e integraciones internas fail-closed."""
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            route_file = root / "automations.py"
            route_file.write_text(
                textwrap.dedent(
                    """
                def _check_internal_key(x_app_key):
                    if not settings.APP_INTERNAL_API_KEY:
                        raise HTTPException(status.HTTP_503_SERVICE_UNAVAILABLE)
                    if not x_app_key or not hmac.compare_digest(
                        x_app_key, settings.APP_INTERNAL_API_KEY
                    ):
                        raise HTTPException(status.HTTP_401_UNAUTHORIZED)

                @router.post("/webhook/internal")
                async def internal(_key = Depends(_check_internal_key)):
                    return {}

                @router.post("/webhook/staff")
                async def staff(user = Depends(get_app_user)):
                    return {}

                @router.get("/webhooks/{webhook_id}/logs")
                async def management(user = Depends(get_app_user)):
                    return {}
                """,
                ),
                encoding="utf-8",
            )

            result = checks.webhooks_fail_closed(root)
            self.assertEqual(checks.CUMPLE, result.status)
            self.assertEqual(3, result.checked)

    def test_webhook_check_still_rejects_unprotected_receiver(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            route_file = root / "receiver.py"
            route_file.write_text(
                textwrap.dedent(
                    """
                @router.post("/webhook/receiver")
                async def receiver():
                    return {}
                """,
                ),
                encoding="utf-8",
            )

            result = checks.webhooks_fail_closed(root)
            self.assertEqual(checks.NO_CUMPLE, result.status)
            self.assertEqual(2, len(result.detail))

    def test_audit_trigger_on_partition_parent_covers_attached_partitions(self):
        """Valida REQ-002: cobertura de triggers de auditoría en particiones."""
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            migration = root / "db/migrations/001_events.sql"
            migration.parent.mkdir(parents=True)
            migration.write_text(
                """
                CREATE TABLE public.app_events (id uuid, fecha_creacion timestamptz)
                    PARTITION BY RANGE (fecha_creacion);
                SELECT auditoria.asignar_biu('public.app_events');
                CREATE TABLE public.app_events_2026 (id uuid, fecha_creacion timestamptz);
                ALTER TABLE ONLY public.app_events
                    ATTACH PARTITION public.app_events_2026
                    FOR VALUES FROM ('2026-01-01') TO ('2027-01-01');
                """,
                encoding="utf-8",
            )

            result = checks.audit_triggers(root)
            self.assertEqual(checks.CUMPLE, result.status)
            self.assertEqual(2, result.checked)

    def test_audit_trigger_check_still_rejects_uncovered_business_table(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            migration = root / "db/migrations/001_events.sql"
            migration.parent.mkdir(parents=True)
            migration.write_text(
                "CREATE TABLE public.app_events (id uuid PRIMARY KEY);",
                encoding="utf-8",
            )

            result = checks.audit_triggers(root)
            self.assertEqual(checks.NO_CUMPLE, result.status)
            self.assertEqual(1, len(result.detail))

    def test_micro_audit_accepts_v114_language_rules_without_legacy_centinela(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            (root / ".agents").mkdir()
            (root / ".agents/AGENTS.md").write_text("# Agent instructions\n", encoding="utf-8")
            for language in ("java", "angular", "typescript", "python"):
                rule = root / f"rules/{language}/rules.md"
                rule.parent.mkdir(parents=True, exist_ok=True)
                rule.write_text(f"# {language} rules\n", encoding="utf-8")

            self.assertTrue(micro_audit.has_required_kit_rules(root))

    def test_micro_audit_rejects_incomplete_language_rule_projection(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            for language in ("java", "angular", "typescript"):
                rule = root / f"rules/{language}/rules.md"
                rule.parent.mkdir(parents=True, exist_ok=True)
                rule.write_text(f"# {language} rules\n", encoding="utf-8")

            self.assertFalse(micro_audit.has_required_kit_rules(root))

    def test_dictionary_and_personal_data_checks_accept_documented_columns(self):
        """Valida REQ-004: diccionario SQL y clasificación de datos personales."""
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            migration = root / "db/migrations/001_alumnos.sql"
            migration.parent.mkdir(parents=True)
            migration.write_text(
                """
                CREATE TABLE public.app_alumnos (
                    id uuid PRIMARY KEY,
                    curp text,
                    nombre text,
                    fecha_creacion timestamptz
                );
                COMMENT ON TABLE public.app_alumnos IS 'Expedientes de alumnos.';
                COMMENT ON COLUMN public.app_alumnos.curp IS 'Dato personal: identificador oficial.';
                COMMENT ON COLUMN public.app_alumnos.nombre IS 'Dato personal: nombre del alumno.';
                """,
                encoding="utf-8",
            )
            agent_config = root / ".agent/personal-data.json"
            agent_config.parent.mkdir()
            agent_config.write_text(
                json.dumps({"patterns": [{"category": "government_id", "words": "curp|rfc|nss"}]}),
                encoding="utf-8",
            )

            self.assertEqual(checks.CUMPLE, checks.data_dictionary(root).status)
            self.assertEqual(checks.CUMPLE, checks.pii_classified(root).status)

    def test_dictionary_and_personal_data_checks_report_missing_comments(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            migration = root / "db/migrations/001_alumnos.sql"
            migration.parent.mkdir(parents=True)
            migration.write_text(
                "CREATE TABLE public.app_alumnos (id uuid PRIMARY KEY, curp text);",
                encoding="utf-8",
            )
            agent_config = root / ".agent/personal-data.json"
            agent_config.parent.mkdir()
            agent_config.write_text(
                json.dumps({"patterns": [{"category": "government_id", "words": "curp|rfc|nss"}]}),
                encoding="utf-8",
            )

            self.assertEqual(checks.NO_CUMPLE, checks.data_dictionary(root).status)
            self.assertEqual(checks.NO_CUMPLE, checks.pii_classified(root).status)

    def test_dictionary_model_deduplicates_schema_snapshot_and_migration(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            migration = root / "db/migrations/001_alumnos.sql"
            snapshot = root / "db/schema/schema.sql"
            migration.parent.mkdir(parents=True)
            snapshot.parent.mkdir(parents=True)
            sql = """
                CREATE TABLE public.app_alumnos (id uuid PRIMARY KEY, curp text);
                COMMENT ON TABLE public.app_alumnos IS 'Expedientes de alumnos.';
                COMMENT ON COLUMN public.app_alumnos.curp IS 'Dato personal: identificador oficial.';
            """
            migration.write_text(sql, encoding="utf-8")
            snapshot.write_text(sql, encoding="utf-8")

            model, _table_comments, _column_comments = checks.schema_model(root)
            self.assertEqual(2, checks.data_dictionary(root).checked)
            self.assertEqual(2, checks.pii_classified(root).checked)
            self.assertEqual(2, len(model["app_alumnos"]))

    def test_invalid_personal_data_config_fails_explicitly(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            migration = root / "db/migrations/001_alumnos.sql"
            migration.parent.mkdir(parents=True)
            migration.write_text("CREATE TABLE public.app_alumnos (id uuid PRIMARY KEY, curp text);", encoding="utf-8")
            config = root / ".agent/personal-data.json"
            config.parent.mkdir()
            config.write_text('{"patterns": [{"category": "id", "words": "["}]}', encoding="utf-8")

            with self.assertRaises(ValueError):
                checks.pii_classified(root)

    def test_micro_audit_keeps_hidden_paths_and_skips_installed_kit_files(self):
        """Valida REQ-008: aislamiento de inventario del kit y gobierno."""
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            (root / ".agent").mkdir()
            (root / "verifiers").mkdir()
            (root / "verifiers/checks.py").touch()
            (root / "agents").mkdir()
            (root / "agents/reviewer.py").touch()
            (root / "backend").mkdir()
            app_file = root / "backend/app.py"
            app_file.touch()

            self.assertEqual("Repositorio / Gobierno", micro_audit.infer_module(".agent/STATE.md"))
            self.assertIn(app_file, micro_audit._walk_source_files(root))
            self.assertNotIn(root / "agents/reviewer.py", micro_audit._walk_source_files(root))
            self.assertNotIn(root / "verifiers/checks.py", micro_audit._walk_source_files(root))

    def test_observability_production_accepts_nested_yaml_structured_logs_and_rejects_missing(self):
        """Valida REQ-006: logs estructurados JSON y sondas de producción."""
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            (root / "pom.xml").write_text("<project><dependency><artifactId>spring-boot-starter-web</artifactId></dependency></project>", encoding="utf-8")
            (root / "Health.java").write_text(
                'import org.springframework.web.bind.annotation.*;\n'
                '@RestController\npublic class Health { @GetMapping("/health/ready") Object r() { return org.springframework.http.HttpStatus.SERVICE_UNAVAILABLE; } }',
                encoding="utf-8",
            )
            (root / ".agent").mkdir()
            (root / ".agent/thresholds.json").write_text("{}", encoding="utf-8")
            app_yml = root / "application.yml"
            app_yml.write_text("logging:\n  structured:\n    format:\n      console: ecs\n", encoding="utf-8")
            self.assertEqual(checks.CUMPLE, checks.observability_production(root).status)

            app_yml.write_text("logging:\n  level:\n    root: INFO\n", encoding="utf-8")
            self.assertEqual(checks.NO_CUMPLE, checks.observability_production(root).status)

    def test_pk_uuid_prefers_live_snapshot_and_handles_add_constraint_primary_key(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            mig = root / "db/migrations/022_menus.sql"
            mig.parent.mkdir(parents=True)
            mig.write_text("CREATE TABLE public.app_menus (id SERIAL PRIMARY KEY);", encoding="utf-8")
            snap = root / "db/schema/schema.sql"
            snap.parent.mkdir(parents=True)
            snap.write_text(
                "CREATE TABLE public.app_menus (id uuid NOT NULL);\n"
                "ALTER TABLE ONLY public.app_menus ADD CONSTRAINT app_menus_pkey PRIMARY KEY (id);\n",
                encoding="utf-8",
            )
            res = checks.pk_uuid(root)
            self.assertEqual(checks.CUMPLE, res.status)
            self.assertEqual(1, res.checked)

            snap.write_text(
                "CREATE TABLE public.app_menus (id integer NOT NULL);\n"
                "ALTER TABLE ONLY public.app_menus ADD CONSTRAINT app_menus_pkey PRIMARY KEY (id);\n",
                encoding="utf-8",
            )
            self.assertEqual(checks.NO_CUMPLE, checks.pk_uuid(root).status)

    def test_audit_triggers_and_schema_model_ignore_dropped_tables(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            (root / "db/migrations").mkdir(parents=True)
            (root / "db/migrations/001_init.sql").write_text(
                "CREATE TABLE public.app_alumnos (id uuid PRIMARY KEY);\n"
                "ALTER TABLE public.app_alumnos ADD COLUMN tmp_col text;\n"
                "SELECT auditoria.asignar_triggers('public.app_alumnos');\n"
                "CREATE TABLE public.app_temp (id uuid PRIMARY KEY, email text);\n"
                "CREATE TABLE public.log_auditoria (id uuid PRIMARY KEY);\n",
                encoding="utf-8",
            )
            (root / "db/migrations/002_drop.sql").write_text(
                "DROP TABLE IF EXISTS public.app_temp;\n",
                encoding="utf-8",
            )
            snap = root / "db/schema/schema.sql"
            snap.parent.mkdir(parents=True)
            snap.write_text(
                "CREATE TABLE public.app_alumnos (id uuid NOT NULL);\n"
                "CREATE TABLE public.log_auditoria (id uuid NOT NULL);\n"
                "COMMENT ON TABLE public.app_alumnos IS 'Alumnos';\n"
                "COMMENT ON TABLE public.log_auditoria IS 'Bitácora';\n",
                encoding="utf-8",
            )
            self.assertEqual(checks.CUMPLE, checks.audit_triggers(root).status)
            model, _, _ = checks.schema_model(root)
            self.assertIn("app_alumnos", model)
            self.assertNotIn("app_temp", model)
            self.assertEqual(checks.CUMPLE, checks.data_dictionary(root).status)

            (root / "db/migrations/003_unprotected.sql").write_text(
                "CREATE TABLE public.app_sin_trigger (id uuid PRIMARY KEY);\n",
                encoding="utf-8",
            )
            self.assertEqual(checks.NO_CUMPLE, checks.audit_triggers(root).status)

    def test_endpoints_auth_ignores_angular_and_handles_crossorigin_braces_and_limiter(self):
        """Valida REQ-007: detección de autorización en rutas mutantes backend."""
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            (root / ".agent").mkdir()
            (root / ".agent/public-routes.txt").write_text(
                "/api/portal/**  # portal externo con JWT propio\n",
                encoding="utf-8",
            )
            # Angular component with this.api.post should not be treated as Express
            fe = root / "frontend/src/app/admin.component.ts"
            fe.parent.mkdir(parents=True)
            fe.write_text(
                "import { Component } from '@angular/core';\n"
                "@Component({ selector: 'app-x', template: '' })\n"
                "export class AdminComponent { save() { return this.api.post('/x', {}); } }\n",
                encoding="utf-8",
            )
            # Spring controller with @CrossOrigin brace array
            java = root / "src/PortalPublicoController.java"
            java.parent.mkdir(parents=True)
            java.write_text(
                "@RestController\n"
                '@RequestMapping("/api/portal")\n'
                '@CrossOrigin(origins = {"https://portal.example.org"})\n'
                "public class PortalPublicoController {\n"
                '  @PostMapping("/auth/login")\n'
                "  public String login() { return \"ok\"; }\n"
                "}\n",
                encoding="utf-8",
            )
            # FastAPI with @limiter.limit decorator & _check_internal_key
            py = root / "api/routes.py"
            py.parent.mkdir(parents=True)
            py.write_text(
                "def _check_internal_key(x_key):\n"
                "    if not KEY: raise HTTPException(503)\n"
                "    if not hmac.compare_digest(x_key, KEY): raise HTTPException(401)\n\n"
                '@router.post("/boleta")\n'
                '@limiter.limit("10/minute")\n'
                "async def boleta(user = Depends(get_app_user)) -> dict:\n"
                "    return {}\n\n"
                '@router.post("/xapi")\n'
                "async def xapi(_k = Depends(_check_internal_key)):\n"
                "    return {}\n",
                encoding="utf-8",
            )
            res = checks.endpoints_auth(root)
            self.assertEqual(checks.CUMPLE, res.status, res.detail)
            self.assertEqual(3, res.checked)


if __name__ == "__main__":
    unittest.main()
