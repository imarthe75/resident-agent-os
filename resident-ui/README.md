# Resident UI — Panel de Observabilidad y Control

Interfaz Next.js 16 + Electron (opcional) en **español** con tooltips explicativos integrados («for dummies») y Monaco Editor 100% local (`/vs`, sin CDNs externos), conectada **únicamente a datos reales** del Agente Residente: `.agent/STATE.md`, `.agent/SPECS.md`, `.agent/heuristics.json`, `.agent/thresholds.json`, `.agent/model-routing.json`, `.agent/path-rules.json`, `.agent/versions-policy.json`, `.agent/telemetry/events.jsonl`, `verifiers/`, `agents/`, `commands/`, `skills/`, `DECISIONS/`, `data/*.json`, Valkey (`agent-cache`) y PostgreSQL + pgvector (`agent-db`).

Cuando un servicio externo está apagado o un artefacto aún no existe, el panel lo declara explícitamente como `DESCONECTADO`, `SIN_DATOS` o `NO_EVALUADO` e incluye una guía copiable («¿Cómo genero estos datos?») — nunca muestra métricas simuladas.

## Vistas principales

- `/dashboard` — **Núcleo del Agente**: estado de fase, KPIs de telemetría, ahorro real de tokens por hooks, historial seleccionable de sesiones, traza del ciclo cognitivo y flujo de telemetría con filtros y exportación JSONL.
- `/fleet` — **Monitor de Flota**: estado multi-repositorio de `data/fleet-status.json`.
- `/gates` — **Compuertas y Verificadores**: ejecución y consulta de `verifiers/run.py`, filtros por estado, rutas públicas justificadas (`.agent/public-routes.txt`), compuertas de etapa (`.agent/gates/*.yml`) y salud de dependencias (`.agent/versions-policy.json` + `data/outdated-dependencies.json`).
- `/audit` — **Auditoría Local** (`ros audit`): identifica qué módulo, archivo y línea incumple estándares de Seguridad, Desarrollo/BD, Accesibilidad WCAG, Documentación y Manuales, CMMI v3.0, ISO 27001 y la metodología de entrega del proyecto (con los nombres de la organización si instala `.agent/micro-audit-profile.json`), con prompts copiables de corrección, herramientas externas opcionales (`semgrep`/`gitleaks`/`trivy`) y consulta opcional a `PREFLIGHT_URL`.
- `/studio` — **Acciones y Generadores de Skills**: descubre automáticamente skills con `ui-action.json` y permite generar entregables de metodología (`.docx`), manuales de usuario (`.docx` + hoja PQA), temas con validación de contraste WCAG AA, libros Excel de auditoría, ejecutar 8 operaciones del framework (`codebase-map`, `ponytail_audit`, `review-prepare`, `sync_hosts`, `patch_validator`, etc.), preparar borradores asistidos por IA y descargar artefactos generados desde `data/generated/`.
- `/capabilities` — **Catálogo de Capacidades**: buscador en tiempo real de skills (`SKILL.md`), comandos slash (`commands/*.md`) y reglas por ruta (`.agent/path-rules.json`), con acceso directo a `/studio` en skills ejecutables y generador de encargos IA en skills consultivas.
- `/editor` — **Archivos del Espacio**: visor y editor controlado con Monaco Editor servido localmente desde `/vs`, indicando explícitamente qué documentos **pueden modificarse** (`✎ EDITABLE`: `.agent/*`, `rules/`, `changes/`, `DECISIONS/`) y cuáles son **solo lectura** (`.agent/STATE.md` o montajes `:ro`), con desbloqueo manual, validación JSON/secretos, creación de documentos y respaldos automáticos restaurables en `data/editor-backups/`.
- `/specs` — **Especificaciones y ADRs**: editor atómico de `.agent/SPECS.md`, trazabilidad con `docs/specs/*/spec.md` y registro de decisiones técnicas (`.agent/decisions.json` + `DECISIONS/*.md`).
- `/roles` — **Vistas de trabajo**: las siete vistas presentan evidencia del proyecto. El acceso se controla en el servidor: Viewer consulta; Editor además ejecuta auditorías/verificadores y edita especificaciones; Admin accede a memoria, flota, configuración y archivos. La evidencia QA local lee `data/qa/junit.xml`; su fecha de modificación no confirma cuándo se ejecutaron las pruebas.
- La vista de Operaciones puede consultar el último pipeline de un proyecto GitLab mediante `ROS_GITLAB_URL`, `ROS_GITLAB_PROJECT_ID` y `ROS_GITLAB_TOKEN`. Las tres variables son optativas; sin ellas no se hace ninguna consulta. Exige HTTPS salvo las IP literales `127.0.0.1` y `::1` de pruebas y no sigue redirecciones.
- Las ejecuciones CI se envían a `POST /api/ci/junit` con `scripts/send_ci_junit.py` desde `after_script` de GitLab CI. El emisor toma el estado final del job (`CI_JOB_STATUS`) y sus metadatos del entorno CI, requiere HTTPS fuera de loopback y no sigue redirecciones. Resident valida el `project_id` configurado, resume JUnit sin guardar XML ni salidas de pruebas y conserva los metadatos/resumen por 90 días. La credencial autentica al emisor; los metadatos no se contrastan de forma independiente con GitLab.
- Para uso compartido, habilita OIDC con `ROS_AUTH_MODE=oidc`, HTTPS y claims de rol/proyecto; los roles son `viewer`, `editor` y `admin`. La instalación actual queda ligada a un único `ROS_PROJECT_ID`. No es aislamiento multi-tenant para varias organizaciones/proyectos en una misma instancia. No expongas el modo local fuera de loopback. Las escrituras de configuración/archivos conservan además la guarda `ROS_UI_ADMIN_TOKEN` para hosts remotos.
- `/memory` — **Memoria Semántica**: claves de Valkey y registros de PostgreSQL (`memory.agent_memory`, `memory.session_summaries`) filtrables por `project_id`.
- `/debug` — **Depuración y Reglas**: sonda de disponibilidad (`/api/health/ready`), diagnóstico del entorno (`ros doctor` + deriva SSOT `.agents/` → `.claude/`), ruteo de subagentes y modelos, errores recientes y heurísticas.
- `/settings` — **Configuración del Entorno**: gestión segura en caliente del escáner de preflight (`PREFLIGHT_URL`), API keys de LLM (cifradas con AES-256-GCM en `data/runtime-config.json`, API *write-only*), Playwright sidecar y OTLP, con botones de prueba de conexión en vivo.

## Endpoints de backend (`/api/*`)

| Ruta | Método | Propósito |
| :--- | :---: | :--- |
| `/api/health` | `GET` | Liveness probe (sin dependencias externas, siempre rápido). |
| `/api/health/ready` | `GET` | Readiness probe: verifica `.agent/`, `PING` TCP/RESP a Valkey y conexión a PostgreSQL (`503` si `.agent/` no es legible o `?strict=1` y alguna dependencia cayó). |
| `/api/auth/login`, `/api/auth/callback`, `/api/auth/session`, `/api/auth/logout` | `GET` / `POST` | Inicio/cierre de sesión OIDC, callback Authorization Code + PKCE y consulta de sesión. |
| `/api/ci/junit` | `POST` | Ingesta autenticada de un resumen JUnit del pipeline del proyecto; deduplicada por pipeline y con retención de 90 días. |
| `/api/state` | `GET` | Estado de máquina (`STATE.md`), specs (`SPECS.md`), reglas (`heuristics.json`), perfil (`PROFILE.json`), telemetría (incluyendo ahorro de hooks e historial de sesiones), 4 señales de producción y evaluación contra `thresholds.json`. |
| `/api/memory` | `GET` | Claves reales de Valkey (`SCAN`), lista de `project_id` disponibles y registros de `memory.agent_memory` y `memory.session_summaries` en PostgreSQL (soporta `?project=<id>`). |
| `/api/specs` | `GET` / `PUT` | Lectura y guardado atómico de `.agent/SPECS.md`. |
| `/api/files` | `GET` / `PUT` / `POST` | Lista y lee documentos de `.agent/`, `rules/`, `changes/` y `DECISIONS/` con estado explícito `can_edit`; `PUT` guarda con respaldo automático + validación JSON/secretos; `POST` crea documentos nuevos o restaura respaldos (fail-closed en hosts remotos vía `ROS_UI_ADMIN_TOKEN`). |
| `/api/settings` | `GET` / `PUT` / `POST` | Configuración en caliente en `data/runtime-config.json` (secretos cifrados AES-256-GCM, *write-only* en `GET`); `POST` prueba conectividad en vivo con Centinela, LLM, Playwright y OTLP. |
| `/api/telemetry/verify` | `GET` | Verifica la cadena criptográfica SHA-256 (`prev_hash` / `entry_hash`) de `.agent/telemetry/events.jsonl` e informa `INTEGRA`, `ALTERADA`, `LEGACY_SIN_CADENA` o `SIN_DATOS`. |
| `/api/fleet` | `GET` | Reporte multi-repositorio generado por `scripts/fleet_status.py` (`ros fleet`). |
| `/api/events` | `GET` | Stream SSE (`text/event-stream`) en vivo de `.agent/telemetry/events.jsonl`. |
| `/api/verifiers` | `GET` / `POST` | Lee `data/verifiers-report.json`, `.agent/public-routes.txt` y `.agent/gates/*.yml`; `POST` ejecuta `verifiers/run.py --json` (sin red por defecto; `with_network: true` opcional) con argumentos seguros y timeout acotado. |
| `/api/audit` | `GET` / `POST` | Lee `data/micro-audit-report.json` o ejecuta `scripts/micro_audit.py --json` (Seguridad, Desarrollo/BD, WCAG, Documentación/Manuales, CMMI, ISO 27001, metodología de entrega del proyecto, herramientas externas opcionales y `PREFLIGHT_URL`). |
| `/api/dependencies` | `GET` | Lee `.agent/versions-policy.json` y `data/outdated-dependencies.json` con política de pisos mínimos y dependencias vencidas. |
| `/api/doctor` | `GET` | Diagnóstico equivalente a `ros doctor`: runtimes, hosts de IA detectados, sincronización SSOT `.agents/` → `.claude/` y hooks configurados. |
| `/api/routing` | `GET` | Política `.agent/model-routing.json` e inventario de subagentes (`agents/*.md`) con nivel (`fast`/`balanced`/`reasoning`) y modelo resuelto por proveedor. |
| `/api/capabilities` | `GET` | Inventario de skills (`SKILL.md`), comandos slash (`commands/*.md`) y reglas por ruta (`.agent/path-rules.json`). |
| `/api/skills/actions` | `GET` | Descubre skills con `ui-action.json`, estado real de dependencias, operaciones del framework e historial en `data/generated/`. |
| `/api/skills/schema` | `GET` | Devuelve plantilla Markdown, JSON Schema, manifiesto YAML o ejemplo de una skill para precargar formularios. |
| `/api/skills/run` | `POST` | Ejecuta de forma segura (lista blanca, sin `shell: true`) una acción de skill o una operación del framework, guarda salidas en `data/generated/` y registra telemetría. |
| `/api/skills/ai-draft` | `GET` / `POST` | Inspecciona proveedores LLM configurados y genera encargos estructurados (`mode: "prompt"`) o borradores directos con LLM (`mode: "execute"`). |
| `/api/artifacts/[runId]/[...file]` | `GET` | Descarga controlada anti path-traversal de artefactos generados en `data/generated/`. |
| `/api/decisions` | `GET` | Trazabilidad de requisitos (`.agent/SPECS.md` + `docs/specs/*/spec.md`) y decisiones técnicas (`.agent/decisions.json` + `DECISIONS/*.md`). |

Todas las rutas `/api/*` propagan o generan `X-Request-Id` vía `src/proxy.ts` (convención Next.js 16) y emiten logs estructurados JSON (excluyendo el probe `/api/health`). La CSP mantiene `'unsafe-eval'` **estrictamente prohibido en producción** (solo habilitado en modo desarrollo para React 19) y permite `font-src 'self' data:` y `worker-src 'self' blob:` para Monaco local.

## Variables de entorno

| Variable | Valor por omisión | Uso |
| :--- | :--- | :--- |
| `AGENT_DIR` | `../.agent` (o `/workspace/.agent` en Docker) | Directorio de estado, specs, umbrales y telemetría (montado fuera de `/app` para que Turbopack/Tailwind v4 no escanee volúmenes de datos) |
| `DATA_DIR` | `../data` (o `/workspace/data` en Docker) | Directorio donde viven `fleet-status.json`, `verifiers-report.json` y `outdated-dependencies.json` |
| `WORKSPACE_ROOT` | `..` (o `/workspace` en Docker) | Raíz del repositorio para `rules/`, `changes/`, `DECISIONS/`, `verifiers/`, `agents/`, `commands/`, `skills/` |
| `ROS_AUTH_MODE` | `local` en Compose de desarrollo; `oidc` por omisión en producción | Modo de acceso. `local` solo admite loopback; `oidc` falla cerrado si falta su configuración. |
| `ROS_PROJECT_ID` | *(vacío)* | Identificador único de proyecto permitido en esta instalación y en la ingesta CI. |
| `ROS_AUTH_BASE_URL`, `ROS_AUTH_SESSION_SECRET` | *(vacío)* | URL pública HTTPS y secreto aleatorio (mínimo 32 bytes) para firmar el estado OIDC y la sesión. Genera el secreto localmente con `openssl rand -hex 32`. |
| `ROS_OIDC_ISSUER`, `ROS_OIDC_CLIENT_ID`, `ROS_OIDC_CLIENT_SECRET` | *(vacío)* | Emisor HTTPS y cliente confidencial OIDC con Authorization Code + PKCE. |
| `ROS_OIDC_ROLE_CLAIM`, `ROS_OIDC_PROJECT_CLAIM`, `ROS_OIDC_ROLE_MAP` | `groups`, `projects`, *(vacío)* | Claim de grupos y proyectos, y mapa JSON de valores del IdP a `viewer`/`editor`/`admin`. El usuario debe tener el rol y `ROS_PROJECT_ID`. |
| `ROS_AUTH_SESSION_TTL_SECONDS` | `3600` | Duración de sesión, entre 300 y 28 800 segundos. |
| `ROS_CI_INGEST_TOKEN` | *(vacío)* | Token aleatorio de al menos 32 bytes; configura el mismo valor como variable protegida en CI. No lo guardes en el repositorio. |
| `ROS_UI_ALLOWED_HOSTS` | *(vacío)* | Nombres DNS adicionales permitidos en `Host`, por ejemplo el hostname HTTPS del proxy inverso. |
| `ROS_GITLAB_URL` / `ROS_GITLAB_PROJECT_ID` / `ROS_GITLAB_TOKEN` | *(vacío)* | URL HTTPS autorizada, ID numérico y token de lectura del proyecto GitLab para consultar su último pipeline; la consulta incluye todas las ramas. |
| `VALKEY_HOST` / `VALKEY_PORT` | `127.0.0.1` / `6379` | Sonda RESP y listado de claves |
| `POSTGRES_HOST` / `POSTGRES_PORT` | `127.0.0.1` / `5432` | Sonda TCP y consulta `psql` a `memory.*` |
| `POSTGRES_DB` / `POSTGRES_USER` / `POSTGRES_PASSWORD` | `db_resident_knowledge` / `admin` / *(vacío)* | Credenciales de lectura para `/api/memory` |
| `PLAYWRIGHT_WS_ENDPOINT` | `ws://agent-browser:9222/playwright` *(en Docker)* | Endpoint WebSocket del sidecar opcional `agent-browser` (`profiles: ["screenshots"]`) para capturas reproducibles de manuales |
| `OPENAI_API_KEY` / `ROS_LLM_BASE_URL` / `OLLAMA_HOST` / `ANTHROPIC_API_KEY` / `GEMINI_API_KEY` | *(vacío)* | Proveedores LLM opcionales para el modo `execute` del borrador asistido por IA (`/api/skills/ai-draft`) |

## Arranque

Con Docker Compose desde la raíz de `resident-agent-os`:

```bash
# Modo estándar (ligero, sin navegador Chromium)
docker compose up -d --build agent-cache agent-db resident-ui

# Opcional: habilitar sidecar Playwright/Chromium para capturas reproducibles en /studio
docker compose --profile screenshots up -d --build agent-browser
```

### Acceso OIDC y ejecución CI

El Compose de desarrollo publica el panel solo en `127.0.0.1` y usa modo local. Para
habilitar usuarios, termina TLS en un proxy confiable, publica solo el proxy y define
en `.env` los valores OIDC descritos arriba. Configura el claim de grupos para emitir,
por ejemplo, `resident-viewer`, `resident-editor` o `resident-admin`, y el claim de
proyecto con el valor exacto de `ROS_PROJECT_ID`. El callback registrado en el IdP es
`<ROS_AUTH_BASE_URL>/api/auth/callback`. Mantén `ROS_UI_ADMIN_TOKEN` si el panel se
sirve con un host remoto y se necesitan escrituras de configuración/archivos.

Para CI, configura en el servidor `ROS_PROJECT_ID` y `ROS_CI_INGEST_TOKEN`. En el
proyecto GitLab crea variables protegidas `ROS_PROJECT_ID`, `ROS_CI_INGEST_TOKEN` y
`ROS_CI_INGEST_URL` (por ejemplo, `https://resident.example/api/ci/junit`). Incluye
el emisor en `after_script` para que GitLab exponga `CI_JOB_STATUS` con el resultado
final del job incluso cuando las pruebas fallen:

```yaml
test:
  script:
    - pytest --junitxml=junit.xml
  after_script:
    - python3 scripts/send_ci_junit.py --junit junit.xml
  artifacts:
    when: always
    reports:
      junit: junit.xml
```

El emisor envía el identificador de proyecto/pipeline, commit, rama, estado del job,
hora de inicio y hora de envío, además del XML JUnit. El proyecto debe coincidir
exactamente con `ROS_PROJECT_ID`. El XML está limitado a 5 MiB; no incluyas secretos
ni salidas de pruebas. Un fallo del envío queda visible en el log de `after_script`,
pero no cambia el resultado del job de pruebas. La aplicación conserva solo conteos
y metadatos, no el XML. El token autentica al emisor; no demuestra por sí solo que
GitLab haya emitido los metadatos ni que el estado represente toda la pipeline.

La instancia sigue siendo de un solo proyecto: las vistas de archivos, auditoría,
flota y memoria usan el espacio de trabajo/servicios configurados para esa instancia.
No compartas una instalación entre proyectos con permisos distintos hasta contar con
filtrado multi-tenant en todas las rutas y fuentes.

En local (sin Docker):

```bash
npm install   # ejecuta scripts/sync-monaco.mjs para enlazar /public/vs
npm run dev -- --hostname 127.0.0.1
# http://localhost:3000
```

## Pruebas automatizadas (unitarias + E2E en navegador real)

```bash
# Pruebas unitarias de inspectores y telemetría
npm test

# Suite E2E real en Chromium (verifica 0 errores de consola/hidratación, 0 CDNs externos, Monaco local y tooltips)
BASE_URL=http://127.0.0.1:3000 node tests/e2e-browser.mjs

# Guías contextuales, navegación por teclado y avisos de privacidad/sincronización
BASE_URL=http://127.0.0.1:3000 node tests/e2e-usage-guides.mjs
```
