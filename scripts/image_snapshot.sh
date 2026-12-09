#!/usr/bin/env bash
# Respaldo real de una imagen Docker antes de reconstruirla, y su restauración (lección 15 de rules/common/lessons.md).
#
# Una etiqueta local (`docker tag app:prev`) no es un respaldo: `docker image prune -a` y el recolector del almacén de imágenes
# borran las imágenes que ningún contenedor usa, aunque tengan etiqueta. `docker save` escribe un .tar autocontenido fuera de ese
# almacén; se guarda junto a su SHA-256 y al ID de la imagen para poder comprobar, al restaurar, que es la misma.
#
# Uso:
#   scripts/image_snapshot.sh guardar <imagen|--servicio nombre-compose> <motivo>
#   scripts/image_snapshot.sh restaurar <archivo.tar>
#   scripts/image_snapshot.sh listar
# Carpeta: $IMAGE_BACKUP_DIR (por omisión backups/images, que debe estar en .gitignore). Restaurar carga la imagen con sus etiquetas
# originales; recrear el contenedor (`docker compose up -d <servicio>`) es un paso aparte y deliberado.
set -euo pipefail

DIR="${IMAGE_BACKUP_DIR:-backups/images}"

die() { echo "✗ $*" >&2; exit 1; }

guardar() {
  local ref motivo id tags name file
  if [[ "${1:-}" == "--servicio" ]]; then
    [[ $# -eq 3 ]] || die "uso: guardar --servicio <nombre> <motivo>"
    local cid
    cid="$(docker compose ps -q "$2")"
    [[ -n "$cid" ]] || die "el servicio '$2' no tiene contenedor (¿está levantado en este proyecto compose?)"
    ref="$(docker inspect --format '{{.Image}}' "$cid")"
    motivo="$3"
  else
    [[ $# -eq 2 ]] || die "uso: guardar <imagen> <motivo>"
    ref="$1"; motivo="$2"
  fi
  [[ "$motivo" =~ ^[A-Za-z0-9._-]+$ ]] || die "motivo solo con letras, números, punto, guion y guion bajo: '$motivo'"
  id="$(docker image inspect --format '{{.Id}}' "$ref")" || die "no existe la imagen '$ref'"
  tags="$(docker image inspect --format '{{join .RepoTags " "}}' "$ref")"
  [[ -n "$tags" ]] || die "la imagen $id no tiene etiqueta; sin ella no se sabría qué restaurar (etiquétala primero)"
  mkdir -p "$DIR"
  name="$(echo "${tags%% *}" | tr '/:@' '___')"
  file="$DIR/${name}__${motivo}__$(date +%Y%m%d-%H%M%S).tar"
  # shellcheck disable=SC2086  # las etiquetas van separadas a propósito: docker save las guarda todas
  docker save -o "$file.part" $tags
  mv "$file.part" "$file"
  (cd "$(dirname "$file")" && sha256sum "$(basename "$file")" > "$(basename "$file").sha256")
  printf '%s\n%s\n' "$id" "$tags" > "$file.id"
  echo "✓ $file ($(du -h "$file" | cut -f1)) · $id · $tags"
}

restaurar() {
  [[ $# -eq 1 ]] || die "uso: restaurar <archivo.tar>"
  local file="$1" expected loaded
  [[ -f "$file" && -f "$file.sha256" && -f "$file.id" ]] || die "faltan $file, $file.sha256 o $file.id"
  (cd "$(dirname "$file")" && sha256sum -c --quiet "$(basename "$file").sha256") || die "el SHA-256 no coincide: el archivo cambió o está incompleto"
  docker load -i "$file"
  expected="$(head -1 "$file.id")"
  for tag in $(sed -n 2p "$file.id"); do
    loaded="$(docker image inspect --format '{{.Id}}' "$tag")"
    [[ "$loaded" == "$expected" ]] || die "$tag apunta a $loaded y se esperaba $expected"
  done
  echo "✓ restaurada $expected como $(sed -n 2p "$file.id"); recrea el contenedor para usarla"
}

listar() {
  [[ -d "$DIR" ]] || { echo "sin respaldos en $DIR"; return 0; }
  ls -lh "$DIR"/*.tar 2>/dev/null || echo "sin respaldos en $DIR"
}

case "${1:-}" in
  guardar) shift; guardar "$@" ;;
  restaurar) shift; restaurar "$@" ;;
  listar) listar ;;
  *) die "uso: $0 guardar <imagen|--servicio nombre> <motivo> | restaurar <archivo.tar> | listar" ;;
esac
