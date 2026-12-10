---
name: receta-de-proyecto
description: "Cómo crear la skill propia de un proyecto para que cualquier agente (Claude, Gemini, Codex, Copilot) construya los módulos igual - precedencia sobre las skills genéricas, fuentes únicas de reglas de negocio, receta por capas y una compuerta ejecutable como definición de terminado. Úsala al instalar el framework en un proyecto o cuando distintos agentes entreguen resultados distintos."
---

# Receta de proyecto

Las skills genéricas nombran un stack de referencia. Si el proyecto usa otro (versión de Java, librería de
componentes, herramienta de build o de migraciones), un agente sigue la genérica y otro el código existente.
La skill del proyecto resuelve ese conflicto.

## Qué debe contener `<proyecto>-modulo/SKILL.md`

1. **Precedencia:** persona > reglas y skill del proyecto > skills genéricas. Tabla «las genéricas dicen / aquí es».
2. **Antes de escribir:** buscar si ya existe; confirmar qué servicio atiende la ruta.
3. **Fuentes únicas:** tabla regla de negocio → única fuente → qué está prohibido copiar.
4. **Capas:** un módulo real del repositorio como referencia, con lo obligatorio en cada capa.
5. **Pruebas:** contra base y HTTP reales; casos de rechazo; comprobar que fallan sin el arreglo.
6. **Prohibido:** operaciones irreversibles propias del entorno.
7. **Terminado:** un solo comando, `python3 scripts/quality_gate.py --completo`.

## Que todos la lean

| Agente | Archivo de entrada |
|---|---|
| Codex, OpenCode, Cursor | `AGENTS.md` |
| Gemini | `AGENTS.md` o `GEMINI.md` según `.gemini/settings.json` |
| Claude Code | `CLAUDE.md` |
| Copilot | `.github/copilot-instructions.md` |

Cada archivo apunta a la misma skill; no se duplica el contenido.

## La compuerta

El texto no obliga; el programa sí. `scripts/quality_gate.py` lee `.agent/quality-gate.json` (ejemplo en
`templates/quality-gate/`) y se ejecuta igual en el hook de commit y en CI.

- Las reglas de contenido miran solo líneas nuevas: la deuda previa no bloquea y no crece.
- Cada regla trae un ejemplo que debe rechazar; `--autoprueba` lo verifica.
- Un defecto real que se corrige se convierte en regla.

## Límite

La compuerta no hace que dos agentes escriban el mismo código. Hace que ambos cumplan las mismas
comprobaciones; una regla de negocio mal entendida sigue requiriendo revisión humana o adversaria.
