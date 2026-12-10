# Guía de mejoras recomendadas para starters corporativos

Documento de referencia para equipos que mantienen plantillas (*starters*) de Spring Boot, FastAPI, Angular y PostgreSQL. Reúne controles ejecutables, endurecimiento de base de datos, pruebas reales, prácticas de operación y lineamientos para aplicaciones con modelos de lenguaje (IA / LLM).

> **Alcance:** guía propositiva basada en la documentación vigente y herramientas del framework. Antes de abrir un cambio sobre un *starter*, valida cada punto contra su código fuente real.

---

## 1. Controles ejecutables (sustituir listas en prosa por código que falla en CI)

Un control documentado pero sin script ejecutable termina degradándose. Todo control nuevo debe incluir su propia prueba negativa (*autoprueba*) que demuestre que rechaza un ejemplo defectuoso:

| Control | Herramienta en `resident-agent-os` | Qué previene | Aplicación recomendada en starters |
|---|---|---|---|
| **Compuerta única de terminado** | `scripts/quality_gate.py --completo` + `templates/quality-gate/` | Que cada desarrollador o agente defina «terminado» de forma distinta | Configurar `.agent/quality-gate.json` con los comandos reales de prueba y build, conectado al hook local y al pipeline CI. |
| **Autorización de función además de objeto (BFLA)** | Verificador `endpoints_function_authz` + `.agent/authz.json` | Endpoints mutantes que validan pertenencia del recurso pero omiten validar el rol/permiso de función | Incorporar el guard/anotación de permiso desde la primera plantilla de controlador (`@PreAuthorize` en Spring; `Depends(require_role)` en FastAPI). |
| **SQL nativo validado con `EXPLAIN`** | `scripts/validate_sql_schema.py` | Consultas nativas contra columnas o tablas inexistentes que compilan y pasan pruebas con mocks | Ejecutar contra la base desechable de pruebas en CI cuando el servicio use `@Query(nativeQuery = true)`, `JdbcTemplate` o SQL crudo. |
| **`ON CONFLICT` respaldado por restricción única real** | Verificador `on_conflict_unique` | `INSERT ... ON CONFLICT (...)` sobre columnas sin índice `UNIQUE`/`PK` (o sin clave de partición en tablas particionadas) | Verificar toda migración SQL/Liquibase nueva antes de fusionar. |
| **Barrido de escritura con payloads vacíos e IDs inexistentes** | `scripts/smoke_write_sweep.py` | Respuestas `500` no controladas ante `{}` o falsos éxitos `200`/`204` cuando se actualiza/elimina un UUID inexistente | Ejecutar en CI contra el servicio levantado en entorno efímero y OpenAPI local. |
| **Regla de verificación negativa para todo guardarraíl** | Regla de revisión en `receta-de-proyecto` y `lessons.md` (#11, #13) | `CHECK` constraints, triggers o reglas de compuerta que aplican sin rechazar escrituras inválidas | Toda restricción nueva se verifica intentando explícitamente la escritura o payload que debe fallar. |

---

## 2. Base de datos PostgreSQL y migraciones

El instalador único vigente del estándar vive en `sql/auditoria_estandar_completo.sql` (documentado en `sql/AUDITORIA_LEEME.md` y la skill `postgres-audit`):

- **Auditoría en dos niveles y bitácora SHA-256 verificable:**
  - Trigger liviano `audit_biu` en todas las tablas de negocio y trigger `audit_aiud` en tablas sensibles, con bitácora particionada encadenada por SHA-256 (`auditoria.fn_verificar_cadena()`).
  - **Reconciliación tabla vs. bitácora:** ejecutar periódicamente `SELECT * FROM auditoria.fn_reconciliar_tabla('<esquema>', '<tabla>');` para detectar alteraciones directas fuera de triggers.
- **GUC transaccional para usuario real (`app.current_user`):**
  - Con *connection pooling* o PgBouncer, fijar `SELECT set_config('app.current_user', :usuario, true);` al inicio de cada transacción de escritura (desde aspecto/interceptor JPA o dependencia FastAPI). Sin esto, `usuario_modificacion` queda registrado con el usuario técnico del pool.
- **Unicidad en tablas particionadas por trigger:**
  - PostgreSQL no permite crear un índice `UNIQUE` que omita la clave de partición; cuando la unicidad de negocio no la incluye, implementarla con función/trigger y validarla intentando insertar un duplicado.
- **Inmutabilidad de changesets aplicados en Liquibase:**
  - Prohibido modificar un *changeset* ya ejecutado fuera de desarrollo local; cualquier corrección va en un nuevo *changeset* aditivo (solo usar `validCheckSum` en casos explícitamente justificados y documentados).

---

## 3. Pruebas reales y aislamiento

- **Arnés de integración con PostgreSQL real (Testcontainers):**
  - Reemplazar las plantillas de «repositorio simulado en memoria» por pruebas con **Testcontainers PostgreSQL** (`@ServiceConnection` en Spring Boot, BD efímera en FastAPI) y seguridad/JWT firmados localmente, manteniendo H2 fuera de las pruebas SQL.
- **Control positivo obligatorio en pruebas de autorización:**
  - Una compuerta mal configurada que niega a todo mundo pasa pruebas de `401`/`403` sin servir. Todo endpoint probado debe incluir **401 sin token**, **403 con rol sin permiso**, **404 sobre recurso ajeno** y **2xx con el rol autorizado atravesando**.
- **Limpieza obligatoria contra ambientes compartidos:**
  - Toda prueba o barrido contra un ambiente compartido/QA debe usar datos identificables y ejecutar limpieza/purga como parte de la propia ejecución.

---

## 4. Operación, despliegue y flujo de trabajo

- **Respaldo y rollback reales de imágenes:**
  - En hosts con almacén `containerd`, etiquetar una imagen (`docker tag`) antes de reconstruir no la protege frente a la recolección de basura. Usar `git revert` + reconstrucción o respaldar la imagen en disco con `scripts/image_snapshot.sh guardar <imagen> <motivo>` (`docker save` con verificación SHA-256).
- **Reconstruir no es desplegar:**
  - Tras recrear un contenedor (`docker compose up -d`), comprobar por ID de imagen ejecutándose y mediante una petición HTTP real al servicio (nunca asumir despliegue solo porque terminó el `build`).
- **No silenciar errores en pipelines ni scripts:**
  - Prohibido encadenar builds con `||` o evaluar `$?` después de un *pipe* sin `set -o pipefail`.
- **Prefijo de ruta único por backend:**
  - Cuando coexistan más de un backend detrás del mismo proxy inverso, cada prefijo debe pertenecer a un solo servicio y verificarse por huella de respuesta.
- **Sincronización única de instrucciones para agentes:**
  - Mantener `.agents/` y `skills/` como fuente única, proyectada hacia `.claude/` y demás asistentes, verificando en CI con `python3 scripts/sync_agent_dirs.py --check`.
- **Cero credenciales en archivos versionados:**
  - Sustituir cualquier contraseña o token de ejemplo en `README.md`, `application*.properties` o `.env.example` por marcadores vacíos o variables de entorno.

---

## 5. Seguridad específica en APIs, proxies y aplicaciones con IA (LLM)

- **Endurecimiento perimetral e HTTP:**
  - Cabeceras obligatorias en proxy/nginx (`Strict-Transport-Security`, `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, `Referrer-Policy`), `TrustedHostMiddleware` en FastAPI, limitación de peticiones por IP (considerando espaciado en pruebas automatizadas) y `GlobalExceptionHandler` que mapee rutas inexistentes a `404` y conflictos de integridad a `409`/`422` en lugar de `500`.
- **Datos personales y diccionario desde SQL:**
  - Mantener clasificación explícita en `.agent/personal-data.json` + validación con `verifiers/personal_data.py` y generación del diccionario desde SQL (`scripts/data_dictionary.py`).
- **Lineamientos para aplicaciones o módulos que integren IA / LLM (detalle en la skill `seguridad-apps-ia`):**
  1. **Salidas estructuradas y validación E/S:** exigir `json_schema` / DTO estricto (Pydantic/Zod) en la respuesta del modelo; si no valida, fallar cerrado o usar respaldo determinista.
  2. **Defensa contra inyección de instrucciones:** delimitar todo contenido del usuario o externo como datos no confiables; nunca concatenar entrada de usuario sin fronteras dentro de instrucciones del sistema.
  3. **Cero ejecución directa de salida del modelo:** nunca pasar texto generado por un LLM a `eval()`, `exec()`, consultas SQL concatenadas, comandos de shell ni `innerHTML`/`dangerouslySetInnerHTML`.
  4. **Límites de consumo y tiempos de espera:** fijar siempre `timeout` y `max_tokens` / `max_output_tokens` explícitos, más caché por huella + hash de prompt cuando aplique.
  5. **Llaves fuera del navegador y observabilidad:** nunca exponer API keys en `frontend/`; registrar modelo, versión de prompt, propósito, latencia y consumo por llamada.
  6. **Evaluación continua y pruebas adversarias:** mantener un conjunto fijo de casos etiquetados por personas para medir acierto al cambiar modelo/prompt y probar endpoints de chat con casos de inyección antes de pasar a producción.
