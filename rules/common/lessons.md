# Lecciones operativas (errores que cualquier proyecto repite)

1. **Recorridos de árbol con tope y exclusiones.** Un recorrido sin límites sobre un directorio con cachés (Gradle, Maven, `node_modules`, `data/`) puede tardar horas. Excluye directorios generados y pon un tope de archivos/tiempo.
2. **Código viejo que sigue ejecutándose.** Tras mover o renombrar módulos, limpia `__pycache__` y reinicia; verifica lo cargado con `inspect.getsource`, no con la fecha del archivo.
3. **Variables de entorno de contenedor.** Un cambio en el `environment:` exige recrear el contenedor; reiniciar no basta.
4. **`py_compile` escribe un archivo.** Para solo validar sintaxis usa `compile(texto, nombre, "exec")`.
5. **Nunca `chmod -R`/`setfacl -R` sobre el proyecto entero.** Deja las llaves SSH con permisos laxos y SSH las rechaza (`0600`).
6. **Un índice se pierde al reemplazar una columna** (`DROP`+`RENAME`); recréalos. Un agregado (`MAX`) puede no existir para un tipo (uuid).
7. **Un cambio de versión se prueba, no se supone.** Tras subir una dependencia mayor, construye y ejecuta; compilar el manifiesto no basta.
8. **Dependencias de pago o ajenas** no se llaman en pruebas: usa un doble, y decláralo (`honesty.md` §3).
9. **La existencia de una fila reciente no prueba que algo ocurrió.** Verifica la evidencia cruda (salida, hash, archivo), no solo el registro.
10. **Un cambio que se hizo en el código no es evidencia de que los datos lo reflejen.** Vuelve a ejecutar y comprueba contra la fuente.
11. **Un control configurado no es un control que corre.** Un hook sin instalar, un job con `|| true` o un comando de pruebas que no encuentra Docker salen en verde. Comprueba que rechaza lo que debe, con un caso malo a propósito.
12. **Los mocks del puerto de persistencia ocultan SQL roto.** Cada módulo necesita al menos una prueba contra una base real, o validar sus sentencias con `EXPLAIN` contra el esquema (`scripts/validate_sql_schema.py`).
13. **Una restricción se prueba intentando la escritura que debe rechazar.** En PostgreSQL, una tabla particionada no admite un `UNIQUE` de negocio sin la clave de partición: la invariante exige un trigger.
14. **Construir no es desplegar.** Compara el ID de imagen del contenedor antes y después, y haz una petición real.
15. **Una etiqueta local de imagen no es un respaldo.** El recolector del almacén puede borrarla; guarda la imagen con `docker save` o súbela a un registro antes de reconstruir (`scripts/image_snapshot.sh guardar`).
16. **Un archivo montado por `bind` puede quedar sirviendo la versión anterior** si el editor cambia el inodo: recrea el contenedor y compara el hash dentro y fuera.
17. **Las pruebas de extremo a extremo tienen la misma URL por omisión que CI** y borran lo que crean; contra un ambiente compartido, la limpieza es parte de la prueba.
18. **Los archivos de instrucciones del agente son código.** Una orden destructiva escrita ahí (por ejemplo, limpiar Docker con volúmenes tras cada build) la ejecutará cualquier agente: revísalos como se revisa un script.
19. **Una regla de negocio tiene una sola fuente** (vista, función o servicio). Copiar el cálculo en cada reporte produce resultados distintos para el mismo dato.
