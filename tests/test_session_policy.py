"""session_policy: duración, inactividad, cookies y tokens en el navegador contra la política (NIST AAL2 por omisión)."""
import json
import unittest

from tests.test_verifiers import tree
from verifiers.checks import CUMPLE, NO_CUMPLE, NO_EVALUADO, session_policy
from verifiers.session_policy import spring_duration_minutes


def run(files):
    t, root = tree(files)
    with t:
        return session_policy(root)


def tags(result):
    return " ".join(result.detail)


class TestPolicy(unittest.TestCase):
    def test_without_anything_to_check_is_not_evaluated(self):
        r = run({"src/app.py": "print('hola')\n"})
        self.assertEqual(r.status, NO_EVALUADO)
        self.assertIn("NIST AAL2", tags(r))

    def test_policy_laxer_than_its_level_is_reported(self):
        policy = json.dumps({"nivel": "AAL2", "sesion": {"inactividad_max_minutos": 90, "duracion_absoluta_max_horas": 48}})
        r = run({".agent/session-policy.json": policy, "src/app.py": "print('hola')\n"})
        self.assertEqual(r.status, NO_CUMPLE)
        self.assertIn("90 min supera el máximo de AAL2", tags(r))
        self.assertIn("48 h supera el máximo de AAL2", tags(r))

    def test_unknown_level_or_broken_file_is_not_evaluated(self):
        self.assertEqual(run({".agent/session-policy.json": '{"nivel": "AAL9"}'}).status, NO_EVALUADO)
        self.assertEqual(run({".agent/session-policy.json": "{no json"}).status, NO_EVALUADO)

    def test_stricter_policy_applies(self):
        policy = json.dumps({"nivel": "AAL2", "sesion": {"inactividad_max_minutos": 15}})
        files = {".agent/session-policy.json": policy, "src/main/resources/application.properties": "server.servlet.session.timeout=30m\n"}
        r = run(files)
        self.assertEqual(r.status, NO_CUMPLE)
        self.assertIn("[INACTIVIDAD]", tags(r))


class TestSpring(unittest.TestCase):
    def test_durations(self):
        self.assertEqual(spring_duration_minutes("30m"), 30)
        self.assertEqual(spring_duration_minutes("1800"), 30)
        self.assertEqual(spring_duration_minutes("PT1H30M"), 90)
        self.assertEqual(spring_duration_minutes("2h"), 120)
        self.assertIsNone(spring_duration_minutes("${SESSION_TIMEOUT}"))

    def test_compliant_properties(self):
        r = run({"src/main/resources/application.properties":
                 "server.servlet.session.timeout=30m\nserver.servlet.session.cookie.secure=true\nserver.servlet.session.cookie.same-site=strict\n"})
        self.assertEqual(r.status, CUMPLE, r.detail)

    def test_yaml_timeout_and_insecure_cookie(self):
        yml = "server:\n  servlet:\n    session:\n      timeout: 2h\n      cookie:\n        secure: false\n        same-site: none\n"
        r = run({"src/main/resources/application-prod.yml": yml})
        self.assertEqual(r.status, NO_CUMPLE)
        self.assertIn("120 min supera", tags(r))
        self.assertIn("cookie.secure=false", tags(r))
        self.assertIn("cookie.same-site=none", tags(r))

    def test_test_resources_are_skipped(self):
        r = run({"src/test/resources/application.properties": "server.servlet.session.timeout=8h\n"})
        self.assertEqual(r.status, NO_EVALUADO)


class TestPython(unittest.TestCase):
    def test_django_defaults_are_too_long_and_insecure(self):
        r = run({"proyecto/settings.py": "INSTALLED_APPS = ['django.contrib.sessions']\n"})
        self.assertEqual(r.status, NO_CUMPLE)
        self.assertIn("valor por omisión de Django", tags(r))
        self.assertIn("SESSION_COOKIE_SECURE", tags(r))

    def test_django_compliant(self):
        settings = ("INSTALLED_APPS = []\nSESSION_COOKIE_AGE = 60 * 30\nSESSION_SAVE_EVERY_REQUEST = True\n"
                    "SESSION_COOKIE_SECURE = True\n")
        self.assertEqual(run({"proyecto/settings.py": settings}).status, CUMPLE)

    def test_django_rolling_age_is_compared_with_idle(self):
        settings = "INSTALLED_APPS = []\nSESSION_COOKIE_AGE = 7200\nSESSION_SAVE_EVERY_REQUEST = True\nSESSION_COOKIE_SECURE = True\n"
        r = run({"proyecto/settings.py": settings})
        self.assertEqual(r.status, NO_CUMPLE)
        self.assertIn("inactividad", tags(r))

    def test_starlette_session_middleware(self):
        bad = "app.add_middleware(SessionMiddleware, secret_key=k)\n"
        r = run({"app/main.py": bad})
        self.assertEqual(r.status, NO_CUMPLE)
        self.assertIn("valor por omisión de Starlette", tags(r))
        self.assertIn("https_only", tags(r))
        good = "app.add_middleware(SessionMiddleware, secret_key=k, max_age=8 * 3600, https_only=True)\n"
        self.assertEqual(run({"app/main.py": good}).status, CUMPLE)

    def test_set_cookie_flags(self):
        bad = "def login(resp):\n    resp.set_cookie('sid', v, samesite='none')\n"
        r = run({"app/auth.py": bad})
        self.assertEqual(r.status, NO_CUMPLE)
        for flag in ("httponly=True", "secure=True", "samesite='none'"):
            self.assertIn(flag, tags(r))
        good = "def login(resp):\n    resp.set_cookie('sid', v, httponly=True, secure=True, samesite='strict')\n"
        self.assertEqual(run({"app/auth.py": good}).status, CUMPLE)


class TestJavaScript(unittest.TestCase):
    def test_express_session(self):
        bad = ("const session = require('express-session');\n"
               "app.use(session({ secret: s, cookie: { secure: false, httpOnly: true, maxAge: 7 * 24 * 60 * 60 * 1000 } }));\n")
        r = run({"server/app.js": bad})
        self.assertEqual(r.status, NO_CUMPLE)
        self.assertIn("secure: false", tags(r))
        self.assertIn("duración absoluta", tags(r))
        good = ("import session from 'express-session';\n"
                "app.use(session({ rolling: true, cookie: { secure: true, httpOnly: true, sameSite: 'lax', maxAge: 30 * 60 * 1000 } }));\n")
        self.assertEqual(run({"server/app.ts": good}).status, CUMPLE)

    def test_token_in_local_storage(self):
        r = run({"src/app/auth.service.ts": "localStorage.setItem('access_token', t);\n"})
        self.assertEqual(r.status, NO_CUMPLE)
        self.assertIn("[TOKEN_NAVEGADOR]", tags(r))
        r = run({"src/app/auth.service.ts": "localStorage['refreshToken'] = t;\n"})
        self.assertEqual(r.status, NO_CUMPLE)

    def test_session_storage_depends_on_policy(self):
        files = {"src/app/auth.service.ts": "sessionStorage.setItem('id_token', t);\n"}
        self.assertEqual(run(files).status, CUMPLE)
        files[".agent/session-policy.json"] = json.dumps({"almacenamiento_tokens_navegador": "prohibido"})
        self.assertEqual(run(files).status, NO_CUMPLE)

    def test_oauth_storage_in_local_storage(self):
        r = run({"src/app/app.config.ts": "providers: [{ provide: OAuthStorage, useFactory: () => localStorage }]\n"})
        self.assertEqual(r.status, NO_CUMPLE)

    def test_unrelated_local_storage_is_ignored(self):
        self.assertEqual(run({"src/app/tema.ts": "localStorage.setItem('tema', 'oscuro');\n"}).status, NO_EVALUADO)


if __name__ == "__main__":
    unittest.main()
