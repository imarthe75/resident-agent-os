import tempfile
import threading
import unittest
from datetime import datetime, timezone
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path

from scripts.send_ci_junit import build_payload, send_payload, validate_endpoint


ENV = {
    "ROS_PROJECT_ID": "group/project@main",
    "CI_PIPELINE_ID": "12345",
    "CI_COMMIT_SHA": "a" * 40,
    "CI_COMMIT_REF_NAME": "main",
    "CI_JOB_STARTED_AT": "2026-01-02T03:04:05Z",
    "CI_JOB_STATUS": "failed",
}


class SendCiJunitTest(unittest.TestCase):
    def test_build_payload_uses_ci_metadata_and_does_not_log_report_content(self):
        with tempfile.TemporaryDirectory() as directory:
            report = Path(directory) / "junit.xml"
            report.write_text("<testsuite><testcase /></testsuite>", encoding="utf-8")
            payload = build_payload(
                report,
                ENV,
                datetime(2026, 1, 2, 3, 5, tzinfo=timezone.utc),
            )
        self.assertEqual(payload["project_id"], ENV["ROS_PROJECT_ID"])
        self.assertEqual(payload["pipeline_id"], ENV["CI_PIPELINE_ID"])
        self.assertEqual(payload["status"], "failed")
        self.assertEqual(payload["finished_at"], "2026-01-02T03:05:00+00:00")
        self.assertIn("<testcase", payload["junit_xml"])

    def test_requires_https_outside_loopback_and_rejects_redirect_targets(self):
        self.assertEqual(validate_endpoint("https://resident.example/api/ci/junit"), "https://resident.example/api/ci/junit")
        self.assertEqual(validate_endpoint("http://127.0.0.1:3000/api/ci/junit"), "http://127.0.0.1:3000/api/ci/junit")
        for endpoint in (
            "http://resident.example/api/ci/junit",
            "https://user:pass@resident.example/api/ci/junit",
            "https://resident.example/api/ci/junit?token=secret",
            "https://resident.example/api/other",
        ):
            with self.subTest(endpoint=endpoint), self.assertRaises(ValueError):
                validate_endpoint(endpoint)

    def test_does_not_follow_redirects_or_forward_the_bearer_token(self):
        redirected_requests = []

        class RedirectHandler(BaseHTTPRequestHandler):
            def do_POST(self):
                self.send_response(307)
                self.send_header("Location", f"http://127.0.0.1:{second.server_port}/api/ci/junit")
                self.end_headers()

            def log_message(self, _format, *_args):
                return

        class TargetHandler(BaseHTTPRequestHandler):
            def do_POST(self):
                redirected_requests.append(self.headers.get("Authorization"))
                self.send_response(201)
                self.end_headers()

            def log_message(self, _format, *_args):
                return

        second = HTTPServer(("127.0.0.1", 0), TargetHandler)
        first = HTTPServer(("127.0.0.1", 0), RedirectHandler)
        threads = [
            threading.Thread(target=server.serve_forever, daemon=True)
            for server in (first, second)
        ]
        for thread in threads:
            thread.start()
        self.addCleanup(first.server_close)
        self.addCleanup(second.server_close)
        self.addCleanup(first.shutdown)
        self.addCleanup(second.shutdown)

        with self.assertRaisesRegex(ValueError, "no se siguieron redirecciones"):
            send_payload(
                f"http://127.0.0.1:{first.server_port}/api/ci/junit",
                "t" * 32,
                {"pipeline_id": "12345"},
            )
        self.assertEqual(redirected_requests, [])

    def test_allow_internal_http_permits_private_hosts_but_still_rejects_public_http(self):
        self.assertEqual(
            validate_endpoint("http://10.4.3.10:3000/api/ci/junit", allow_internal_http=True),
            "http://10.4.3.10:3000/api/ci/junit",
        )
        self.assertEqual(
            validate_endpoint("http://resident.internal/api/ci/junit", allow_internal_http=True),
            "http://resident.internal/api/ci/junit",
        )
        with self.assertRaises(ValueError):
            validate_endpoint("http://10.4.3.10:3000/api/ci/junit", allow_internal_http=False)
        with self.assertRaises(ValueError):
            validate_endpoint("http://resident.example/api/ci/junit", allow_internal_http=True)
