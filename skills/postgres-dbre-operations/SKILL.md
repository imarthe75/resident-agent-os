---
name: postgres-dbre-operations
description: "Guía operativa para Senior DBRE y DBA en PostgreSQL 18+ en producción: internals (MVCC, WAL, autovacuum, bloat, XID wraparound, locks), migraciones zero-downtime DDL, PgPool-II/PgBouncer, replicación física y lógica, upgrades mayores, PITR con RTO/RPO, SLI/SLO Prometheus y triage Linux. Úsala al revisar migraciones, diagnosticar lentitud o planear confiabilidad DR."
---

# Skill: Operación DBRE en PostgreSQL (Confiabilidad, Internals y DR)

Estándar de ingeniería de confiabilidad para bases de datos PostgreSQL en producción, alineado con `rules/postgres/rules.md` y el modelo operativo SRE.

## 1. Migraciones Zero-Downtime DDL (antes de aprobar un changeset)
- **Tablas existentes vs tablas nuevas:** en una tabla recién creada dentro del mismo archivo puedes crear índices y constraints directo; en una tabla **ya existente** sigue estas reglas obligatorias:
  1. `CREATE INDEX CONCURRENTLY ...` (en Liquibase usa `--changeset ... runInTransaction:false`).
  2. `SET LOCAL lock_timeout = '3s';` (o `SET lock_timeout = '3s';`) antes de `ALTER TABLE`.
  3. Constraints en dos fases: `ALTER TABLE ... ADD CONSTRAINT ... CHECK (...) NOT VALID;` seguido de `ALTER TABLE ... VALIDATE CONSTRAINT ...;`.
  4. Patrón **expand-contract** antes de cambiar tipos de columna o eliminar columnas usadas por despliegues activos.

## 2. Internals y prevención de degradación
- **MVCC, Bloat y Autovacuum:** vigila `n_dead_tup`, `last_autovacuum` y `last_autoanalyze` en tablas de alta escritura; ajusta `autovacuum_vacuum_scale_factor` (p. ej. `0.02`–`0.05` en tablas grandes) y `autovacuum_vacuum_cost_limit` para no acumular bloat ni acercarte al **XID wraparound** (`age(datfrozenxid)`).
- **WAL y Checkpoints:** calibra `max_wal_size` y `checkpoint_completion_target` (~`0.9`), supervisa `pg_stat_archiver` (`failed_count`) y vigila `pg_replication_slots` con `active = false` para evitar disco lleno por retención infinita de WAL.
- **Conexiones y Locks:** usa `PgPool-II` o `PgBouncer` (modo transacción con `set_config('app.current_user', ..., true)`), fija `statement_timeout` e `idle_in_transaction_session_timeout` en roles de aplicación y diagnostica esperas con `pg_stat_activity` + `pg_blocking_pids(pid)`.
- **Planes de ejecución:** inspecciona consultas lentas reales con `EXPLAIN (ANALYZE, BUFFERS)`; contrasta filas estimadas vs reales (`ANALYZE` / `CREATE STATISTICS`), `shared hit` vs `shared read` y derrames a disco (`temp written`).

## 3. Alta disponibilidad, PITR y pruebas de DR (RTO / RPO)
- **Réplica física vs lógica:** usa streaming síncrono (`synchronous_commit`) cuando el negocio exige RPO cercano a 0 asumiendo latencia de commit y *fencing* anti split-brain; usa replicación lógica o `pg_upgrade` para **upgrades mayores** con mínimo corte.
- **DR verificable:** documenta objetivos de negocio en `.agent/dr-policy.json` (ver plantilla `templates/dr/dr-policy.json`), conserva archivado WAL (`archive_mode = on`) y ejecuta simulacros periódicos de restauración: un respaldo sin prueba de restore no acredita ni RTO ni RPO.
- **Triage rápido ante incidentes:** consulta `postgres-dbre-operations/references/runbook-incidente-pg.md` y documenta el postmortem con `templates/incident/blameless-rca.md` y alertas basadas en síntomas (`templates/observability/prometheus-slo-alerts.yml`).

## 4. Reglas del escáner que esta skill evita
| Regla | Riesgo | Qué hacer |
|---|---|---|
| `SQL-INDEX-NOT-CONCURRENT` | `CREATE INDEX` bloquea escrituras sobre tabla existente | Usar `CREATE [UNIQUE] INDEX CONCURRENTLY` |
| `SQL-DDL-WITHOUT-LOCK-TIMEOUT` | `ALTER TABLE` encadena bloqueos tras transacciones activas | Fijar `SET [LOCAL] lock_timeout` antes del `ALTER` |
| `SQL-CONSTRAINT-WITHOUT-NOT-VALID` | `ADD CONSTRAINT CHECK/FK` toma `ACCESS EXCLUSIVE` validando toda la tabla | Declarar `NOT VALID` y ejecutar `VALIDATE CONSTRAINT` aparte |
| `SQL-FK-WITHOUT-INDEX` | Borrados/updates en tabla padre hacen scan secuencial en hijas | Crear índice sobre cada columna de llave foránea |
| `SQL-DESTRUCTIVE-DDL` | `ALTER COLUMN TYPE` o `DROP COLUMN` rompe compatibilidad o reescribe tabla | Aplicar patrón expand-contract en dos despliegues |
| `PG-REL-XID-WRAPAROUND` | Envejecimiento crítico de `datfrozenxid` con riesgo de parada forzosa | Priorizar `VACUUM FREEZE` y revisar transacciones viejas/slots |
| `PG-REL-INACTIVE-REPL-SLOT` | Slot inactivo retiene WAL indefinidamente hasta llenar disco | Monitorear consumidores CDC/réplicas y limpiar slots huérfanos |
| `PG-REL-AUTOVACUUM-OFF` | `autovacuum` desactivado acumulando tuplas muertas | Mantener `autovacuum = on` con umbrales por tabla |
| `PG-REL-HIGH-DEAD-TUPLES` | Bloat excesivo degradando índices y sequential scans | Ajustar `autovacuum_vacuum_scale_factor` / `cost_limit` |
| `PG-REL-NO-STATEMENT-TIMEOUT` | Consultas desbocadas saturan CPU/I/O indefinidamente | Configurar `statement_timeout` acotado para roles de app |
| `PG-REL-NO-IDLE-TX-TIMEOUT` | Sesiones `idle in transaction` impiden limpiar tuplas a VACUUM | Configurar `idle_in_transaction_session_timeout` |
| `PG-REL-ARCHIVING-DISABLED` | Sin `archive_mode = on` no es posible recuperar con PITR | Habilitar archivado WAL continuo hacia almacenamiento seguro |
| `PG-REL-ARCHIVER-FAILING` | Fallos consecutivos en archivado WAL rompen RPO y llenan `pg_wal` | Corregir `archive_command` y verificar permisos/destino |
| `PG-REL-HIGH-CONN-USAGE` | Saturación de `max_connections` causando rechazo de nuevas sesiones | Enrutar tráfico por `PgPool-II`/`PgBouncer` y ajustar pool |
| `DR-DRILL-OBJECTIVE-BREACHED` | Simulacro de restauración superó RTO/RPO pactados | Ajustar pipeline de restore/PITR y repetir simulacro |
