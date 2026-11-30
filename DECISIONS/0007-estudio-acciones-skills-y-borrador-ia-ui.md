# ADR-0007 — Estudio de Acciones de Skills, Ejecutor Declarativo y Borrador Asistido por IA en `resident-ui`

- **Fecha:** 2026-11-30
- **Estado:** Implementado

## Contexto
`resident-ui` permitía observar el estado del agente, correr verificadores (`/gates`) y ejecutar la micro-auditoría local (`/audit`), mientras que `/capabilities` listaba las skills en solo lectura. Sin embargo, muchas skills del framework y de capas organizacionales ya incluyen generadores deterministas de alto valor (entregables de metodología en `.docx`, manuales de usuario con hoja PQA, generación de temas WCAG AA, consolidación de auditorías en Excel `.xlsx`, validación de hallazgos) y utilidades operativas (`codebase-map.js`, `ponytail_audit.py`, `review-prepare`, `sync_agent_dirs.py`, `patch_validator.py`, `check_thresholds.py`, `check_prompts.py`) que obligaban al usuario a acudir a la terminal.

Además, el framework debe permanecer **100% genérico**: ninguna capa organizacional (como plantillas o códigos de una metodología propia) puede quedar fija en el código de `resident-ui`.

## Decisiones
1. **Registro declarativo por skill (`ui-action.json`):**
   - Cada skill ejecutable declara en `skills/<nombre>/ui-action.json` sus acciones permitidas, runtime (`node_esm`, `node_cjs`, `python`), dependencias requeridas (`node`, `python3`, `npm:*`, `py:*`), carpetas de plantillas/esquemas/ejemplos y si admite borrador asistido por IA.
   - `resident-ui` descubre automáticamente qué skills están instaladas en `.agents/skills/` o `skills/`: funciona igual en `resident-agent-os` puro (`metodologia-entrega`, `manuales-usuario`, `theming-tokens`, `auditoria-codigo`, `consolidacion-auditorias-seguridad`) y con cualquier capa organizacional que aporte sus propios `ui-action.json`.
2. **Ejecución determinista segura y aislamiento de artefactos (`src/lib/skillActions.ts`, `scripts/esm-node-path.mjs`):**
   - Lista blanca estricta de acciones sin `shell: true`; todas las rutas de entrada quedan confinadas al workspace/data y rechazan archivos sensibles (`.env`, claves privadas).
   - Todos los artefactos generados (`.docx`, `.xlsx`, `.css`, `.ts`, `.md`, `.csv`, `.json`) se guardan exclusivamente en `data/generated/<run_id>/` (nunca en `public/`) y se descargan vía `/api/artifacts/[runId]/[...file]` con validación anti path-traversal.
   - Para ejecutar scripts ESM desde `/workspace:ro` sin instalar `node_modules` dentro del repositorio auditado, se añade el cargador `--import scripts/esm-node-path.mjs` usando `module.registerHooks` de Node 26.
   - Si falta una dependencia opcional (por ejemplo `playwright-core`), la UI declara explícitamente `FALTA: npm:playwright-core` con el comando de instalación.
3. **Borrador asistido por IA en 2 modos (`src/lib/aiDraftAssistant.ts`, `/api/skills/ai-draft`):**
   - **Modo encargo (`mode: "prompt"`):** siempre disponible sin claves de API; construye el prompt estructurado con el contrato/esquema real de la skill, archivos de contexto y lista de campos de decisión humana (`humano` / `humano-declarado`) que nunca deben inventarse.
   - **Modo LLM directo (`mode: "execute"`):** si se configura un proveedor en variables de entorno (`OPENAI_API_KEY`/`ROS_LLM_BASE_URL`, `OLLAMA_HOST`, `ANTHROPIC_API_KEY` o `GEMINI_API_KEY`), realiza la llamada HTTP real, registra telemetría en `.agent/telemetry/events.jsonl` y carga el borrador en el editor para revisión humana antes de invocar el render determinista. Si no hay proveedor configurado, responde honestamente `NO_CONFIGURADO` sin simular contenido.
4. **Nuevas rutas y superficies de UI:**
   - Nueva pestaña `/studio` (**Acciones y Generadores**) con 6 sub-vistas: Metodología, Manuales, Temas WCAG, Seguridad y Excel, Operación y Artefactos Generados.
   - En `/capabilities`, las skills con `ui-action.json` enlazan directamente a `/studio`, y las skills guiadas por IA permiten armar un encargo estructurado desde su tarjeta.
   - En `/debug`, botones rápidos para comprobar deriva SSOT (`sync_hosts --check`) y evaluar umbrales (`check_thresholds`).
5. **Sidecar opcional de capturas Playwright (`profiles: ["screenshots"]`, `resident-ui/Dockerfile.browser`):**
   - `resident-ui` NO incluye Chromium en su imagen base (se mantiene sobre `node:26-alpine` ligero y con menor superficie de ataque), incorporando únicamente el cliente ligero `playwright-core` (~2 MB, sin descargar navegadores).
   - Quien necesite tomar capturas reproducibles desde `/studio` (Paso 4 de Manuales) levanta el servicio opcional `agent-browser` (`mcr.microsoft.com/playwright:v1.65.1-noble`, usuario no-root `pwuser`, `shm_size: 1gb`) con `docker compose --profile screenshots up -d --build agent-browser`.
   - `capturar.js` soporta `PLAYWRIGHT_WS_ENDPOINT` (`--ws`), `--url`, `--out` y `--sin-sesion` para conectarse vía `chromium.connect(...)` sin perder compatibilidad con ejecución local en host (necesaria para `--login` interactivo).

## Consecuencias
- El contenedor `resident-ui` incorpora `docx`, `ajv`, `js-yaml`, `playwright-core` (npm) y `py3-openpyxl`, `py3-xlsxwriter` (Alpine) para habilitar de serie todos los generadores de documentos y hojas de cálculo sin engordar la imagen base con navegadores pesados.
- El panel `/studio` sondea la disponibilidad real del sidecar (`probeBrowserSidecar()`) y muestra `SIDECAR ACTIVO` o `SIDECAR APAGADO (opcional)` con el comando exacto de arranque.
- La separación estricta «IA redacta datos → humano revisa → script determinista genera el entregable oficial» se preserva íntegra también en la interfaz gráfica.
