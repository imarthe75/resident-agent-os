---
name: mobile-flutter-dart
description: "Guía estándar para diseñar, implementar, probar y asegurar apps móviles Android e iOS con Dart 3 y Flutter (OWASP MASVS v2.1, flutter_secure_storage en Keystore/Keychain, flutter_appauth OIDC PKCE, dio con timeouts, Semantics WCAG 2.2, Maestro E2E y desarrollo Android físico por USB). Úsala al crear o revisar código Flutter, widgets, servicios HTTP, pubspec o manifiestos."
---

# Skill: Desarrollo Móvil Multiplataforma (Flutter + Dart)

Estándar operativo para aplicaciones Android e iOS en **Dart 3 / Flutter**, cumpliendo `rules/mobile/rules.md`, `rules/dart/rules.md` y **OWASP MASVS v2.1**.

## 1. Arquitectura, estado y ciclo de vida
- Organiza por dominio en `lib/features/<modulo>/` (`data/`, `domain/`, `presentation/`) y `lib/core/` (`network/`, `storage/`, `router/`).
- Usa **Dart 3 null-safety** con `flutter_lints` estricto (`dart analyze --fatal-infos`); define DTOs tipados en lugar de `Map<String, dynamic>` sin validar en las pantallas.
- Configura `dio` con `connectTimeout`, `receiveTimeout` y manejo explícito de errores (`try/on DioException` con feedback visible; nunca `catch (_) {}` silencioso).
- Libera `TextEditingController`, `StreamSubscription` y el controlador de `mobile_scanner` en `dispose()`, y deshabilita botones mutantes mientras `isSubmitting` sea verdadero.

## 2. Desarrollo Android físico e iOS ($0)
- **Android físico por USB:** habilita Depuración USB, conecta el dispositivo y expón los backends locales mediante `adb reverse tcp:8080 tcp:8080` y `adb reverse tcp:8090 tcp:8090`. Ejecuta `flutter run` para recarga rápida o `flutter build apk --release` para distribución de prueba.
- **iOS:** un mismo código Flutter compila para iOS (`flutter build ipa`), pero la compilación/firma iOS requiere macOS o runner autorizado de la organización (nunca subas código propietario confidencial de clientes a servicios externos si el acuerdo de confidencialidad lo restringe).

## 3. Pruebas mínimas obligatorias
1. Análisis estático: `dart analyze --fatal-infos`.
2. Pruebas de unidad y widgets: `flutter test` (con servidor HTTP local de pruebas o repositorios reales sin mocks falsos en lógica de negocio).
3. E2E en Android físico o emulador: flujos YAML en `.maestro/` (`maestro test .maestro/`).

## 4. Reglas del escáner que esta skill evita
| Regla | Riesgo | Qué hacer |
|---|---|---|
| `MOBILE-INSECURE-TOKEN-STORAGE` | Tokens/PII en `shared_preferences` (`.setString`) o `GetStorage` sin cifrar | Usar `flutter_secure_storage` (Keystore / Keychain) |
| `MOBILE-PUBLIC-ENV-SECRET` | Secretos pasados con `--dart-define` / `String.fromEnvironment` expuestos en el binario | Mantener secretos y llaves API/LLM en el backend/BFF |
| `MOBILE-CLEARTEXT-TRAFFIC` | `usesCleartextTraffic="true"`, `cleartextTrafficPermitted="true"` o `NSAllowsArbitraryLoads` | Exigir HTTPS/TLS y ATS en `AndroidManifest.xml`, `network_security_config.xml` e `Info.plist` |
| `MOBILE-ANDROID-BACKUP-ENABLED` | `android:allowBackup="true"` permitiendo extracción por ADB | Configurar `android:allowBackup="false"` en `AndroidManifest.xml` |
| `MOBILE-ANDROID-DEBUGGABLE` | `android:debuggable="true"` literal en manifiesto compilado | Omitir o mantener en `false` en `AndroidManifest.xml` |
| `MOBILE-TLS-CERT-BYPASS` | `badCertificateCallback => true` anulando validación TLS | Validar certificados reales del sistema o pinning explícito |
| `MOBILE-WEBVIEW-JS-INJECTION` | WebView con `allowUniversalAccessFromFileURLs` o usado para login OIDC | Usar `flutter_appauth` (navegador del sistema) y bloquear acceso a `file://` |
