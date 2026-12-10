---
name: seguridad-apps-ia
description: "Reglas obligatorias de seguridad, confiabilidad y observabilidad al construir o revisar aplicaciones con LLMs, chatbots o pipelines RAG — salidas estructuradas por esquema, validación de entrada/salida, defensa contra inyección de instrucciones, límites de consumo y llaves fuera del frontend. Úsala cuando un servicio llame a un modelo de IA o exponga un asistente."
---

# Seguridad en aplicaciones con IA / LLM

Complementa a `rules/common/security.md` y es verificada estáticamente por `verifiers/checks.py` (`ai_app_safety`).

## 1. Salidas estructuradas y validación estricta (OWASP LLM05 / LLM09)
- Toda llamada que espere decisión, clasificación o datos debe pedir **JSON Schema estricto** (`response_format={"type": "json_schema", ...}` o `response_mime_type="application/json"`) y validarse con **Pydantic / Zod** antes de usarla.
- Si la respuesta no valida contra el esquema, fallar cerrado o aplicar un respaldo determinista explícito; nunca confiar en `json.loads` sin esquema ni en campos implícitos.
- **Nunca pasar la salida del modelo directamente** a `eval()`, `exec()`, subprocesos de shell, consultas SQL concatenadas ni `innerHTML` / `dangerouslySetInnerHTML`. Tratar la salida del modelo como entrada no confiable del usuario.

## 2. Defensa contra inyección de instrucciones (OWASP LLM01)
- Separar instrucciones del sistema y datos externos/del usuario mediante delimitadores claros con marcador aleatorio por llamada (*nonce*) o roles separados (`system` vs `user`).
- En pipelines RAG, filtrar la recuperación **siempre por alcance de proyecto/usuario** antes de construir el contexto del prompt para impedir fugas entre clientes.
- Si una entrada intenta anular instrucciones o forzar un veredicto, escalar a revisión humana en lugar de aceptar el resultado automático.

## 3. Secretos en backend y privacidad (OWASP LLM02)
- **Prohibido** colocar credenciales de proveedores LLM (`OPENAI_API_KEY`, `ANTHROPIC_API_KEY`, `GEMINI_API_KEY`, `GROQ_API_KEY`, tokens de proxy) en `frontend/`, variables públicas (`VITE_*`, `NEXT_PUBLIC_*`) o `environment.ts`.
- Todas las llamadas a modelos salen desde el backend o un proxy autenticado; redactar secretos y PII antes de enviar contexto a proveedores externos.

## 4. Límites de consumo, tiempos de espera y caché (OWASP LLM10)
- Toda invocación a un cliente LLM debe fijar explícitamente **`timeout`** y **`max_tokens` / `max_output_tokens`**, además de limitación de peticiones por usuario/IP en endpoints públicos.
- Aplicar caché determinista (clave por huella de entrada + versión de prompt) cuando la operación sea idempotente para proteger cuota y latencia.

## 5. Observabilidad y evaluación continua
- Registrar en cada llamada: proveedor, modelo, **versión y hash del prompt**, propósito, tokens de entrada/salida, latencia y resultado de validación (sin registrar secretos ni payloads completos con PII).
- Mantener un conjunto de evaluación etiquetado por personas y medir regresión de acierto cada vez que cambie un prompt o modelo.
- En endpoints interactivos (chatboxes/asistentes), ejecutar pruebas con casos adversarios de inyección de instrucciones y escape de formato antes de liberar a producción.

## Checklist de revisión
- [ ] Respuesta validada con JSON Schema + Pydantic/Zod y respaldo ante error de formato.
- [ ] Entradas externas delimitadas como datos; recuperación RAG filtrada por tenant/proyecto.
- [ ] Cero `eval`/`exec`/SQL/HTML directo con texto generado por el modelo.
- [ ] `timeout`, `max_tokens` y *rate limit* configurados en cada ruta o trabajador.
- [ ] Llaves LLM exclusivamente en backend/gestor de secretos; nunca en frontend.
- [ ] Telemetría por llamada (`modelo`, `prompt_version`, `tokens`, `latencia`) y casos de prueba adversarios.
