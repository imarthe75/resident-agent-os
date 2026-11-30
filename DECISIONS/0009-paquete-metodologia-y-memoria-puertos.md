# 0009 — Paquete de metodología por proyecto y memoria con puertos configurables

- **Estado:** Aceptada (v1.0.11)
- **Contexto:** (1) Generar los entregables uno a uno no escala. (2) `ros memory` fallaba en proyectos sin Git cuando otro PostgreSQL ocupaba 5432 y mostraba un error opaco.
- **Decisión:**
  1. `methodologyBatch.ts` detecta hechos verificables del repositorio y aplica reglas de aplicabilidad por plantilla; genera `.docx` BORRADOR y un índice con pendientes. Nunca rellena secciones `Llena: persona`. El conjunto con contrato JSON entrega esqueletos, no documentos.
  2. `agent/env.py` carga `.env` sin sobrescribir el shell y resuelve `POSTGRES_HOST_PORT`/`VALKEY_HOST_PORT` solo para hosts locales; compose publica `127.0.0.1:${…_HOST_PORT:-defecto}`.
- **Consecuencias:** el usuario revisa y completa los pendientes antes de entregar; los puertos por defecto no cambian; se eliminan `container_name` fijos.
