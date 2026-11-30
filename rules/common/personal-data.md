# Datos personales en el esquema y en el código

Un dato personal que nadie declaró como tal no se protege, no se retiene el tiempo debido y no se puede atender cuando la persona lo pide.
Estas reglas se comprueban con los verificadores `data_dictionary` y `pii_classified` (`python verifiers/run.py --only data_dictionary,pii_classified`),
que leen los nombres de columna de las migraciones, **nunca los valores**.

1. **Toda tabla y toda columna se documenta** con `COMMENT ON TABLE` / `COMMENT ON COLUMN` en la misma migración que la crea. El diccionario
   de datos se genera de esos comentarios (`python scripts/data_dictionary.py --out docs/diccionario-datos.md`); un diccionario escrito
   a mano envejece.
2. **Toda columna con dato personal lo declara** en su comentario: «Dato personal (categoría): finalidad, base de uso, retención». Los
   datos **sensibles** (salud, origen étnico, creencias, orientación sexual, afiliación política o sindical, biométricos, y los que la ley
   aplicable añada) se dicen sensibles en el comentario y tienen una razón documentada para existir.
3. **Un identificador nacional o una categoría propia de tu ley** se añade en `.agent/personal-data.json` (patrones y tablas de personas
   del proyecto) para que el verificador los reconozca; la lista genérica solo conoce los nombres más comunes.
4. **No se guarda legible lo que no hace falta leer**: el número de tarjeta se guarda como token del procesador o cifrado (`*_token`,
   `bytea`); las contraseñas, con una función de derivación lenta y sal. Si una columna parece personal y legible, el verificador lo señala.
5. **Los datos personales no salen del sistema sin motivo**: no van en logs, mensajes de error, URL ni prompts a proveedores de IA
   (ver `rules/common/ai-features.md` y `rules/common/security.md`); en datos de prueba se usan valores sintéticos.
6. **La detección es por nombre**: `NO_EVALUADO` o «sin hallazgos» no significan que la base no contenga datos personales; una columna con
   un nombre neutro (`notas`, `observaciones`) puede contenerlos. La revisión humana del diccionario sigue siendo necesaria.
