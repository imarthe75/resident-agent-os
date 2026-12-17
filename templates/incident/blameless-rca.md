# Postmortem / Análisis de Causa Raíz Sin Culpas (Blameless RCA)

- **ID de incidente:** INC-YYYY-NNNN
- **Fecha / Duración (MTTD / MTTR):** Inicio HH:MM UTC · Detección HH:MM UTC · Mitigación HH:MM UTC · Cierre HH:MM UTC
- **Impacto y SLO afectado:** [Disponibilidad / Latencia / RPO / Servicios o usuarios afectados]
- **Facilitador / Participantes:** [Equipo DBRE / Backend / Operaciones]

## 1. Resumen ejecutivo
[Qué ocurrió, qué síntoma lo reveló y qué acción restableció el servicio, en lenguaje claro y sin buscar culpables.]

## 2. Línea de tiempo (UTC)
| Hora | Evento u observación | Fuente (Prometheus / Logs / PostgreSQL / Operador) |
|---|---|---|
| HH:MM | | |

## 3. Causa raíz y factores contribuyentes
- **Causa raíz técnica:** [p. ej. DDL sin `lock_timeout`, agotamiento de slots WAL, saturación de pool]
- **Qué funcionó bien:** [alertas útiles, failover, rollback, comunicación]
- **Dónde hubo fricción:** [ruido de alertas, runbook incompleto, falta de prueba previa]

## 4. Acciones correctivas permanentes
| Acción | Tipo (Prevención / Detección / Mitigación) | Responsable | Fecha límite | Ticket / PR |
|---|---|---|---|---|
| | | | | |
