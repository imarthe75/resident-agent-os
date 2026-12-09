#!/usr/bin/env python3
"""Valida el SQL nativo del código contra el esquema real de PostgreSQL con EXPLAIN (planifica, no ejecuta).

Para qué: las pruebas que simulan el puerto de persistencia pasan aunque una sentencia nombre una columna o tabla que no existe;
el error aparece en producción como un 500 (lección 12 de rules/common/lessons.md). Solo PostgreSQL sabe si `p.tienda_id` existe,
así que este script no interpreta SQL: extrae las sentencias literales, pone NULL en los parámetros y le pide al motor `EXPLAIN`.

Qué extrae (solo literales completos; el SQL armado por partes no se valida):
  Java/Kotlin  @Query(value = "...", nativeQuery = true), createNativeQuery("..."), JdbcTemplate/NamedParameterJdbcTemplate
               (.query/.queryForObject/.queryForList/.queryForMap/.update/.batchUpdate/.execute("...")), con "a" + "b" y text blocks.
  Python       text("..."), .execute("...") / .exec_driver_sql("...") / .fetch*("..."), con cadenas triples; nunca f-strings.
Solo sentencias que empiezan con SELECT, WITH, INSERT, UPDATE o DELETE.

Qué reporta: SQLSTATE 42703 (columna inexistente) y 42P01 (tabla o vista inexistente). Los demás errores (sintaxis por SQL
dinámico, tipos indeterminados por el NULL) se cuentan como «no validables» y se muestran con --verbose: no son prueba de nada.

Seguridad: una cadena con varias sentencias nunca se envía (EXPLAIN cubriría solo la primera); transacción READ ONLY, statement_timeout, cada sentencia en su SAVEPOINT y ROLLBACK al final. EXPLAIN sin ANALYZE no
ejecuta la sentencia; aun así, apúntalo a una base de pruebas o réplica con el mismo esquema, no a producción.

Límites (un 0 no significa «SQL correcto»): no valida SQL armado con StringBuilder/concatenación de variables ni JPQL/HQL,
y no detecta un JOIN que usa la columna equivocada pero existente (devuelve cero filas en silencio).

Uso:
    python3 scripts/validate_sql_schema.py --dsn "$TEST_DATABASE_URL" [--path .] [--excluir libs/otra-base] [--json informe.json] [--verbose]
    python3 scripts/validate_sql_schema.py --listar      # solo extrae y lista, sin base de datos
Códigos de salida: 0 sin errores de esquema; 1 con errores de esquema; 2 sin base, sin sentencias o error de uso (NO EVALUADO).
"""
from __future__ import annotations

import argparse
import json
import os
import re
import sys
from dataclasses import asdict, dataclass
from pathlib import Path

SKIP_DIRS = {".git", "node_modules", "target", "build", "dist", "__pycache__", ".venv", "venv", "vendor", ".gradle", "data", "backups"}
SCHEMA_ERRORS = {"42703": "columna inexistente", "42P01": "tabla o vista inexistente"}
_SQL_START = re.compile(r"^\s*\(?\s*(SELECT|WITH|INSERT|UPDATE|DELETE)\b", re.IGNORECASE)

# Un literal de Java/Kotlin: text block o cadena simple; varios unidos con +.
_J_STR = r'(?:"""[\s\S]*?"""|"(?:\\.|[^"\\\n])*")'
_J_CONCAT = rf"{_J_STR}(?:\s*\+\s*{_J_STR})*"
_J_QUERY_ANNOTATION = re.compile(r"@(?:\w+\.)*Query\s*\(")
_J_VALUE = re.compile(rf"(?:value\s*=\s*)?(?P<lit>{_J_CONCAT})")
_J_CALL = re.compile(rf"\b(?:createNativeQuery|query|queryForObject|queryForList|queryForMap|queryForRowSet|update|batchUpdate|execute)"
                     rf"\s*\(\s*(?P<lit>{_J_CONCAT})\s*[,)]")
# Python: cadenas triples o simples, con prefijo r/b/u pero nunca f.
_P_STR = r'(?:[rRuUbB]{0,2})(?:"""[\s\S]*?"""|\'\'\'[\s\S]*?\'\'\'|"(?:\\.|[^"\\\n])*"|\'(?:\\.|[^\'\\\n])*\')'
_P_CALL = re.compile(rf"\b(?:text|execute|executemany|exec_driver_sql|fetch|fetchrow|fetchval|mogrify)\s*\(\s*(?P<lit>{_P_STR}(?:\s*{_P_STR})*)\s*[,)]")


@dataclass
class Statement:
    file: str
    line: int
    sql: str
    status: str = "pendiente"     # ok | error_esquema | no_validable
    sqlstate: str = ""
    message: str = ""


_ESCAPES = {"n": "\n", "t": "\t", "r": "\r", '"': '"', "'": "'", "\\": "\\", "b": "\b", "f": "\f", "0": "\0"}


def _unescape(body: str) -> str:
    """Escapes de una cadena Java/Python sin pasar por bytes (unicode_escape rompería los acentos)."""
    return re.sub(r"\\(.)", lambda m: _ESCAPES.get(m.group(1), "\\" + m.group(1)), body)


def _annotation_args(text: str, open_paren: int) -> str:
    """Argumentos de una anotación hasta su paréntesis de cierre, saltando cadenas (el SQL trae sus propios paréntesis)."""
    depth, i, n = 0, open_paren, len(text)
    while i < n:
        if text.startswith('"""', i):
            end = text.find('"""', i + 3)
            i = n if end == -1 else end + 3
            continue
        c = text[i]
        if c == '"':
            i += 1
            while i < n and text[i] != '"':
                i += 2 if text[i] == "\\" else 1
        elif c == "(":
            depth += 1
        elif c == ")":
            depth -= 1
            if depth == 0:
                return text[open_paren + 1:i]
        i += 1
    return ""


def _java_literal(lit: str) -> str:
    parts = re.findall(_J_STR, lit)
    out = []
    for p in parts:
        if p.startswith('"""'):
            body = p[3:-3]
            body = body.split("\n", 1)[1] if "\n" in body else body   # el text block empieza tras el salto de línea
            out.append(body)
        else:
            out.append(_unescape(p[1:-1]))
    return "".join(out)


def _python_literal(lit: str) -> str:
    out = []
    for m in re.finditer(_P_STR, lit):
        p = m.group(0)
        prefix = re.match(r"[rRuUbB]*", p).group(0)
        body = p[len(prefix):]
        q = 3 if body[:3] in ('"""', "'''") else 1
        body = body[q:-q]
        out.append(body if "r" in prefix.lower() else _unescape(body))
    return "".join(out)


def extract(root: Path, exclude: tuple[str, ...] = ()) -> list[Statement]:
    found: list[Statement] = []
    for dirpath, dirnames, filenames in os.walk(root):
        dirnames[:] = [d for d in dirnames if d not in SKIP_DIRS and not d.startswith(".")]
        for name in filenames:
            path = Path(dirpath) / name
            rel = path.relative_to(root).as_posix()
            if any(rel == e.rstrip("/") or rel.startswith(e.rstrip("/") + "/") for e in exclude):
                continue      # código que habla con otra base (otro esquema): se excluye a propósito, no por omisión
            if re.search(r"(^|/)(test|tests|__tests__)/|(^|/)test_[^/]*\.py$|_test\.py$|Test\.(java|kt)$", rel):
                continue
            if name.endswith((".java", ".kt")):
                text = path.read_text(encoding="utf-8", errors="replace")
                hits = []
                for m in _J_QUERY_ANNOTATION.finditer(text):
                    args_text = _annotation_args(text, m.end() - 1)
                    if not re.search(r"nativeQuery\s*=\s*true", args_text):
                        continue          # JPQL/HQL: no es SQL de PostgreSQL
                    v = _J_VALUE.search(args_text)
                    if v:
                        hits.append((m.start(), _java_literal(v.group("lit"))))
                hits += [(m.start(), _java_literal(m.group("lit"))) for m in _J_CALL.finditer(text)]
            elif name.endswith(".py"):
                text = path.read_text(encoding="utf-8", errors="replace")
                hits = [(m.start(), _python_literal(m.group("lit"))) for m in _P_CALL.finditer(text)]
            else:
                continue
            seen = set()
            for pos, sql in hits:
                if pos in seen or not _SQL_START.match(sql):
                    continue
                seen.add(pos)
                found.append(Statement(rel, text.count("\n", 0, pos) + 1, sql.strip()))
    return found


def neutralize(sql: str) -> str:
    """Parámetros a NULL sin tocar cadenas, `::tipo` ni operadores jsonb (`?|`, `?&`)."""
    out, i, n = [], 0, len(sql)
    while i < n:
        c = sql[i]
        if c == "'":                                   # literal SQL: se copia tal cual ('' es una comilla escapada)
            j = i + 1
            while j < n and not (sql[j] == "'" and (j + 1 >= n or sql[j + 1] != "'")):
                j += 2 if sql[j] == "'" else 1
            out.append(sql[i:j + 1])
            i = j + 1
            continue
        if c == ":" and i + 1 < n and sql[i + 1] == ":":
            m = re.match(r"::\s*[\w.\"]+(\s*\[\s*\])*", sql[i:])
            out.append(m.group(0))
            i += len(m.group(0))
            continue
        m = re.match(r":[A-Za-z_]\w*|\$\d+|%\(\w+\)s|%s", sql[i:])
        if m and not (c == ":" and i > 0 and (sql[i - 1].isalnum() or sql[i - 1] == "_")):
            out.append("NULL")
            i += len(m.group(0))
            continue
        if c == "?" and not (i + 1 < n and sql[i + 1] in "|&"):
            m = re.match(r"\?\d*", sql[i:])               # ? de JDBC o ?1 posicional de JPA
            out.append("NULL")
            i += len(m.group(0))
            continue
        out.append(c)
        i += 1
    return "".join(out).rstrip().rstrip(";")


def has_several_statements(sql: str) -> bool:
    """Un `;` fuera de cadenas, identificadores, comentarios y $tag$…$tag$ seguido de más texto: EXPLAIN cubriría solo la primera
    sentencia y el servidor ejecutaría las demás. Estas cadenas no se envían nunca."""
    i, n = 0, len(sql)
    while i < n:
        c = sql[i]
        if c in "'\"":
            j = i + 1
            while j < n and not (sql[j] == c and (j + 1 >= n or sql[j + 1] != c)):
                j += 2 if sql[j] == c else 1
            i = j + 1
            continue
        if sql.startswith("--", i):
            j = sql.find("\n", i)
            i = n if j == -1 else j + 1
            continue
        if sql.startswith("/*", i):
            j = sql.find("*/", i + 2)
            i = n if j == -1 else j + 2
            continue
        m = re.match(r"\$(\w*)\$", sql[i:]) if c == "$" else None
        if m:
            j = sql.find(m.group(0), i + len(m.group(0)))
            i = n if j == -1 else j + len(m.group(0))
            continue
        if c == ";" and sql[i + 1:].strip(" \t\r\n;"):
            return True
        i += 1
    return False


def validate(statements: list[Statement], dsn: str, timeout_ms: int) -> None:
    import psycopg2

    conn = psycopg2.connect(dsn, connect_timeout=10)
    try:
        cur = conn.cursor()
        cur.execute("SET TRANSACTION READ ONLY")
        cur.execute("SET LOCAL statement_timeout = %s", (str(timeout_ms),))
        for st in statements:
            if has_several_statements(st.sql):
                st.status, st.message = "no_validable", "varias sentencias en una cadena: no se envía (EXPLAIN cubriría solo la primera)"
                continue
            cur.execute("SAVEPOINT v")
            try:
                cur.execute("EXPLAIN " + neutralize(st.sql))
                st.status = "ok"
                cur.execute("RELEASE SAVEPOINT v")
            except psycopg2.Error as exc:
                st.sqlstate = exc.pgcode or ""
                st.message = (exc.pgerror or str(exc)).strip().splitlines()[0]
                st.status = "error_esquema" if st.sqlstate in SCHEMA_ERRORS else "no_validable"
                cur.execute("ROLLBACK TO SAVEPOINT v")
    finally:
        conn.rollback()
        conn.close()


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--path", default=".")
    ap.add_argument("--dsn", default=os.getenv("SQL_SCHEMA_DSN"))
    ap.add_argument("--timeout-ms", type=int, default=5000)
    ap.add_argument("--excluir", action="append", default=[], metavar="RUTA",
                    help="archivo o carpeta (relativa a --path) cuyo SQL es de otra base; repetible")
    ap.add_argument("--json")
    ap.add_argument("--listar", action="store_true")
    ap.add_argument("--verbose", action="store_true")
    args = ap.parse_args()

    statements = extract(Path(args.path).resolve(), tuple(args.excluir))
    if args.listar:
        for st in statements:
            print(f"{st.file}:{st.line}: {' '.join(st.sql.split())[:160]}")
        print(f"\n{len(statements)} sentencias literales extraídas")
        return 0 if statements else 2
    if not statements:
        print("NO EVALUADO: no se encontraron sentencias SQL literales (Java/Kotlin/Python)")
        return 2
    if not args.dsn:
        print("NO EVALUADO: falta --dsn o SQL_SCHEMA_DSN (una base de pruebas con el mismo esquema)")
        return 2
    try:
        import psycopg2
    except ImportError:
        print("NO EVALUADO: falta psycopg2 (pip install psycopg2-binary)")
        return 2
    try:
        validate(statements, args.dsn, args.timeout_ms)
    except psycopg2.Error as exc:   # sin conexión no hay resultado: se declara, no se aprueba
        print(f"NO EVALUADO: no se pudo validar contra la base ({type(exc).__name__}: {str(exc).strip()})")
        return 2

    errors = [s for s in statements if s.status == "error_esquema"]
    unvalidated = [s for s in statements if s.status == "no_validable"]
    for s in errors:
        print(f"✗ {s.file}:{s.line} [{s.sqlstate} {SCHEMA_ERRORS[s.sqlstate]}] {s.message}")
    if args.verbose:
        for s in unvalidated:
            print(f"· {s.file}:{s.line} no validable [{s.sqlstate}] {s.message}")
    ok = len(statements) - len(errors) - len(unvalidated)
    print(f"\n{len(statements)} sentencias: {ok} válidas, {len(errors)} con error de esquema, {len(unvalidated)} no validables "
          "(SQL dinámico o tipos indeterminados; ver --verbose)")
    if args.json:
        Path(args.json).write_text(json.dumps([asdict(s) for s in statements], ensure_ascii=False, indent=2), encoding="utf-8")
    return 1 if errors else 0


if __name__ == "__main__":
    sys.exit(main())
