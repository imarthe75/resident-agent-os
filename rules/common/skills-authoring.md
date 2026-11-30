# Cómo se escribe una skill

Una skill codifica **flujo, orden y trampas**: lo que un agente debe hacer, en qué orden y qué suele salir mal. No es un segundo catálogo
de la API ni un segundo instalador. Un dato que ya tiene dueño en el código se **enlaza**, no se copia: la copia envejece sin avisar.

| Trabajo | Dueño de la verdad | La skill |
|---|---|---|
| Instalar o arrancar | el script, el `docker-compose.yml` o la guía de instalación | los invoca; no escribe un instalador nuevo |
| Herramientas de lectura de un servicio (MCP) | la lista que el propio servidor devuelve al conectarse | se apoya en ella; no pega la tabla de herramientas |
| Rutas y permisos de una API | su especificación OpenAPI | nombra la operación y el permiso y enlaza; no pega esquemas |
| Reglas que detecta un escáner | el catálogo de reglas del escáner | dice cómo escribir el código para no provocarlas |

## Reglas
1. **Una referencia que existe.** Toda ruta, comando, nombre de skill, herramienta o variable que una skill cita debe existir; si la
   cita se rompe, el agente no la encuentra y sigue sin ella sin avisar. `tests/test_skill_references.py` y `tests/test_skill_claims.py`
   lo comprueban.
2. **Una sola fuente por dato.** Si una lista (reglas, herramientas, rutas) ya vive en otro sitio, la skill la enlaza y una prueba
   comprueba que lo que la skill afirma sigue existiendo.
3. **Un paso sin soporte devuelve un hueco explícito**, no una operación inventada: «esto no se puede hacer con las herramientas
   actuales; lo hace una persona así…».
4. **Evaluar si se elige y si ayuda.** Toda skill de alto impacto lleva su archivo `evals.json` dentro de la propia skill (formato en `evals/skills/README.md`): preguntas
   para las que SÍ debe cargarse, preguntas señuelo para las que NO, y lo que su respuesta debe y no debe afirmar.
5. **Descripción que decide.** La `description` dice cuándo usarla en el vocabulario de quien tiene el problema (menos de 1024
   caracteres, entre comillas si lleva «: »), no qué contiene.
