"""Pruebas de agent.env: carga de .env y resolución de puertos del Hub (sin tocar servicios reales)."""

import os
import tempfile
import unittest
from pathlib import Path
from unittest import mock

from agent.env import load_dotenv_if_present, resolve_pg_connection, resolve_valkey_connection


class EnvLoaderTests(unittest.TestCase):
    def _write_env(self, d: str, text: str) -> None:
        (Path(d) / ".env").write_text(text, encoding="utf-8")

    def test_loads_env_without_overriding_shell(self) -> None:
        with tempfile.TemporaryDirectory() as d:
            self._write_env(d, 'POSTGRES_PASSWORD="from_file"\nexport POSTGRES_USER=bob # c\n# x\nBAD LINE\n')
            with mock.patch.dict(os.environ, {"POSTGRES_PASSWORD": "from_shell"}, clear=True):
                loaded = load_dotenv_if_present([d])
                self.assertEqual(loaded, [str(Path(d).resolve() / ".env")])
                self.assertEqual(os.environ["POSTGRES_PASSWORD"], "from_shell")
                self.assertEqual(os.environ["POSTGRES_USER"], "bob")

    def test_pg_host_port_override_on_localhost(self) -> None:
        with tempfile.TemporaryDirectory() as d:
            self._write_env(d, "POSTGRES_HOST_PORT=55432\nPOSTGRES_PASSWORD=pw\n")
            with mock.patch.dict(os.environ, {}, clear=True):
                cfg = resolve_pg_connection([d])
                self.assertEqual(cfg["port"], 55432)
                self.assertEqual(cfg["host"], "127.0.0.1")
                self.assertEqual(cfg["password"], "pw")

    def test_remote_host_ignores_host_port(self) -> None:
        with mock.patch.dict(os.environ, {"POSTGRES_HOST": "db.corp", "POSTGRES_HOST_PORT": "55432", "POSTGRES_PORT": "6000"}, clear=True):
            self.assertEqual(resolve_pg_connection([])["port"], 6000)

    def test_invalid_port_falls_back_to_default(self) -> None:
        with mock.patch.dict(os.environ, {"VALKEY_HOST_PORT": "abc"}, clear=True):
            self.assertEqual(resolve_valkey_connection([])["port"], 6379)

    def test_ros_postgres_and_valkey_override_project_env(self) -> None:
        with tempfile.TemporaryDirectory() as d:
            self._write_env(
                d,
                "POSTGRES_USER=app_user\nPOSTGRES_DB=app_db\nPOSTGRES_PASSWORD=app_pw\nPOSTGRES_HOST_PORT=55432\n"
                "VALKEY_HOST=127.0.0.1\nVALKEY_PORT=6379\n"
                "AGENT_PG_PASSWORD=agent_secret\n"
                "ROS_POSTGRES_HOST=127.0.0.1\nROS_POSTGRES_PORT=5433\n"
                "ROS_POSTGRES_USER=admin\nROS_POSTGRES_DB=db_resident_knowledge\n"
                "ROS_VALKEY_HOST=127.0.0.1\nROS_VALKEY_PORT=6380\nROS_VALKEY_DB=2\n",
            )
            with mock.patch.dict(os.environ, {}, clear=True):
                pg = resolve_pg_connection([d])
                vk = resolve_valkey_connection([d])
                self.assertEqual(pg["host"], "127.0.0.1")
                self.assertEqual(pg["port"], 5433)
                self.assertEqual(pg["user"], "admin")
                self.assertEqual(pg["database"], "db_resident_knowledge")
                self.assertEqual(pg["password"], "agent_secret")
                self.assertEqual(vk["host"], "127.0.0.1")
                self.assertEqual(vk["port"], 6380)
                self.assertEqual(vk["db"], 2)

    def test_agent_postgres_overrides_project_postgres(self) -> None:
        with tempfile.TemporaryDirectory() as d:
            self._write_env(
                d,
                "POSTGRES_USER=app_user\nPOSTGRES_DB=app_db\nPOSTGRES_PASSWORD=app_pw\nPOSTGRES_HOST_PORT=55432\n"
                "AGENT_POSTGRES_USER=admin\nAGENT_POSTGRES_DB=db_resident_knowledge\n"
                "AGENT_POSTGRES_PASSWORD=agent_pw\nAGENT_POSTGRES_HOST_PORT=5433\n",
            )
            with mock.patch.dict(os.environ, {}, clear=True):
                cfg = resolve_pg_connection([d])
                self.assertEqual(cfg["host"], "127.0.0.1")
                self.assertEqual(cfg["port"], 5433)
                self.assertEqual(cfg["user"], "admin")
                self.assertEqual(cfg["database"], "db_resident_knowledge")
                self.assertEqual(cfg["password"], "agent_pw")

    def test_default_ports(self) -> None:
        with tempfile.TemporaryDirectory() as d, mock.patch.dict(os.environ, {}, clear=True):
            self.assertEqual(resolve_pg_connection([d])["port"], 5432)
            self.assertEqual(resolve_valkey_connection([d])["port"], 6379)


class InspectMemoryHintTests(unittest.TestCase):
    def test_down_postgres_gives_actionable_hint(self) -> None:
        from agent.cli import inspect_memory

        with tempfile.TemporaryDirectory() as d, mock.patch.dict(os.environ, {"POSTGRES_HOST_PORT": "1", "VALKEY_HOST_PORT": "1"}, clear=True):
            cwd = os.getcwd()
            os.chdir(d)
            try:
                rep = inspect_memory()
            finally:
                os.chdir(cwd)
        self.assertFalse(rep["postgres"]["connected"])
        self.assertIn("POSTGRES_HOST_PORT", rep["postgres"]["hint"])


if __name__ == "__main__":
    unittest.main()
