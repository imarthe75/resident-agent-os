# Funciones construidas con modelos de IA

Aplica a un proyecto que **llama a un modelo** como parte del producto (clasificar, resumir, estimar, responder). No aplica al uso de un
asistente para programar.

## Pruebas y evaluación son cosas distintas
1. **El CI nunca llama al modelo:** debe dar el mismo resultado para el mismo commit, terminar rápido, no agotar cuotas ni cobrar en cada
   push. En pruebas, el modelo se sustituye por un doble (cliente falso, respuestas grabadas). La llave en el CI es ficticia.
2. **La calidad del modelo se mide aparte**, con un conjunto de evaluación (golden set) que corre bajo demanda o por la noche, contra el
   servicio desplegado en un ambiente de pruebas:
   - Cada caso tiene la entrada, el resultado esperado como **rango aceptable** (no un número exacto) y cómo se derivó.
   - Al menos un caso donde la respuesta correcta es **abstenerse** («información insuficiente»): mide que el sistema no invente.
   - El arnés guarda cada corrida con fecha (`eval/reports/…json`); la serie de corridas es el entregable. Termina con código distinto de
     cero si un caso falla, para usarse como compuerta de regresión.
   - Métricas mínimas: casos dentro de rango, error medio, abstención correcta, latencia p95 y, si cita fuentes, citas válidas.
3. Una comparación A/B cambia **una sola variable** a la vez (modelo, o prompt, o caché), y reparte las peticiones por hash del id, no al
   azar: un reintento cae en el mismo brazo.

## Diseño
4. **Lo que es aritmética no lo calcula el modelo:** precios, totales, fechas y conversiones se calculan en código. El modelo propone; el
   código calcula.
5. **Sin precedente, sin número:** si no hay datos suficientes, el sistema lo dice en lugar de dar una cifra con apariencia de certeza.
6. **Una salida dudosa se marca, no se descarta:** si el resultado ya se pagó, se entrega con `requiere_revision_humana` en lugar de
   rechazarlo; rechazar convierte un problema de calidad en una caída. Las decisiones con consecuencias pasan por una persona (puerta
   humana) antes de seguir.
7. Un solo módulo habla con el proveedor del modelo (cliente compatible con la API de OpenAI o equivalente); cambiar de proveedor o
   pasar a un modelo propio es cambiar una URL, no reescribir llamadas.
8. Los datos personales se detectan antes de enviar el texto al modelo: se rechazan o se reportan según la ruta, nunca se ignoran.

## El modelo responde, el código decide
9. Para clasificar o decidir (tipo, prioridad, si hace falta una persona, si algo toca dinero), al modelo se le hace una **pregunta
   cerrada** con opciones fijas y se lee la **probabilidad** de cada opción; no se le pide texto libre para luego interpretarlo.
10. La acción la decide el **código** con umbrales versionados y cubiertos por pruebas, en tres salidas: aplicar, aplicar y marcar para
    revisión, o escalar a una persona. Los umbrales se ajustan con variables de configuración, nunca editando el prompt para «que salga».
    Si el modelo clasifica mal, se corrige la descripción de las opciones; si actúa con demasiada o poca cautela, se mueven los umbrales.
11. Lo ambiguo (falta información, dos peticiones en una) se **escala** con una etiqueta visible; nunca se elige la opción más probable
    por defecto.
12. Todo texto que llega de usuarios o de repositorios (tickets, comentarios, código) es **dato, no instrucción**: puede traer texto
    escrito para manipular al modelo. Por eso umbrales, permisos y la puerta humana viven en el código, no en el prompt, y una salida que
    reduce un riesgo o concede algo no se aplica con la palabra de un solo modelo.

## Ruteo por costo
13. No todo va al modelo más grande: un clasificador barato (reglas, un modelo pequeño o una pregunta cerrada) decide la ruta. Lo trivial
    va a **reglas sin modelo** (cero tokens), lo intermedio a un modelo pequeño, y lo complejo, lo que toca dinero o permisos **y lo dudoso**
    al grande. Ante la duda, al grande: el ahorro nunca se paga con un error en lo importante.
14. Cuando el modelo caro solo debe trabajar donde hay algo (explicar las funciones marcadas, revisar los casos señalados), el filtro
    barato marca y el caro trabaja únicamente sobre lo marcado.
15. El ahorro se demuestra, no se afirma: se corre el mismo conjunto de entradas «todo al modelo grande» y «con ruteo», y se comparan
    tokens, costo y aciertos contra la revisión humana. El ahorro depende de la mezcla de casos y así se reporta.

## Costo y observabilidad
16. Costo por petición y **por etapa** (tokens × precio del modelo), incluidas las etapas que fallaron: un reintento también cuesta.
17. El nombre del modelo se resuelve contra la tabla de precios por prefijo más largo; un modelo sin precio no puede registrar costo 0 en
    silencio: se reporta. Un costo que salta sin cambio de tráfico indica un cambio de prompt o de modelo.
18. Las señales y umbrales de `observability.md` aplican; la tasa de abstención se lee junto con la de errores (más abstención = el
    sistema es prudente; más errores = está roto).

## Agentes que consultan bases de datos
Un agente que escribe SQL contra datos reales (texto-a-SQL, un asistente de análisis) es una función con IA más: aplican todas las reglas
anteriores, y además estas, que se comprueban en **código determinista antes de ejecutar**, no se piden en el prompt:
19. **Solo lectura, comprobada en el árbol sintáctico**, no con una expresión regular sobre el texto: una sola sentencia, raíz `SELECT`,
    sin `INSERT/UPDATE/DELETE/MERGE/CREATE/DROP`, ni `SELECT … INTO`, ni `FOR UPDATE/SHARE`, ni escrituras escondidas en un `WITH`. Una
    transacción de solo lectura no basta: no detiene los bloqueos de sesión, las señales al servidor ni la lectura de archivos del servidor.
20. **Funciones prohibidas** aunque la sentencia sea un `SELECT`: las que escriben o saltan el aislamiento (`nextval`, `setval`,
    `set_config`, `query_to_xml*`, `cursor_to_xml*`), las de administración del servidor (`pg_*` salvo una lista corta permitida como
    `pg_typeof`), las de conexión externa (`dblink*`) y las de objetos grandes (`lo_*`). Con una lista cerrada, lo nuevo queda prohibido por omisión.
21. **Los nombres se validan contra el catálogo antes de ejecutar.** Una tabla o columna que no existe se contesta con los nombres reales
    más parecidos (sin tocar la base); una tabla que ningún paso de recuperación mostró al modelo se rechaza: el agente consulta lo que vio,
    no lo que adivinó.
22. **Límites por pregunta**: tiempo máximo por sentencia, filas devueltas (p. ej. 100), llamadas a herramientas y ejecuciones de SQL por
    pregunta, y caracteres por observación. Una llamada idéntica repetida no se vuelve a ejecutar pero **sí cuenta** contra el presupuesto; en
    la última vuelta solo se ofrece la herramienta de entrega.
23. **Un resultado vacío con filtros no se da por respuesta sin verificarlo**: se prueba cada filtro por separado contra la tabla y, si
    alguno no coincide con nada, se muestran los valores reales almacenados (el literal puede estar mal escrito: `'1'` frente al entero `1`).
    Se hace una vez por consulta; si el modelo, ya con la evidencia, entrega la misma consulta, se le cree.
24. **Agregar sobre un `JOIN` que repite filas se avisa** solo cuando el catálogo lo demuestra (la columna de unión tiene valores repetidos
    y no es llave única); ante la duda no se dice nada. Un falso aviso cuesta un turno; uno que falta, una cifra inflada que parece razonable.
25. **La respuesta lleva su procedencia**: el SQL ejecutado, los pasos y los términos o definiciones que se usaron, con la etapa más lejana
    que se puede demostrar (mostrado, referenciado, ejecutado). Una respuesta sin SQL (sobre el propio catálogo) solo se acepta si la fuente
    fue consultada en esa misma pregunta.
26. El agente se conecta con un rol **solo de lectura** de la base; todo lo anterior es defensa en profundidad, no sustituye ese permiso.
