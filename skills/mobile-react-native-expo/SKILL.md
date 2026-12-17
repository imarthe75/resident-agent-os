---
name: mobile-react-native-expo
description: "Guía estándar para diseñar, implementar, probar y asegurar apps móviles Android e iOS con React Native y Expo (OWASP MASVS v2.1, almacenamiento seguro Keystore/Keychain, OIDC PKCE, accesibilidad WCAG 2.2, Maestro E2E y compilación sin Mac). Úsala al crear o revisar pantallas, servicios, configuración o builds móviles."
---

# Skill: Desarrollo Móvil Multiplataforma (React Native + Expo)

Estándar operativo para aplicaciones Android e iOS bajo la metodología del equipo, cumpliendo `rules/mobile/rules.md` y **OWASP MASVS v2.1**.

## 1. Arquitectura y Contratos
- Usa **TypeScript estricto** (`strict: true`, sin `any`), separando tipos DTO en `src/types/`, clientes HTTP con `AbortController` en `src/services/` y pantallas en `app/` (Expo Router).
- Valida entradas antes de invocar la API (formatos `qv_...`, fechas `dd/MM/yyyy`, correos) y propaga errores explícitos sin bloques `catch` vacíos.
- En botones de acción (escaneo, reserva, cancelación, login), bloquea doble pulsación con estado `loading`/`disabled` y confirma acciones destructivas con `<Modal>` explícito (sin diálogos del navegador).

## 2. Desarrollo Android físico e iOS sin Mac (\$0)
- **Android físico por USB:** activa Depuración USB, conecta el equipo y redirige puertos hacia backends locales (`adb reverse tcp:8080 tcp:8080`, `adb reverse tcp:8090 tcp:8090`). Prueba con **Expo Go** o genera `.apk` directo (`preview` en `eas.json` o `npx expo run:android`).
- **iPhone sin equipo Mac:** valida en vivo mediante **Expo Go** sobre iOS o compila `.ipa` en runners macOS autorizados (nunca subas código propietario de clientes a nubes externas si existe restricción contractual).

## 3. Pruebas mínimas obligatorias
1. Tipado estricto: `npm run typecheck` (`tsc --noEmit`).
2. Contratos REST y validadores: `npm test` (`vitest run` contra servidor HTTP real en `127.0.0.1`).
3. E2E en dispositivo Android físico / emulador: flujos YAML en `.maestro/` (`maestro test .maestro/`).

## 4. Reglas del escáner que esta skill evita
| Regla | Riesgo | Qué hacer |
|---|---|---|
| `MOBILE-INSECURE-TOKEN-STORAGE` | Tokens/PII en `AsyncStorage` o `SharedPreferences` | Usar siempre `expo-secure-store` (Keystore / Keychain) |
| `MOBILE-PUBLIC-ENV-SECRET` | Secretos empaquetados en `EXPO_PUBLIC_*` expuestos en el `.apk`/`.ipa` | Mover secretos y llaves de API/LLM al backend |
| `MOBILE-CLEARTEXT-TRAFFIC` | `usesCleartextTraffic="true"` o `NSAllowsArbitraryLoads` en release | Exigir HTTPS/TLS en `AndroidManifest.xml` e `Info.plist` |
| `MOBILE-ANDROID-BACKUP-ENABLED` | Respaldo automático habilitado exponiendo datos locales | Establecer `android:allowBackup="false"` en producción |
| `MOBILE-ANDROID-DEBUGGABLE` | `android:debuggable="true"` en el manifiesto principal | Mantener `android:debuggable="false"` u omitirlo |
| `MOBILE-TLS-CERT-BYPASS` | Deshabilitación de verificación TLS en capas nativas/WebView | Conservar validación de certificados TLS estándar |
| `MOBILE-WEBVIEW-JS-INJECTION` | WebView con acceso universal `file://` o usado para login OIDC | Usar `expo-auth-session` (navegador del sistema) y bloquear `file://` |
