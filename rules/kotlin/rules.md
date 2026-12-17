# Kotlin & Android Jetpack Compose Specific Rules

Estándares obligatorios de arquitectura, seguridad (**OWASP MASVS v2.1**), accesibilidad y pruebas para aplicaciones **Android nativas en Kotlin / Jetpack Compose**.

## 1. Arquitectura, concurrencia y estado

1. **Jetpack Compose + Material 3 + Unidirectional Data Flow:**
   - Separa estado de UI en `ViewModel` usando `StateFlow` / `collectAsStateWithLifecycle()` y modelos inmutables (`data class`).
   - Usa corrutinas estructuradas (`viewModelScope`, `Dispatchers.IO` para E/S); evita `GlobalScope` y bloques `runBlocking` en el hilo principal.
2. **Validación y manejo de errores:**
   - No silencies excepciones (`catch (e: Exception) {}`) ni muestres stack traces al usuario; registra el error estructurado (sin tokens ni PII) y expón un estado de error claro.
   - Bloquea doble pulsación en acciones mutantes mediante estado `isSubmitting` en la UI.

## 2. Seguridad Android (OWASP MASVS v2.1)

1. **Almacenamiento cifrado (`MOBILE-INSECURE-TOKEN-STORAGE`, `MOBILE-ANDROID-BACKUP-ENABLED`):**
   - Guarda tokens, llaves y PII en **Android Keystore** / `EncryptedSharedPreferences` (`androidx.security:security-crypto`), nunca en `SharedPreferences.edit().putString(...)` plano ni SQLite sin cifrar.
   - Configura `android:allowBackup="false"` en `AndroidManifest.xml` y aplica `FLAG_SECURE` en pantallas con datos sensibles o credenciales.
2. **Secretos y `BuildConfig` (`MOBILE-PUBLIC-ENV-SECRET`):**
   - Todo `buildConfigField("String", ...)` o recurso en `res/values/` se empaqueta legible dentro del `.apk`/`.aab`: **nunca** incrustes llaves privadas, `API_KEY`, `CLIENT_SECRET` ni credenciales en `build.gradle` / `build.gradle.kts` o código Kotlin.
3. **Transporte seguro y TLS (`MOBILE-CLEARTEXT-TRAFFIC`, `MOBILE-TLS-CERT-BYPASS`, `MOBILE-ANDROID-DEBUGGABLE`):**
   - Usa `network_security_config.xml` con `<base-config cleartextTrafficPermitted="false">` y mantén `android:usesCleartextTraffic="false"` y `android:debuggable="false"` en manifiestos de compilación (los overrides locales van exclusivamente en `<debug-overrides>` o variantes `debug`).
   - Queda prohibido usar `TrustAllCerts`, `ALLOW_ALL_HOSTNAME_VERIFIER`, `X509TrustManager` vacíos o `HostnameVerifier { _, _ -> true }`.
   - Configura `connectTimeout`, `readTimeout` y `writeTimeout` explícitos en `OkHttpClient`.
4. **WebViews y OIDC (`MOBILE-WEBVIEW-JS-INJECTION`):**
   - Autentica mediante **OIDC Authorization Code + PKCE** con Custom Tabs (`AppAuth-Android`), nunca en `WebView`.
   - En cualquier `WebView` requerido, fija `settings.allowFileAccess = false`, `settings.allowFileAccessFromFileURLs = false` y `settings.allowUniversalAccessFromFileURLs = false`.

## 3. Accesibilidad, firma y pruebas

- Define `contentDescription` en iconos/acciones, respeta objetivos táctiles `>= 48.dp` y contraste WCAG 2.2 AA (`4.5:1`).
- Nunca subas archivos `.jks` / `.keystore` ni `keystore.properties` al repositorio.
- Verifica cada cambio con `./gradlew testDebugUnitTest lintDebug` y flujos E2E **Maestro** sobre dispositivo Android por USB (`adb reverse`).
