---
name: mobile-android-kotlin
description: "Guía estándar para diseñar, implementar, probar y asegurar apps Android nativas en Kotlin y Jetpack Compose (OWASP MASVS v2.1, EncryptedSharedPreferences y Android Keystore, AppAuth OIDC PKCE, network_security_config HTTPS, Material 3, pruebas Gradle/Lint y Maestro E2E). Úsala al crear o revisar pantallas Compose, ViewModels, manifiestos o Gradle Android."
---

# Skill: Desarrollo Nativo Android (Kotlin + Jetpack Compose)

Estándar operativo para aplicaciones Android en **Kotlin + Jetpack Compose + Material 3**, cumpliendo `rules/mobile/rules.md`, `rules/kotlin/rules.md` y **OWASP MASVS v2.1**.

## 1. Arquitectura, estado y red
- Sigue **Unidirectional Data Flow (UDF)** con `ViewModel`, `StateFlow` inmutable y recolección segura (`collectAsStateWithLifecycle()`).
- Ejecuta llamadas de red con Retrofit/OkHttp y timeouts explícitos (`connectTimeout`, `readTimeout`, `writeTimeout`) dentro de `viewModelScope`; nunca uses `GlobalScope` ni `runBlocking` en el hilo principal.
- Evita `catch (e: Exception) {}` vacíos: registra contexto técnico sin PII/tokens y muestra mensajes accionables en la UI bloqueando botones mientras `isLoading` esté activo.
- Para lectura QR usa CameraX + ML Kit o ZXing con liberación automática por `LifecycleOwner` y alternativa de captura manual si el usuario deniega cámara.

## 2. Seguridad Android, accesibilidad y flujo USB ($0)
- Guarda tokens y PII en `EncryptedSharedPreferences` respaldado por **Android Keystore**; nunca en `SharedPreferences.edit().putString(...)`.
- Configura `network_security_config.xml` con `<base-config cleartextTrafficPermitted="false">` (colocando excepciones locales únicamente bajo `<debug-overrides>`) y fija `android:allowBackup="false"` en `AndroidManifest.xml`.
- Usa `contentDescription`, objetivos táctiles `>= 48.dp` y contraste WCAG 2.2 AA (`4.5:1`).
- En pruebas locales con teléfono físico conecta por USB (`adb reverse tcp:8080 tcp:8080`) y nunca subas archivos `.jks`/`.keystore` al repositorio.

## 3. Pruebas mínimas obligatorias
1. Compilación, análisis estático y pruebas unitarias: `./gradlew testDebugUnitTest lintDebug`.
2. Pruebas de UI Compose / instrumentación o flujos E2E **Maestro** (`maestro test .maestro/`).

## 4. Reglas del escáner que esta skill evita
| Regla | Riesgo | Qué hacer |
|---|---|---|
| `MOBILE-INSECURE-TOKEN-STORAGE` | Credenciales/JWT en `SharedPreferences.putString` | Usar `EncryptedSharedPreferences` + Android Keystore |
| `MOBILE-PUBLIC-ENV-SECRET` | Secretos declarados en `buildConfigField("String", ...)` legibles en el `.apk` | Mover secretos y llaves API/LLM al backend/BFF |
| `MOBILE-CLEARTEXT-TRAFFIC` | `android:usesCleartextTraffic="true"` o `<base-config cleartextTrafficPermitted="true">` | Exigir HTTPS/TLS y usar `<debug-overrides>` solo en debug |
| `MOBILE-ANDROID-BACKUP-ENABLED` | Respaldo automático habilitado exponiendo datos locales | Fijar `android:allowBackup="false"` en `AndroidManifest.xml` |
| `MOBILE-ANDROID-DEBUGGABLE` | `android:debuggable="true"` presente en el manifiesto principal | Mantener `android:debuggable="false"` u omitirlo |
| `MOBILE-TLS-CERT-BYPASS` | `TrustAllCerts`, `ALLOW_ALL_HOSTNAME_VERIFIER` o `HostnameVerifier { true }` | Usar validación estándar de confianza TLS o pinning |
| `MOBILE-WEBVIEW-JS-INJECTION` | `setAllowUniversalAccessFromFileURLs(true)` o login OIDC en `WebView` | Usar `AppAuth-Android` (Custom Tabs) y bloquear acceso `file://` |
