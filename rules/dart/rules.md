# Dart & Flutter Specific Rules

Estándares obligatorios de arquitectura, seguridad (**OWASP MASVS v2.1**), accesibilidad y calidad para aplicaciones **Dart 3 / Flutter** (Android, iOS y clientes móviles corporativos).

## 1. Tipado, análisis estático y arquitectura

1. **Null-safety y analizador estricto:**
   - Habilita `flutter_lints` (o reglas más estrictas) en `analysis_options.yaml` y exige `dart analyze --fatal-infos` sin advertencias ni `ignore_for_file:` injustificados.
   - Evita `dynamic` en modelos de negocio y respuestas REST; define DTOs inmutables con `fromJson` tipado y validado.
2. **Separación por capas y ciclo de vida:**
   - Organiza por dominio (`lib/features/<modulo>/`, `lib/core/`), manteniendo fuera de los `Widget` la lógica de red y persistencia.
   - Cancela `StreamSubscription`, `AnimationController`, `TextEditingController` y controladores de cámara (`mobile_scanner`) en `dispose()`.

## 2. Seguridad en Flutter / Dart (OWASP MASVS v2.1)

1. **Almacenamiento cifrado (`MOBILE-INSECURE-TOKEN-STORAGE`):**
   - Guarda tokens OAuth/OIDC, llaves y PII únicamente en `flutter_secure_storage` (Android Keystore / iOS Keychain con accesibilidad al desbloquear).
   - Queda prohibido almacenar tokens o credenciales en `shared_preferences` (`.setString`, `.setStringList`), `GetStorage.write(...)`, `Hive` sin cifrado o archivos planos.
2. **Secretos en tiempo de compilación (`MOBILE-PUBLIC-ENV-SECRET`):**
   - Todo valor pasado por `--dart-define` o leído con `String.fromEnvironment(...)` queda embebido en el binario `.apk`/`.ipa` compilado: **nunca** incluyas secretos, llaves de proveedor IA, contraseñas ni `client_secret` en `--dart-define` ni en código Dart.
3. **Red, timeouts y verificación TLS (`MOBILE-CLEARTEXT-TRAFFIC`, `MOBILE-TLS-CERT-BYPASS`):**
   - Usa `dio` o `http` con `connectTimeout` y `receiveTimeout` explícitos; maneja pérdida de red y errores sin `catch (_) {}` silenciosos.
   - Queda prohibido desactivar la validación de certificados mediante `SecurityContext` permisivo o `badCertificateCallback = (...) => true`.
   - Mantén `android:usesCleartextTraffic="false"` en `AndroidManifest.xml` y ATS activo en `Info.plist`.
4. **WebViews y enlaces profundos (`MOBILE-WEBVIEW-JS-INJECTION`):**
   - Para autenticación OIDC PKCE usa el navegador seguro del sistema (`flutter_appauth` / Chrome Custom Tabs / `ASWebAuthenticationSession`), nunca `webview_flutter`.
   - Si una pantalla requiere `WebView`, desactiva acceso universal/de archivos desde `file://` (`allowFileAccessFromFileURLs = false`, `allowUniversalAccessFromFileURLs = false`) y restringe la navegación a hosts HTTPS autorizados.

## 3. Accesibilidad, UX y pruebas

- Envuelve controles personalizados con `Semantics`, respeta áreas táctiles mínimas de `48x48 dp` / `44x44 pt` y `SafeArea`, y bloquea botones mutantes mientras `isLoading` esté activo.
- Ejecuta `dart analyze --fatal-infos`, `flutter test` (pruebas de unidad y widgets) y flujos E2E con **Maestro** (`maestro test .maestro/`).
