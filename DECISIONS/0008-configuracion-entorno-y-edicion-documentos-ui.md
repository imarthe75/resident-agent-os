# ADR-0008 — Configuración Segura en Caliente (`/settings`) y Edición Controlada de Documentos de Gobierno (`/editor`)

- **Fecha:** 2026-11-30
- **Estado:** Implementado

## Contexto
Al incorporar el Estudio de Acciones (`/studio`, ADR-0007) y la Auditoría Local (`/audit`), surgieron dos necesidades operativas cotidianas en `resident-ui`:
1. Configurar integraciones y credenciales (URL y token de Centinela/Preflight, API keys de LLM, host de Ollama, endpoint del sidecar Playwright y colector OTLP) sin editar `.env` ni reiniciar contenedores.
2. Modificar directamente desde la interfaz los documentos de gobierno del agente (`.agent/*`, `rules/`, `changes/`, `DECISIONS/`) dejando **explícitamente visible** qué archivos pueden modificarse y cuáles son de solo lectura.

## Decisiones
1. **Almacén de configuración cifrado fuera de Git (`src/lib/runtimeConfig.ts`, `/api/settings`, `/settings`):**
   - Los valores se guardan en `data/runtime-config.json` (modo `0600`, fuera del repositorio).
   - Las variables sensibles (`PREFLIGHT_TOKEN`, `OPENAI_API_KEY`, `ROS_LLM_API_KEY`, `ANTHROPIC_API_KEY`, `GEMINI_API_KEY`) se cifran en reposo con **AES-256-GCM** usando una clave derivada de `ROS_CONFIG_SECRET` o una clave aleatoria local `data/.config.key` (`0600`).
   - La API es estrictamente *write-only* para secretos: `GET /api/settings` nunca devuelve valores en claro, solo el origen (`ui` / `env` / `none`) y la máscara (`••••1234`).
   - `resolveRuntimeEnv(dataDir)` aplica la configuración en caliente a `aiDraftAssistant.ts`, `micro_audit.py` (`/api/audit`) y `skillActions.ts`.
   - `POST /api/settings` ofrece pruebas de conexión reales desde el backend (`centinela`, `openai_compatible`, `ollama`, `anthropic`, `gemini`, `playwright`, `otlp`).
2. **Edición segura y explícita en `/editor` (`src/lib/workspaceEditor.ts`, `PUT`/`POST /api/files`):**
   - Cada archivo listado lleva las propiedades `editable_by_policy`, `writable_on_disk`, `can_edit` y `edit_status_reason`, mostradas explícitamente como **`✎ PUEDE MODIFICARSE`** o **`🔒 SOLO LECTURA`** tanto en el árbol lateral como en la cabecera de Monaco Editor.
   - `.agent/STATE.md`, `.agent/telemetry/*` y `.agent/reviews/*` permanecen siempre en solo lectura por política; los volúmenes montados `:ro` se declaran honestamente como solo lectura en disco.
   - El editor abre bloqueado por defecto y exige pulsar **«Habilitar edición»**. Antes de guardar: valida JSON sintácticamente, bloquea patrones de secretos (claves privadas PEM, `glpat-`, `AKIA`, `ghp_`, `sk-ant-`, `sk-proj-`), crea un respaldo automático en `data/editor-backups/` (restaurable con 1 clic) y escribe de forma atómica.
   - `docker-compose.yml` monta `./rules`, `./changes` y `./DECISIONS` en lectura/escritura junto con `./.agent` y `./data`, manteniendo la raíz del repositorio (`.env`, `keys/`, código fuente) en solo lectura (`:ro`).
3. **Protección *fail-closed* para accesos remotos (`checkWriteAuthorization`):**
   - Las mutaciones (`PUT /api/settings`, `PUT/POST /api/files`) funcionan en `localhost`/`127.0.0.1` por omisión; ante cualquier host remoto (`ROS_UI_ALLOWED_HOSTS`) exigen `X-Resident-Admin-Token` igual a `ROS_UI_ADMIN_TOKEN` (si no está definido, rechazan con HTTP `403`).
4. **Telemetría y Micro-Auditoría con hash encadenado SHA-256 (*tamper-evident*):**
   - Todos los emisores de `.agent/telemetry/events.jsonl` (`agent/telemetry.py`, `scripts/hooks/telemetry-lib.js` y `resident-ui/src/lib/telemetryChain.ts`) calculan de forma idéntica e interoperable `prev_hash` (`GENESIS` en el primer eslabón) y `entry_hash = SHA-256(prev_hash + "\n" + canonical_json(record))`.
   - `verify_telemetry_chain()` (Python) y `verifyTelemetryChain()` (`GET /api/telemetry/verify` + botón **«Verificar cadena SHA-256»** en `/debug`) detectan cualquier alteración, borrado o inyección en línea exacta, tolerando eventos previos sin cadena (`LEGACY_SIN_CADENA`).
   - `scripts/micro_audit.py` añade `integrity: { algorithm: "SHA-256", prev_report_hash, report_hash }` enlazando cada reporte con la corrida anterior.

## Consecuencias
- Los equipos pueden configurar Centinela, proveedores LLM y documentos de reglas/ADRs directamente desde `resident-ui` sin exponer secretos al navegador ni sacrificar seguridad del contenedor.
