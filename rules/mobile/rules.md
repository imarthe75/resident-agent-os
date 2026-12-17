# Mobile Development Standard (Android & iOS)

Estándares obligatorios de seguridad (**OWASP MASVS v2.1**), UX/accesibilidad (**WCAG 2.2 + Material 3 + Apple HIG**), pruebas y liberación para aplicaciones móviles corporativas (**React Native + Expo**, **Capacitor/Ionic** o nativo/Flutter).

## 1. Seguridad Móvil (OWASP MASVS v2.1)

1. **Almacenamiento seguro (`MASVS-STORAGE`, `MOBILE-INSECURE-TOKEN-STORAGE`):**
   - Guarda tokens de sesión (`access_token`, `refresh_token`), llaves y PII únicamente en almacenamiento cifrado por hardware: **Android Keystore / iOS Keychain** (`expo-secure-store` con `WHEN_UNLOCKED_THIS_DEVICE_ONLY`).
   - Queda prohibido guardar credenciales o JWT en `AsyncStorage`, `SharedPreferences`, `UserDefaults` o SQLite plano.
   - Configura `android:allowBackup="false"` (`MOBILE-ANDROID-BACKUP-ENABLED`) y protege pantallas con datos sensibles (`FLAG_SECURE` / ocultamiento en multitarea).
2. **Secretos y código cliente (`MASVS-CODE`, `MOBILE-PUBLIC-ENV-SECRET`):**
   - Todo valor bajo `EXPO_PUBLIC_*` (o en `.apk`/`.ipa` compilado) puede extraerse mediante ingeniería inversa: **nunca** incluyas llaves privadas de API, `client_secret`, contraseñas ni tokens de IA/LLM en el bundle móvil.
   - Las integraciones con proveedores LLM u otros servicios con secreto deben pasar por un backend/BFF autorizado (`skills/seguridad-apps-ia`).
3. **Transporte seguro (`MASVS-NETWORK`, `MOBILE-CLEARTEXT-TRAFFIC`):**
   - HTTPS (`TLS 1.2+` / `1.3`) obligatorio en QA y producción: no habilites `android:usesCleartextTraffic="true"` ni `NSAllowsArbitraryLoads` en `Info.plist` fuera de perfiles de depuración local.
   - Toda petición HTTP debe definir `timeout` explícito (`AbortController`) y manejar pérdida de red sin congelar la interfaz.
4. **Autenticación y enlaces profundos (`MASVS-AUTH`):**
   - Usa **OIDC Authorization Code + PKCE** mediante el navegador seguro del sistema (`expo-auth-session` / Chrome Custom Tabs / `ASWebAuthenticationSession`), nunca un `WebView` embebido para ingresar credenciales.
   - Valida esquemas de `redirect_uri` y protege *App Links / Universal Links* antes de despachar navegación.
5. **Permisos mínimos (`MASVS-PLATFORM`):**
   - Solicita exclusivamente los permisos indispensables en tiempo de ejecución (p. ej. `CAMERA` con `NSCameraUsageDescription` claro), degradando limpiamente a captura manual si el usuario rechaza el permiso.

## 2. Accesibilidad, UX y Resiliencia

- **Objetivos táctiles y legibilidad:** controles interactivos de al menos `48x48 dp` (Android) / `44x44 pt` (iOS), contraste ≥ 4.5:1, `accessibilityLabel` y `accessibilityRole` en controles accionables, respeto de áreas seguras (`SafeAreaView`) y teclado (`KeyboardAvoidingView`).
- **Prevención de doble envío y errores visibles:** deshabilita botones mutantes mientras `busy/loading` esté activo y muestra mensajes de error comprensibles (nunca swallows silenciosos).
- **Ciclo de vida:** pausa cámara y limpia temporizadores en desmontaje o transición a segundo plano.

## 3. Pirámide de Pruebas y Gobierno de Liberación

- **Local (`$0`):** verificación estática de tipos (`tsc --noEmit`), pruebas unitarias/de contrato HTTP (`vitest run` contra servidor local real de pruebas), diagnóstico (`npx expo-doctor`), y flujos E2E por USB en Android físico con **Maestro** (`maestro test .maestro/`).
- **Versionado dual y firma:** incrementa `android.versionCode` e `ios.buildNumber` en cada entrega; nunca subas `.jks`, `.keystore`, `.p12` ni `.mobileprovision` al repositorio (resguárdalos en Vault con respaldo).
- **Cumplimiento de tiendas y confidencialidad:** documenta privacidad (*Data Safety* / `PrivacyInfo.xcprivacy`) alineada a LFPDPPP; no subas código propietario confidencial de clientes a servicios de compilación en nube externos si el acuerdo de confidencialidad lo restringe.
