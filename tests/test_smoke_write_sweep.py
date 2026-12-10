"""Pruebas reales de scripts/smoke_write_sweep.py contra un servidor HTTP local desechable."""
import http.server
import json
import threading
import unittest
from pathlib import Path
import tempfile

from scripts.smoke_write_sweep import is_allowed_target, main as sweep_main, run_sweep


class _Handler(http.server.BaseHTTPRequestHandler):
    mode = "ok"

    def log_message(self, format, *args):  # noqa: A002
        return

    def _send(self, code: int, body: dict):
        raw = json.dumps(body).encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(raw)))
        self.end_headers()
        self.wfile.write(raw)

    def do_POST(self):
        self._send(500 if self.mode == "bug500" else 400, {"detail": "validation"})

    def do_PATCH(self):
        self._send(200 if self.mode == "bug200_missing" else 404, {"detail": "ok" if self.mode == "bug200_missing" else "not found"})


class SmokeWriteSweepTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        cls.srv = http.server.ThreadingHTTPServer(("127.0.0.1", 0), _Handler)
        cls.port = cls.srv.server_address[1]
        cls.thread = threading.Thread(target=cls.srv.serve_forever, daemon=True)
        cls.thread.start()

    @classmethod
    def tearDownClass(cls) -> None:
        cls.srv.shutdown()
        cls.srv.server_close()

    def test_refuses_non_loopback_without_allow_host(self) -> None:
        ok, _ = is_allowed_target("https://prod.example.com/api", set())
        self.assertFalse(ok)
        ok_explicit, _ = is_allowed_target("https://qa.example.com/api", {"qa.example.com"})
        self.assertTrue(ok_explicit)
        rc = sweep_main(["--base-url", "https://prod.example.com", "--spec-file", "x.json"])
        self.assertEqual(rc, 2)

    def test_detects_500_and_200_on_missing_uuid_and_passes_4xx(self) -> None:
        spec = {
            "paths": {
                "/api/items": {"post": {"summary": "create"}},
                "/api/items/{id}": {"patch": {"summary": "patch"}},
            }
        }
        base = f"http://127.0.0.1:{self.port}"

        _Handler.mode = "ok"
        rep_ok = run_sweep(spec, base, delay_ms=0)
        self.assertTrue(rep_ok["ok"], rep_ok)
        self.assertEqual(rep_ok["checked"], 2)

        _Handler.mode = "bug500"
        rep_500 = run_sweep(spec, base, delay_ms=0)
        self.assertFalse(rep_500["ok"])
        self.assertTrue(any(f["issue"] == "SERVER_ERROR_ON_EMPTY_OR_MISSING_ID" for f in rep_500["findings"]))

        _Handler.mode = "bug200_missing"
        rep_200 = run_sweep(spec, base, delay_ms=0)
        self.assertFalse(rep_200["ok"])
        self.assertTrue(any(f["issue"] == "SUCCESS_ON_NONEXISTENT_ID" for f in rep_200["findings"]))

        _Handler.mode = "ok"
        with tempfile.TemporaryDirectory() as d:
            sp = Path(d) / "openapi.json"
            sp.write_text(json.dumps(spec), encoding="utf-8")
            self.assertEqual(sweep_main(["--base-url", base, "--spec-file", str(sp), "--delay-ms", "0"]), 0)


if __name__ == "__main__":
    unittest.main()
