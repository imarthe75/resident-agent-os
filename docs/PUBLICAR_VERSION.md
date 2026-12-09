# Publicar una versión

Este repositorio es genérico: no lleva nombres, dominios, direcciones ni datos de ninguna organización o cliente, ni en el árbol ni en el
historial de git. Se publica igual en el GitLab interno (`origin`) y en GitHub (`github`).

```bash
git remote -v
# origin  <url del GitLab interno>/resident-agent-os.git
# github  https://github.com/<dueño>/resident-agent-os.git
```

## 1. Antes de etiquetar

```bash
python -m pytest tests -q                                   # pruebas de Python
node --test tests/hooks/*.test.js tests/evals/*.test.js     # hooks y evaluaciones de skills
python3 verifiers/run.py                                    # verificadores mecánicos
python3 scripts/benchmark_filters.py                        # los filtros de salida no pierden errores
(cd resident-ui && npm test)                                # panel, si cambió
```

- **Versión:** la misma en `VERSION`, `pyproject.toml` y `agent/version.py` (`tests/test_version_consistency.py` lo comprueba), con su
  entrada en `CHANGELOG.md`.
- **Nombres prohibidos:** busca en el árbol y en los mensajes de los commits nuevos los nombres de tu organización y de tus clientes. Debe
  dar cero:

  ```bash
  git grep -niE '<nombre1>|<nombre2>'
  git log origin/main..HEAD --format='%an %ae %s%n%b' | grep -niE '<nombre1>|<nombre2>'
  ```

  Una prueba de la capa de la organización puede vigilarlo de forma permanente (p. ej. con la lista de nombres en una variable).
- **Datos de prueba:** IP documentales (`192.0.2.0/24`, `198.51.100.0/24`, `203.0.113.0/24`) o `10.0.x.y`, dominios `example.com` /
  `example.internal`, y nombres de un dominio neutro.

## 2. Etiquetar y publicar

```bash
V=$(cat VERSION)
git tag -a "v$V" -m "resident-agent-os v$V"
git push origin main "v$V"
git push github main "v$V"
```

## 3. Paquete

```bash
git archive --format=zip --prefix=resident-agent-os/ "v$V" -o "resident-agent-os_v${V}_$(date +%F).zip"
```

El paquete sale de la etiqueta, nunca del árbol de trabajo. Al generar uno nuevo se borra el anterior.

## 4. Si un nombre llegó al historial publicado

Corregir el árbol no basta: los commits viejos siguen descargables. Hay que reescribir el historial (`git filter-repo` con
`--replace-text`, `--replace-message`, `--mailmap` y `--invert-paths`) y volver a publicarlo con empuje forzado (en GitLab hay que
permitirlo antes en la rama protegida). Guarda antes un respaldo (`git bundle create … --all`).

En GitHub el empuje forzado tampoco basta si hubo *pull requests* (p. ej. de dependabot): sus referencias `refs/pull/*` mantienen
accesibles los commits viejos y no se pueden borrar. Hay que borrar el repositorio, crearlo vacío con el mismo nombre y subir `main` y las
etiquetas. Comprueba al final que un commit viejo ya no se descarga (`git fetch <url> <sha>` debe fallar).

Para publicar una copia saneada de otro repositorio en un solo commit: `scripts/build_public_release.py`.
