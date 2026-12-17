# Runbook de Triage y Recuperación PostgreSQL (Uso Operativo Manual)

Guía de diagnóstico seguro en lectura y árbol de decisión ante degradación o caída de un clúster PostgreSQL. **No automatizar comandos destructivos sin autorización explícita de incidente.**

## 1. Triage inicial en lectura (< 3 minutos)

```sql
-- Sesiones activas más antiguas y esperas
SELECT pid, usename, application_name, state, wait_event_type, wait_event,
       now() - query_start AS duration, left(query, 160) AS query_snippet,
       pg_blocking_pids(pid) AS blockers
FROM pg_stat_activity
WHERE state <> 'idle' AND pid <> pg_backend_pid()
ORDER BY duration DESC LIMIT 25;

-- Edad de XID, slots y archivado WAL
SELECT datname, age(datfrozenxid) AS xid_age FROM pg_database ORDER BY xid_age DESC;
SELECT slot_name, slot_type, active, pg_size_pretty(pg_wal_lsn_diff(pg_current_wal_lsn(), restart_lsn)) AS retained_wal
FROM pg_replication_slots;
SELECT archived_count, failed_count, last_archived_time, last_failed_time FROM pg_stat_archiver;
```

## 2. Diagnóstico Linux / OS correlacionado
- **I/O de disco y latencia:** `iostat -xz 1 5` (revisar `await`, `%util`, `aqu-sz`).
- **Memoria, swap y paginación:** `vmstat 1 5` y `dmesg -T | grep -i -E 'oom|killed|io error'`.
- **CPU / procesos Postgres:** `pidstat -u -d 1 5`.
- **Plan de consulta sospechosa:** ejecutar `EXPLAIN (ANALYZE, BUFFERS) ...` en copia o transacción segura de solo lectura (si muta datos, envolver en `BEGIN; EXPLAIN (ANALYZE, BUFFERS) ...; ROLLBACK;`).

## 3. Selección de ruta de recuperación tras caída

| Escenario | Ruta segura (menor RTO/RPO) | Verificación mínima antes de abrir tráfico |
|---|---|---|
| Fallo transitorio del primario con volumen/WAL intactos | Crash recovery automático de PostgreSQL al arrancar (confirmar primero causa raíz en logs y espacio en disco) | `pg_isready`, conteos clave, estado de réplicas y latencia p95 |
| Primario irrecuperable y existe réplica física saludable al día | **Failover con fencing** (asegurar que el antiguo primario NO acepte escrituras), promover réplica y apuntar `PgPool-II`/`PgBouncer` | Confirmar `pg_isready`, `NOT pg_is_in_recovery()`, conectividad del pooler y escrituras de prueba revertibles |
| Corrupción lógica o `DROP`/`DELETE` accidental | **PITR (Point-in-Time Recovery)** sobre copia/nodo nuevo desde backup base + WAL hasta `recovery_target_time` / LSN previo al incidente | Validar integridad referencial, último registro válido previo al evento y comparar contra tabla objetivo |
