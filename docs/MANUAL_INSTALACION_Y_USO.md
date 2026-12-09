# Manual de Instalación, Prompts por Asistente y Arranque del Frontend (`resident-ui`)

Guía práctica única y autocontenida para instalar **Resident Agent OS** en un proyecto nuevo o existente, configurar cualquier asistente de IA (**Claude Code, Gemini CLI, Antigravity, Codex, Cursor, Copilot CLI, OpenCode** o cualquier cliente MCP), levantar el panel web **`resident-ui`**, y entender con honestidad qué funciona en **Linux, macOS y Windows**.

---

## 1. Preparación única del Hub (una vez por equipo o estación)

Descarga el paquete `.zip` (o clona el repositorio) en una carpeta fija fuera de tus proyectos, por ejemplo `~/tools/resident-agent-os` (Linux/macOS) o `C:\tools\resident-agent-os` (Windows):

```bash
# Linux / macOS
git clone <url-del-repo>/resident-agent-os.git ~/tools/resident-agent-os
# o descomprime el ZIP:
unzip resident-agent-os_v*.zip -d ~/tools/
```

```powershell
# Windows (PowerShell)
Expand-Archive .\resident-agent-os_v*.zip -DestinationPath C:\tools\
```

**Requisitos previos:**
- **Git**
- **Python 3.10+** (`pip install pyyaml` o `pip install -e .` para la CLI `ros` y los verificadores)
- **Node.js 18+** (para los hooks de sintaxis, compresión de salidas, mapa de código y `resident-ui`)
- **Docker / Docker Compose** *(opcional: solo si deseas levantar PostgreSQL 19 + pgvector, Valkey 9 y `resident-ui` en contenedores)*

---

## 2. Instalar Resident Agent OS en un proyecto

### Opción A — Instalación guiada por el agente (recomendada)

1. Crea una rama en tu proyecto (`git checkout -b chore/agent-os`).
2. Abre tu asistente (**Claude Code, Gemini CLI, Antigravity, Codex, Cursor, Copilot o OpenCode**) en la raíz del proyecto.
3. Pégale uno de estos prompts:

**Para un proyecto NUEVO desde cero:**
> Lee `<ruta>/resident-agent-os/commands/new-project.md` y `<ruta>/resident-agent-os/INSTALAR.md`. Crea la base del proyecto con las últimas versiones estables compatibles (`scripts/latest_versions.py` y `scripts/outdated_dependencies.py --strict`), instala Resident Agent OS sin sobrescribir archivos propios y al terminar corre `python3 verifiers/run.py` y entrégame el reporte.

**Para un proyecto EXISTENTE:**
> Lee `<ruta>/resident-agent-os/INSTALAR.md` y síguelo paso a paso para instalar Resident Agent OS en este proyecto. No hagas commit ni push; al terminar entrégame el reporte de conflictos, dependencias atrasadas y salida de `verifiers/run.py`.

El agente debe inventariar las skills existentes, comparar sus archivos con la distribución y revisar su contenido frente a los estándares
aplicables. La herramienta `scripts/compare_project_skills.py` no certifica cumplimiento: las equivalencias no detectadas y las reglas que
no puedan verificarse quedan **NO EVALUADAS**. Se propone conservar, combinar o reemplazar cada skill y se espera aprobación antes de
cambiarla; la sincronización de proyecciones puede sobrescribir archivos y requiere revisar los conflictos primero.

*(Si tu organización usa una capa propia sobre este framework —p. ej. un kit corporativo con su metodología y reglas—, instálala después siguiendo su propio `INSTALAR.md`.)*

### Opción B — Por CLI unificada `ros` (agnóstica al proveedor de IA)

```bash
# 1. Instalar la CLI `ros` (una sola vez en tu entorno/venv)
pip install -e ~/tools/resident-agent-os

# 2. Previsualizar y aplicar la configuración de hosts de IA en tu proyecto
#    Hosts soportados: claude | gemini | antigravity | codex | cursor | copilot | opencode | generic | all
ros init-host --host all --target /ruta/a/tu-proyecto --dry-run
ros init-host --host all --target /ruta/a/tu-proyecto

# 3. Verificar estado de Python, Node, hooks, MCP, umbrales y conexiones opcionales
cd /ruta/a/tu-proyecto
ros doctor
```

En Windows PowerShell usa `python -m agent` si `ros` no está en `PATH`:
```powershell
python -m agent init-host --host all --target C:\proyectos\mi-app --dry-run
python -m agent doctor
```

---

## 3. Cómo conectar cada asistente de IA y el servidor MCP local

Resident Agent OS es **agnóstico al proveedor**: no te ata a Claude ni a Gemini.

| Asistente / Host | Archivos que lee tras instalar | Conexión MCP local (`ros mcp`) |
| :--- | :--- | :--- |
| **Claude Code** | `CLAUDE.md` → `AGENTS.md`, `.claude/skills/`, `.claude/agents/`, `.claude/commands/`, `.claude/settings.json` (hooks + `statusLine`) | Usa `.mcp.json` generado por `ros init-host` (plantilla en `templates/mcp/mcp.json.example`) |
| **Gemini CLI** | `.gemini/settings.json` (le indica leer `AGENTS.md`) + `.agents/skills/` | Configura `mcpServers` apuntando a `python3 -m agent mcp` |
| **Antigravity** | `AGENTS.md` + `.agents/skills/` | Configura el servidor MCP stdio con `python3 -m agent mcp` |
| **Codex / Cursor / Copilot CLI / OpenCode** | `AGENTS.md` + `.agents/skills/` (+ `.cursor/rules/` o `.github/copilot-instructions.md` si aplica) | Mismo bloque JSON stdio de `templates/mcp/mcp.json.example` |

**Proxy MCP opcional para servidores de terceros ruidosos:** si conectas otros servidores MCP que devuelven salidas gigantes, envuélvelos con `python3 -m agent mcp-proxy -- <comando del servidor>` para acotar resultados sin truncar lecturas ni ediciones de archivos.

### Estructura de carpetas SSOT y ruteo de modelos entre hosts
Para evitar duplicados manuales entre `.agent/`, `.agents/` y `.claude/`:
- **`.agent/`** guarda solo estado y políticas del proyecto (`STATE.md`, `SPECS.md`, `thresholds.json`, `path-rules.json`, **`model-routing.json`**, `telemetry/`).
- **`agents/`, `commands/`, `rules/`, `contexts/`, `verifiers/`, `scripts/`** en la raíz son la fuente única compartida por todos los asistentes.
- **`.agents/skills/`** es la fuente única de skills en proyectos instalados (estándar abierto leído por Antigravity, Gemini CLI, Codex, Cursor y OpenCode).
- **`.claude/{agents,commands,skills}/`** es una proyección generada — **nunca se edita a mano**. Mantén todo sincronizado (inyectando `model: haiku|sonnet|opus` en `.claude/agents/*.md` desde `.agent/model-routing.json`) con:
```bash
ros sync-hosts --target .          # sincroniza en modo copy (compatible con Linux, macOS, Windows y Docker)
ros sync-hosts --target . --check  # detecta deriva en CI o antes de un MR
ros route --agent general-purpose --task business-logic --provider antigravity
```
Cualquier asistente conectado por MCP también puede consultar la herramienta **`ros_resolve_model`** para elegir el nivel (`fast`, `balanced`, `reasoning`) y modelo exacto de su proveedor sin adivinar.

**Prompt recomendado al abrir una sesión de trabajo:**
> Lee `AGENTS.md` y `.agent/STATE.md`. Vamos a trabajar en `[describe tu tarea o requisito RF-xxx]`. Aplica las reglas obligatorias y las skills del stack que corresponda; antes de declarar terminado corre las pruebas, `python3 verifiers/run.py` y `ros thresholds`.

---

## 4. Cómo levantar y ver el frontend del agente (`resident-ui`)

La arquitectura es **Hub-and-Spoke**: levantas **una sola instancia** del panel (`resident-ui`) y opcionalmente PostgreSQL 19 (`pgvector`) + Valkey 9, y observas un proyecto específico o toda tu flota (`/fleet` y `/memory?project=<project_id>`).

### Opción 1 — Con Docker Compose (PostgreSQL 19 + Valkey 9 + Frontend)

Desde la raíz de `resident-agent-os`:

```bash
# Linux / macOS
cd ~/tools/resident-agent-os
mkdir -p data
echo "POSTGRES_PASSWORD=pon_una_clave_local_segura" > .env
docker compose up -d --build agent-cache agent-db resident-ui
```

```powershell
# Windows (PowerShell con Docker Desktop)
cd C:\tools\resident-agent-os
Set-Content -Path .env -Value "POSTGRES_PASSWORD=pon_una_clave_local_segura"
docker compose up -d --build agent-cache agent-db resident-ui
```

Abre en tu navegador: **`http://localhost:3000`**

> **Opcional — Sidecar de capturas reproducibles (`/studio` → Manuales):** `resident-ui` se mantiene ligero sin Chromium integrado. Si deseas ejecutar capturas automáticas de manuales (`capturar.js`) directamente desde el botón de `/studio`, activa el perfil opcional de Playwright:
> ```bash
> docker compose --profile screenshots up -d --build agent-browser
> ```
> El panel detecta automáticamente el sidecar (`ws://agent-browser:9222/playwright`) y cambia su estado a `SIDECAR ACTIVO`. Para aplicaciones que requieran login interactivo (OIDC/MFA), corre `--login` una vez en tu máquina host para generar `sesion.local.json`.

### Opción 2 — Solo el frontend en local (sin Docker, apuntando directo a tu proyecto)

```bash
# Linux / macOS
cd ~/tools/resident-agent-os/resident-ui
npm install
AGENT_DIR=/ruta/a/tu-proyecto/.agent \
WORKSPACE_ROOT=/ruta/a/tu-proyecto \
DATA_DIR=~/tools/resident-agent-os/data \
npm run dev
```

```powershell
# Windows (PowerShell)
cd C:\tools\resident-agent-os\resident-ui
npm install
$env:AGENT_DIR="C:\proyectos\mi-app\.agent"
$env:WORKSPACE_ROOT="C:\proyectos\mi-app"
$env:DATA_DIR="C:\tools\resident-agent-os\data"
npm run dev
```

Abre en tu navegador: **`http://localhost:3000`**

*(Si Valkey o PostgreSQL están apagados, el panel nunca falla ni inventa métricas: declara honestamente `DESCONECTADO` o `SIN_DATOS`.)*

### Qué muestra cada pantalla de `resident-ui`

| Ruta | Qué muestra |
| :--- | :--- |
| `/roles` | Vistas de gestión, análisis, QA, DBA, seguridad, operaciones y arquitectura. Viewer consulta; Editor además ejecuta auditorías/verificadores y edita especificaciones; Admin accede a memoria, flota, configuración y archivos. La evidencia indica su fuente y límites. |
| `/dashboard` | Estado vivo (`STATE.md`), traza de las 11 fases del bucle, **stream SSE en tiempo real** con filtros y exportación JSONL, las 4 señales de producción, ahorro real de tokens por hooks e historial seleccionable de sesiones. |
| `/fleet` | Estado multi-repositorio (deriva del framework, verificadores, dependencias y telemetría) generado con `ros fleet --roots /ruta/a/repos --out data/fleet-status.json`. |
| `/gates` | Compuertas y verificadores (`verifiers/run.py`), ejecución controlada bajo demanda, rutas públicas justificadas (`.agent/public-routes.txt`), compuertas de etapa (`.agent/gates/*.yml`) y salud de dependencias (`.agent/versions-policy.json` + `data/outdated-dependencies.json`). |
| `/audit` | Auditoría Local de Estándares (`ros audit`): indica qué módulo, archivo y línea incumple Seguridad, Desarrollo/BD, Accesibilidad WCAG, Documentación y Manuales, CMMI v3.0, ISO 27001 y la metodología de entrega del proyecto (con los nombres de la organización si instala `.agent/micro-audit-profile.json`), con guía de remediación y prompt copiable. |
| `/studio` | **Acciones y Generadores de Skills:** descubrimiento vía `ui-action.json` para generar entregables de metodología (`.docx`), manuales de usuario (`.docx` + hoja PQA + capturas reproducibles vía sidecar opcional `agent-browser`), temas con validación WCAG AA, auditorías Excel (`.xlsx`), 8 operaciones del framework y borrador híbrido asistido por IA. |
| `/capabilities` | Catálogo buscable de skills (`SKILL.md`), comandos slash (`commands/*.md`) y reglas activadas por ruta (`.agent/path-rules.json`), con acceso directo a `/studio` en skills ejecutables y generador de encargos IA en skills consultivas. |
| `/editor` | Explorador y editor controlado con Monaco Editor 100% local (`/vs`) para `.agent/`, `rules/`, `changes/` y `DECISIONS/`: indica explícitamente qué archivos **pueden modificarse** (`EDITABLE`) y cuáles son **solo lectura** (`STATE.md` o volúmenes `:ro`), con desbloqueo manual, validación JSON/secretos y respaldos automáticos restaurables. |
| `/specs` | Lectura y guardado atómico de `.agent/SPECS.md`, trazabilidad con `docs/specs/*/spec.md` y registro de decisiones técnicas (`.agent/decisions.json` + ADRs en `DECISIONS/`). |
| `/memory` | Claves reales de Valkey (`SCAN`) y recuerdos/resúmenes en PostgreSQL filtrables por `project_id` global. |
| `/debug` | Sonda de disponibilidad (`/api/health/ready`), diagnóstico del entorno (`ros doctor`, hosts de IA y deriva SSOT `.agents/` → `.claude/`), tabla de ruteo de subagentes/modelos, errores recientes y heurísticas. |
| `/settings` | **Configuración del Entorno:** gestiona en caliente URL/token del escáner de preflight (`PREFLIGHT_URL`), API keys de LLM (cifradas AES-256-GCM en `data/runtime-config.json`, nunca expuestas en claro), endpoint de Playwright y OTLP, con pruebas de conexión en vivo. |

La barra lateral lee la versión de Resident instalada en el proyecto desde `agent/version.py`; no usa el archivo `VERSION` del proyecto.
Si falta o es inválido, muestra «versión no disponible» en vez de adivinar.

En `/studio`, los iconos «?» de las pestañas y de cada operación explican su
alcance y sus parámetros. Las guías desplegables explican entradas, requisitos y
efectos en metodología, manuales, temas y el asistente de redacción. En
`/editor`, `/capabilities`, `/audit`, `/gates`, `/fleet`, `/specs`, `/settings`, `/debug`
y la consola de telemetría hay guías para sus controles. Revisa qué información
está autorizada antes de enviarla a un
proveedor externo. Si «Validar Cabeceras de Prompts» indica que falta
`scripts/check_prompts.py`, copia ese archivo desde la misma versión del
framework o actualiza el kit instalado, sin sobrescribir cambios del proyecto.
La acción valida los prompts del proyecto, no su calidad ni seguridad.
Si no hay archivos de prompt (aparte de `README.md`), informa `NO EVALUADO`
y devuelve código 2; una fecha de revisión debe existir en el calendario.

En `/studio` → Seguridad, la auditoría sin escáner requiere un `hallazgos.json`
preparado tras revisar el código; no ejecuta la revisión por sí sola. Para
consolidar, normaliza un SARIF y usa el JSON resultante para generar el libro
de triage; este produce `matriz.json` para la matriz SLA. Revisa las
clasificaciones, los responsables y los parámetros de ejemplo antes de entregar.
Los JSON no se transfieren automáticamente entre los pasos de la pantalla.

La traza del dashboard muestra únicamente fases con eventos del ciclo de
Resident en `.agent/telemetry/events.jsonl`. Una acción del Studio o un hook
puede generar una sesión sin fases del ciclo; «sin registro» no significa que
una fase esté pendiente ni demuestra que se haya ejecutado.

En `/debug`, «Editar modelo por nivel y proveedor» cambia una entrada de
`.agent/model-routing.json` y conserva un respaldo del archivo. Las opciones del
desplegable provienen de la configuración existente; también se puede escribir
un identificador. No se comprueba su disponibilidad ni las condiciones de uso
del proveedor. El cambio afecta a todos los agentes y tareas de ese nivel.
Para proyectarlo a los agentes de Claude se ejecuta manualmente
`python3 scripts/sync_agent_dirs.py --target . --only agents`. La escritura
usa la misma autorización que el editor de archivos.

Para mostrar una ejecución local en la vista QA, genera un reporte JUnit UTF-8 en
`data/qa/junit.xml`; solo se muestran conteos. Para enviar un resultado CI, configura
`ROS_PROJECT_ID` y `ROS_CI_INGEST_TOKEN` en el servidor, y las variables protegidas
`ROS_PROJECT_ID`, `ROS_CI_INGEST_TOKEN` y `ROS_CI_INGEST_URL` en GitLab. En el job,
añade `after_script: - python3 scripts/send_ci_junit.py --junit junit.xml`; el emisor
usa `CI_JOB_STATUS` para registrar el resultado final del job incluso si fallan las
pruebas, y rechaza destinos HTTP remotos o redirecciones. La ingesta valida el tamaño
y la estructura XML, no conserva el XML ni salidas de casos, deduplica por pipeline y
elimina registros vencidos al leer o recibir nueva evidencia. El fallo del envío se
registra en `after_script`, pero no cambia el resultado del job. El token acredita al
emisor; no consulta GitLab para validar independientemente el pipeline ni el estado de
la pipeline completa.

#### Autenticación OIDC para una instalación compartida

El modo local de Compose solo admite loopback y no debe exponerse en red. Para habilitar
usuarios, configura `ROS_AUTH_MODE=oidc`, `ROS_AUTH_BASE_URL` HTTPS, un emisor OIDC HTTPS,
un cliente confidencial Authorization Code + PKCE, `ROS_AUTH_SESSION_SECRET` aleatorio
(mínimo 32 bytes), los claims de rol/proyecto y `ROS_PROJECT_ID`. El callback de OIDC es
`<ROS_AUTH_BASE_URL>/api/auth/callback`. El claim de rol se traduce con
`ROS_OIDC_ROLE_MAP` a `viewer`, `editor` o `admin`; el claim de proyecto debe incluir el
identificador exacto configurado. La sesión usa cookie `HttpOnly`, `SameSite=Lax`,
`Secure` en HTTPS y vence entre 5 minutos y 8 horas.

Configura `ROS_UI_ALLOWED_HOSTS` con el hostname del proxy y no publiques el puerto de
Next.js directamente. Las operaciones de escritura sobre configuración y archivos
conservan también `ROS_UI_ADMIN_TOKEN` como protección adicional remota.

La autorización actual es por rol y con una instalación ligada a **un solo proyecto**.
Aunque memoria valida el filtro de proyecto, varias fuentes (archivos, auditoría, flota,
telemetría y QA) son propias del workspace configurado. No uses una misma instancia
para organizaciones/proyectos con permisos distintos: falta aislamiento multi-tenant
completo en todas las rutas y servicios.

**Seguridad (`hostguard`, CSP y activos 100% locales):** `resident-ui` valida la cabecera `Host` contra `localhost`, `127.0.0.1`, `[::1]` y `resident-ui` (responde `403` ante otros hosts para prevenir DNS-rebinding), añade cabeceras CSP (`'unsafe-eval'` solo en `NODE_ENV !== "production"`, prohibido en producción), monta `.agent` y `data` fuera de `/app` (`/workspace/.agent` y `/workspace/data`) para evitar que Turbopack/Tailwind v4 escaneen volúmenes de BD, y sirve Monaco Editor 100% en local desde `/vs` sin peticiones a CDNs externos. Si lo despliegas en una intranet, agrega el hostname en `ROS_UI_ALLOWED_HOSTS=mi-host.interno` detrás de un proxy con autenticación.

---

## 5. Compatibilidad por sistema operativo (Linux, macOS y Windows)

Matriz verificada directamente contra el código del repositorio:

| Componente | Linux | macOS | Windows (nativo: PowerShell + Git Bash) | Windows (WSL2) |
| :--- | :---: | :---: | :---: | :---: |
| CLI `ros` (`agent/cli.py`), `review-prepare`, `relocate`, `thresholds`, `fleet` | Nativo | Nativo | Nativo (`python -m agent ...`) | Nativo |
| Servidor MCP local (`ros mcp`) y `mcp-proxy` | Nativo | Nativo | Nativo | Nativo |
| Verificadores (`python verifiers/run.py`) | Nativo | Nativo | Nativo | Nativo |
| Frontend `resident-ui` (local o Docker Compose) | Nativo | Nativo | Nativo (`npm run dev` / Docker Desktop) | Nativo |
| Hooks Node principales (`post-edit`, `compress-output`, `command-filters`, `pre-compact`, `session-end`, `codebase-map`) | Nativo | Nativo | Nativo (usa `path.join`, `os.tmpdir()` y `process.execPath`) | Nativo |
| Hook `statusline.sh` (`.claude/settings.json`) | Nativo | Nativo | Requiere **Git Bash** (Claude Code en Windows lo usa por defecto; fallback `python3`/`python`) | Nativo |
| Hook `run-filtered.js` (filtra comandos fallidos `exit ≠ 0`) | Nativo (`-- bash -c`) | Nativo (`-- bash -c`) | **Nativo** (`--b64 <base64>` + `spawnSync(..., { shell: true })`, sin choques de comillas) | Nativo |
| Pruebas aisladas sin red ni credenciales heredadas | `scripts/sandboxed-tests.sh` (`srt`/`bwrap`) o `scripts/sandboxed_tests.py` (Docker) | `scripts/sandboxed-tests.sh` (`srt`) o `scripts/sandboxed_tests.py` (Docker) | **Nativo con Docker Desktop:** `python scripts/sandboxed_tests.py --image <img-py> --node-image node:26-alpine` (`--network none --read-only`) | Ambos (`.sh` y `.py`) |

**Recomendación en Windows:**
- **Windows nativo** (PowerShell + Git Bash + Docker Desktop) ya soporta **todo el framework**: `ros`, servidor MCP, `mcp-proxy`, verificadores, todos los hooks incluido `run-filtered.js`, `resident-ui` y pruebas aisladas con `scripts/sandboxed_tests.py --network none`.
- **WSL2 (Ubuntu)** sigue siendo ideal si prefieres usar `scripts/sandboxed-tests.sh` con `bubblewrap` sin Docker.

---

## 6. Referencias relacionadas
- [`INSTALAR.md`](../INSTALAR.md) — instrucciones paso a paso que ejecuta el agente al instalar.
- [`RESIDENT_AGENT_OS_QUICKSTART.md`](../RESIDENT_AGENT_OS_QUICKSTART.md) — inicio rápido orientado a desarrollo con `ResidentAgentLoop`.
- [`resident-ui/README.md`](../resident-ui/README.md) — endpoints `/api/*` y variables de entorno del panel.
- [`docs/GUIA_POR_ROL.md`](GUIA_POR_ROL.md) — flujo de trabajo por rol (Dev, LP/PM, QA, Seguridad).
