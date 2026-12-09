# /opsx-verify

**Origen:** Adaptado de [Fission-AI/OpenSpec](https://github.com/Fission-AI/OpenSpec)  
Valida que la implementación cumple con lo especificado en `spec.md` antes de archivar.

## Uso

```
/opsx-verify
/opsx-verify changes/2026-06-17-agregar-jwt-reportes/
```

## Qué verifica

Lee `changes/<cambio>/spec.md` y valida cada requisito en tres dimensiones:

Cada criterio se verifica **contra el código y la salida real de las pruebas** (no contra el reporte de quien implementó). Lo que no se
pudo verificar se declara «no verificado»; nunca se marca como cumplido. Si el código contradice la spec, se corrige primero la spec (con
la persona si cambia el alcance) y después el código.

### 1. Completitud
¿Todos los requisitos del spec están implementados?

```
✅ JWT claims service implementado
✅ Audit trigger en tabla jwt_claims
❌ FALTA: rate limiting en endpoint /auth/token (mencionado en spec línea 14)
```

### 2. Corrección
¿La implementación hace lo que el spec dice que debe hacer?

```
✅ UUID v7 PK en tabla (spec req: "PKs deben ser UUID v7")
✅ OIDC middleware en endpoint sensible
⚠️  ADVERTENCIA: test de expiración de token cubre sólo happy path
```

### 3. Trazabilidad y observabilidad
¿Cada requisito funcional tiene una prueba que lo cite y una señal que lo demuestre en producción?

```
✅ RF-01 citado por test_crear_pedido_RF01 · señal: evento de auditoría PEDIDO_CREADO
❌ RF-03 sin prueba que lo cite (verificador spec_traceability)
⚠️  RF-02 sin señal de observabilidad en la spec
```

### 4. Coherencia
¿La implementación es consistente con el resto del sistema?

```
✅ Naming convention snake_case en Python
✅ Audit trail registra en auditoria.log_auditoria
⚠️  ADVERTENCIA: response schema difiere del patrón en otros módulos
```

## Verificación determinista primero

Antes de que un agente interprete nada, ejecuta los verificadores de las restricciones mandatorias del spec:

```
python verifiers/run.py --path . [--only pk_uuid,compose_volumes,audit_triggers,endpoints_auth,endpoints_function_authz]
```

Cada uno responde `CUMPLE`, `NO_CUMPLE` o `NO_EVALUADO` (con su método: `static` o `heuristic`). Un `NO_CUMPLE` es bloqueante; un `NO_EVALUADO` se
informa tal cual y **no** cuenta como cumplido. Las compuertas de etapa (`.agent/gates/`, `agent/gates.py`) usan estos mismos verificadores y exigen que
cierre alguien distinto de quien ejecutó la etapa.

Si el proyecto tiene SQL nativo y una base de pruebas con su esquema, valídalo también:
`python3 scripts/validate_sql_schema.py --dsn "$SQL_SCHEMA_DSN"` (código 1 = columna o tabla inexistente; 2 = NO EVALUADO).

## Formato de reporte

```
[opsx-verify] Cambio: 2026-06-17-agregar-jwt-reportes

COMPLETITUD:   ✅ 8/9 requisitos (1 faltante — ver detalle)
CORRECCIÓN:    ✅ 100% tests pasan
COHERENCIA:    ⚠️  2 advertencias menores

FALTANTE (bloqueante):
  • Rate limiting no implementado (spec.md:14)

ADVERTENCIAS (no bloqueantes):
  • Test de expiración sólo cubre happy path
  • Response schema ligeramente diferente al patrón estándar

RECOMENDACIÓN: Resolver el ítem bloqueante antes de /opsx-archive
```

## Flags

- `--strict` — Trata las advertencias como errores (útil en CI)
- `--skip-tests` — Salta la ejecución de tests (sólo revisa artefactos)
- `--report` — Guarda el reporte en `changes/<cambio>/verify-report.md`
