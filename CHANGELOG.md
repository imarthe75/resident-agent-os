# Historial de versiones

Bitácora de cambios por versión (el README describe el estado vigente).

## 1.0.38 (2026-12-16)
- **Confiabilidad DBRE / SRE (PostgreSQL, migraciones Zero-Downtime, DR y SLO):**
  - `rules/postgres/rules.md` (§8): reglas de migraciones sin caída (`CREATE INDEX CONCURRENTLY`, `SET lock_timeout`, `ADD CONSTRAINT ... NOT VALID`, índices en FK, patrón *expand-contract*) y guardarraíles operativos (`statement_timeout`, XID wraparound, PITR/DR).
  - `skills/postgres-dbre-operations/SKILL.md` + `references/runbook-incidente-pg.md`: guía operativa Senior DBRE y runbook de triage/recuperación PostgreSQL, indexada en `skills/README.md`.
  - Plantillas: `templates/dr/dr-policy.json`, `templates/incident/blameless-rca.md` y `templates/observability/prometheus-slo-alerts.yml`.
  - `verifiers/checks.py` + `scripts/micro_audit.py`: nuevos verificadores `sql_zero_downtime` y `dr_readiness` (más validación de bloque `slo` opcional en `observability_production`), registrados en `REGISTRY`, `VERIFIER_META` y `evaluate_methodology_standards`.
  - `tests/test_dbre_and_dr.py`: cobertura unitaria completa de `sql_zero_downtime`, `dr_readiness` y bloque `slo`.

## 1.0.37 (2026-12-16)
- **Soporte móvil multi-stack completo (Dart/Flutter, Kotlin/Jetpack Compose, Swift/SwiftUI, Capacitor y .NET MAUI):**
  - `rules/dart/rules.md`, `rules/kotlin/rules.md`, `rules/swift/rules.md` y ampliación de `rules/mobile/rules.md`.
  - Skills nuevas `skills/mobile-flutter-dart/SKILL.md`, `skills/mobile-android-kotlin/SKILL.md`, `skills/mobile-ios-swift/SKILL.md` e indexación en `skills/README.md`, más ampliación de `skills/mobile-react-native-expo/SKILL.md`.
  - `verifiers/checks.py` + `scripts/micro_audit.py`: ampliación de `mobile_security` para detectar proyectos Gradle/Xcode/SwiftPM/Podfile/.NET MAUI y las 7 reglas OWASP MASVS (`MOBILE-INSECURE-TOKEN-STORAGE`, `MOBILE-PUBLIC-ENV-SECRET`, `MOBILE-CLEARTEXT-TRAFFIC`, `MOBILE-ANDROID-BACKUP-ENABLED`, `MOBILE-ANDROID-DEBUGGABLE`, `MOBILE-TLS-CERT-BYPASS`, `MOBILE-WEBVIEW-JS-INJECTION`).
  - `tests/test_mobile_security.py`: casos positivos y negativos para Flutter/Dart, Android Kotlin/Gradle, iOS Swift y .NET MAUI.

## 1.0.36 (2026-12-16)
- **Estándar de desarrollo móvil multiplataforma (Android / iOS, OWASP MASVS v2.1):**
  - `rules/mobile/rules.md`: reglas de almacenamiento seguro (Keystore/Keychain vs `AsyncStorage`/`SharedPreferences`), secretos en `EXPO_PUBLIC_*`, transporte HTTPS, OIDC PKCE sin WebView, accesibilidad WCAG 2.2 / HIG / Material 3 y pirámide de pruebas (Vitest + Maestro E2E).
  - `skills/mobile-react-native-expo/SKILL.md`: skill operativa para apps React Native + Expo (Android físico con `adb reverse` e iOS sin equipo Mac), indexada en `skills/README.md`.
  - `verifiers/checks.py` + `scripts/micro_audit.py`: nuevo verificador `mobile_security` registrado en `REGISTRY`, `VERIFIER_META` y control `MOBILE_SECURITY`.
  - `tests/test_mobile_security.py`: pruebas unitarias del verificador `mobile_security`.

## 1.0.35 (2026-12-10)
- **`ai_app_safety`: llaves de LLM leídas desde variables públicas del frontend.**
  - En un bundle del navegador, toda variable pública (`VITE_*`, `NEXT_PUBLIC_*`, `REACT_APP_*`, `NG_APP_*`) viaja al cliente. Leer una
    que nombra a un proveedor de LLM expone la llave igual que escribirla literal.
  - Antes no se detectaba:
    - `\bOPENAI_API_KEY\b` no coincide dentro de `VITE_OPENAI_API_KEY`;
    - la segunda alternativa exigía un valor literal;
    - cualquier línea con `process.env` quedaba exenta.
  - Ahora se marca cualquier referencia en el frontend, y también las llaves literales con forma conocida (`sk-`, `gsk_`, `AIza`).
  - Dos pruebas nuevas: un caso de frontend y un control de backend, donde leer la variable de entorno es lo correcto.

## 1.0.34 (2026-12-10)
- **Endurecimiento YAML estricto del frontmatter en todas las skills:**
  - `skills/*/SKILL.md`: normalización de `description:` con comillas dobles YAML seguras para parsers estrictos (Go `yaml.v3` / IDEs) ante caracteres especiales (`:`, `` ` ``, `*`, `@`, comillas simples).
  - `docs/skills/*/SKILL.md`: corrección del frontmatter en 7 guías heredadas (`skill:` → `name:` en 6 guías y encabezado YAML completo en `docs/skills/primeng21-expert/SKILL.md`).
  - `tests/test_skill_descriptions.py`: validación automática de frontmatter YAML estricto y ausencia de escalares sin comillas riesgosos en `skills/` y `docs/skills/`.

## 1.0.33 (2026-12-10)
- **Nuevos controles ejecutables, guía de mejoras para starters y seguridad en apps con IA:**
  - `verifiers/checks.py` + `scripts/micro_audit.py`: añadidos `on_conflict_unique` (valida `INSERT ... ON CONFLICT (...)` contra índices `UNIQUE`/`PK` reales y claves de partición) y `ai_app_safety` (detecta API keys de LLM en frontend, salidas pasadas a `eval`/`exec`/HTML y llamadas sin `timeout`/`max_tokens`).
  - `scripts/smoke_write_sweep.py`: barrido genérico fail-closed sobre endpoints mutantes OpenAPI con `{}` y UUIDs inexistentes (detecta `500` y falsos `200`/`204`).
  - `skills/seguridad-apps-ia/SKILL.md`: nueva skill obligatoria para aplicaciones con modelos de lenguaje / chatbots / RAG (indexada en `skills/README.md`).
  - `agent/decisions.py`: añadido `max_tokens` explícito por omisión en `ChatJsonBackend`.
  - Refuerzos en `backend-pruebas-unitarias`, `backend-seguridad`, `database-liquibase-postgresql`, `backend-fastapi`, `rules/common/security.md` y `templates/quality-gate/github-actions.yml` (`sync_agent_dirs.py --check`, control positivo `2xx`, inmutabilidad de changesets Liquibase, cabeceras nginx/`TrustedHost` y prefijo único por backend).
  - `docs/GUIA_MEJORAS_STARTERS.md`: guía propositiva genérica para mantenedores de starters corporativos; distribuida junto a `smoke_write_sweep.py` en `scripts/distribute_framework.py`.
  - `tests/test_on_conflict_and_ai_safety.py` y `tests/test_smoke_write_sweep.py`: pruebas unitarias y de integración local.

## 1.0.32 (2026-12-09)
- Catálogo de `prevencion-hallazgos-seguridad-calidad`: `RUNTIME-SESSION-IDLE-NOT-ENFORCED` (la sesión sigue viva tras el límite de
  inactividad) y las reglas `IDP-*` de la configuración del proveedor de identidad (contraseñas, bloqueo por intentos, MFA, duración de
  sesión y de tokens), con el marcador `IDP-CONFIG-AUDIT`.

## 1.0.31 (2026-12-09)
- Catálogo de `prevencion-hallazgos-seguridad-calidad`: reglas de sesión que un escáner dinámico puede reportar (`RUNTIME-SESSION-FIXATION`,
  `RUNTIME-LOGOUT-NOT-INVALIDATING`, `RUNTIME-COOKIE-FLAGS`, `RUNTIME-JWT-UNSIGNED`, `RUNTIME-TOKEN-LONG-LIVED`) con cómo evitarlas, y el
  marcador `RUNTIME-LOGOUT-NOT-EXERCISED`.

## 1.0.30 (2026-12-09)
- La remediación de `session_policy` en la micro-auditoría y la plantilla `templates/session-policy/` remitían a la «sección 1» de
  `rules/common/security.md`; una capa de organización puede numerar distinto. Ahora nombran la sección por su título («Autenticación y sesión»).

## 1.0.29 (2026-12-09)
- **Autenticación y sesión para sistemas expuestos a Internet** (OWASP ASVS 5.0, NIST SP 800-63B-4, WCAG 2.2):
  - `rules/common/security.md`, sección 1, reescrita en 18 reglas: inicio de sesión, contraseñas (longitud sin composición ni caducidad,
    lista de filtradas, pegar permitido), límite de intentos, respuestas que no revelan cuentas, recuperación, MFA (obligatorio para
    personal y privilegios, según riesgo para usuarios externos, SMS solo de respaldo), reautenticación, tiempos por nivel AAL, aviso
    accesible antes del cierre, fijación de sesión, cierre que invalida en el servidor y el IdP, cookies, tokens (BFF, rotación del
    refresh token), validación del JWT y bitácora. Referencias de la sección: ASVS 5.0 (antes 4.0).
  - Política por proyecto `.agent/session-policy.json` (plantilla en `templates/session-policy/`): nivel AAL, tiempos, almacenamiento de
    tokens, MFA, reautenticación, contraseñas e intentos. Puede ser más estricta que su nivel, nunca más laxa.
  - Verificador nuevo `session_policy` (17 en total): duración e inactividad de la sesión (Spring Boot, Django, Starlette/FastAPI,
    Express), atributos de cookie y tokens en `localStorage`/`sessionStorage`/`OAuthStorage`. Sin política usa los máximos de AAL2;
    sin nada que revisar, NO_EVALUADO. 18 pruebas.
  - Micro-auditoría: control `SESSION` a partir del verificador.
  - Escenarios de QA de sesión (clave `SES`) en el catálogo de `bdd-spec-driven-development`; `frontend-auth-oidc` (aviso de inactividad
    accesible, BFF, reautenticación con `prompt=login`/`max_age`) y `backend-seguridad` (`auth_time`, RFC 9470, sesión de servidor y
    bitácora de seguridad).

## 1.0.28 (2026-12-09)
- `README.md`, «Gobernanza de base de datos»: describía y enlazaba el script retirado `sql/auditoria.sql` con nombres de trigger que ya no
  existen. Ahora describe el instalador vigente (`sql/auditoria_estandar_completo.sql`) y remite a `sql/AUDITORIA_LEEME.md`. Ningún enlace
  relativo de los `.md` del repositorio queda roto.

## 1.0.27 (2026-12-09)
- **Documentación al día con el estado vigente:**
  - `README.md`: el título era el nombre original del proyecto; el árbol del repositorio era el de la primera versión (no tenía `agent/`,
    `verifiers/`, `resident-ui/` ni `templates/`). Ahora describe el repositorio actual. La instalación rápida apuntaba a
    `sql/auditoria.sql`, que ya no existe: ahora usa `sql/auditoria_estandar_completo.sql` con diagnóstico previo. La tabla de componentes
    lista los 14 subcomandos de `ros` y las 11 herramientas del servidor MCP.
  - Se retiraron `FINAL_SUMMARY.md`, `INDEX.md` y `README_GITHUB.md`: eran fotos de la 1.0.0 (PostgreSQL 18, Valkey 8, 12 verificadores,
    7 herramientas MCP) que repetían el README con datos viejos.
  - `GITHUB_SETUP.md` pasa a `docs/PUBLICAR_VERSION.md`: lista de comprobación vigente, búsqueda de nombres prohibidos y qué hacer si un
    nombre llega al historial publicado (reescritura y, en GitHub, recrear el repositorio).
  - `ARCHITECTURE.md` usaba servicios de Docker que no existen (`postgres`, `valkey`): ahora `agent-db` y `agent-cache`. El manual y
    `ARCHITECTURE.md` dicen PostgreSQL 19 y Valkey 9, como `docker-compose.yml`.
  - Documentos y comentarios sin nombres de organizaciones ni de productos: el estándar CMMI y el ADR-0003 hablan de «la organización»; la
    vista `/audit` es «Auditoría Local» (`ros audit`) y el escáner de preflight se nombra por `PREFLIGHT_URL`.
- **Historial de git reescrito** (desde la 1.0.26): ningún commit ni etiqueta lleva nombres de organizaciones o clientes, dominios, IP
  internas ni correos. Las etiquetas publicadas antes de esa fecha cambiaron de commit.

## 1.0.26 (2026-12-09)
- **Micro-auditoría completa con solo ROS, sin nombres de ninguna organización:**
  - `scripts/micro_audit.py`: `evaluate_methodology_standards` sustituye al evaluador que solo corría con un kit concreto instalado. Las mismas comprobaciones corren siempre con textos genéricos (metodología de `skills/metodologia-entrega`, prefijo `ROS-`, pilar `metodologia`): requerimientos de 6 campos y criterios subjetivos, QA, WCAG, auditoría SQL, autorización, reglas instaladas y cierre de etapa.
  - Perfil opcional `.agent/micro-audit-profile.json` (ejemplo en `templates/micro-audit/`): la organización pone sus nombres (marco, normas, prefijo, patrón de entregables, textos por control) y endurece políticas (`autorizacion_por_metodo_spring`, `accesibilidad_obligatoria`). Un perfil mal formado detiene la auditoría con código 2.
  - Correcciones de honestidad: WCAG ya no da CUMPLE sin plantillas de interfaz (NO_EVALUADO) y respeta `has_ui` de `.agent/PROFILE.json`; el control de autorización usa los verificadores `endpoints_auth` y `endpoints_function_authz`.
  - Salida: `organization_profile` sustituye a la clave anterior del perfil; `resident-ui` (`/audit`) muestra el nombre del marco de la organización cuando hay perfil.
  - Las pruebas que prohíben nombres de organización toman la lista de `ROS_FORBIDDEN_NAMES`: el framework no guarda la lista de nadie.

## 1.0.25 (2026-12-09)
- **Ideas de `referencia/` del aporte 1.0.23 convertidas en herramientas genéricas** (código nuevo a partir de las ideas, no copiado):
  - Verificador `endpoints_function_authz` (BFLA, OWASP API5:2023): ruta mutante que comprueba el objeto pero no la función (`OBJETO_SIN_FUNCION`) o ninguno (`SIN_CONTROL`), en FastAPI, Spring, NestJS y Express. Los nombres de control los declara el proyecto en `.agent/authz.json`; sin él, NO_EVALUADO. Excepciones con motivo en `.agent/authz-exceptions.txt`. `Route.annotations` lleva las anotaciones del método y de la clase (`@PreAuthorize("hasRole…")` cuenta como control de función).
  - `scripts/validate_sql_schema.py`: SQL nativo literal (Java/Kotlin `@Query(nativeQuery = true)`, JdbcTemplate, `createNativeQuery`; Python `text()`, `execute()`) validado con `EXPLAIN` en una transacción de solo lectura; una cadena con varias sentencias no se envía nunca (EXPLAIN cubriría solo la primera y el servidor ejecutaría las demás); reporta solo 42703 y 42P01; `--excluir` para código de otra base; sin base o sin sentencias sale con 2 (NO EVALUADO). Probado sobre un proyecto consumidor real contra su base de pruebas: 423 sentencias, 405 válidas, 0 errores de esquema.
  - `scripts/image_snapshot.sh guardar|restaurar|listar`: `docker save` con SHA-256 e ID de imagen; restaurar comprueba ambos antes de dar por buena la imagen.
  - Las lecciones 12 y 15, `rules/common/security.md`, `changes/TEMPLATE-spec.md` y `commands/opsx-verify.md` apuntan a las herramientas; `distribute_framework.py` las distribuye. No se adoptó `check-api-contracts.js` (convención de un stack concreto: la vía general es generar los tipos desde OpenAPI).
  - Pruebas: `test_endpoints_function_authz.py` (5), `test_validate_sql_schema.py` (4 sin base + 2 contra PostgreSQL con `SQL_SCHEMA_TEST_DSN`), `test_image_snapshot.py` (2).
- **`scripts/quality_gate.py` ya no deja pasar líneas nuevas por cómo git escribe el diff** (revisión de la 1.0.24):
  - Rutas que git cita o marca: con acentos (`core.quotepath`), con espacios (git añade un tabulador tras la ruta) o con comillas/barras (escapes C). Antes esos archivos se saltaban sin aviso.
  - Las líneas se cuentan por la cabecera `@@` de cada hunk: una línea agregada que empieza con `++ `, `+++ ` o `@@` es contenido y ya no hace que se ignore el resto del archivo.
  - `--base <ref>` mide la rama desde su base de fusión (`<ref>...HEAD`); lo que avanzó la rama destino ya no se le cobra.
  - `--autoprueba` rechaza una regla que no trae su ejemplo `debe_rechazar`; `ls-files -z` para archivos sin seguimiento.
  - `tests/test_quality_gate.py`: 8 pruebas en repositorios git desechables (3 fallaban con el código de la 1.0.24).
- `templates/quality-gate/github-actions.yml`: `actions/checkout` fijado por SHA a v7.0.1 (vigente; antes `@v4` por etiqueta).
- `resident-ui/src/lib/accessControl.ts`: `verifySignedValue` deja traza cuando una firma válida trae un contenido que no es JSON (el verificador `no_silent_except` de ROS sobre sí mismo queda en CUMPLE).

## 1.0.24 (2026-12-09)
- **Aporte de proyecto consumidor integrado (verificadores, estándares, skill y compuerta ejecutable):**
  - `verifiers/checks.py`, `verifiers/stacks.py`, `verifiers/personal_data.py` y `scripts/micro_audit.py`: corrección de falsos positivos y omisiones detectadas en proyectos Spring/FastAPI/Angular/PostgreSQL (tablas particionadas, tablas eliminadas, anotaciones Java con llaves, detección correcta de Angular frente a Express, volúmenes en servicios sin estado y errores explícitos ante configuración inválida de datos personales).
  - `rules/common/lessons.md` y `skills/auditoria-codigo/references/estandar-maestro.md`: incorporadas las lecciones 11–19 y la escala de severidad y SLA de remediación (§11).
  - `skills/receta-de-proyecto/SKILL.md`: nueva skill para definir una receta única por proyecto entre múltiples agentes (indexada en `skills/README.md`).
  - `scripts/quality_gate.py` y `templates/quality-gate/`: compuerta de calidad configurable para pre-commit (`lefthook.yml`) y CI (`github-actions.yml`), incluida en `ITEMS` de `scripts/distribute_framework.py` para distribuirla a repositorios destino.
  - `tests/test_verificadores_proyecto_consumidor.py`: 19 pruebas de regresión sobre las correcciones en verificadores y auditoría local.

## 1.0.23 (2026-12-07)
- **Reorganización del menú de `resident-ui` orientada a valor directo del proyecto:**
  - La ruta raíz `/` ahora entra en `/roles` (evidencia accionable por rol) en lugar de `/dashboard`.
  - El menú lateral se simplifica a **6 vistas principales** (`/roles`, `/audit`, `/studio`, `/approvals`, `/specs`, `/memory`) + un bloque colapsable **«Herramientas avanzadas»** (`/gates`, `/capabilities`, `/editor`, `/dashboard`, `/fleet`) que se expande automáticamente al visitar cualquiera de esas rutas, y **⚙️ Configuración y Diagnóstico** al pie.
  - `/settings` integra **«Diagnóstico y Salud del Entorno»** (`DebugPanel`) como segunda pestaña; `/studio` integra **«Catálogo de Capacidades»** (`CapabilitiesPanel`) como segunda pestaña. Todas las rutas anteriores siguen operativas sin romper enlaces ni pruebas.
- **Aislamiento completo del Hub en proyectos satélite (`ROS_POSTGRES_*`, `ROS_VALKEY_*`, `AGENT_PG_PASSWORD`):**
  - `agent/env.py`, `scripts/hooks/session-end.js`, `resident-ui/src/lib/agentData.ts`, `docker-compose.yml` y `.env.example` priorizan `ROS_POSTGRES_*` / `AGENT_PG_PASSWORD` y `ROS_VALKEY_*` (manteniendo compatibilidad con `AGENT_POSTGRES_*` y `POSTGRES_*`/`VALKEY_*`).
  - `agent/cli.py` (`_mcp_server_config`) genera `.mcp.json` con variables aisladas `ROS_POSTGRES_*` y `ROS_VALKEY_*` sin escribir contraseñas.
  - `scripts/hooks/session-end.js` carga `.env` desde el inicio de `main()` para resolver también `ROS_PROJECT_ID`.

## 1.0.22 (2026-12-07)
- **Memoria persistente siempre activa sin LLM/Ollama (PostgreSQL Full-Text Search en español):**
  - `sql/agent_memory.sql`: columna generada `content_tsv tsvector` (`to_tsvector('spanish', coalesce(content, ''))`) e índice `GIN` (`ix_agent_memory__content_tsv_gin`), idempotente para bases nuevas y existentes.
  - `memory/long_term_memory.py`: nuevos métodos `store_text_memory(...)` (guarda `embedding = NULL`, cero vectores sintéticos), `search_memories_text(...)` (`websearch_to_tsquery('spanish', ...)` + `ts_rank` + fallback `ILIKE`) y `store_session_summary(...)`.
  - `agent/env.py`, `resident-ui/src/lib/agentData.ts`, `docker-compose.yml` y `.env.example`: prioridad de variables dedicadas `AGENT_POSTGRES_*` sobre `POSTGRES_*` para evitar colisiones en proyectos consumidores con su propia BD PostgreSQL.
  - `scripts/hooks/session-end.js`: autocarga `.env` local, respeta `AGENT_POSTGRES_*`/`POSTGRES_HOST_PORT` y usa fallback automático vía `docker compose exec -T agent-db psql` si `psql` no está instalado en el host.
  - `agent/mcp_server.py`: nuevas herramientas MCP `ros_remember` y `ros_recall` listas para cualquier IDE sin proveedor de embeddings.
  - `resident-ui` (`/memory` y `/api/memory`): soporte de búsqueda FTS (`GET /api/memory?q=...`), escritura autenticada (`POST /api/memory`) y formulario «➕ Guardar recuerdo (sin LLM)» en `MemoryPanel.tsx`.

## 1.0.21 (2026-12-04)
- **Pantalla de Decisiones, Excepciones y Aprobaciones Humanas (`/approvals`, `/api/approvals`):**
  - Bitácora *append-only* encadenada con **SHA-256** en `.agent/approvals.jsonl` (versionable en Git), con verificación de integridad en vivo y bloqueo de escritura si la cadena fue alterada.
  - Soporta 3 tipos de registro (`decision`, `exception` con fecha de vencimiento obligatoria y alerta automática de caducidad, y `approval`) y transiciones inmutables (`PENDIENTE` → `APROBADA` / `RECHAZADA` / `REVOCADA`).
  - Rechaza identidades de agente/IA/bot (`isHumanActor`), exige justificación humana, registra telemetría encadenada, exporta tabla Markdown (`GET /api/approvals?format=md`) y alimenta automáticamente las vistas de Gestión, Seguridad y Arquitectura en `/roles`.

## 1.0.20 (2026-12-04)
- **Vistas por rol (Fases 1–3 cerradas para uso local por proyecto · `docs/PLAN_VISTAS_POR_ROL.md`):**
  - Modo operativo local por omisión (`ROS_AUTH_MODE=local`, solo loopback); flujo OIDC Authorization Code + PKCE y permisos `viewer`/`editor`/`admin` implementados y probados en aislamiento, pero pospuestos/deshabilitados por defecto hasta un futuro despliegue compartido.
  - Ingesta autenticada de JUnit (`POST /api/ci/junit`) con retención de 90 días, deduplicación por pipeline y auditoría *fail-closed*, más el emisor `scripts/send_ci_junit.py`.
  - **Soporte HTTP opt-in para red interna:** `ROS_GITLAB_ALLOW_HTTP=1` en `gitlabPipeline.ts` y `--allow-internal-http` / `ROS_CI_ALLOW_INTERNAL_HTTP=1` en `scripts/send_ci_junit.py` permiten operar contra instancias GitLab/CI internas por HTTP (restringido estrictamente a loopback, RFC 1918 y hostnames internos `.internal`/`.local`; sigue rechazando HTTP a dominios públicos).
  - Alcance cerrado en una instalación por proyecto; multi-tenant, validación OIDC en vivo y pantalla propia de aprobaciones quedan explícitamente registrados como fase futura.

## 1.0.19 (2026-12-03)
- El arranque local documentado limita Resident UI a loopback.

## 1.0.18 (2026-12-03)
- Las pruebas de interfaz distinguen la skill genérica de metodología de las distribuciones que la sustituyen.

## 1.0.17 (2026-12-03)
- Incluye la plantilla de entorno documentada para ejecutar los servicios locales.

## 1.0.16 (2026-12-03)
- Vistas de trabajo libremente seleccionables para uso individual, con ayuda contextual ampliada.
- QA lee JUnit local; Operaciones puede consultar un pipeline GitLab configurado por HTTPS.

## 1.0.15 (2026-12-01)
- Vistas de evidencia local para gestión, análisis, QA, DBA, seguridad, operaciones y arquitectura. La selección de vista no concede permisos; las integraciones y la autorización por rol quedan pendientes.
- Editor de ruteo de modelos, ayudas contextuales y estados explícitos cuando faltan eventos, reportes o conexiones. Las descripciones heurísticas integradas se muestran en español sin alterar reglas personalizadas.
- El panel obtiene la versión del framework de `agent/version.py`, independientemente del archivo `VERSION` del proyecto.
- Comparador de skills de solo lectura: contrasta archivos y renombres declarados; la revisión semántica y de estándares corresponde a una persona.
- Validación de cabeceras de prompts sin éxito ficticio cuando no hay prompts; comentarios de columnas en memoria y particiones de auditoría.

## 1.0.14 (2026-11-30)
- **Panel:** las fechas de telemetría se muestran en la zona horaria local del navegador; la barra lateral identifica el framework como Resident Agent OS y obtiene la versión desde `VERSION`.
- Pruebas de regresión para conversión de hora local y lectura de la versión canónica.

## 1.0.13 (2026-11-30)
- **Exclusión del kit de agente en auditorías de proyectos consumidores (`verifiers/checks.py`, `scripts/micro_audit.py`):**
  - Se excluyen `.agents/`, `.claude/`, `.agent/`, `.cursor/`, `.opencode/`, `.gemini/`, `.codex/` y, en proyectos consumidores (no el propio `resident-agent-os`), las carpetas/archivos instalados del kit (`skills/`, `verifiers/`, `agent/`, `memory/`, `resident-ui/`, `agents/`, `commands/`, `hooks/`, `rules/`, `sql/agent_memory.sql`) para evitar falsos positivos y módulos fantasma (`agents`, `claude`, `agent`) en `/audit`.
  - Se corrige el bug de `.lstrip("./")` en `infer_module()`/`_make_finding()` usando `_strip_dot_slash()`, preservando directorios ocultos y agrupando archivos de `.agent/` y `AGENTS.md` bajo `Repositorio / Gobierno`.
  - Nueva prueba de regresión `test_consumer_project_excludes_installed_agent_kit_modules` en `tests/test_micro_audit.py`.

## 1.0.12 (2026-11-30)
Ideas tomadas de NVIDIA auto-ontology (Apache-2.0): se leyó su diseño y se escribió código propio; no se copió nada.
- **Hook `loop-guard`** (`scripts/hooks/loop-guard.js`, registrado en `.claude/settings.json` y `hooks/hooks.json`): detiene el cuarto intento del mismo comando Bash que falló tres veces seguidas. Avisa una vez y deja pasar el siguiente intento idéntico (una guarda que no se puede pasar convierte una falsa alarma en un callejón sin salida); un éxito reinicia la cuenta. `ROS_LOOP_GUARD=0` la apaga, `ROS_LOOP_MAX_FAILS` fija el umbral.
- **Verificadores `data_dictionary` y `pii_classified`** y `scripts/data_dictionary.py`: todo `CREATE TABLE`/columna con `COMMENT ON`, y toda columna con dato personal (por NOMBRE, nunca por valor; es/en, ampliable con `.agent/personal-data.json`) declarada en su comentario. Un número de tarjeta en una columna de texto sin token/hash/cifrado se reporta. Regla nueva `rules/common/personal-data.md`.
- **`tests/test_skill_claims.py`**: las herramientas `ros_*`, las variables `ROS_*`, los scripts citados y los hooks registrados (proyecto y plugin) existen. Acotado a propósito: un chequeo ingenuo de «todo lo que parece una variable» marcó 67 de 76 citas por error.
- **`evals.json` por skill** (`evals/skills/README.md`, `tests/test_skill_evals.py`): descubribilidad (cuándo cargar la skill y cuándo no, con skill señuelo) y contenido, para `backend-seguridad`, `backend-modulo-crud` y `frontend-auth-oidc`.
- **Reglas:** `rules/common/skills-authoring.md` (una skill codifica flujo, orden y trampas, no duplica catálogos; una sola fuente por dato); `honesty.md` §10 (guardas: reportar solo lo demostrable, rechazar una vez y aceptar la repetición idéntica); `ai-features.md` «Agentes que consultan bases de datos» (solo lectura en el árbol sintáctico, funciones prohibidas, nombres contra el catálogo, límites, 0 filas verificado, procedencia); skill `verification-before-completion`: **lectura posterior** tras escribir y «ausencia de resultado no es resultado».

## 1.0.11 (2026-11-30)
- **Paquete completo de metodología en `/studio` (`POST /api/skills/package`, `src/lib/methodologyBatch.ts`):**
  - Botón «📦 Paquete completo del proyecto»: analiza el repositorio (stack, Dockerfile/compose/CI, frontend, `DECISIONS/`) y genera de una vez **todos los entregables que aplican** (borradores `.docx` + `INDICE_PAQUETE.md` + ZIP). Los que no aplican (p. ej. runbook sin Dockerfile) o son bajo demanda (cambio, soporte) se omiten con su motivo.
  - Honestidad: solo se rellena lo derivable (proyecto, fecha, evidencia del repositorio); firmas, decisiones y datos no derivables quedan como `«pendiente»`; los `.docx` salen marcados BORRADOR. Para el conjunto con contrato JSON (`generador-entregables-ca`, 51 códigos) se emiten esqueletos de payload con los campos faltantes (no se genera `.docx` sin datos reales).
- **Memoria Hub-and-Spoke tolerante a puertos ocupados y proyectos sin Git:** nuevo `agent/env.py` (carga `.env` sin pisar el shell; `POSTGRES_HOST_PORT`/`VALKEY_HOST_PORT`), `docker-compose.yml` con puertos configurables, `healthcheck` y `depends_on: service_healthy` (`docker compose up -d --wait`), `.env.example`, `ros memory --wait` y sugerencias accionables cuando PostgreSQL no responde o hay otro servidor en 5432. Se eliminan los `container_name` fijos para evitar colisiones entre proyectos.
- **`/settings` con ayuda contextual:** tooltip por variable, guías desplegables para Centinela (`PREFLIGHT_URL`/token/`ROS_PROJECT_ID`), LLM, Playwright y OTLP (ruta `/v1/logs`), y la prueba de Centinela ahora indica si el activo es reconocido (`known_asset`).

## 1.0.10 (2026-11-30)
- **Configuración segura del entorno en caliente (`/settings`, `/api/settings` · ADR-0008):**
  - Nueva vista **`⚙️ Configuración` (`/settings`)** para administrar variables de **Centinela/Preflight** (`PREFLIGHT_URL`, `PREFLIGHT_TOKEN`, `ROS_PROJECT_ID`), **proveedores LLM** (`ROS_LLM_*`, `OPENAI_API_KEY`, `OLLAMA_*`, `ANTHROPIC_*`, `GEMINI_*`), **sidecar Playwright** (`PLAYWRIGHT_WS_ENDPOINT`) y **telemetría OTLP** (`ROS_OTLP_ENDPOINT`).
  - Secretos cifrados en reposo con **AES-256-GCM** en `data/runtime-config.json` (`0600`, fuera de Git), API *write-only* que nunca devuelve valores sensibles al navegador, aplicación en caliente sin reiniciar contenedores en `/studio` y `/audit`, y botones de **«Probar conexión»** en vivo.
- **Edición segura y explícita de documentos de gobierno en `/editor` (`PUT`/`POST /api/files` · ADR-0008):**
  - Cada archivo muestra explícitamente si **`✎ PUEDE MODIFICARSE`** o es **`🔒 SOLO LECTURA`** (manteniendo `.agent/STATE.md`, `telemetry/` y `reviews/` protegidos por política, y detectando montajes `:ro` en disco).
  - Desbloqueo manual «Habilitar edición», validación sintáctica de `.json`, bloqueo de secretos en texto plano, escritura atómica con **respaldos automáticos** en `data/editor-backups/` (restaurables con 1 clic) y creación de nuevos ADRs/reglas/compuertas.
  - Protección *fail-closed* `checkWriteAuthorization`: permite `localhost`/`127.0.0.1` y exige `X-Resident-Admin-Token` (`ROS_UI_ADMIN_TOKEN`) desde hosts remotos.
  - `docker-compose.yml` monta `./rules`, `./changes` y `./DECISIONS` en lectura/escritura manteniendo el resto del workspace en `:ro`, y expone variables opcionales `PREFLIGHT_URL`, `PREFLIGHT_TOKEN`, `ROS_PROJECT_ID`, `ROS_OTLP_ENDPOINT`, `ROS_CONFIG_SECRET` y `ROS_UI_ADMIN_TOKEN`.
- **Telemetría y Micro-Auditoría *tamper-evident* con hash encadenado SHA-256 (ADR-0008):**
  - Encadenamiento criptográfico interoperable (`prev_hash` + `entry_hash = SHA-256(prev_hash + "\n" + canonical_json)`) unificado en Python (`agent/telemetry.py`), hooks Node (`scripts/hooks/telemetry-lib.js`) y `resident-ui` (`src/lib/telemetryChain.ts`).
  - Verificación en vivo vía `GET /api/telemetry/verify` y nueva tarjeta **«🔗 Integridad de Telemetría (Hash Encadenado SHA-256)»** con botón «Verificar cadena SHA-256» en `/debug` (reporta `INTEGRA`, `ALTERADA` con línea exacta, `LEGACY_SIN_CADENA` o `SIN_DATOS`).
  - `scripts/micro_audit.py` agrega bloque `integrity` (`SHA-256`, `prev_report_hash`, `report_hash`) encadenando cada reporte con la corrida previa.

## 1.0.9 (2026-11-30)
- **Estudio de Acciones y Generadores de Skills en `resident-ui` (Fases 1, 2 y 3 · ADR-0007):**
  - **Descubrimiento declarativo vía `ui-action.json`:** cada skill ejecutable declara sus acciones, dependencias y contratos (`skills/metodologia-entrega/ui-action.json`, `skills/manuales-usuario/ui-action.json`, `skills/theming-tokens/ui-action.json`, `skills/auditoria-codigo/ui-action.json`, `skills/consolidacion-auditorias-seguridad/ui-action.json`), funcionando igual en la base genérica y con capas organizacionales instaladas.
  - **Fase 1 (Generadores deterministas con 1 clic):** nueva vista **`/studio` («Acciones y Generadores»)** + APIs `/api/skills/actions`, `/api/skills/schema`, `/api/skills/run` y `/api/artifacts/[runId]/[...file]` para verificar/generar entregables de metodología (`.docx` + hoja PQA), extraer evidencia y generar manuales de usuario (`.docx`), y diseñar temas con tabla de contraste **WCAG AA** (`tema.css`, `tailwind-theme.css`, `<nombre>.preset.ts`). Todos los artefactos se guardan en `data/generated/` (nunca en `public/`).
  - **Fase 2 (Seguridad, Excel y Operación):** ejecución desde UI de `auditoria-codigo` (validar, resumen+CSV SLA, comparar), `consolidacion-auditorias-seguridad` (SARIF, Libro de Triage `.xlsx`, Matriz SLA `.xlsx`, comparar corridas) y 8 operaciones del framework (`codebase-map`, `ponytail_audit`, `review-prepare`, `review-session`, `sync_hosts`, `patch_validator`, `check_thresholds`, `check_prompts`), además de botones rápidos en `/debug`.
  - **Fase 3 (Borrador híbrido asistido por IA):** `/api/skills/ai-draft` (`aiDraftAssistant.ts`) con modo **encargo estructurado** siempre disponible (con esquema/plantilla, contexto real y detección de campos `humano`/`humano-declarado`) y modo **LLM directo** opcional para OpenAI-compatible, Ollama, Anthropic y Gemini (reportando honestamente `NO_CONFIGURADO` cuando no hay credenciales). Integrado también en `/capabilities` para hacer accionable cualquier skill del catálogo.
  - **Contenedor `resident-ui` listo de serie + sidecar opcional de capturas Playwright:** `Dockerfile` añade `py3-openpyxl` y `py3-xlsxwriter`, `package.json` añade `docx`, `ajv`, `js-yaml` y el cliente ligero `playwright-core` (sin binarios de navegador), y `scripts/esm-node-path.mjs` habilita resolución ESM desde `/workspace:ro`. Se agrega el servicio opcional `agent-browser` en `docker-compose.yml` bajo `profiles: ["screenshots"]` (`resident-ui/Dockerfile.browser`, usuario no-root `pwuser`) y soporte `PLAYWRIGHT_WS_ENDPOINT` (`--ws`, `--url`, `--out`, `--sin-sesion`) en `skills/manuales-usuario/scripts/capturar.js` para capturas reproducibles desde `/studio` manteniendo la imagen base ligera.

## 1.0.8 (2026-11-27)
- **Auditoría Local de Estándares — Micro-Centinela (`scripts/micro_audit.py`, `ros audit`, `/api/audit` y pestaña `/audit` en `resident-ui`):**
  - Motor determinista local que señala exactamente **qué módulo/parte del desarrollo, archivo y línea** incumple estándares de **Seguridad** (secretos redactados, inyección SQL/comandos, `eval`, XSS, TLS, CORS, Dockerfile/Compose), **Desarrollo/BD** (integrado con `verifiers/checks.py`), **Accesibilidad WCAG 2.1**, **Documentación y Manuales** (`README.md`, manuales de instalación/usuario, enlaces rotos, borradores `TBD`/`LOREM IPSUM`, `COMMENT ON` en SQL, OpenAPI en endpoints), **CMMI v3.0**, **ISO/IEC 27001:2022** y **metodología de entrega y estándares del proyecto** (6 campos de especificación, criterios subjetivos, WCAG, auditoría SQL, autorización, pruebas y entregables; desde la 1.0.26 corren siempre y un perfil de organización solo cambia los textos).
  - Nivel 2: detecta y ejecuta opcionalmente herramientas instaladas en `PATH` (`semgrep`, `gitleaks`, `trivy` — reportando `NO_INSTALADO` si faltan), importa `data/hallazgos.json`, `data/outdated-dependencies.json` y `data/*.sarif`, compara contra la corrida previa (`NUEVO` / `PERSISTE` / `solventados`) y consulta opcionalmente a Centinela corporativo si `PREFLIGHT_URL` está configurado.
  - Nueva pestaña **`/audit` («Auditoría Local»)** en `resident-ui` con 5 sub-vistas (`Por Módulo`, `Hallazgos Detallados` con botón «Copiar prompt de corrección», `Documentación y Manuales`, `CMMI / ISO / Metodología` y `Motores y Centinela`), validada en Chromium real con Playwright (`tests/e2e-browser.mjs`).
- **Drilldown expandible en Monitor de Flota (`scripts/fleet_status.py` + `FleetPanel.tsx`):**
  - Al hacer clic en el nombre de cualquier repositorio en `/fleet`, se expande el panel de detalle con la ruta completa, comando copiable de Micro-Auditoría, detalle por verificador (`archivo:línea` y lista de `failed_names`), sincronización/deriva del framework (corrigiendo `al día (null)` → `NO_EVALUADO`), dependencias atrasadas y desglose completo de telemetría/umbrales.

## 1.0.7 (2026-11-27)
- **Auditoría completa de verificadores dentro de Docker (`docker-compose.yml`):** monta la raíz del repositorio en solo lectura (`./:/workspace:ro`) junto con `./.agent:/workspace/.agent` y `./data:/workspace/data` en lectura/escritura, permitiendo que `POST /api/verifiers` dentro de `resident-ui` evalúe el 100% del repositorio (`8 CUMPLE, 0 NO_CUMPLE, 3 NO_EVALUADO` en modo offline) manteniendo `/app` aislado de Turbopack y `/api/files` restringido por lista blanca estricta (HTTP 404 para `.env`, `docker-compose.yml`, etc.).
- **Suite E2E real en Chromium (`resident-ui/tests/e2e-browser.mjs`) y correcciones detectadas en navegador real:**
  - `HelpTooltip.tsx`: fijado al hacer clic tras hover (`pinned`), evitando cierre accidental al pulsar `?`.
  - `CapabilitiesPanel.tsx`: eliminada anidación `<button>` dentro de `<button>` en las pestañas (cero errores de hidratación en React 19).
  - `EditorPanel.tsx`: añadido `shrink-0` a los elementos del árbol de archivos para mantener altura legible y scroll fluido con 50+ archivos.

## 1.0.6 (2026-11-27)
- **Correcciones técnicas y endurecimiento de `resident-ui` y `docker-compose.yml`:**
  - `.agent` y `data` montados fuera de `/app` (`/workspace/.agent` y `/workspace/data`) para evitar que Turbopack/Tailwind v4 escaneen volúmenes de BD (`os error 13`).
  - `allowedDevOrigins: ["127.0.0.1", "localhost"]` en `next.config.ts`, `lang="es"` + `suppressHydrationWarning` en `layout.tsx`, y `'unsafe-eval'` condicionado exclusivamente a desarrollo en `src/proxy.ts` (prohibido en producción) junto con `font-src 'self' data:` y `worker-src 'self' blob:`.
  - Monaco Editor servido 100% en local desde `/vs` (`scripts/sync-monaco.mjs` multiplataforma + `Dockerfile`), sin peticiones a `cdn.jsdelivr.net`.
- **Interfaz 100% en español, tooltips didácticos (`HelpTooltip.tsx`) y nuevos módulos reales en `resident-ui`:**
  - Nueva pestaña **Compuertas y Verificadores (`/gates`)** (`/api/verifiers` + `/api/dependencies`) con ejecución segura de `verifiers/run.py`, rutas públicas autorizadas, compuertas de etapa y salud de dependencias.
  - Nueva pestaña **Catálogo de Capacidades (`/capabilities`)** (`/api/capabilities`) con buscador en tiempo real de Skills, Comandos Slash y Reglas por Ruta.
  - Ampliación de **Depuración y Reglas (`/debug`)** con diagnóstico `ros doctor` (`/api/doctor`), alerta de deriva SSOT `.claude/` y tabla de ruteo de subagentes/modelos (`/api/routing`).
  - Ampliación de **Núcleo del Agente (`/dashboard`)** con ahorro real por hooks e historial de sesiones con límite ECC; **Especificaciones (`/specs`)** con trazabilidad de `docs/specs/` y sub-pestaña de **Decisiones Técnicas / ADRs** (`/api/decisions`).
  - Mejoras transversales: selector global de `project_id` en `Topbar.tsx`, filtros/pausa/exportación JSONL en `Console.tsx`, guías interactivas de estado vacío con «Copiar comando» (`EmptyStateGuide.tsx`), y degradación limpia en `scripts/fleet_status.py` cuando `scripts/distribute_framework.py` no está presente en proyectos instalados.

## 1.0.5 (2026-11-27)
- **Detección más precisa de imágenes en `verifiers/checks.py` (`versions_current`):** `valkey` ahora compara `(mayor, menor)` (detecta atrasos como `valkey:9.1` frente a `9.2.1`) y `pgvector` reconoce también etiquetas con prefijo de versión de extensión (`0.8.0-pg18`, `0.8.7-pg18-bookworm`), con pruebas unitarias en `tests/test_latest_versions.py`.
- **Guía de instalación en proyectos existentes (`INSTALAR.md`):** mantiene la regla de no romper volúmenes sin aprobación, pero exige destacar al cierre cualquier plataforma o imagen atrasada (`postgres`/`pgvector`, `valkey`, `node`, `java`) y ofrecer explícitamente su migración controlada (con respaldo previo si ya hay datos).

## 1.0.4 (2026-11-27)
- **Infraestructura al día (`docker-compose.yml`, `commands/new-project.md`):** actualización a `pgvector/pgvector:pg19` (PostgreSQL 19.0 + `uuidv7()` nativo + pgvector 0.8.7) y `valkey/valkey:9.2`, verificada contra `sql/agent_memory.sql` (idempotente) y `tests/test_pgvector_integration.py`. Quienes migren un volumen previo `./data/postgres` de PostgreSQL 18 requieren respaldo y restauración (`pg_dump`/`pg_restore`).
- **Compatibilidad transitiva por política en `scripts/outdated_dependencies.py`:** al analizar `package.json`, consulta los pares `channel: compatible` de `.agent/versions-policy.json` (p. ej. `typescript` con `typescript-eslint`) cuando el paquete restrictivo aparece en el `package-lock.json` hermano (como dependencia transitiva de `eslint-config-next`), evitando falsos positivos en `verifiers/run.py --only dependencies_current` hasta que el ecosistema amplíe su soporte.

## 1.0.3 (2026-11-27)
- **Ruteo de modelos agnóstico a proveedor** (`.agent/model-routing.json`, `agent/model_routing.py`, `ros route`, herramienta MCP `ros_resolve_model`): niveles semánticos `fast`, `balanced` y `reasoning` con mapeo configurable por proveedor (`claude`, `antigravity`, `gemini`, `codex`, `cursor`, `copilot`, `opencode`, `ollama`, `generic`), promoción automática por tipo de tarea sin degradar revisores de seguridad/adversarios, y overrides por entorno (`ROS_MODEL_<TIER>`, `ROS_MODEL_<PROVIDER>_<TIER>`).
- **Subagente `agents/general-purpose.md` y mejoras en `delegacion-subagentes`:** 7.º subagente canónico en nivel `fast` por defecto con regla de auto-escalado honesto; la skill añade el campo `Modelo / Nivel` en el encargo, reduce el límite paralelo a `2–3` y compacta el ciclo de convergencia §5b.
- **Sincronización SSOT multi-host sin copias manuales** (`scripts/sync_agent_dirs.py`, `ros sync-hosts`, integrado en `ros init-host` y `ros doctor`): mantiene `.agents/skills/`, `agents/*.md` y `commands/*.md` como fuente única y proyecta `.claude/{agents,commands,skills}/` inyectando automáticamente `model:` por subagente desde `.agent/model-routing.json`, con `--mode copy|symlink` (Windows/Docker nativo por defecto) y `--check` para detectar deriva.

## 1.0.2 (2026-11-27)
Lo que faltaba de las ideas de open-code-review (Apache-2.0) y Chisle (MIT); el código es propio.
- **Revisión de archivos completos** (`ros review-prepare --scan [--scan-path <dir>]`, herramienta MCP `ros_review_prepare` con `scan`):
  revisa archivos enteros sin diff ni historial, con las mismas exclusiones (secretos, binarios, generados, más de 512 KB) y rutas
  limitadas al repositorio.
- **Sesiones de revisión reanudables** (`--session`, `ros review-session list|resume|mark`, herramienta MCP `ros_review_session`): cada
  lote guarda estado y huella del contenido; al reanudar quedan los pendientes y fallidos, y un lote terminado cuyos archivos cambiaron se
  reabre. Escritura atómica en `.agent/reviews/`.
- **Proxy MCP para servidores de terceros** (`ros mcp-proxy -- <servidor>`): acota el texto de los resultados de `tools/call` con el
  mismo mecanismo del servidor propio (original completo en archivo `0600`); no toca herramientas de lectura o edición de archivos, las
  respuestas con error ni ningún otro mensaje.
- **Salida de comandos que fallan** (`scripts/hooks/run-filtered.js`, PreToolUse): pruebas, compilaciones e instalaciones corren a través
  de un filtro que conserva errores y resúmenes y devuelve el mismo código de salida. Solo con `ROS_FILTER_FAILED=1` o en
  `bypassPermissions`; nunca si una regla `deny`/`ask` nombra al programa, ni en comandos con tuberías, redirecciones o sustituciones.
  Incluye soporte nativo para Windows (`win32` vía `--b64`) y fallback `bash` → `sh` para Alpine/entornos sin Bash.
- **Pruebas aisladas multiplataforma y manual unificado** (`scripts/sandboxed_tests.py`, `docs/MANUAL_INSTALACION_Y_USO.md`,
  `scripts/hooks/statusline.sh`): ejecutor aislado mediante Docker (`--network none --read-only`, compatible con Windows nativo, macOS y
  Linux), fallback `python3`/`python` en `statusline.sh` y manual único de instalación, prompts por asistente, arranque de `resident-ui` y
  compatibilidad por sistema operativo.

## 1.0.1 (2026-11-27)
La serie 1.x sucede a la 2.x: 1.0.0 es la línea base del framework y es **más nueva** que 2.20.0 (las herramientas del kit fijan la etiqueta
exacta; ninguna compara números de versión).
- Versión en una sola fuente (`agent/version.py`, con prueba de que coincide con `VERSION` y `pyproject.toml`); el servidor MCP, la
  telemetría y la barra de estado ya no llevan la versión escrita a mano.
- Barra de estado registrada en `.claude/settings.json` (`statusLine`); `INSTALAR.md` la incluye al combinar la configuración.
- `resident-ui`: el borrador de `SpecPanel` se reinicia durante el render y no en un efecto (el lint fallaba); la imagen instala con `npm ci`.

## 1.0.0 (2026-11-26) — Baseline Agentic OS / MCP / Framework
Primera línea base consolidada `1.0.0` (parte de la serie previa `2.x` incorporando Agentic OS, servidor MCP agnóstico de proveedor, arquitectura Hub-and-Spoke, telemetría real e ideas de Chisle v3.13 y Alibaba Open Code Review):
- **Plantilla CI de MR en GitLab** (`templates/ci/mr-review.gitlab-ci.yml`): `resource_group` por MR, `interruptible: true`, `ros review-prepare` y verificadores deterministas.
- **Telemetría estructurada, exportador OTLP opcional y umbrales del propio agente** (`agent/telemetry.py`, `.agent/thresholds.json`, `scripts/check_thresholds.py`):
  `ResidentAgentLoop` emite logs JSON con `correlation_id` y redacción de secretos, escribe eventos con latencia/costo/resultado en `.agent/telemetry/events.jsonl` y exporta opcionalmente por OTLP/HTTP JSON cuando se configura `ROS_OTLP_ENDPOINT`. `check_thresholds.py` evalúa las 4 señales de producción y sale con código `1` al superar umbrales.
- **Hooks unificados, statusline, benchmark y persistencia honesta** (`scripts/hooks/telemetry-lib.js`, `post-edit.js`, `compress-output.js`, `command-filters.js`, `pre-compact.js`, `session-end.js`, `statusline.sh`, `scripts/benchmark_filters.py`, `sql/agent_memory.sql`):
  todos los hooks escriben al mismo JSONL (incluyendo tokens ahorrados y errores de sintaxis en `STATE.md`), `session-end.js` guarda resúmenes parametrizados en `memory.session_summaries` sin contaminar `memory.lessons`, `statusline.sh` muestra ahorro/estado en terminal y `benchmark_filters.py` verifica 0% pérdida de errores en los filtros.
- **`resident-ui/` conectado a datos reales y endurecido**: endpoints `/api/health`, `/api/health/ready` (`503`), `/api/state`, `/api/memory` (sonda RESP real a Valkey y `psql` a PostgreSQL), `/api/specs` (`GET`/`PUT`), `/api/files`, `/api/fleet`, `/api/events` (SSE) y `src/proxy.ts` con `X-Request-Id`, protección anti-DNS-rebinding (`Host` allowlist + `ROS_UI_ALLOWED_HOSTS`) y cabeceras CSP/seguridad; cero datos simulados en `agentStore.ts`.
- **Verificadores y pruebas de integración** (`verifiers/checks.py`, `tests/test_pgvector_integration.py`, `tests/hooks/hooks-lifecycle.test.js`):
  `observability_min` soporta backends Next.js App Router, nuevo verificador `observability_production`, prueba de integración real contra PostgreSQL + pgvector (`ROS_TEST_PG_DSN`), y actualización de `RESIDENT_AGENT_OS_QUICKSTART.md` y `resident-ui/README.md`.
- **Monitor de flota multi-repositorio** (`scripts/fleet_status.py` + vista `/fleet` en `resident-ui`):
  agrega deriva (`distribute_framework`), verificadores, dependencias y telemetría/ahorro de hooks en un solo reporte JSON/CLI.
- **CLI unificado `ros` y soporte multi-proveedor** (`agent/cli.py`, `agent/__main__.py`, `pyproject.toml`, `templates/mcp/mcp.json.example`):
  `ros doctor | init-host | verify | thresholds | fleet | review-prepare | relocate | memory | mcp`. Funciona con Claude Code, Gemini CLI, Antigravity, Codex, Cursor, Windsurf, Cline, Copilot CLI, OpenCode y cualquier cliente MCP.
- **Servidor MCP local agnóstico** (`agent/mcp_server.py`): JSON-RPC 2.0 sobre stdio (7 herramientas) con acotado de salidas largas y *spill* privado `0600`.
- **Arquitectura Hub-and-Spoke (`project_id`)**: aislamiento por proyecto en `sql/agent_memory.sql`, `LongTermMemory`, telemetría, hooks y `resident-ui` (`/api/memory?project=`, migrado a `src/proxy.ts`).
- **Revisión determinista + filtros conscientes del comando** (`agent/review_prepare.py`, `.agent/path-rules.json`, `scripts/hooks/command-filters.js`, `agents/code-reviewer.md`):
  selección exacta de diffs sin secretos/binarios, *smart bundling*, reglas por ruta, reubicación de líneas (`relocate_finding`), presupuestos duros de tokens y racha de fallos en `ResidentAgentLoop`, listas «Qué NO reportar», y filtros de salida para `git`, `pytest`, `node --test`, `jest`/`vitest`, `mvn`/`gradle`, `npm`/`pip`/`docker` y `grep`/`rg`.

## 2.20.0
Ideas tomadas del repositorio público `jev-demo` de LIDR; el texto es propio.
- **El modelo responde, el código decide** (`rules/common/ai-features.md`): preguntas cerradas con probabilidad, umbrales versionados y
  probados que deciden entre aplicar, aplicar y marcar o escalar; lo ambiguo se escala con etiqueta; el texto de usuarios y repositorios
  es dato, no instrucción.
- **Ruteo por costo**: reglas sin modelo para lo trivial, modelo pequeño para lo intermedio, el grande para lo complejo, lo que toca dinero
  o permisos y lo dudoso; el caro trabaja solo sobre lo que marcó el filtro; el ahorro se demuestra contra «todo al modelo grande».
- **`preflight` sin escáner**: revisión de las funciones que la tarea va a tocar (varias responsabilidades, errores ocultos, mutación de la
  entrada, números mágicos, lógica duplicada) con recomendación de orden.
- **Skills que escriben fuera del repositorio** (`skills/README.md`): `disable-model-invocation: true` y `allowed-tools` limitado; la skill
  ejecuta y resume, no decide ni inventa cifras.

## 2.19.0
- **Versiones más recientes en cada dependencia** (`scripts/outdated_dependencies.py`, verificador `dependencies_current`): compara cada
  dependencia directa de npm, Maven, Gradle (coordenadas, plugins, catálogo `libs.versions.toml` y wrapper) y Python con la última versión
  estable de su registro oficial. En npm propone la más nueva que instala junto con las demás (rangos de *peer dependencies*, con las
  plataformas primero y lo demás adaptándose), dice qué bloquea a la que no se puede subir y marca las versiones obsoletas. `/new-project`
  exige `--strict` en 0, compilar y probar con esas versiones; `INSTALAR.md` reporta lo atrasado de un proyecto existente. Probado contra
  dos frontends Angular y un backend Spring Boot reales (29, 27 y 15 dependencias atrasadas; eslint 9 obsoleto y bloqueado por
  `eslint-plugin-import`).
- **Equivalentes genéricos que faltaban:** skills `sdd` (desarrollo dirigido por especificación con el flujo `/opsx-*`), `reglas-negocio`
  (catálogo por módulo con origen y plantilla) y `evidencia-entregables` (dato medido por entregable y límites); regla
  `rules/common/scanner.md` (trabajo con el escáner); `theming-tokens/references/arquitectura-temas.md` (varios presets, configurador,
  tokens semánticos, personalización avanzada); `INSTALAR.md` (instalación guiada) y `docs/PRACTICAS.md` (prácticas en lenguaje llano).

## 2.18.0
- **Consolidación de auditorías de seguridad** (`skills/consolidacion-auditorias-seguridad/`): de varias fuentes (auditoría manual, análisis de
  segundo nivel, escáneres) a un informe con dictamen, un libro de triage por causa raíz (vulnerabilidad / falso positivo / calidad) con plan de
  trabajo en horas y una matriz de seguimiento con SLA en dos tiempos, responsables y firmas. Entrada normalizada
  (`references/formato-hallazgos.md`) con dos lectores: `parse_sarif.py` (cualquier SARIF 2.1.0; severidad CVSS, CWE y paquete/versiones de
  dependencias) y `parse_hallazgos.py` (el `hallazgos.json` de `auditoria-codigo`). `comparar_corridas.py` verifica el cierre entre dos corridas.
  Probado con SARIF real de Semgrep y Trivy.
- **Evidencia forense** (`skills/secure-forensic-audit/`, `skills/secure-forensic-audit-ui/`): bitácora de acciones de negocio con cifrado,
  cadena de hashes y firmas HMAC en Spring Boot, y su pantalla de consulta y verificación en Angular + PrimeNG; complementa (no sustituye) la
  auditoría de cambios de datos de `postgres-audit`.

## 2.17.0
Ideas tomadas de los repositorios públicos `lidr-specboot` y `ai-engineering` de LIDR (licencia MIT); el texto y las reglas son propios.
- **Revisión adversaria** (`agents/adversarial-reviewer.md`, `/adversarial`): especificación primero, diff completo, cómo falla cada criterio,
  volver a correr la evidencia citada, mutantes sobrevivientes (con herramienta o a mano) y discrepancias spec↔código como hallazgos.
- **Ciclo de convergencia** (`delegacion-subagentes` §5b, `/team`, `contexts/orquestacion.md`): revisión por una instancia nueva en cada
  vuelta y detención cuando el mismo bloqueo se repite sin cambios; trabajo en paralelo en worktrees.
- **Cierre obligatorio con reporte por paso** (`changes/TEMPLATE-tasks.md`) y **carril rápido** con compuerta de tamaño (`/opsx-propose`).
- **Catálogo de escenarios de QA** (`bdd-spec-driven-development/references/catalogo-escenarios.md`) y comando **`/demo`**.
- **Excusas que no cierran una tarea** (`verification-before-completion`).
- **Observabilidad**: vida y preparación separadas, 503 para dependencias caídas, cuatro señales por petición, umbrales de alerta fijos y
  fallos de producción convertidos en pruebas. Regla nueva **`ai-features.md`** para funciones construidas con modelos de IA.

## 2.16.0
- **Observabilidad desde el diseño** (`rules/common/observability.md`): la spec dice qué señal demuestra cada requisito en producción
  (sección nueva en `changes/TEMPLATE-spec.md` y en `/opsx-verify`); todo backend con health check e id de correlación (verificador
  `observability_min`, para Spring Boot, FastAPI y Express/NestJS/Fastify); logs estructurados sin datos sensibles. Medido en 97 backends
  reales: cumplen 7.
- **Trazabilidad requisito ↔ prueba** (verificador `spec_traceability`): cada requisito funcional de una spec aprobada lo cita al menos una
  prueba (nombre, comentario o etiqueta `@RF-01`).
- **Ritmo con agentes** (`metodologia-entrega`, `delivery-process.md`, `docs/GUIA_POR_ROL.md`): ciclos cortos por tarea, MR pequeños, tablero
  continuo y roles que se solapan (QA y desarrollo desde los requerimientos).

## 2.15.0
- **Verificadores para Spring, NestJS, Express, Angular y React** (`verifiers/stacks.py`): `endpoints_auth` lee Spring (Java y Kotlin: anotaciones del método o de la clase y, si no hay, la primera regla por URL de la configuración de seguridad, como la evalúa Spring), NestJS (guards del método, de la clase o globales) y Express (middleware de la ruta o `use` previo); `webhooks_fail_closed` exige comparación en tiempo constante y rechazo 401/403/503 en Spring, NestJS y Express; `no_silent_except` revisa `catch` de Java, Kotlin, TypeScript y JavaScript, `.catch(() => {})` y `error: () => {}` de una suscripción.
- **`.agent/public-routes.txt`**: lista revisable de las rutas públicas a propósito, cada una con su motivo; una ruta con `permitAll`/`@PermitAll`/`@Public()` que no esté ahí no cumple.
- Medido sobre 202 repositorios reales: un `catch` que asigna un valor por omisión, toma otro camino o explica con un comentario por qué no hace nada es una decisión visible y no se reporta; el código de terceros copiado al repositorio y las cachés generadas no se revisan.

## 2.14.0
- **Subagentes y contextos** reescritos sin directivas propias del entorno del framework (Valkey, persistencia en `./data`): revisión por lista con archivo:línea, verificadores y escáner antes de aprobar; arquitecto que entrega un ADR; planificador con trazabilidad al requisito.
- **`preflight`** consulta el escáner con `curl` (el cliente `agent.preflight_client` solo existe dentro del repositorio del framework).
- **`rules/python`**: conexiones con pool y descarte de conexiones muertas, excepciones con traza, parches validados y SQL parametrizado.
- `blueprint`, `clean-code-contract` y las descripciones de `systematic-debugging`, `test-driven-development`, `using-git-worktrees` y `verification-before-completion` dicen cuándo usarlas; `generacion-estilos` cita las reglas de accesibilidad renderizada.
- **Hook `post-edit.js`**: sin intérprete de Python ya no bloquea la edición de un `.py` (antes lo reportaba como error de sintaxis) y valida con `compile()` en lugar de `py_compile`, que dejaba un `__pycache__` junto al archivo editado.
- **`versions_current`** lee también `build.gradle` y `build.gradle.kts` (plugin de Spring Boot y toolchain o compatibilidad de Java); antes un backend Gradle quedaba sin evaluar.
- `primeng21-expert` remite a `rules/angular/rules.md`; `tests/test_skill_references.py` comprueba que las rutas dentro de una skill y las skills citadas existan.

## 2.13.0
- **Plantillas de la metodología** (`skills/metodologia-entrega/plantillas/`): 21 entregables en Markdown con la convención de quién llena cada sección, pendientes y firmas; `verificar_entregable.py` y `render_docx.mjs` (generador `.docx` con identidad configurable y las mismas compuertas).

## 2.12.0
- **`metodologia-entrega`**: metodología genérica de entrega por etapas con compuertas de cierre (`references/compuertas.md`) y roles y papel del agente por etapa (`references/etapas.md`).

## 2.11.0
- **`auditoria-codigo`**: auditoría sin escáner con las reglas del catálogo, `scripts/auditoria.py` (validar, resumen con matriz y plazos, comparativo con alcance declarado). Incluye la metodología y el estándar maestro que estaban en `docs/` sin cargarse como skill.
- **`theming-tokens`**: tema desde un JSON con generador sin dependencias y reporte de contraste WCAG.
- **`backend-fastapi`**: guía de rutas y servicios FastAPI.

## 2.10.0
- **`backend-proyecto-gradle`**: configuración inicial de un backend Spring Boot nuevo (build, paquetes, 12-factor, tareas asíncronas, contenedor), versión genérica de la skill del kit.
- **Reportes del CI** en `backend-pruebas-unitarias` (JUnit/JaCoCo publicados; 401/403/409 en el nombre de la prueba) y **etiquetas de trazabilidad** en `bdd-spec-driven-development`.

## 2.9.1
- **Skill `manuales-usuario` sin referencias de ninguna organización** (códigos de artefactos y rutas del ejemplo neutralizados).
- **Guía técnica de implementación de un componente** (`skills/manuales-usuario/references/guia-tecnica-componente.md`): estructura y reglas para la documentación técnica dirigida a desarrolladores, con la misma evidencia `archivo:línea`.

## 2.9
- **Manuales de usuario** (`skills/manuales-usuario`): reglas contrastadas contra el código, capturas reproducibles y `.docx` determinista con hoja de validación; identidad configurable en `references/marca.json`.
- README y guía por rol como versión vigente; historial movido a este archivo.

## 2.8
- **Mutation testing** (`skills/pruebas-mutacion`, `templates/ci/mutation-testing.gitlab-ci.yml`): PIT y Stryker solo sobre lo que cambia el MR,
  umbral que solo sube.
- **Delegación a subagentes** (`skills/delegacion-subagentes`): encargo completo, entrega por archivo, límite de reintentos y verificación.
- **Revisores de solo lectura con veredicto único** (`agents/`): APTO / APTO CON OBSERVACIONES / NO APTO con severidad P0–P4; los cuatro
  agentes tienen encabezado para usarse como subagentes de Claude Code.
- **Especificación viva** y preguntas acotadas (máximo 5) en `bdd-spec-driven-development`, `writing-plans` y `agents/planner.md`.
- **Prueba de lectura** de documentos con un agente sin contexto (`documentacion-codigo-y-api`).
- **Formato Agent Skills verificado** (`tests/test_skill_descriptions.py`): YAML estricto, `name` igual a la carpeta; se corrigieron 8 skills
  cuyo encabezado era YAML inválido. Guía para escribir skills en `skills/README.md`.
- **Gemini CLI**: `templates/.gemini/settings.json` para que lea `AGENTS.md`; las skills se comparten en `.agents/skills/`.
- **Orquestación**: `contexts/orquestacion.md` y comandos `/team`, `/review`, `/audit`, `/debug`; subagente `debugger`; escala de
  esfuerzo y requisito de origen en `delegacion-subagentes`.
- **Privacidad y herramientas** (`rules/common/privacidad-y-herramientas.md`): solo asistentes aprobados, nada de skills, plugins, MCP
  o scripts de terceros sin autorización, dependencias solo por Merge Request.
- **Specs en EARS** y convergencia contra la salida real de las pruebas en `/opsx-propose` y `/opsx-verify`.

## 2.3

- **Guía por rol** (`docs/GUIA_POR_ROL.md`): instalación y uso del framework para desarrolladores, líderes de proyecto/PM, testers/QA y seguridad.
- **Skill `prevencion-hallazgos-seguridad-calidad`**: prácticas obligatorias, lista de chequeo de entrega y catálogo de reglas de un escáner de
  seguridad (identificadores estables) con cómo escribir el código para no provocarlas y la skill de detalle. No requiere tener el escáner.
- Las skills que generan código o configuración indican qué reglas evitan; las que generan endpoints, servicios o migraciones exigen
  documentación en el mismo cambio (OpenAPI con `@Operation`/`@ApiResponses`, Javadoc/TSDoc, `COMMENT ON`).

## 2.1 (ADR-0003)

| Pieza | Para qué | Dónde |
|---|---|---|
| Caché exacta + semántica opt-in | claves sha256 estables, índice acotado con expiración; lo semántico ya no se usa por omisión | `memory/semantic_cache.py` |
| Memoria sin vectores inventados + nivel de evidencia | se niega a guardar sin embedding real; `CIERTO/PROBABLE/HIPOTESIS` | `memory/long_term_memory.py`, `sql/agent_memory.sql`, `memory/lesson_check.py` |
| Motor de heurísticas que no traga errores | valida operadores al cargar; las reglas guarda fallan cerradas | `agent/heuristic_engine.py` |
| Contrato de spec real | id exacto + estado propio `APROBADO` | `agent/specs.py` |
| Decisiones tipadas | preguntas cerradas + probabilidad; el código decide con umbrales | `agent/decisions.py`, `.agent/decisions.json` |
| Verificadores de restricciones | `CUMPLE / NO_CUMPLE / NO_EVALUADO` | `verifiers/` |
| Validación humana y compuertas | la IA no firma; cierra alguien distinto | `agent/human_validation.py`, `agent/gates.py`, `.agent/gates/` |
| Perfil del proyecto | qué reglas aplican (p. ej. accesibilidad solo con interfaz) | `.agent/PROFILE.json`, `agent/profile.py` |
| Preflight con escáner opcional | hallazgos abiertos de los archivos que vas a tocar | `agent/preflight_client.py`, `skills/preflight/` |
| Reglas Java, Angular y PostgreSQL | cómo escribir el código para no generar el hallazgo | `rules/java/`, `rules/angular/`, `rules/postgres/` |
| Hooks en formato Claude Code | el de sintaxis bloquea (exit 2) | `.claude/settings.json`, `scripts/hooks/` |
| Distribución con detección de deriva | `--check` lista repos desviados | `scripts/distribute_framework.py`, `VERSION` |
| Versiones vigentes al crear un proyecto | se resuelven en el momento desde fuentes oficiales y se fijan en un lock; `versions_current` avisa del atraso | `scripts/latest_versions.py`, `.agent/versions-policy.json`, `commands/new-project.md` |
| Biblioteca de prompts versionada | dueño, origen y conjunto de evaluación declarados | `prompts/`, `scripts/check_prompts.py` |
