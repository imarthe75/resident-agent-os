---
name: verification-before-completion
description: "Compuerta antes de declarar algo terminado: ejecutar el comando de verificación, leer la salida real y el diff, y entregar con estado honesto (COMPLETADO/PARCIAL/FALLIDO) y evidencia. Úsala antes de decir «listo», «funciona» o «corregido»."
---

# Skill: Verification Before Completion

**Origen:** Adaptado de [obra/superpowers](https://github.com/obra/superpowers) — MIT License  
**Aplica a:** Antes de declarar cualquier tarea como terminada

---

## Regla absoluta

> **SIN EVIDENCIA FRESCA DE VERIFICACIÓN, NINGUNA AFIRMACIÓN DE "LISTO".**

Ejecutar el comando, leer el output, verificar que confirma lo que afirmas — sólo entonces declarar éxito.

---

## El Gate de Verificación (5 pasos)

Antes de decir "listo", "funciona" o "corregido":

1. **Identifica el comando** que prueba la afirmación.
2. **Ejecútalo en este momento** (no confíes en runs anteriores).
3. **Lee el output completo** y revisa el exit code.
4. **Verifica que el output confirma** específicamente tu afirmación.
5. **Sólo entonces declara éxito** — con el output como evidencia.

Al verificar, distingue exactamente cuatro resultados: **pasa**, **falla**, **no disponible** (la herramienta o el servicio no existe
aquí) y **bloqueado** (falta un permiso, una credencial o una decisión). Corre primero la comprobación enfocada y después la más amplia.
Cuando los criterios de aceptación ya se cumplen, detente: no añadas pulido, limpieza ni pruebas no relacionadas en la misma entrega.

---

## Verificaciones por contexto

### Backend Python / FastAPI
```bash
# Tests unitarios
pytest tests/ -v --tb=short
# Exit code 0 = OK, cualquier otro = falla

# Servidor corriendo
curl -s http://localhost:8000/health | jq .
# Debe retornar {"status": "ok"}

# Migración aplicada
alembic current
# Debe mostrar el head de la migración
```

### Frontend Angular
```bash
npm run build
# Sin errores de compilación

npm run test -- --watch=false
# Exit code 0
```

### Base de datos
```bash
psql -U admin -d db_resident_knowledge -c "SELECT COUNT(*) FROM memory.lessons;"
# Número esperado de registros

psql -U admin -d db_resident_knowledge -c "\dx" | grep vector
# pgvector instalado
```

### Docker / Infraestructura
```bash
docker compose ps
# Todos los servicios en estado "running"

docker compose logs --tail=20 [servicio]
# Sin errores recientes
```

---

## Lectura posterior (readback) tras escribir

Escribir y que no falle no prueba que quedó escrito. Después de todo cambio que persiste algo (una fila, un archivo de configuración, un
permiso, un documento publicado, un secreto rotado), **léelo por una ruta distinta de la que usaste para escribirlo** y compáralo con lo que
debía quedar:

| Escribiste con… | Léelo con… |
|---|---|
| un `UPDATE`/`INSERT` desde el código | un `SELECT` independiente, o el endpoint de lectura que usará el cliente |
| un cambio de configuración que el servicio carga al arrancar | la salida del propio servicio ya reiniciado (no el archivo) |
| un permiso o un rol | una llamada hecha con la identidad afectada, que debe permitir y negar lo que corresponde |
| un archivo publicado o generado | abrirlo desde su ubicación final (descarga real), no la copia que tenías en memoria |

Si la lectura difiere de lo esperado, la tarea no está terminada aunque el comando de escritura haya salido con exit 0. Para cambios
con riesgo, el orden completo es: **aplicar en un entorno de prueba → leer de vuelta → publicar → leer de vuelta → saber cómo deshacerlo**.

## Ausencia de resultado no es resultado

Cero hallazgos, cero filas, cero archivos modificados pueden significar «no hay nada» o «no miré». Antes de afirmar la primera lectura,
comprueba que la herramienta **sí corrió sobre lo que creías** (archivos examinados, pruebas ejecutadas, respuesta del servicio) y declara
cualquier sondeo que falló. Una consulta con filtros que devuelve 0 filas se verifica una vez contra los valores reales antes de darla por
respuesta (el filtro puede estar mal escrito).

## Excusas que no cierran una tarea
| Excusa | Realidad |
|---|---|
| «Es un cambio de una línea, no hace falta correr nada» | Una línea rompe igual: se corre la prueba enfocada y la suite |
| «Las pruebas pasaron en mi sesión anterior» | Se corren otra vez sobre el estado actual; la salida de antes no es evidencia |
| «El subagente dijo que funciona» | Su reporte no es evidencia: se lee el diff y se ejecuta el criterio |
| «La prueba falla pero no es por mi cambio» | Se demuestra (misma falla en la rama destino) o se corrige; no se marca como hecho |
| «Marco la tarea de pruebas y las corro después» | Una tarea de pruebas se marca solo cuando corrieron y pasaron |
| «Ajusto la prueba para que pase» | Una aserción se cambia solo si la especificación cambió; si no, se corrige el código |

## Estado y formato de la entrega (ver `rules/common/honesty.md`)

Toda entrega declara `COMPLETADO` / `PARCIAL` (con % real) / `FALLIDO`, y trae: matriz de veracidad (requisito · estado real · evidencia), la **salida real** de las pruebas y la deuda pendiente. Lo probado solo con mocks se declara «VALIDADO ÚNICAMENTE CON MOCKS EN AISLAMIENTO (0 % EN PRODUCCIÓN)». Antes de entregar corre también `python verifiers/run.py` y lee el `git diff` real.

## Palabras prohibidas sin evidencia

Nunca usar estas frases sin output de verificación adjunto:

- "Debería funcionar..."
- "Probablemente está bien..."
- "Parece que..."
- "¡Listo!" (sin evidencia)
- "Corregido" (sin test que lo pruebe)

---

## Integración con el Rito de Cierre

Al terminar sesión, antes de actualizar `.agent/STATE.md`:
1. Ejecuta los tests del módulo trabajado.
2. Verifica que el servicio levanta (`docker compose ps`).
3. Confirma que las migraciones están al día (`alembic current`).

Sólo entonces marca las tareas como completadas en STATE.md.

---

## Skills relacionados

- **test-driven-development**: El test que prueba el comportamiento es la evidencia primaria
- **systematic-debugging**: Si la verificación falla, usar debugging sistemático — no adivinar

## Antes de declarar terminado un cambio de código
Recorre la lista de chequeo de `prevencion-hallazgos-seguridad-calidad` y, si hay escáner disponible, córrelo sobre los cambios; si no, declara «no verificado por escáner».
