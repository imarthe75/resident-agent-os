# Swift & iOS SwiftUI Specific Rules

Estándares obligatorios de arquitectura, seguridad (**OWASP MASVS v2.1**), accesibilidad y liberación para aplicaciones **iOS nativas en Swift / SwiftUI**.

## 1. Arquitectura, concurrencia y estado

1. **SwiftUI + Swift Concurrency segura:**
   - Aísla las actualizaciones de interfaz en `@MainActor` (`@Observable` / `ObservableObject`) y ejecuta red/E/S con `async/await` estructurado.
   - Evita el operador de desempaquetado forzado (`!`) en entradas externas o respuestas JSON; usa `Codable` con manejo explícito de errores y timeouts en `URLSessionConfiguration`.
2. **Privacidad de compilación e infraestructura:**
   - Si el contrato del proyecto prohíbe subir código del cliente a servicios externos, compila y firma `.ipa` únicamente en hardware/runners macOS autorizados de la organización.

## 2. Seguridad iOS (OWASP MASVS v2.1)

1. **Keychain obligatorio (`MOBILE-INSECURE-TOKEN-STORAGE`):**
   - Guarda tokens de sesión, credenciales y PII únicamente en **iOS Keychain** (`SecItemAdd` / `SecItemCopyMatching`) con `kSecAttrAccessibleWhenUnlockedThisDeviceOnly`.
   - Queda prohibido guardar secretos, JWT o contraseñas en `UserDefaults.standard.set(...)`, `@AppStorage(...)` o archivos `plist` sin cifrar.
2. **Secretos en bundle (`MOBILE-PUBLIC-ENV-SECRET`):**
   - Nunca incluyas `API_KEY`, `client_secret` o llaves LLM dentro de archivos `.xcconfig`, `Info.plist` o literales Swift del `.ipa`; delega las integraciones con secreto a un backend/BFF.
3. **ATS y evaluación TLS (`MOBILE-CLEARTEXT-TRAFFIC`, `MOBILE-TLS-CERT-BYPASS`):**
   - Mantén activo **App Transport Security (ATS)**: nunca configures `NSAllowsArbitraryLoads = true` en `Info.plist`.
   - Queda prohibido usar `DisabledTrustEvaluator`, `allowsInvalidSSLCertificates = true` o delegados `URLSessionDelegate` que acepten cualquier `SecTrust`.
4. **OIDC PKCE y `WKWebView` (`MOBILE-WEBVIEW-JS-INJECTION`):**
   - Usa `ASWebAuthenticationSession` para flujos OIDC PKCE; nunca embebas credenciales en `WKWebView`.
   - Si usas `WKWebView`, deshabilita `allowFileAccessFromFileURLs` / `allowUniversalAccessFromFileURLs` y restringe las URLs permitidas en `WKNavigationDelegate`.

## 3. Privacidad, accesibilidad y pruebas

- Declara el manifiesto `PrivacyInfo.xcprivacy` y textos mínimos en `NSCameraUsageDescription` / permisos requeridos antes de publicar.
- Define `accessibilityLabel`, objetivos táctiles `>= 44x44 pt`, áreas seguras y soporte para *Dynamic Type*.
- Ejecuta pruebas unitarias (`xcodebuild test` / Swift Testing / `XCTest`) y flujos E2E con **Maestro**.
