# Catálogo de escenarios de prueba (antes de escribir una sola prueba)

Un catálogo exhaustivo primero y la prioridad después: priorizar no es quitar casos. Se arma desde el requerimiento **y** desde el código
(validadores, restricciones de la base, reglas de negocio implementadas), porque lo que el código valida es comprobable aunque el
criterio de aceptación no lo mencione.

## 1. Matriz de restricciones
Una fila por campo o acción; cada fila produce al menos un escenario.

| Restricción | Origen (archivo o criterio) | Dónde se valida (pantalla, servidor o ambos) | Valores límite | Señal de error |
|---|---|---|---|---|

Los límites se prueban **por debajo, en y por encima** (o inválido, exacto y válido). Lo que depende de «hoy» (edades, vigencias) se
prueba con el reloj fijado, para que el resultado no cambie según el día.

## 2. Categorías que siempre se cubren
Saltar una exige escribir por qué (por ejemplo, «no aplica: pantalla de solo consulta»).

| Clave | Categoría | Qué incluye |
|---|---|---|
| CF | Camino feliz | Éxito principal y su resultado observable (navegación, mensaje, estado en pantalla) |
| VAC | Obligatorios y vacíos | Vacío; solo espacios en textos |
| FMT | Formato y tipo | Tipo equivocado, patrón inválido, caracteres no permitidos |
| LIM | Límites | Mínimos y máximos de longitud, tamaño, cantidad y fechas |
| RN | Reglas de negocio | Las del requerimiento y las que aplica el código |
| SRV | Errores del servidor | 4xx de negocio, 5xx, petición cancelada; uno por señal distinta |
| AUT | Autorización | Sin sesión, rol equivocado, datos de otro usuario o de otra unidad |
| EST | Estado | Corregir tras un error, reenviar, regresar, doble envío |
| REG | Regresión | Lo que el requerimiento dice que no debe romperse |
| ACC | Accesibilidad básica | Nombre accesible del control principal; envío del formulario con teclado |
| SES | Sesión y autenticación | Si la funcionalidad toca el inicio o el cierre de sesión, la cuenta o una operación sensible: los escenarios de la tabla de abajo |

Un comportamiento observable es **un** escenario: si un caso es a la vez VAC y RN, se deja uno y se anotan ambas claves.

### Escenarios de sesión y autenticación (clave SES)
Los tiempos salen de `.agent/session-policy.json`; con el reloj fijado o tiempos cortos del ambiente de pruebas, nunca esperando de verdad.

| Escenario | Resultado esperado | Capa |
|---|---|---|
| Inactividad hasta el aviso | Aparece el aviso con tiempo restante, se anuncia al lector de pantalla y «Seguir conectado» conserva lo capturado | E2E |
| Inactividad hasta el límite | La sesión se cierra y la siguiente petición con la sesión anterior responde 401 | E2E + API |
| Duración absoluta | Al pasar el máximo se pide iniciar sesión aunque haya actividad | API |
| Cerrar sesión | La cookie o el token anteriores responden 401 en la API, también desde otra pestaña | E2E + API |
| Fijación de sesión | El identificador de sesión cambia después de iniciar sesión | API |
| Cookies | La cookie de sesión lleva `Secure`, `HttpOnly` y `SameSite` | API |
| Token en el navegador | Ningún token en `localStorage` (ni en `sessionStorage` si la política lo prohíbe) | E2E |
| Reautenticación | Cambiar correo, contraseña o MFA pide autenticarse de nuevo | E2E |
| MFA según riesgo | Un dispositivo nuevo o una operación sensible piden el segundo factor; el personal interno siempre | E2E |
| Intentos fallidos | Tras el límite de la política hay espera progresiva; el mensaje no revela si la cuenta existe | API |
| Recuperación | El enlace sirve una sola vez y vence; al usarlo se cierran las demás sesiones | E2E |
| Gestor de contraseñas | Se puede pegar en el campo de contraseña y los campos tienen `autocomplete` | E2E |

## 3. Capa de prueba y política de dobles
| Capa | Cuándo | Dónde corre |
|---|---|---|
| E2E (navegador) | Flujos críticos de varios pasos, autorización, estado entre pantallas, lo que solo un navegador demuestra | Suite de Playwright |
| API | Códigos de estado, forma del error, permisos de un endpoint | Pruebas de API |
| Unitaria | Permutaciones de validación, reglas del modelo, lógica de servicio | Suite unitaria del proyecto |

| Política | Cuándo |
|---|---|
| Sin dobles | Todo lo de **esta** aplicación en el camino feliz: no se simula el propio backend |
| Doble de terceros | Servicios externos (IA, pagos, correo): siempre simulados o detenidos en el ambiente de pruebas |
| Error simulado en la pantalla | Solo para probar cómo la pantalla maneja un 4xx/5xx; se acompaña de un caso en el servidor |
| Reloj fijado | Casos que dependen de la fecha |

## 4. Cada escenario lleva
- Id estable (`E2E-LIM-03`) que coincide con el título de la prueba, prioridad P0/P1/P2, capa y política de dobles.
- Precondiciones, pasos y resultado esperado.
- Trazabilidad: el requisito (`@RF-01`) o la restricción que cubre; el verificador `spec_traceability` busca ese id en las pruebas.

## Excusas frecuentes
| Excusa | Realidad |
|---|---|
| «El camino feliz basta para la primera versión» | El catálogo es completo; la prioridad decide el orden, no qué existe |
| «El criterio no menciona la longitud máxima» | El validador del código la define: se prueba |
| «Los límites los agrego al escribir las pruebas» | Van en el catálogo ahora; después se olvidan |
| «Un solo caso de "falla la carga" cubre todo» | Una señal por caso (tipo, tamaño, 401, 5xx): son aserciones distintas |
| «Me falta una regla: la supongo» | Se anota como pregunta abierta; nunca se inventa una regla de negocio |
