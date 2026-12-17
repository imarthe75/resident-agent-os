# Mobile Development Standard (Android & iOS)

Estándares obligatorios de seguridad (**OWASP MASVS v2.1**), UX/accesibilidad (**WCAG 2.2 + Material 3 + Apple HIG**), pruebas y liberación para aplicaciones móviles corporativas (**React Native + Expo**, **Flutter + Dart**, **Android Kotlin / Jetpack Compose**, **iOS Swift / SwiftUI**, **Capacitor/Ionic** y **.NET MAUI**).

## 1. Seguridad Móvil (OWASP MASVS v2.1)

1. **Almacenamiento seguro (`MASVS-STORAGE`, `MOBILE-INSECURE-TOKEN-STORAGE`):**
   - Guarda tokens de sesión (`access_token`, `refresh_token`), llaves y PII únicamente en almacenamiento cifrado por hardware: **Android Keystore / iOS Keychain** (`expo-secure-store`, `flutter_secure_storage`, `EncryptedSharedPreferences`, `SecItemAdd` / Keychain con `WHEN_UNLOCKED_THIS_DEVICE_ONLY`).
   - Queda prohibido guardar credenciales o JWT en `AsyncStorage`, `SharedPreferences`, `shared_preferences` / `GetStorage` (Flutter), `UserDefaults` / `@AppStorage` (iOS), `Preferences.Set` (.NET MAUI), `Capacitor Preferences` o SQLite plano.
   - Configura `android:allowBackup="false"` (`MOBILE-ANDROID-BACKUP-ENABLED`) y protege pantallas con datos sensibles (`FLAG_SECURE` / ocultamiento en multitarea).
2. **Secretos y código cliente (`MASVS-CODE`, `MOBILE-PUBLIC-ENV-SECRET`):**
   - Todo valor bajo `EXPO_PUBLIC_*`, `--dart-define` (`String.fromEnvironment`), `buildConfigField` o dentro de `.apk`/`.ipa` compilado puede extraerse mediante ingeniería inversa: **nunca** incluyas llaves privadas de API, `client_secret`, contraseñas ni tokens de IA/LLM en el bundle móvil.
   - Las integraciones con proveedores LLM u otros servicios con secreto deben pasar por un backend/BFF autorizado (`skills/seguridad-apps-ia`).
3. **Transporte seguro y validación TLS (`MASVS-NETWORK`, `MOBILE-CLEARTEXT-TRAFFIC`, `MOBILE-TLS-CERT-BYPASS`):**
   - HTTPS (`TLS 1.2+` / `1.3`) obligatorio en QA y producción: no habilites `android:usesCleartextTraffic="true"`, `<base-config cleartextTrafficPermitted="true">` en `network_security_config.xml`, ni `NSAllowsArbitraryLoads` en `Info.plist`.
   - Prohibido deshabilitar validación de certificados TLS (`badCertificateCallback => true`, `TrustAllCerts`, `ALLOW_ALL_HOSTNAME_VERIFIER`, `DisabledTrustEvaluator`, `allowsInvalidSSLCertificates`, `ServerCertificateCustomValidationCallback => true`).
   - Toda petición HTTP debe definir `timeout` explícito y manejar pérdida de red sin congelar la interfaz.
4. **Endurecimiento de plataforma y WebView (`MASVS-RESILIENCE`, `MOBILE-ANDROID-DEBUGGABLE`, `MOBILE-WEBVIEW-JS-INJECTION`):**
   - Mantén `android:debuggable="false"` en `AndroidManifest.xml` (sin atributo literal `true` en el manifiesto principal).
   - No habilites `allowUniversalAccessFromFileURLs` ni `allowFileAccessFromFileURLs` en componentes `WebView` / `WKWebView` / `InAppWebView`.
5. **Autenticación y enlaces profundos (`MASVS-AUTH`):**
   - Usa **OIDC Authorization Code + PKCE** mediante el navegador seguro del sistema (`expo-auth-session`, `flutter_appauth`, Chrome Custom Tabs / `AppAuth-Android`, `ASWebAuthenticationSession`), nunca un `WebView` embebido para ingresar credenciales.
   - Valida esquemas de `redirect_uri` y protege *App Links / Universal Links* antes de despachar navegación.
6. **Permisos mínimos (`MASVS-PLATFORM`):**
   - Solicita exclusivamente los permisos indispensables en tiempo de ejecución (p. ej. `CAMERA` con `NSCameraUsageDescription` claro), degradando limpiamente a captura manual si el usuario rechaza el permiso.

## 2. Accesibilidad, UX y Resiliencia

- **Objetivos táctiles y legibilidad:** controles interactivos de al menos `48x48 dp` (Android) / `44x44 pt` (iOS), contraste >= 4.5:1, etiquetas accesibles (`accessibilityLabel` / `Semantics` / `contentDescription`), respeto de áreas seguras y teclado.
- **Prevención de doble envío y errores visibles:** deshabilita botones mutantes mientras `busy/loading` esté activo y muestra mensajes de error comprensibles (nunca catches silenciosos).
- **Ciclo de vida:** pausa cámara y limpia temporizadores/controladores en desmontaje o transición a segundo plano.

## 3. Pirámide de Pruebas, SCA y Gobierno de Liberación

- **Verificación por stack + E2E (`$0`):**
  - React Native / Expo: `tsc --noEmit` + `vitest run` + `npx expo-doctor`.
  - Flutter / Dart: `dart analyze --fatal-infos` + `flutter test`.
  - Android Kotlin: `./gradlew testDebugUnitTest lintDebug`.
  - iOS Swift: `xcodebuild test` / Swift Testing.
  - E2E común sobre Android físico/emulador: flujos YAML con **Maestro** (`maestro test .maestro/`).
- **Auditoría de dependencias (SCA):** analiza manifiestos y lockfiles móviles (`package.json`, `pubspec.lock`, `build.gradle`/`build.gradle.kts`, `Podfile.lock`) en Centinela antes de liberar.
- **Versionado dual y firma:** incrementa `versionCode` e `ios.buildNumber` / `CFBundleVersion` en cada entrega; nunca subas `.jks`, `.keystore`, `.p12` ni `.mobileprovision` al repositorio (resguárdalos en Vault con respaldo).
- **Cumplimiento de tiendas y confidencialidad:** documenta privacidad (*Data Safety* / `PrivacyInfo.xcprivacy`) alineada a LFPDPPP; no subas código propietario confidencial de clientes a servicios de compilación en nube externos si el acuerdo de confidencialidad lo restringe.
