"""Pruebas para sql_zero_downtime, dr_readiness y validación SLO en observability_production."""
import json
import tempfile
import unittest
from pathlib import Path

from verifiers.checks import (
    CUMPLE,
    NO_CUMPLE,
    NO_EVALUADO,
    dr_readiness,
    observability_production,
    sql_zero_downtime,
)


class DbreAndDrVerifiersTest(unittest.TestCase):
    def test_sql_zero_downtime_no_evaluado_for_new_tables_only(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            mig = root / "sql"
            mig.mkdir()
            (mig / "001_init.sql").write_text(
                "CREATE TABLE app.orders (id uuid PRIMARY KEY, user_id uuid NOT NULL);\n"
                "CREATE INDEX ix_orders_user ON app.orders (user_id);\n",
                encoding="utf-8",
            )
            self.assertEqual(sql_zero_downtime(root).status, NO_EVALUADO)

    def test_sql_zero_downtime_detects_blocking_ddl_and_accepts_safe_ddl(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            (root / "002_bad.sql").write_text(
                "CREATE INDEX ix_orders_status ON app.orders (status);\n"
                "ALTER TABLE app.orders ADD CONSTRAINT ck_orders_total CHECK (total >= 0);\n",
                encoding="utf-8",
            )
            res = sql_zero_downtime(root)
            self.assertEqual(res.status, NO_CUMPLE)
            joined = "\n".join(res.detail)
            self.assertIn("SQL-INDEX-NOT-CONCURRENT", joined)
            self.assertIn("SQL-DDL-WITHOUT-LOCK-TIMEOUT", joined)
            self.assertIn("SQL-CONSTRAINT-WITHOUT-NOT-VALID", joined)

        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            (root / "002_good.sql").write_text(
                "SET lock_timeout = '3s';\n"
                "CREATE INDEX CONCURRENTLY IF NOT EXISTS ix_orders_status ON app.orders (status);\n"
                "ALTER TABLE app.orders ADD CONSTRAINT ck_orders_total CHECK (total >= 0) NOT VALID;\n"
                "ALTER TABLE app.orders VALIDATE CONSTRAINT ck_orders_total;\n",
                encoding="utf-8",
            )
            res = sql_zero_downtime(root)
            self.assertEqual(res.status, CUMPLE, res.detail)

    def test_dr_readiness_no_evaluado_cumple_and_no_cumple(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            self.assertEqual(dr_readiness(root).status, NO_EVALUADO)

        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            (root / ".agent").mkdir()
            (root / ".agent" / "dr-policy.json").write_text(
                json.dumps(
                    {
                        "rto_minutes": 30,
                        "rpo_minutes": 5,
                        "backup_strategy": "WAL + pg_basebackup",
                        "restore_command": "scripts/restore.sh",
                    }
                ),
                encoding="utf-8",
            )
            (root / "docker-compose.yml").write_text(
                "services:\n"
                "  api:\n"
                "    image: python:3.12-slim\n"
                "    restart: unless-stopped\n"
                "    healthcheck:\n"
                "      test: ['CMD', 'curl', '-f', 'http://127.0.0.1:8000/health/live']\n"
                "  test-runner:\n"
                "    profiles: ['test']\n"
                "    image: python:3.12-slim\n",
                encoding="utf-8",
            )
            (root / "deploy.yaml").write_text(
                "apiVersion: apps/v1\n"
                "kind: Deployment\n"
                "spec:\n"
                "  template:\n"
                "    spec:\n"
                "      containers:\n"
                "        - name: api\n"
                "          readinessProbe:\n"
                "            httpGet:\n"
                "              path: /health/ready\n"
                "              port: 8000\n"
                "          livenessProbe:\n"
                "            httpGet:\n"
                "              path: /health/live\n"
                "              port: 8000\n"
                "          resources:\n"
                "            limits:\n"
                "              memory: 512Mi\n",
                encoding="utf-8",
            )
            res = dr_readiness(root)
            self.assertEqual(res.status, CUMPLE, res.detail)

        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            (root / ".agent").mkdir()
            (root / ".agent" / "dr-policy.json").write_text(json.dumps({"rto_minutes": 0}), encoding="utf-8")
            (root / "docker-compose.yml").write_text(
                "services:\n  api:\n    image: python:3.12-slim\n",
                encoding="utf-8",
            )
            (root / "k8s.yaml").write_text(
                "kind: StatefulSet\n"
                "spec:\n  template:\n    spec:\n      containers:\n        - name: db\n",
                encoding="utf-8",
            )
            res = dr_readiness(root)
            self.assertEqual(res.status, NO_CUMPLE)
            joined = "\n".join(res.detail)
            self.assertIn("rto_minutes", joined)
            self.assertIn("healthcheck", joined)
            self.assertIn("restart", joined)
            self.assertIn("readinessProbe", joined)
            self.assertIn("livenessProbe", joined)
            self.assertIn("resources.limits", joined)

    def test_observability_production_validates_optional_slo_block(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            (root / ".agent").mkdir()
            (root / ".agent" / "thresholds.json").write_text(
                json.dumps({"signals": {"error_rate": 0.05}, "slo": {"availability_target": "bad"}}),
                encoding="utf-8",
            )
            (root / "requirements.txt").write_text("fastapi==0.115.0\n", encoding="utf-8")
            (root / "main.py").write_text(
                "from fastapi import FastAPI\nimport structlog\n"
                "app = FastAPI()\n"
                "@app.get('/health/ready')\ndef ready(): return 503\n",
                encoding="utf-8",
            )
            res = observability_production(root)
            self.assertEqual(res.status, NO_CUMPLE)
            self.assertIn("`slo`", "\n".join(res.detail))

            (root / ".agent" / "thresholds.json").write_text(
                json.dumps({"signals": {"error_rate": 0.05}, "slo": {"availability_target": 0.999}}),
                encoding="utf-8",
            )
            self.assertEqual(observability_production(root).status, CUMPLE)


if __name__ == "__main__":
    unittest.main()