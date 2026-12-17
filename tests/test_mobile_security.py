"""Pruebas del verificador estático mobile_security (OWASP MASVS v2.1)."""
import tempfile
import unittest
from pathlib import Path

from verifiers.checks import CUMPLE, NO_CUMPLE, NO_EVALUADO, mobile_security


class MobileSecurityVerifierTest(unittest.TestCase):
    def test_no_evaluado_when_repo_is_not_mobile(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            (root / "package.json").write_text('{"name": "web-app", "dependencies": {"react": "18.3.1"}}', encoding="utf-8")
            res = mobile_security(root)
            self.assertEqual(res.status, NO_EVALUADO)

    def test_cumple_with_secure_storage_and_public_api_urls(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            (root / "package.json").write_text('{"dependencies": {"expo": "~52.0.0", "react-native": "0.76.9"}}', encoding="utf-8")
            src = root / "src"
            src.mkdir()
            (src / "auth.ts").write_text(
                "import * as SecureStore from 'expo-secure-store';\n"
                "const api = process.env.EXPO_PUBLIC_VALIDADOR_QR_API_URL;\n"
                "await SecureStore.setItemAsync('oidc_access_token', token);\n",
                encoding="utf-8",
            )
            res = mobile_security(root)
            self.assertEqual(res.status, CUMPLE)

    def test_no_cumple_detects_async_storage_token_public_secret_and_manifest_flags(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            (root / "package.json").write_text('{"dependencies": {"expo": "~52.0.0"}}', encoding="utf-8")
            src = root / "src"
            src.mkdir()
            (src / "bad.ts").write_text(
                "await AsyncStorage.setItem('access_token', jwt);\n"
                "const key = process.env.EXPO_PUBLIC_SIGNING_SECRET;\n",
                encoding="utf-8",
            )
            android_dir = root / "android" / "app" / "src" / "main"
            android_dir.mkdir(parents=True)
            (android_dir / "AndroidManifest.xml").write_text(
                '<application android:allowBackup="true" android:usesCleartextTraffic="true" />',
                encoding="utf-8",
            )
            res = mobile_security(root)
            self.assertEqual(res.status, NO_CUMPLE)
            joined = "\n".join(res.detail)
            self.assertIn("MOBILE-INSECURE-TOKEN-STORAGE", joined)
            self.assertIn("MOBILE-PUBLIC-ENV-SECRET", joined)
            self.assertIn("MOBILE-CLEARTEXT-TRAFFIC", joined)
            self.assertIn("MOBILE-ANDROID-BACKUP-ENABLED", joined)


if __name__ == "__main__":
    unittest.main()
