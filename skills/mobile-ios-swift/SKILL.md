---
name: mobile-ios-swift
description: "Guía estándar para diseñar, implementar, probar y asegurar apps iOS nativas en Swift y SwiftUI (OWASP MASVS v2.1, iOS Keychain, ASWebAuthenticationSession OIDC PKCE, App Transport Security, PrivacyInfo.xcprivacy, Apple HIG WCAG 2.2, XCTest/Swift Testing y Maestro E2E). Úsala al crear o revisar pantallas SwiftUI, servicios URLSession o Info.plist."
---

# Skill: Desarrollo Nativo iOS (Swift + SwiftUI)

Estándar operativo para aplicaciones iOS en **Swift + SwiftUI**, cumpliendo `rules/mobile/rules.md`, `rules/swift/rules.md` y **OWASP MASVS v2.1**.

## 1. Arquitectura, concurrencia y red
- Aísla el estado de pantalla con `@MainActor` (`@Observable` / `ObservableObject`) y usa `async/await` estructurado para llamadas a API.
- Configura `URLSessionConfiguration` con `timeoutIntervalForRequest` y `timeoutIntervalForResource` explícitos, decodifica con `Codable` sin force unwrap (`!`) y propaga errores visibles en la interfaz.
- Deshabilita botones mutantes durante solicitudes activas e implementa captura QR mediante `AVFoundation` / `DataScannerViewController` con ingreso manual alternativo si falta permiso `NSCameraUsageDescription`.

## 2. Seguridad iOS, privacidad y gobierno macOS
- Almacena tokens y PII únicamente en **iOS Keychain** (`SecItemAdd` / `SecItemCopyMatching`, `kSecAttrAccessibleWhenUnlockedThisDeviceOnly`); prohíbe `UserDefaults` y `@AppStorage` para datos sensibles.
- Mantén activo **App Transport Security (ATS)** sin `NSAllowsArbitraryLoads`, declara `PrivacyInfo.xcprivacy` y evita certificados `.p12`/`.mobileprovision` dentro de Git.
- La compilación y pruebas nativas iOS (`xcodebuild`) requieren macOS o un runner autorizado; no subas código propietario confidencial de clientes a servicios en nube externos si el acuerdo de confidencialidad lo restringe.

## 3. Pruebas mínimas obligatorias
1. Pruebas unitarias y UI: `xcodebuild test` (Swift Testing / `XCTest`).
2. Accesibilidad Apple HIG (`accessibilityLabel`, objetivos `>= 44x44 pt`, Dynamic Type) y flujos E2E **Maestro** (`maestro test .maestro/`).

## 4. Reglas del escáner que esta skill evita
| Regla | Riesgo | Qué hacer |
|---|---|---|
| `MOBILE-INSECURE-TOKEN-STORAGE` | Tokens/PII guardados en `UserDefaults.standard` o `@AppStorage` | Persistir en iOS Keychain con protección por dispositivo desbloqueado |
| `MOBILE-PUBLIC-ENV-SECRET` | Secretos empaquetados en el binario `.ipa` o configuración cliente | Consumir secretos exclusivamente mediante backend/BFF |
| `MOBILE-CLEARTEXT-TRAFFIC` | `NSAllowsArbitraryLoads = true` en `Info.plist` | Exigir HTTPS/TLS y mantener ATS habilitado |
| `MOBILE-ANDROID-BACKUP-ENABLED` | Exposición de datos locales en manifiestos multiplataforma | Configurar almacenamiento seguro en ambos targets (Keychain / `allowBackup="false"`) |
| `MOBILE-ANDROID-DEBUGGABLE` | Bandera de depuración activa en targets multiplataforma | Mantener perfiles release endurecidos |
| `MOBILE-TLS-CERT-BYPASS` | `DisabledTrustEvaluator` o `allowsInvalidSSLCertificates = true` | Conservar evaluación estricta de `SecTrust` / certificados válidos |
| `MOBILE-WEBVIEW-JS-INJECTION` | `allowUniversalAccessFromFileURLs` o autenticación OIDC en `WKWebView` | Usar `ASWebAuthenticationSession` y restringir `WKWebView` |
