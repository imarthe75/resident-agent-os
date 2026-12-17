"""Pruebas del verificador estático mobile_security multi-stack (OWASP MASVS v2.1)."""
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
                '<application android:allowBackup="true" android:usesCleartextTraffic="true" android:debuggable="true" />',
                encoding="utf-8",
            )
            res = mobile_security(root)
            self.assertEqual(res.status, NO_CUMPLE)
            joined = "\n".join(res.detail)
            self.assertIn("MOBILE-INSECURE-TOKEN-STORAGE", joined)
            self.assertIn("MOBILE-PUBLIC-ENV-SECRET", joined)
            self.assertIn("MOBILE-CLEARTEXT-TRAFFIC", joined)
            self.assertIn("MOBILE-ANDROID-BACKUP-ENABLED", joined)
            self.assertIn("MOBILE-ANDROID-DEBUGGABLE", joined)

    def test_flutter_dart_vulnerable_and_clean(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            (root / "pubspec.yaml").write_text("name: app_movil\ndependencies:\n  flutter:\n    sdk: flutter\n", encoding="utf-8")
            lib = root / "lib"
            lib.mkdir()
            (lib / "bad.dart").write_text(
                "const secret = String.fromEnvironment('API_KEY');\n"
                "await prefs.setString('access_token', token);\n"
                "client.badCertificateCallback = (cert, host, port) => true;\n"
                "controller.allowUniversalAccessFromFileURLs = true;\n",
                encoding="utf-8",
            )
            res = mobile_security(root)
            self.assertEqual(res.status, NO_CUMPLE)
            joined = "\n".join(res.detail)
            self.assertIn("MOBILE-INSECURE-TOKEN-STORAGE", joined)
            self.assertIn("MOBILE-PUBLIC-ENV-SECRET", joined)
            self.assertIn("MOBILE-TLS-CERT-BYPASS", joined)
            self.assertIn("MOBILE-WEBVIEW-JS-INJECTION", joined)

        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            (root / "pubspec.yaml").write_text("name: app_movil\ndependencies:\n  flutter:\n    sdk: flutter\n", encoding="utf-8")
            lib = root / "lib"
            lib.mkdir()
            (lib / "good.dart").write_text(
                "const baseUrl = String.fromEnvironment('API_BASE_URL');\n"
                "await secureStorage.write(key: 'access_token', value: token);\n",
                encoding="utf-8",
            )
            self.assertEqual(mobile_security(root).status, CUMPLE)

    def test_android_kotlin_gradle_and_network_security_config(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            app = root / "app"
            app.mkdir()
            (app / "build.gradle.kts").write_text(
                'plugins { id("com.android.application") }\n'
                'android { defaultConfig { buildConfigField("String", "PAYMENT_SECRET", "\\"hard\\"") } }\n',
                encoding="utf-8",
            )
            src = app / "src" / "main" / "java" / "mx" / "app"
            src.mkdir(parents=True)
            (src / "Net.kt").write_text(
                'prefs.edit().putString("refresh_token", token).apply()\n'
                "val hv = ALLOW_ALL_HOSTNAME_VERIFIER\n"
                "webView.settings.setAllowUniversalAccessFromFileURLs(true)\n",
                encoding="utf-8",
            )
            xml = app / "src" / "main" / "res" / "xml"
            xml.mkdir(parents=True)
            (xml / "network_security_config.xml").write_text(
                '<network-security-config><base-config cleartextTrafficPermitted="true" /></network-security-config>',
                encoding="utf-8",
            )
            res = mobile_security(root)
            self.assertEqual(res.status, NO_CUMPLE)
            joined = "\n".join(res.detail)
            self.assertIn("MOBILE-INSECURE-TOKEN-STORAGE", joined)
            self.assertIn("MOBILE-PUBLIC-ENV-SECRET", joined)
            self.assertIn("MOBILE-TLS-CERT-BYPASS", joined)
            self.assertIn("MOBILE-WEBVIEW-JS-INJECTION", joined)
            self.assertIn("MOBILE-CLEARTEXT-TRAFFIC", joined)

        # debug-overrides alone must remain CUMPLE
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            app = root / "app"
            (app / "src" / "main" / "res" / "xml").mkdir(parents=True)
            (app / "build.gradle.kts").write_text('plugins { id("com.android.application") }\n', encoding="utf-8")
            (app / "src" / "main" / "res" / "xml" / "network_security_config.xml").write_text(
                '<network-security-config><base-config cleartextTrafficPermitted="false" />'
                '<debug-overrides><trust-anchors><certificates src="user" /></trust-anchors></debug-overrides>'
                "</network-security-config>",
                encoding="utf-8",
            )
            self.assertEqual(mobile_security(root).status, CUMPLE)

    def test_ios_swift_and_dotnet_maui(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            (root / "Package.swift").write_text("// swift-tools-version:5.9\n", encoding="utf-8")
            src = root / "Sources"
            src.mkdir()
            (src / "Auth.swift").write_text(
                'UserDefaults.standard.set(tok, forKey: "jwt")\n'
                "let eval = DisabledTrustEvaluator()\n",
                encoding="utf-8",
            )
            (root / "Info.plist").write_text("<dict><key>NSAllowsArbitraryLoads</key><true/></dict>", encoding="utf-8")
            res = mobile_security(root)
            self.assertEqual(res.status, NO_CUMPLE)
            joined = "\n".join(res.detail)
            self.assertIn("MOBILE-INSECURE-TOKEN-STORAGE", joined)
            self.assertIn("MOBILE-TLS-CERT-BYPASS", joined)
            self.assertIn("MOBILE-CLEARTEXT-TRAFFIC", joined)

        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            (root / "MobileApp.csproj").write_text("<Project><PropertyGroup><UseMaui>true</UseMaui></PropertyGroup></Project>", encoding="utf-8")
            (root / "AuthService.cs").write_text(
                'Preferences.Default.Set("access_token", token);\n'
                "handler.ServerCertificateCustomValidationCallback = (m, c, ch, err) => true;\n",
                encoding="utf-8",
            )
            res = mobile_security(root)
            self.assertEqual(res.status, NO_CUMPLE)
            joined = "\n".join(res.detail)
            self.assertIn("MOBILE-INSECURE-TOKEN-STORAGE", joined)
            self.assertIn("MOBILE-TLS-CERT-BYPASS", joined)


if __name__ == "__main__":
    unittest.main()