#!/usr/bin/env python3
"""Compare existing project skills with a distribution without modifying either."""

import argparse
import difflib
import hashlib
import json
import re
import sys
from pathlib import Path

import yaml

SKILL_ROOTS = (
    ".agents/skills",
    ".agent/skills",
    ".claude/skills",
    ".gemini/skills",
    ".cursor/skills",
    ".codex/skills",
    ".github/skills",
    ".opencode/skills",
    ".windsurf/skills",
    "skills",
)


def files_in_skill(directory: Path) -> dict[str, str]:
    """Hash regular files without following symlinks outside the skill."""
    files = {}
    for path in sorted(directory.rglob("*")):
        if path.is_symlink():
            raise ValueError(f"No se inspecciona el enlace simbólico: {path}")
        if path.is_file():
            files[path.relative_to(directory).as_posix()] = hashlib.sha256(path.read_bytes()).hexdigest()
    return files


def check_frontmatter(directory: Path) -> list[str]:
    """Check only the documented Agent Skills metadata, not content compliance."""
    skill_file = directory / "SKILL.md"
    if not skill_file.is_file() or skill_file.is_symlink():
        return ["Falta SKILL.md o es un enlace simbólico."]
    text = skill_file.read_text(encoding="utf-8")
    match = re.match(r"\A---\r?\n(.*?)\r?\n---(?:\r?\n|$)", text, re.DOTALL)
    if not match:
        return ["Falta el encabezado YAML delimitado por ---."]
    try:
        metadata = yaml.safe_load(match.group(1))
    except yaml.YAMLError:
        return ["El encabezado YAML no es válido."]
    if not isinstance(metadata, dict):
        return ["El encabezado YAML no es un objeto."]
    errors = []
    if metadata.get("name") != directory.name:
        errors.append("El nombre no coincide con la carpeta.")
    description = metadata.get("description")
    if not isinstance(description, str) or not description.strip() or len(description) > 1024:
        errors.append("La descripción falta o excede 1024 caracteres.")
    return errors


def diff_locations(old_path: Path, new_path: Path) -> dict:
    """Describe changed line ranges without putting file contents in the report."""
    limit = 1024 * 1024
    if old_path.stat().st_size > limit or new_path.stat().st_size > limit:
        return {"estado": "NO EVALUADO", "motivo": "Archivo mayor de 1 MiB; revisar manualmente."}
    try:
        old_lines = old_path.read_text(encoding="utf-8").splitlines()
        new_lines = new_path.read_text(encoding="utf-8").splitlines()
    except UnicodeError:
        return {"estado": "NO EVALUADO", "motivo": "Archivo no UTF-8; revisar manualmente."}
    if len(old_lines) > 5000 or len(new_lines) > 5000:
        return {"estado": "NO EVALUADO", "motivo": "Archivo con más de 5000 líneas; revisar manualmente."}
    changes = []
    kinds = {"replace": "cambio", "delete": "solo proyecto", "insert": "solo distribución"}
    for kind, a, b, c, d in difflib.SequenceMatcher(None, old_lines, new_lines, autojunk=False).get_opcodes():
        if kind != "equal":
            changes.append({
                "tipo": kinds[kind],
                "proyecto": {"desde": a + 1, "hasta": b} if a < b else None,
                "distribucion": {"desde": c + 1, "hasta": d} if c < d else None,
            })
    return {"estado": "COMPARADO", "rangos": changes}


def compare(project: Path, distribution: Path) -> dict:
    """Inventory same-name and manifest-renamed skills, with explicit limitations."""
    project = project.resolve(strict=True)
    distribution = distribution.resolve(strict=True)
    source = distribution / "skills"
    if not project.is_dir() or not source.is_dir() or source.is_symlink() or project == distribution:
        raise ValueError("Indica un proyecto y una distribución distintos con su carpeta skills.")
    manifest_path = distribution / "KIT_MANIFEST.json"
    renames = {}
    if manifest_path.exists():
        manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
        if not isinstance(manifest, dict):
            raise ValueError("El manifiesto no es un objeto.")
        renames = manifest.get("renamed_skills", {})
        if not isinstance(renames, dict) or any(
            not isinstance(old, str) or not isinstance(new, str)
            or not re.fullmatch(r"[a-z0-9]+(?:-[a-z0-9]+)*", old)
            or not re.fullmatch(r"[a-z0-9]+(?:-[a-z0-9]+)*", new)
            for old, new in renames.items()
        ):
            raise ValueError("renamed_skills del manifiesto no es válido.")

    entries = []
    for rel_root in SKILL_ROOTS:
        root = project / rel_root
        if root.is_symlink() or not root.resolve().is_relative_to(project):
            entries.append({"ruta": rel_root, "estado": "NO_EVALUADO", "motivo": "Directorio enlazado; revisar su destino manualmente."})
            continue
        if not root.exists():
            continue
        if not root.is_dir():
            raise ValueError(f"No es un directorio: {root}")
        for existing in sorted(root.iterdir()):
            if existing.is_symlink():
                entries.append({"ruta": existing.relative_to(project).as_posix(), "estado": "NO_EVALUADO", "motivo": "Skill enlazada; revisar su destino manualmente."})
                continue
            if not existing.is_dir() or existing.name.startswith("."):
                continue
            candidate_name = renames.get(existing.name, existing.name)
            candidate = source / candidate_name
            entry = {
                "ruta": existing.relative_to(project).as_posix(),
                "formato": check_frontmatter(existing),
                "estandares": "NO EVALUADO: requiere revisión del contenido frente a las reglas aplicables.",
            }
            if candidate.is_symlink():
                entry.update(estado="NO_EVALUADO", motivo="La skill de la distribución es un enlace simbólico.")
            elif not candidate.is_dir():
                entry.update(estado="SIN_EQUIVALENTE", motivo="No hay coincidencia por nombre ni por renombre del manifiesto.")
            else:
                try:
                    old_files, new_files = files_in_skill(existing), files_in_skill(candidate)
                except (OSError, ValueError) as error:
                    entry.update(estado="NO_EVALUADO", motivo=str(error))
                else:
                    common = old_files.keys() & new_files.keys()
                    modified = sorted(name for name in common if old_files[name] != new_files[name])
                    entry.update(
                        equivalente=f"skills/{candidate_name}",
                        estado="IDENTICA" if old_files == new_files else "DIFERENTE",
                        solo_proyecto=sorted(old_files.keys() - new_files.keys()),
                        solo_distribucion=sorted(new_files.keys() - old_files.keys()),
                        modificados=modified,
                        cambios={name: diff_locations(existing / name, candidate / name) for name in modified},
                    )
            entries.append(entry)
    return {
        "proyecto": str(project),
        "distribucion": str(distribution),
        "alcance": "Coincidencia por nombre y renombres declarados; equivalencias semánticas y cumplimiento requieren revisión humana.",
        "skills": entries,
    }


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--project", required=True, type=Path, help="Raíz del proyecto existente")
    parser.add_argument("--distribution", required=True, type=Path, help="Raíz del kit o de Resident")
    args = parser.parse_args()
    try:
        result = compare(args.project, args.distribution)
    except (OSError, UnicodeError, ValueError, json.JSONDecodeError) as error:
        print(f"No se pudo comparar: {error}", file=sys.stderr)
        return 1
    print(json.dumps(result, ensure_ascii=False, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
