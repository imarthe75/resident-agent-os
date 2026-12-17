import json
import os
import re
from dataclasses import dataclass, field
from pathlib import Path
from typing import Callable, Dict, List

CUMPLE, NO_CUMPLE, NO_EVALUADO = "CUMPLE", "NO_CUMPLE", "NO_EVALUADO"
SKIP_DIRS = {
    ".git", ".github-runner", "vendor", "node_modules", "target", "build", "dist", "__pycache__",
    ".venv", "venv", "data", "backups", ".angular", ".next", ".nuxt", "coverage", ".cache",
    ".agents", ".claude", ".agent", ".cursor", ".opencode", ".gemini", ".codex",
}
_KIT_EXACT_RELS = frozenset({"sql/agent_memory.sql"})


@dataclass
class Result:
    verifier: str
    status: str
    method: str                      # "static" (decided from the text), "heuristic" (a pattern that can miss cases) or "network" (official registries)
    detail: List[str] = field(default_factory=list)
    checked: int = 0                 # how many items were actually examined (0 + CUMPLE would be a lie, so it is NO_EVALUADO)


def _files(root: Path, suffixes) -> List[Path]:
    out = []
    kit_top = kit_skip_top_dirs(root)
    self_repo = is_framework_self_repo(root)
    for dirpath, dirnames, filenames in os.walk(root):
        cur = Path(dirpath)
        if cur == root and kit_top:
            dirnames[:] = [d for d in dirnames if d not in SKIP_DIRS and d not in kit_top]
        else:
            dirnames[:] = [d for d in dirnames if d not in SKIP_DIRS]
        for name in filenames:
            if not name.endswith(tuple(suffixes)):
                continue
            path = cur / name
            if not self_repo and path.relative_to(root).as_posix() in _KIT_EXACT_RELS:
                continue
            out.append(path)
    return sorted(out)


def is_framework_self_repo(root: Path) -> bool:
    """Return whether root is the framework source repository rather than a consumer project."""
    if not ((root / "tests" / "test_version_consistency.py").is_file() and (root / "resident-ui" / "package.json").is_file()):
        return False
    pyproject = root / "pyproject.toml"
    if not pyproject.is_file():
        return False
    try:
        return bool(re.search(
            r'^\s*name\s*=\s*["\']resident-agent-os["\']',
            pyproject.read_text(encoding="utf-8", errors="replace"),
            re.MULTILINE,
        ))
    except OSError:
        return False


def kit_skip_top_dirs(root: Path) -> set[str]:
    """Identify top-level installed agent-kit directories that are not application source."""
    if is_framework_self_repo(root):
        return set()
    skip: set[str] = set()
    has_kit_marker = (
        (root / ".agent").is_dir()
        or (root / ".framework-manifest.json").is_file()
        or (root / "AGENTS.md").is_file()
    )
    if (root / "verifiers" / "checks.py").is_file():
        skip.add("verifiers")
    if (root / "agent" / "cli.py").is_file() and (root / "agent" / "version.py").is_file():
        skip.add("agent")
    if (root / "memory" / "long_term_memory.py").is_file():
        skip.add("memory")
    if (root / "resident-ui" / "package.json").is_file():
        try:
            if '"resident-ui"' in (root / "resident-ui" / "package.json").read_text(encoding="utf-8"):
                skip.add("resident-ui")
        except OSError:
            skip.add("resident-ui")
    if (root / "skills").is_dir() and any((root / "skills").glob("*/SKILL.md")):
        skip.add("skills")
    if has_kit_marker:
        for name in ("agents", "commands", "hooks", "rules"):
            if (root / name).is_dir():
                skip.add(name)
    return skip


def is_kit_excluded_rel(root: Path, rel_posix: str) -> bool:
    """Return whether a repository-relative path is an installed framework asset."""
    return not is_framework_self_repo(root) and rel_posix in _KIT_EXACT_RELS


def _strip_sql_comments(sql: str) -> str:
    sql = re.sub(r"/\*.*?\*/", " ", sql, flags=re.DOTALL)
    return re.sub(r"--[^\n]*", " ", sql)


_CREATE_TABLE = re.compile(r'CREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?(?P<name>(?:"?[\w]+"?\.)?"?[\w]+"?)\s*\((?P<body>.*?)\)\s*(?:;|PARTITION|INHERITS|WITH|TABLESPACE|$)',
                           re.IGNORECASE | re.DOTALL)
_DROP_TABLE = re.compile(r'DROP\s+TABLE\s+(?:IF\s+EXISTS\s+)?(?P<name>(?:"?[\w]+"?\.)?"?[\w]+"?)', re.IGNORECASE)


def _active_sql_tables(files: List[Path]) -> set[str]:
    """Devuelve las tablas que permanecen vivas tras aplicar CREATE/DROP TABLE en orden de archivo."""
    active: set[str] = set()
    for f in files:
        if f.name == "schema.sql" and f.parent.name == "schema":
            continue
        sql = _strip_sql_comments(f.read_text(encoding="utf-8", errors="replace"))
        events = []
        for m in _CREATE_TABLE.finditer(sql):
            events.append((m.start(), "create", m.group("name").replace('"', "").split(".")[-1].lower()))
        for m in _DROP_TABLE.finditer(sql):
            events.append((m.start(), "drop", m.group("name").replace('"', "").split(".")[-1].lower()))
        for _, kind, tname in sorted(events, key=lambda x: x[0]):
            if kind == "create":
                active.add(tname)
            else:
                active.discard(tname)
    return active


def _split_columns(body: str) -> List[str]:
    parts, depth, cur = [], 0, []
    for ch in body:
        depth += (ch == "(") - (ch == ")")
        if ch == "," and depth == 0:
            parts.append("".join(cur).strip())
            cur = []
        else:
            cur.append(ch)
    parts.append("".join(cur).strip())
    return [p for p in parts if p]


_ADD_PK = re.compile(
    r'ALTER\s+TABLE\s+(?:ONLY\s+)?(?P<name>(?:"?[\w]+"?\.)?"?[\w]+"?)\s+'
    r'ADD\s+(?:CONSTRAINT\s+"?\w+"?\s+)?PRIMARY\s+KEY\s*\((?P<cols>[^)]+)\)',
    re.IGNORECASE,
)


_ATTACH_PARTITION = re.compile(
    r'ALTER\s+TABLE\s+(?:ONLY\s+)?(?P<parent>(?:"?\w+"?\.)?"?\w+"?)\s+'
    r'ATTACH\s+PARTITION\s+(?P<child>(?:"?\w+"?\.)?"?\w+"?)',
    re.IGNORECASE,
)


def pk_uuid(root: Path) -> Result:
    """Every live table created in a .sql file has a primary key of type uuid (no integer/bigint/serial/identity)."""
    sql_files = _files(root, (".sql",))
    snapshot_path = root / "db" / "schema" / "schema.sql"
    snapshot_tables: set[str] = set()
    if snapshot_path.is_file():
        snap_sql = _strip_sql_comments(snapshot_path.read_text(encoding="utf-8", errors="replace"))
        snapshot_tables = {
            m.group("name").replace('"', "").split(".")[-1].lower()
            for m in _CREATE_TABLE.finditer(snap_sql)
        }
    active_migrations = _active_sql_tables(sql_files)
    bad, checked = [], 0
    for f in sql_files:
        is_snapshot = f == snapshot_path
        sql = _strip_sql_comments(f.read_text(encoding="utf-8", errors="replace"))
        file_col_types: Dict[tuple, tuple] = {}
        file_pks: Dict[tuple, bool] = {}
        file_partition_keys: Dict[str, tuple] = {}
        partition_parent: Dict[str, str] = {}
        file_rel = str(f.relative_to(root))
        for m in _CREATE_TABLE.finditer(sql):
            qualified = m.group("name").replace('"', "").lower()
            if qualified.startswith(("auditoria.", "auditoria_control.", "migraciones.", "memoria.")):
                continue
            name, cols = m.group("name").replace('"', ""), _split_columns(m.group("body"))
            short_name = qualified.split(".")[-1]
            if not is_snapshot:
                if short_name not in active_migrations:
                    continue
                if snapshot_tables and short_name in snapshot_tables:
                    continue
            pk_cols = []
            for c in cols:
                mt = re.match(r'^PRIMARY\s+KEY\s*\(([^)]*)\)', c, re.IGNORECASE)
                if mt:
                    pk_cols += [x.strip().strip('"').lower() for x in mt.group(1).split(",")]
            partition_match = re.match(
                r'\s+BY\s+\w+\s*\(\s*"?(\w+)"?\s*\)',
                sql[m.end():],
                re.IGNORECASE,
            )
            partition_key = partition_match.group(1).lower() if partition_match else None
            if partition_key:
                file_partition_keys[short_name] = (partition_key, set(pk_cols))
            for c in cols:
                cm = re.match(r'^"?(\w+)"?\s+([\w\[\]\(\), ]+?)(?:\s|$)(.*)$', c, re.DOTALL)
                if not cm or cm.group(1).upper() in ("CONSTRAINT", "PRIMARY", "FOREIGN", "UNIQUE", "CHECK", "EXCLUDE", "LIKE"):
                    continue
                col, typ, rest = cm.group(1).lower(), cm.group(2).strip().lower(), cm.group(3)
                file_col_types[(short_name, col)] = (typ, rest, name)
                is_pk = bool(re.search(r"PRIMARY\s+KEY", rest, re.IGNORECASE)) or col in pk_cols
                if is_pk:
                    file_pks[(short_name, col)] = True
        for m in _ATTACH_PARTITION.finditer(sql):
            parent = m.group("parent").replace('"', "").split(".")[-1].lower()
            child = m.group("child").replace('"', "").split(".")[-1].lower()
            partition_parent[child] = parent
        for m in _ADD_PK.finditer(sql):
            qualified = m.group("name").replace('"', "").lower()
            if qualified.startswith(("auditoria.", "auditoria_control.", "migraciones.", "memoria.")):
                continue
            short_name = qualified.split(".")[-1]
            if not is_snapshot and (short_name not in active_migrations or (snapshot_tables and short_name in snapshot_tables)):
                continue
            cols_list = [x.strip().strip('"').lower() for x in m.group("cols").split(",")]
            pkey_owner = partition_parent.get(short_name, short_name)
            if pkey_owner in file_partition_keys:
                pkey, prev_pks = file_partition_keys[pkey_owner]
                file_partition_keys[pkey_owner] = (pkey, prev_pks | set(cols_list))
            if short_name in partition_parent and pkey_owner in file_partition_keys:
                pkey, _ = file_partition_keys[pkey_owner]
                file_partition_keys[short_name] = (pkey, set(cols_list))
            for col in cols_list:
                if (short_name, col) in file_col_types:
                    file_pks[(short_name, col)] = True
        for short_name, col in sorted(file_pks):
            typ, rest, display_name = file_col_types[(short_name, col)]
            checked += 1
            pkey, pk_set = file_partition_keys.get(short_name, (None, set()))
            if pkey and len(pk_set) > 1 and col == pkey:
                continue
            if not typ.startswith("uuid") or re.search(r"GENERATED\s+(ALWAYS|BY\s+DEFAULT)\s+AS\s+IDENTITY", rest, re.IGNORECASE):
                bad.append(f"{file_rel}: {display_name}.{col} es {typ or '?'} (se esperaba uuid)")
    if checked == 0:
        return Result("pk_uuid", NO_EVALUADO, "static", ["no se encontró ninguna llave primaria en archivos .sql"], 0)
    return Result("pk_uuid", NO_CUMPLE if bad else CUMPLE, "static", bad, checked)


_STATEFUL = re.compile(r"(postgres|pgvector|mysql|mariadb|mongo|valkey|redis|seaweed|minio|elasticsearch|opensearch|rabbitmq|kafka|redpanda|clickhouse)", re.IGNORECASE)
_STATELESS_EXPORTER = re.compile(r"(?:^|[-_/])[\w-]*exporter(?=[:@/]|$)", re.IGNORECASE)


def compose_volumes(root: Path, data_root: str = None) -> Result:
    """Stateful services (databases, caches, object stores) persist to a host folder under ./data, not to a named volume or elsewhere."""
    import yaml
    data_root = (data_root or os.getenv("DATA_ROOT", "./data")).rstrip("/")
    bad, checked = [], 0
    for f in [p for p in _files(root, (".yml", ".yaml")) if "compose" in p.name.lower()]:
        try:
            doc = yaml.safe_load(f.read_text(encoding="utf-8")) or {}
        except yaml.YAMLError as e:
            return Result("compose_volumes", NO_EVALUADO, "static", [f"{f.relative_to(root)}: YAML inválido ({e})"], 0)
        for name, svc in (doc.get("services") or {}).items():
            if not isinstance(svc, dict) or not _STATEFUL.search(str(svc.get("image", ""))):
                continue
            if _STATELESS_EXPORTER.search(name) or _STATELESS_EXPORTER.search(str(svc.get("image", ""))):
                continue
            checked += 1
            vols = [v for v in (svc.get("volumes") or [])]
            ok = False
            for v in vols:
                src = (v.get("source") if isinstance(v, dict) else str(v).split(":")[0]) or ""
                if src.startswith(data_root + "/") or src == data_root:
                    ok = True
            if not ok:
                bad.append(f"{f.relative_to(root)}: el servicio con estado '{name}' ({svc.get('image')}) no persiste en {data_root}/…")
    if checked == 0:
        return Result("compose_volumes", NO_EVALUADO, "static", ["ningún servicio con estado en archivos compose"], 0)
    return Result("compose_volumes", NO_CUMPLE if bad else CUMPLE, "static", bad, checked)


_AUDIT_INFRA_TABLES = {
    "log_auditoria",
    "aplicadas",
}


def audit_triggers(root: Path) -> Result:
    """HEURISTIC: every live business table created in .sql files has some trigger whose name mentions 'audit'/'auditoria' on it, or is enabled with auditoria.habilitar_auditoria('schema.table') / asignar_triggers(...). It does not prove the
    trigger function logs the right thing; it proves a trigger was declared."""
    sql_files = _files(root, (".sql",))
    snapshot_path = root / "db" / "schema" / "schema.sql"
    active_migrations = _active_sql_tables(sql_files)
    snapshot_tables: set[str] = set()
    if snapshot_path.is_file():
        snap_sql = _strip_sql_comments(snapshot_path.read_text(encoding="utf-8", errors="replace"))
        snapshot_tables = {
            m.group("name").replace('"', "").split(".")[-1].lower()
            for m in _CREATE_TABLE.finditer(snap_sql)
        }
    tables, trig, partition_parent = {}, set(), {}
    for f in sql_files:
        is_snapshot = f == snapshot_path
        sql = _strip_sql_comments(f.read_text(encoding="utf-8", errors="replace"))
        for m in _CREATE_TABLE.finditer(sql):
            qualified = m.group("name").replace('"', "").lower()
            if qualified.startswith(("auditoria.", "auditoria_control.", "migraciones.", "memoria.")):
                continue   # infrastructure, migrations and agent memory schemas are excluded
            short = qualified.split(".")[-1]
            if not is_snapshot and short not in active_migrations:
                continue
            tables[short] = f"{f.relative_to(root)}"
        for m in re.finditer(
            r'ALTER\s+TABLE\s+(?:ONLY\s+)?(?P<parent>(?:"?\w+"?\.)?"?\w+"?)\s+'
            r'ATTACH\s+PARTITION\s+(?P<child>(?:"?\w+"?\.)?"?\w+"?)',
            sql,
            re.IGNORECASE,
        ):
            parent = m.group("parent").replace('"', "").split(".")[-1].lower()
            child = m.group("child").replace('"', "").split(".")[-1].lower()
            partition_parent[child] = parent
        for m in re.finditer(r'CREATE\s+(?:OR\s+REPLACE\s+)?TRIGGER\s+"?(\w+)"?.*?\bON\s+(?:"?\w+"?\.)?"?(\w+)"?', sql, re.IGNORECASE | re.DOTALL):
            if re.search(r"audit", m.group(1), re.IGNORECASE):
                trig.add(m.group(2).lower())
        # The standard installer enables auditing per table with a function call instead of a CREATE TRIGGER statement.
        # audit_biu may be assigned in development migrations; audit_aiud can be enabled separately at go-live.
        for m in re.finditer(r"auditoria\.(?:habilitar_auditoria|asignar_triggers|asignar_biu)\s*\(\s*'(?:\"?\w+\"?\.)?\"?(\w+)\"?'", sql, re.IGNORECASE):
            trig.add(m.group(1).lower())
    own = {t: f for t, f in tables.items() if t not in _AUDIT_INFRA_TABLES}
    if not own:
        return Result("audit_triggers", NO_EVALUADO, "heuristic", ["no hay tablas en archivos .sql"], 0)
    missing = [
        f"{f}: la tabla '{t}' no tiene trigger de auditoría declarado"
        for t, f in sorted(own.items())
        if t not in trig and partition_parent.get(t) not in trig
    ]
    return Result("audit_triggers", NO_CUMPLE if missing else CUMPLE, "heuristic", missing, len(own))


_ROUTE_PY = re.compile(r"^@(?:\w+)\.(get|post|put|patch|delete)\(\s*[\"']([^\"']+)", re.MULTILINE)
_WEBHOOK_PATH = re.compile(r"(?:^|/)webhooks?(?:/|$)", re.IGNORECASE)
_HTTP_AUTH_DEPENDENCY = re.compile(r"\bDepends\s*\(\s*(?:get_current_user|get_\w+_user)\s*\)")
_INTERNAL_KEY_DEPENDENCY = re.compile(r"\bDepends\s*\(\s*_check_internal_key\s*\)")
_WEBHOOK_REJECTION = r"\b(401|403|503)\b|HTTP_40[13]|HTTP_503"


def _python_function_block(text: str, name: str) -> str:
    """Return one top-level Python function, excluding the following declaration."""
    match = re.search(rf"(?m)^(?:async\s+)?def\s+{re.escape(name)}\s*\(", text)
    if not match:
        return ""
    next_declaration = re.search(r"(?m)^(?:async\s+)?def\s+|^class\s+|^@", text[match.end():])
    end = match.end() + next_declaration.start() if next_declaration else len(text)
    return text[match.start():end]


def _stack_routes(root: Path):
    """(archivo relativo, Route) de Spring (Java/Kotlin), NestJS y Express."""
    from verifiers import stacks
    java = [f for f in _files(root, stacks.JAVA_SUFFIXES)
            if not _is_test(str(f.relative_to(root)))]
    js = [f for f in _files(root, stacks.JS_SUFFIXES)
          if stacks.is_source(f.name, stacks.JS_SUFFIXES, str(f.relative_to(root))) and not _is_test(str(f.relative_to(root)))]
    js_text = {f: f.read_text(encoding="utf-8", errors="replace") for f in js}
    global_guard = stacks.find_global_nest_guard(list(js_text.values()))
    for f in java:
        for r in stacks.spring_routes(f.read_text(encoding="utf-8", errors="replace")):
            yield str(f.relative_to(root)), r
    for f, text in js_text.items():
        routes = list(stacks.nest_routes(text, global_guard)) if "@Controller(" in text else list(stacks.express_routes(text))
        for r in routes:
            yield str(f.relative_to(root)), r


def _declared_public(root: Path, method: str, path: str) -> bool:
    """La ruta está en `.agent/public-routes.txt` (pública a propósito, con su motivo)."""
    from verifiers import stacks
    f = root / ".agent" / "public-routes.txt"
    if not f.exists():
        return False
    return any((not m or m == method) and rx.match(path) for m, rx in stacks.public_routes(f.read_text(encoding="utf-8", errors="replace")))


def endpoints_auth(root: Path, auth_regex: str = None) -> Result:
    """HEURISTIC: every mutating route (POST/PUT/PATCH/DELETE) declares its authentication or authorization.
    FastAPI: a dependency matching AUTH_REGEX (default: Depends(<name containing auth|user|token|oidc|principal|require|verify>)).
    Spring (Java/Kotlin): @PreAuthorize/@Secured/@RolesAllowed/@DenyAll on the method or the class, or else the first matching URL rule of the
    security configuration (requestMatchers/antMatchers/pathMatchers, Kotlin `authorize(...)`, then anyRequest()), as Spring evaluates them.
    NestJS: @UseGuards on the method or class, or a global guard (APP_GUARD / useGlobalGuards).
    A route that is public on purpose (login, registration, a signed callback) goes in `.agent/public-routes.txt`, one per line:
    `[METHOD] /path/pattern  # reason` (lines without a reason are ignored). permitAll/@PermitAll/@Public() routes not listed there fail.
    Express: an auth-named middleware in the route or an earlier `app.use`/`router.use` with one in the same file.
    Frontends (Angular, React) expose no server endpoints: they are not evaluated here. Other frameworks are NOT guessed."""
    rx = re.compile(auth_regex or os.getenv("AUTH_REGEX", r"Depends\(\s*\w*(auth|user|token|oidc|principal|require|verify)\w*"), re.IGNORECASE)
    bad, checked = [], 0
    for f in _files(root, (".py",)):
        text = f.read_text(encoding="utf-8", errors="replace")
        internal_key_helper = _python_function_block(text, "_check_internal_key")
        valid_internal_key = (
            "compare_digest" in internal_key_helper
            and bool(re.search(_WEBHOOK_REJECTION, internal_key_helper))
        )
        for m in _ROUTE_PY.finditer(text):
            if m.group(1) == "get":
                continue
            checked += 1
            def_match = re.search(r"^\s*(?:async\s+)?def\s+", text[m.end():], re.MULTILINE)
            if def_match:
                sig_start = m.end() + def_match.start()
                paren_open = text.find("(", sig_start)
                if paren_open != -1:
                    depth, i = 0, paren_open
                    while i < len(text):
                        if text[i] == "(":
                            depth += 1
                        elif text[i] == ")":
                            depth -= 1
                            if depth == 0:
                                break
                        i += 1
                    colon = text.find(":", i)
                    signature = text[m.start(): (colon + 1 if colon != -1 else min(len(text), i + 80))]
                else:
                    signature = text[m.start(): min(len(text), m.start() + 600)]
            else:
                signature = text[m.start(): min(len(text), m.start() + 600)]
            has_internal_key = valid_internal_key and bool(_INTERNAL_KEY_DEPENDENCY.search(signature))
            if not rx.search(signature) and not has_internal_key and not _declared_public(root, m.group(1).upper(), m.group(2)):
                bad.append(f"{f.relative_to(root)}: {m.group(1).upper()} {m.group(2)} sin dependencia de autenticación reconocible")
    from verifiers import stacks
    java_texts = [f.read_text(encoding="utf-8", errors="replace") for f in _files(root, stacks.JAVA_SUFFIXES) if not _is_test(str(f.relative_to(root)))]
    rules, fallback = stacks.spring_security_rules(java_texts)
    for rel, r in _stack_routes(root):
        if r.method not in ("POST", "PUT", "PATCH", "DELETE", "ANY", "ALL"):
            continue
        checked += 1
        decision = "authorized" if r.authorized else ("public" if r.public else "")
        if r.framework == "spring" and not decision:
            decision = stacks.url_decision(rules, fallback, r.method, r.path)
        if decision == "authorized" or _declared_public(root, r.method, r.path):
            continue
        if decision == "public":
            bad.append(f"{rel}:{r.line}: {r.method} {r.path} ({r.framework}) es pública (permitAll/@Public) y no está en .agent/public-routes.txt")
        else:
            need = {"spring": "@PreAuthorize/@Secured/@RolesAllowed ni regla de la configuración de seguridad",
                    "nestjs": "@UseGuards ni guard global", "express": "middleware de autenticación"}[r.framework]
            bad.append(f"{rel}:{r.line}: {r.method} {r.path} ({r.framework}) sin {need}")
    if checked == 0:
        return Result("endpoints_auth", NO_EVALUADO, "heuristic",
                      ["no se encontraron rutas mutantes de FastAPI, Spring, NestJS ni Express (otros frameworks no se evalúan)"], 0)
    return Result("endpoints_auth", NO_CUMPLE if bad else CUMPLE, "heuristic", bad, checked)


# ----------------------------------------------------------------------------- endpoints_function_authz
_MUTATING = ("POST", "PUT", "PATCH", "DELETE", "ANY", "ALL")
_PY_MUTATING_ROUTE = re.compile(r"^(?P<indent>[ \t]*)@\w+\.(?P<verb>post|put|patch|delete|api_route)\(\s*[\"'](?P<path>[^\"']+)", re.MULTILINE)
_STRING_LITERAL = re.compile(r'"""[\s\S]*?"""|\'\'\'[\s\S]*?\'\'\'|"(?:\\.|[^"\\\n])*"|\'(?:\\.|[^\'\\\n])*\'|`(?:\\.|[^`\\])*`')


def _without_strings(code: str) -> str:
    """Blank string literals so a helper name inside a message or a path does not count as a call."""
    return _STRING_LITERAL.sub('""', code)


def _python_mutating_handlers(text: str):
    """(verb, path, line, decorators+signature, body) of every FastAPI/Starlette-style mutating route, delimited by indentation."""
    lines = text.splitlines()
    for m in _PY_MUTATING_ROUTE.finditer(text):
        first = text.count("\n", 0, m.start())
        indent = len(m.group("indent").expandtabs())
        i = first
        while i < len(lines) and not re.match(r"\s*(?:async\s+)?def\s", lines[i]):
            i += 1
        if i == len(lines):
            continue
        j = i + 1
        while j < len(lines) and (not lines[j].strip() or len(lines[j]) - len(lines[j].lstrip()) > indent
                                  or lines[j].lstrip().startswith(")")):
            j += 1
        head_end = i
        while head_end < j and not re.search(r"\)\s*(?:->[^:]*)?:\s*(?:#.*)?$", lines[head_end]):
            head_end += 1
        verb = m.group("verb").upper() if m.group("verb") != "api_route" else "ANY"
        yield verb, m.group("path"), first + 1, "\n".join(lines[first:head_end + 1]), "\n".join(lines[head_end + 1:j])


def _load_authz(root: Path):
    f = root / ".agent" / "authz.json"
    if not f.is_file():
        return None
    try:
        cfg = json.loads(f.read_text(encoding="utf-8"))
        objeto = [re.compile(p) for p in cfg.get("objeto", [])]
        funcion = [re.compile(p) for p in cfg.get("funcion", [])]
    except (OSError, ValueError, re.error, TypeError, AttributeError) as exc:
        raise ValueError(f"{f}: configuración de autorización inválida ({exc})") from exc
    if not funcion:
        raise ValueError(f"{f}: 'funcion' debe listar al menos un patrón (cómo se comprueba el rol o permiso en este proyecto)")
    return objeto, funcion


def endpoints_function_authz(root: Path) -> Result:
    """HEURISTIC (BFLA, OWASP API5:2023): a mutating handler that checks the OBJECT (is this record yours?) must also check the
    FUNCTION (may your role perform this action?); a handler that checks neither is reported too.

    Each project names its own controls in `.agent/authz.json`:
        {"objeto": ["verificarAcceso\\w*", "_check_\\w+_access"],          # ownership / tenancy checks
         "funcion": ["require(Admin|Staff)\\w*", "hasRole|hasAuthority", "nivel_acceso\\s*[<>=]"]}   # role / permission checks
    Patterns are searched in the handler body (string literals blanked) and in its annotations/decorators, signature included
    (`Depends(require_admin)`, `@PreAuthorize("hasRole('ADMIN')")`). Without that file the result is NO_EVALUADO: there is no
    universal naming to guess from. A handler open to any authenticated user on purpose (change your own password) goes in
    `.agent/authz-exceptions.txt` as `[METHOD] /path  # reason`; routes in `.agent/public-routes.txt` are skipped.
    Not detected: a wrong role threshold, a check made in a private method the handler calls, URL-level role rules in the
    security configuration, or a check whose result is ignored. Human review still decides the right role for each action."""
    from verifiers import stacks
    try:
        cfg = _load_authz(root)
    except ValueError as exc:
        return Result("endpoints_function_authz", NO_EVALUADO, "heuristic", [str(exc)], 0)
    if cfg is None:
        return Result("endpoints_function_authz", NO_EVALUADO, "heuristic",
                      ["falta .agent/authz.json con los patrones de control de objeto y de función del proyecto"], 0)
    objeto, funcion = cfg
    exc_file = root / ".agent" / "authz-exceptions.txt"
    exceptions = stacks.public_routes(exc_file.read_text(encoding="utf-8", errors="replace")) if exc_file.is_file() else []

    def excepted(method, path):
        return any((not m or m == method) and rx.match(path) for m, rx in exceptions)

    handlers = []
    for f in _files(root, (".py",)):
        rel = str(f.relative_to(root))
        if _is_test(rel):
            continue
        for verb, path, line, head, body in _python_mutating_handlers(f.read_text(encoding="utf-8", errors="replace")):
            handlers.append((f"{rel}:{line}", verb, path, "fastapi", head, body))
    for rel, r in _stack_routes(root):
        if r.method in _MUTATING:
            handlers.append((f"{rel}:{r.line}", r.method, r.path, r.framework, r.annotations, r.body))

    bad, checked = [], 0
    for where, verb, path, framework, head, body in handlers:
        if _declared_public(root, verb, path):
            continue
        checked += 1
        text = _without_strings(body)
        head_text = head  # annotation arguments are where Spring/NestJS spell the role: keep their strings
        has_obj = any(p.search(text) for p in objeto)
        has_fn = any(p.search(text) or p.search(head_text) for p in funcion)
        if has_fn or excepted(verb, path):
            continue
        if has_obj:
            bad.append(f"{where}: {verb} {path} ({framework}) comprueba el objeto pero no la función (rol o permiso) [OBJETO_SIN_FUNCION]")
        else:
            bad.append(f"{where}: {verb} {path} ({framework}) no comprueba ni objeto ni función [SIN_CONTROL]")
    if checked == 0:
        return Result("endpoints_function_authz", NO_EVALUADO, "heuristic",
                      ["no se encontraron rutas mutantes no públicas de FastAPI, Spring, NestJS ni Express"], 0)
    return Result("endpoints_function_authz", NO_CUMPLE if bad else CUMPLE, "heuristic", bad, checked)


# ----------------------------------------------------------------------------- versions_current
_FRAMEWORK_ROOT = Path(__file__).resolve().parent.parent


def _resolved_versions(resolved=None):
    """{tool: {version, major, ...}} from the official sources (or the dict a test injects). Imports the resolver lazily: it does network I/O."""
    if resolved is not None:
        return resolved
    import importlib.util
    spec = importlib.util.spec_from_file_location("latest_versions", _FRAMEWORK_ROOT / "scripts" / "latest_versions.py")
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    policy = json.loads((_FRAMEWORK_ROOT / ".agent" / "versions-policy.json").read_text(encoding="utf-8"))
    return mod.resolve_all(policy)


def _mm(v):
    m = re.match(r"^v?(\d+)(?:\.(\d+))?", str(v))
    return (int(m.group(1)), int(m.group(2) or 0)) if m else None


def versions_current(root: Path, resolved=None) -> Result:
    """A project's manifests use the CURRENT versions (the ones scripts/latest_versions.py resolves today). Examined: package.json (Angular,
    React, TypeScript majors), pom.xml and build.gradle(.kts) (Java release or toolchain, Spring Boot), Dockerfile FROM (node, python, eclipse-temurin) and compose images
    (postgres, pgvector, valkey). A tool whose current version could not be resolved (offline) is reported, never assumed current.
    Behind by one MAJOR (or, for Spring Boot/Python, one minor line) is NO_CUMPLE; exact patch lag is not."""
    cur = _resolved_versions(resolved)
    bad, unresolved, checked = [], set(), 0

    def cmp_major(label, where, found, tool):
        nonlocal checked
        info = cur.get(tool) or {}
        if not info.get("version"):
            unresolved.add(tool)
            return
        fm, cm = _mm(found), _mm(info["version"])
        if not fm:
            return
        checked += 1
        if fm[0] < cm[0]:
            bad.append(f"{where}: {label} {found} (vigente: {info['version']}, canal {info.get('channel')})")

    for f in _files(root, ("package.json",)):
        try:
            data = json.loads(f.read_text(encoding="utf-8"))
        except (json.JSONDecodeError, OSError):
            continue
        deps = {**(data.get("dependencies") or {}), **(data.get("devDependencies") or {})}
        for pkg, tool in (("@angular/core", "angular"), ("react", "react"), ("typescript", "typescript")):
            if pkg in deps:
                cmp_major(pkg, str(f.relative_to(root)), re.sub(r"^[\^~>=<\s]+", "", str(deps[pkg])), tool)

    def cmp_boot(rel, found):
        nonlocal checked
        if not cur.get("spring-boot", {}).get("version"):
            unresolved.add("spring-boot")
            return
        checked += 1
        if _mm(found) < _mm(cur["spring-boot"]["version"]):
            bad.append(f"{rel}: Spring Boot {found} (vigente: {cur['spring-boot']['version']})")

    for f in _files(root, ("pom.xml",)):
        text = f.read_text(encoding="utf-8", errors="replace")
        rel = str(f.relative_to(root))
        m = re.search(r"<(?:java\.version|maven\.compiler\.release|release)>\s*(\d+)\s*</", text)
        if m:
            cmp_major("Java", rel, m.group(1), "java")
        m = re.search(r"<parent>.*?spring-boot-starter-parent.*?<version>\s*([\d.]+)", text, re.DOTALL)
        if m:
            cmp_boot(rel, m.group(1))

    # Gradle (Groovy and Kotlin DSL): plugin `org.springframework.boot` and the Java toolchain / source compatibility.
    for f in _files(root, ("build.gradle", "build.gradle.kts")):
        text = f.read_text(encoding="utf-8", errors="replace")
        rel = str(f.relative_to(root))
        m = re.search(r"JavaLanguageVersion\.of\(\s*(\d+)\s*\)|(?:source|target)Compatibility\s*=\s*(?:JavaVersion\.VERSION_|['\"])?(\d+)", text)
        if m:
            cmp_major("Java", rel, m.group(1) or m.group(2), "java")
        m = re.search(r"""id\s*\(?\s*['"]org\.springframework\.boot['"]\s*\)?\s*version\s*['"]([\d.]+)""", text)
        if m:
            cmp_boot(rel, m.group(1))

    for f in _files(root, ("Dockerfile", ".dockerfile")) + [p for p in _files(root, (".yml", ".yaml")) if "compose" in p.name.lower()]:
        text = f.read_text(encoding="utf-8", errors="replace")
        rel = str(f.relative_to(root))
        for img, tag in re.findall(r"(?:FROM|image:)\s+['\"]?([\w./-]+):v?(\w[\w.\-]*)", text):
            base = img.split("/")[-1]
            if base == "node":
                cmp_major("node (imagen)", rel, tag, "node")
            elif base == "python":
                info = cur.get("python") or {}
                if not _mm(tag):
                    continue
                if not info.get("version"):
                    unresolved.add("python")
                else:
                    checked += 1
                    if _mm(tag) < _mm(info["version"]):
                        bad.append(f"{rel}: python:{tag} (vigente: {info['version']})")
            elif base == "eclipse-temurin":
                cmp_major("Java (imagen)", rel, tag, "java")
            elif base == "postgres":
                cmp_major("postgres (imagen)", rel, tag, "postgresql")
            elif base == "pgvector":
                m = re.search(r"(?:^|-)pg(\d+)", tag)
                if m:
                    cmp_major("pgvector (imagen)", rel, m.group(1), "postgresql")
            elif base == "valkey":
                info = cur.get("valkey") or {}
                fm = _mm(tag)
                if not fm:
                    continue
                if not info.get("version"):
                    unresolved.add("valkey")
                else:
                    checked += 1
                    if fm < _mm(info["version"]):
                        bad.append(f"{rel}: valkey (imagen) {tag} (vigente: {info['version']}, canal {info.get('channel')})")

    detail = list(bad)
    if unresolved:
        detail.append(f"no se pudo resolver la versión vigente de: {', '.join(sorted(unresolved))} (¿sin red?): NO se asumió que estuviera al día")
    if bad:
        return Result("versions_current", NO_CUMPLE, "static", detail, checked)
    if checked == 0:
        return Result("versions_current", NO_EVALUADO, "static", detail or ["no se encontró ningún manifiesto con una versión comparable"], 0)
    if unresolved:
        return Result("versions_current", NO_EVALUADO, "static", detail, checked)
    return Result("versions_current", CUMPLE, "static", [], checked)


# ----------------------------------------------------------------------------- honesty / safety verifiers (ADR-0003 D10)
import ast

_TEST_FILE = re.compile(r"(^|/)(test_[^/]*\.py|[^/]*_test\.py|conftest\.py|[^/]*\.(test|spec)\.(ts|tsx|js|jsx))$")


def _is_test(rel: str) -> bool:
    r = "/" + rel.replace(os.sep, "/")
    return bool(_TEST_FILE.search(r[1:])) or "/tests/" in r or "/src/test/" in r or "/__tests__/" in r \
        or bool(re.search(r"(Test|Tests|IT)\.(java|kt)$", r))


def _py_modules(root: Path):
    for f in _files(root, (".py",)):
        rel = str(f.relative_to(root))
        try:
            yield f, rel, ast.parse(f.read_text(encoding="utf-8", errors="replace"))
        except SyntaxError:
            continue


def no_stubs(root: Path) -> Result:
    """HEURISTIC: a function that only declares itself (body = pass / ... / raise NotImplementedError / a docstring) or a TODO/FIXME marker in non-test
    source is unfinished work presented as code. Abstract methods, protocols and overloads are skipped."""
    bad, checked = [], 0
    for f, rel, tree_ in _py_modules(root):
        if _is_test(rel):
            continue
        for node in ast.walk(tree_):
            if not isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef)):
                continue
            decos = " ".join(ast.unparse(d) for d in node.decorator_list)
            if re.search(r"abstractmethod|overload|Protocol", decos):
                continue
            checked += 1
            body = [b for b in node.body if not (isinstance(b, ast.Expr) and isinstance(getattr(b, "value", None), ast.Constant) and isinstance(b.value.value, str))]
            only_stub = (not body) or all(isinstance(b, ast.Pass) or (isinstance(b, ast.Expr) and isinstance(b.value, ast.Constant) and b.value.value is Ellipsis)
                                          or (isinstance(b, ast.Raise) and "NotImplementedError" in ast.unparse(b)) for b in body)
            if only_stub and node.name != "__init__":
                bad.append(f"{rel}:{node.lineno}: {node.name}() no tiene lógica (pass / ... / NotImplementedError)")
    marker = re.compile(r"(#|//|/\*)\s*(TODO|FIXME|XXX)\b")
    for f in _files(root, (".py", ".java", ".ts", ".tsx", ".js", ".jsx", ".sql", ".sh")):
        rel = str(f.relative_to(root))
        if _is_test(rel):
            continue
        for n, line in enumerate(f.read_text(encoding="utf-8", errors="replace").splitlines(), 1):
            if marker.search(line):
                bad.append(f"{rel}:{n}: marcador TODO/FIXME en código entregado")
    if checked == 0 and not bad:
        return Result("no_stubs", NO_EVALUADO, "heuristic", ["no se encontraron funciones Python ni marcadores que revisar"], 0)
    return Result("no_stubs", NO_CUMPLE if bad else CUMPLE, "heuristic", bad, checked)


_DESTRUCTIVE = re.compile(r"\b(flushdb|flushall)\b|\bDROP\s+(TABLE|DATABASE|SCHEMA)\b|\bTRUNCATE\b", re.IGNORECASE)
_TEST_GUARD = re.compile(r"[A-Z_]*TEST[A-Z_]*(HOST|DB|URL|DATABASE)|(HOST|DB|URL|DATABASE)[A-Z_]*TEST|ROLLBACK|rollback\(|tmp_path|tempfile|sqlite:///:memory:|testcontainers", re.IGNORECASE)


def tests_isolated(root: Path) -> Result:
    """HEURISTIC: a test file that runs a destructive operation (flushdb/flushall/DROP/TRUNCATE) must show an isolation guard: a test-only connection variable
    (e.g. APP_TEST_DB_HOST), a rollback, a temp dir or an in-memory database. A test must never inherit its target from the application's environment."""
    bad, checked = [], 0
    for f in _files(root, (".py", ".ts", ".tsx", ".js", ".jsx", ".java")):
        rel = str(f.relative_to(root))
        if not _is_test(rel):
            continue
        text = f.read_text(encoding="utf-8", errors="replace")
        checked += 1
        hits = [(n, l) for n, l in enumerate(text.splitlines(), 1) if _DESTRUCTIVE.search(l) and not l.lstrip().startswith(("#", "//", "--"))]
        if hits and not _TEST_GUARD.search(text):
            n, l = hits[0]
            bad.append(f"{rel}:{n}: operación destructiva sin guarda de aislamiento ({l.strip()[:60]})")
        if re.search(r"os\.(getenv|environ(\.get)?)\(?\[?\s*['\"](?!\w*TEST)\w*(REDIS|VALKEY|DB|DATABASE|POSTGRES)\w*(HOST|URL|URI)\w*['\"]", text) and hits:
            bad.append(f"{rel}: hereda el destino de la variable de producción en una prueba destructiva")
    if checked == 0:
        return Result("tests_isolated", NO_EVALUADO, "heuristic", ["no se encontraron archivos de prueba"], 0)
    return Result("tests_isolated", NO_CUMPLE if bad else CUMPLE, "heuristic", bad, checked)


def no_silent_except(root: Path) -> Result:
    """STATIC (Python AST) + structural (Java/Kotlin, TypeScript/JavaScript: Spring, Angular, React, Node). An `except` that catches everything (bare, Exception, BaseException) must re-raise, log the traceback (logger.*, logging.*,
    traceback.print_exc, exc_info=True) or return an explicit error. Swallowing it (pass / continue / returning a success value) hides failures.
    Java/Kotlin (catch of Exception/Throwable/RuntimeException/Error) and TypeScript/JavaScript (every catch): silent = the block does nothing
    with the error (empty, or only `return <literal>`, `continue`, `break`), plus `.catch(() => {}|[]|null)` and a subscription's
    `error: () => {}`. A variable named `ignored`/`expected`, a comment inside the block or (for `.catch(...)`) on the same line states the intent and is not reported.
    Third-party code copied into the repository (vendor/, jquery/, plugins/, assets/, *.min.js) is skipped."""
    bad, checked = [], 0
    for f, rel, tree_ in _py_modules(root):
        if _is_test(rel):
            continue
        for node in ast.walk(tree_):
            if not isinstance(node, ast.ExceptHandler):
                continue
            kind = ast.unparse(node.type) if node.type is not None else ""
            if kind not in ("", "Exception", "BaseException"):
                continue
            checked += 1
            src = " ".join(ast.unparse(b) for b in node.body)
            handled = any(isinstance(n, ast.Raise) for b in node.body for n in ast.walk(b)) or re.search(
                r"(logger|logging|log)\.(error|exception|warning|critical)|print_exc|exc_info|traceback\.", src)
            if not handled:
                bad.append(f"{rel}:{node.lineno}: except {kind or '(vacío)'} traga el error sin traza ni relanzar")
    from verifiers import stacks
    for suffixes, reader in ((stacks.JAVA_SUFFIXES, stacks.java_catches), (stacks.JS_SUFFIXES, stacks.js_catches)):
        for f in _files(root, suffixes):
            rel = str(f.relative_to(root))
            if not stacks.is_source(f.name, suffixes, rel if suffixes == stacks.JS_SUFFIXES else "") or _is_test(rel):
                continue
            for c in reader(f.read_text(encoding="utf-8", errors="replace")):
                checked += 1
                if not c.handled:
                    bad.append(f"{rel}:{c.line}: {c.kind} traga el error sin traza ni relanzar")
    if checked == 0:
        return Result("no_silent_except", NO_EVALUADO, "static", ["no hay bloques except amplios que revisar"], 0)
    return Result("no_silent_except", NO_CUMPLE if bad else CUMPLE, "static", bad, checked)


def webhooks_fail_closed(root: Path) -> Result:
    """HEURISTIC: webhook routes must use known fail-closed auth or verify a shared secret in constant time."""
    bad, checked = [], 0
    for f in _files(root, (".py",)):
        text = f.read_text(encoding="utf-8", errors="replace")
        for m in _ROUTE_PY.finditer(text):
            if not _WEBHOOK_PATH.search(m.group(2)):
                continue
            checked += 1
            end = text.find("\n@", m.end())
            block = text[m.start(): end if end != -1 else len(text)]
            if _HTTP_AUTH_DEPENDENCY.search(block):
                continue
            secret_check = block
            if _INTERNAL_KEY_DEPENDENCY.search(block):
                secret_check = _python_function_block(text, "_check_internal_key")
            if not re.search(r"compare_digest", secret_check):
                bad.append(f"{f.relative_to(root)}: {m.group(2)} no compara el secreto en tiempo constante (hmac.compare_digest)")
            if not re.search(_WEBHOOK_REJECTION, secret_check):
                bad.append(f"{f.relative_to(root)}: {m.group(2)} no responde 401/403/503 cuando falta o no coincide el secreto")
    const_time = {"spring": r"MessageDigest\.isEqual", "nestjs": r"timingSafeEqual", "express": r"timingSafeEqual"}
    reject = r"\b(401|403|503)\b|UNAUTHORIZED|FORBIDDEN|SERVICE_UNAVAILABLE|Unauthorized\w*Exception|Forbidden\w*Exception|ServiceUnavailable\w*Exception"
    for rel, r in _stack_routes(root):
        if not _WEBHOOK_PATH.search(r.path):
            continue
        checked += 1
        if r.authorized:
            continue
        if not re.search(const_time[r.framework], r.body):
            bad.append(f"{rel}:{r.line}: {r.path} no compara el secreto en tiempo constante ({const_time[r.framework].replace(chr(92), '')})")
        if not re.search(reject, r.body):
            bad.append(f"{rel}:{r.line}: {r.path} no responde 401/403/503 cuando falta o no coincide el secreto")
    if checked == 0:
        return Result("webhooks_fail_closed", NO_EVALUADO, "heuristic",
                      ["no se encontraron rutas webhook de FastAPI, Spring, NestJS ni Express (otros frameworks no se evalúan)"], 0)
    return Result("webhooks_fail_closed", NO_CUMPLE if bad else CUMPLE, "heuristic", bad, checked)


# ----------------------------------------------------------------------------- spec_traceability
_REQ_ID = re.compile(r"(?<![A-Za-z0-9-])(RF|RQ|REQ|HU|US|CU)-(\d{1,4})(?!\d)")


def _spec_files(root: Path) -> List[Path]:
    """Especificaciones del proyecto: changes/<cambio>/spec.md, docs/specs/**, specs/** y .agent/SPECS.md (sin plantillas)."""
    out = [f for f in _files(root, (".md",)) if re.search(r"(^|/)(changes/[^/]+/spec\.md|docs/specs/.+|specs/.+)$",
                                                             str(f.relative_to(root)).replace(os.sep, "/"))]
    agent = root / ".agent" / "SPECS.md"
    if agent.exists():
        out.append(agent)
    return [f for f in out if "TEMPLATE" not in f.name.upper()]


def spec_traceability(root: Path) -> Result:
    """STATIC: every functional requirement ID (RF-, RQ-, REQ-, HU-, US-, CU-) of an approved specification is cited by at least one test
    (name, comment or scenario tag such as `@RF-01`; RF01, RF_01 and RF-1 count). Draft specs (state «borrador») are skipped: nothing is
    built yet. Non-functional requirements (RNF-) are measured, not unit-tested, and are not asked for here."""
    reqs = {}
    for f in _spec_files(root):
        text = f.read_text(encoding="utf-8", errors="replace")
        state = re.search(r"Estado:?\**\s*:?\s*\**\s*([A-Za-zÁÉÍÓÚáéíóú]+)", text)
        if state and state.group(1).lower() == "borrador":
            continue
        for m in _REQ_ID.finditer(text):
            reqs.setdefault((m.group(1), int(m.group(2))), f"{m.group(1)}-{m.group(2)}  ({f.relative_to(root)})")
    if not reqs:
        return Result("spec_traceability", NO_EVALUADO, "static", ["no hay especificaciones aprobadas con IDs de requisito"], 0)
    corpus = []
    for f in _files(root, (".py", ".java", ".kt", ".ts", ".tsx", ".js", ".jsx", ".feature", ".robot", ".cs", ".go")):
        rel = str(f.relative_to(root))
        if f.suffix == ".feature" or _is_test(rel):
            corpus.append(f.read_text(encoding="utf-8", errors="replace"))
    if not corpus:
        return Result("spec_traceability", NO_CUMPLE, "static", ["hay requisitos especificados y ninguna prueba en el repositorio"], len(reqs))
    tests = "\n".join(corpus)
    missing = [label for (prefix, num), label in sorted(reqs.items())
               if not re.search(rf"(?i)(?<![a-z0-9]){prefix}[-_]?0*{num}(?!\d)", tests)]
    return Result("spec_traceability", NO_CUMPLE if missing else CUMPLE, "static",
                  [f"{m}: ninguna prueba cita este requisito" for m in missing], len(reqs))


# ----------------------------------------------------------------------------- observability_min & observability_production
_OBS_KINDS = {
    "spring": {"build": ("pom.xml", "build.gradle", "build.gradle.kts"), "marker": r"spring-boot",
               "files": (".java", ".kt", ".xml", ".gradle", ".kts", ".properties", ".yml", ".yaml"),
               "health": r"spring-boot-starter-actuator|Mapping\(\s*(?:value\s*=\s*)?[\"'][^\"']*health",
               "readiness": r"management\.endpoint\.health\.probes\.enabled|livenessState|readinessState|/health/ready|/readyz?|/readiness",
               "structured_log": r"logging\.structured\.format|logging:\s*\n[ \t]+structured:\s*\n[ \t]+format:|logstash-logback-encoder|JsonLayout|net\.logstash\.logback",
               "status_503": r"SERVICE_UNAVAILABLE|503",
               "correlation": r"micrometer-tracing|spring-cloud-sleuth|opentelemetry|MDC\.put\s*\(|X-Request-Id|X-Correlation-Id|traceparent"},
    "fastapi": {"build": (), "marker": r"FastAPI\(", "files": (".py", ".toml", ".txt", ".cfg"),
                "health": r"[\"']/[\w/-]*(health|healthz|ready|readiness|live|liveness)[\"']",
                "readiness": r"[\"']/[\w/-]*(ready|readiness|readyz)[\"']|[\"']/[\w/-]*(live|liveness|livez)[\"']",
                "structured_log": r"structlog|pythonjsonlogger|python-json-logger|JsonFormatter|json\.dumps",
                "status_503": r"HTTP_503_SERVICE_UNAVAILABLE|status_code\s*=\s*503|\b503\b",
                "correlation": r"opentelemetry|X-Request-Id|X-Correlation-Id|request_id_ctx|correlation_id|asgi-correlation-id|traceparent"},
    "node": {"build": ("package.json",), "marker": r"\"(express|@nestjs/core|fastify)\"", "files": (".ts", ".js", ".mjs", ".json"),
             "health": r"[\"'`]/[\w/-]*(health|healthz|ready|readiness|live|liveness)[\"'`]|@nestjs/terminus",
             "readiness": r"[\"'`]/[\w/-]*(ready|readiness|readyz)[\"'`]|@nestjs/terminus",
             "structured_log": r"\bpino\b|winston|bunyan|JSON\.stringify\s*\(",
             "status_503": r"status\(\s*503\s*\)|status:\s*503|SERVICE_UNAVAILABLE",
             "correlation": r"opentelemetry|x-request-id|x-correlation-id|AsyncLocalStorage|cls-rtracer|genReqId|nestjs-cls|traceparent"},
    "nextjs-api": {"build": ("package.json",), "marker": r"\"next\"", "files": (".ts", ".tsx", ".js", ".mjs", ".json"),
                   "requires_api_dir": True,
                   "health": r"api/health/route\.(ts|js)|[\"'`]/api/(health|healthz|ready|live)[\"'`]",
                   "readiness": r"api/health/ready/route\.(ts|js)|[\"'`]/api/health/ready[\"'`]|[\"'`]/api/ready[\"'`]",
                   "structured_log": r"\bpino\b|JSON\.stringify\s*\(",
                   "status_503": r"status:\s*503|\b503\b",
                   "correlation": r"opentelemetry|x-request-id|x-correlation-id|traceparent"},
}


def _detected_obs_backends(root: Path):
    """Yield (kind, spec, combined_text, rel_paths_str) for each detected backend in `root`."""
    for kind, spec in _OBS_KINDS.items():
        if spec["build"]:
            present = any(
                re.search(spec["marker"], f.read_text(encoding="utf-8", errors="replace"))
                for f in _files(root, spec["build"])
                if f.name in spec["build"]
            )
        else:
            present = any(
                re.search(spec["marker"], f.read_text(encoding="utf-8", errors="replace"))
                for f in _files(root, (".py",))
                if not _is_test(str(f.relative_to(root)))
            )
        if not present:
            continue
        files = [f for f in _files(root, spec["files"]) if f.is_file() and not _is_test(str(f.relative_to(root)))]
        rels = [f.relative_to(root).as_posix() for f in files]
        if spec.get("requires_api_dir") and not any("/api/" in r or r.startswith("api/") for r in rels):
            continue
        text = "\n".join(rels) + "\n" + "\n".join(f.read_text(encoding="utf-8", errors="replace") for f in files)
        yield kind, spec, text


def observability_min(root: Path) -> Result:
    """STATIC: a backend (Spring Boot, FastAPI, Express/NestJS/Fastify, or Next.js with /api routes) exposes a health check
    and carries a correlation id through its logs (rules/common/observability.md §1-§2). Pure frontends are not evaluated."""
    found, bad = [], []
    for kind, spec, text in _detected_obs_backends(root):
        found.append(kind)
        if not re.search(spec["health"], text, re.IGNORECASE):
            bad.append(f"{kind}: sin health check (Actuator o una ruta /health, /ready o /live)")
        if not re.search(spec["correlation"], text, re.IGNORECASE):
            bad.append(f"{kind}: sin id de correlación en los logs (Micrometer Tracing, OpenTelemetry, MDC o X-Request-Id)")
    if not found:
        return Result("observability_min", NO_EVALUADO, "static", ["no se encontró un backend Spring Boot, FastAPI, Express, NestJS, Fastify ni Next.js API"], 0)
    return Result("observability_min", NO_CUMPLE if bad else CUMPLE, "static", bad, len(found))


def _validate_slo_thresholds(root: Path) -> List[str]:
    tp = root / ".agent" / "thresholds.json"
    if not tp.is_file():
        return []
    try:
        data = json.loads(tp.read_text(encoding="utf-8", errors="replace"))
    except (OSError, json.JSONDecodeError) as exc:
        return [f".agent/thresholds.json: JSON inválido ({exc})"]
    if not isinstance(data, dict) or "slo" not in data:
        return []
    slo = data.get("slo")
    if not isinstance(slo, dict):
        return [".agent/thresholds.json: el bloque `slo` debe ser un objeto JSON"]
    avail = slo.get("availability_target")
    lat = slo.get("latency_p95_ms")
    avail_ok = isinstance(avail, (int, float)) and not isinstance(avail, bool) and avail > 0
    lat_ok = isinstance(lat, (int, float)) and not isinstance(lat, bool) and lat > 0
    if not (avail_ok or lat_ok):
        return [".agent/thresholds.json: el bloque `slo` debe definir `availability_target` o `latency_p95_ms` numéricos > 0"]
    return []


def observability_production(root: Path) -> Result:
    """STATIC: production observability checks from rules/common/observability.md §1, §3, §9:
    separated readiness probe, structured JSON logs, explicit 503 on down dependencies, and written alert thresholds."""
    found, bad = [], []
    has_thresholds = (root / ".agent" / "thresholds.json").is_file() or any(
        "threshold" in f.name.lower() for f in _files(root, (".json", ".yml", ".yaml"))
    )
    for kind, spec, text in _detected_obs_backends(root):
        found.append(kind)
        if not re.search(spec["readiness"], text, re.IGNORECASE):
            bad.append(f"{kind}: sin sonda de preparación separada (/health/ready, /ready o probes de Actuator)")
        if not re.search(spec["structured_log"], text, re.IGNORECASE):
            bad.append(f"{kind}: sin logs estructurados JSON (structlog, JsonFormatter, pino o logging.structured.format)")
        if not re.search(spec["status_503"], text, re.IGNORECASE):
            bad.append(f"{kind}: sin respuesta HTTP 503 para dependencias caídas")
    if not found:
        return Result("observability_production", NO_EVALUADO, "static", ["no se encontró un backend evaluable"], 0)
    if not has_thresholds:
        bad.append("sin archivo de umbrales escritos (.agent/thresholds.json o equivalente; rules/common/observability.md §9)")
    bad.extend(_validate_slo_thresholds(root))
    return Result("observability_production", NO_CUMPLE if bad else CUMPLE, "static", bad, len(found))


# ----------------------------------------------------------------------------- dependencies_current
def dependencies_current(root: Path, rows=None) -> Result:
    """Every direct dependency (npm, Maven, Gradle and its plugins/catalog/wrapper, Python) is on the newest stable release that is compatible
    with the rest of the manifest (scripts/outdated_dependencies.py, which queries the official registries). NO_CUMPLE when one is a MAJOR or
    MINOR behind or the installed version is marked obsolete in its registry; a patch lag is listed but does not fail. Offline or private
    registries are NO_EVALUADO for those packages, never assumed current. `rows` lets a test inject the analysis."""
    if rows is None:
        import importlib.util
        spec = importlib.util.spec_from_file_location("outdated_dependencies", _FRAMEWORK_ROOT / "scripts" / "outdated_dependencies.py")
        mod = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(mod)
        rows = mod.analyze(root)
    if not rows:
        return Result("dependencies_current", NO_EVALUADO, "static", ["no se encontró ningún manifiesto de dependencias"], 0)
    resolved = [r for r in rows if not r.get("unresolved")]
    bad = [f"{r['file']}: {r['name']} {r['current']} -> {r['target']}" + (" (obsoleta en el registro)" if r.get("deprecated") else "")
           + (f" — {r['note']}" if r.get("note") else "")
           for r in resolved if r.get("deprecated") or r.get("lag") in ("major", "minor")]
    unresolved = [f"{r['file']}: {r['name']} sin resolver ({r['unresolved']})" for r in rows if r.get("unresolved")]
    patch = sum(1 for r in resolved if r.get("lag") == "patch")
    detail = bad + ([f"{patch} dependencias con solo un parche de atraso (no hacen fallar)"] if patch else []) + unresolved
    if bad:
        return Result("dependencies_current", NO_CUMPLE, "network", detail, len(resolved))
    if not resolved:
        return Result("dependencies_current", NO_EVALUADO, "network", detail, 0)
    return Result("dependencies_current", CUMPLE, "network", detail, len(resolved))


_COMMENT_ON = re.compile(
    r"COMMENT\s+ON\s+(?P<kind>TABLE|COLUMN)\s+(?P<ref>[\w.\"]+)\s+IS\s+'(?P<text>(?:[^']|'')*)'",
    re.IGNORECASE,
)
_ALTER_ADD_COLUMN = re.compile(
    r'ALTER\s+TABLE\s+(?:IF\s+EXISTS\s+)?(?:ONLY\s+)?(?P<t>(?:"?\w+"?\.)?"?\w+"?)\s+'
    r'ADD\s+COLUMN\s+(?:IF\s+NOT\s+EXISTS\s+)?"?(?P<c>\w+)"?\s+(?P<ty>[\w]+)',
    re.IGNORECASE,
)
_SELF_EXPLANATORY = {
    "id", "ref", "row_version", "fecha_creacion", "fecha_modificacion", "usuario_creacion",
    "usuario_modificacion", "activo", "borrado", "created_at", "updated_at", "created_by", "updated_by",
}
_TABLE_CONSTRAINT = ("CONSTRAINT", "PRIMARY", "FOREIGN", "UNIQUE", "CHECK", "EXCLUDE", "LIKE")


def _short(name: str) -> str:
    return name.replace('"', "").split(".")[-1].lower()


def _add_model_column(tables, table: str, column: str, data_type: str, relative: str) -> None:
    columns = tables.setdefault(table, [])
    for index, existing in enumerate(columns):
        if existing[0] == column:
            columns[index] = (column, data_type, relative)
            return
    columns.append((column, data_type, relative))


def schema_model(root: Path):
    """Return SQL-created columns and their table/column comments for live tables."""
    sql_files = _files(root, (".sql",))
    active_migrations = _active_sql_tables(sql_files)
    snapshot_path = root / "db" / "schema" / "schema.sql"
    snapshot_tables: set[str] = set()
    if snapshot_path.is_file():
        snap_sql = _strip_sql_comments(snapshot_path.read_text(encoding="utf-8", errors="replace"))
        snapshot_tables = {
            m.group("name").replace('"', "").split(".")[-1].lower()
            for m in _CREATE_TABLE.finditer(snap_sql)
        }
    tables, table_comments, column_comments = {}, {}, {}
    for sql_file in sql_files:
        is_snapshot = sql_file == snapshot_path
        raw = sql_file.read_text(encoding="utf-8", errors="replace")
        relative = str(sql_file.relative_to(root))
        for match in _COMMENT_ON.finditer(raw):
            parts = [part.strip('"').lower() for part in match.group("ref").split(".")]
            text = match.group("text").replace("''", "'")
            if match.group("kind").upper() == "TABLE":
                table_comments[parts[-1]] = text
            elif len(parts) >= 2:
                column_comments[(parts[-2], parts[-1])] = text
        sql = _strip_sql_comments(raw)
        for match in _CREATE_TABLE.finditer(sql):
            table = _short(match.group("name"))
            if not is_snapshot and table not in active_migrations:
                continue
            if not is_snapshot and snapshot_tables and table in snapshot_tables:
                continue
            for column in _split_columns(match.group("body")):
                parsed = re.match(r'^"?(\w+)"?\s+([\w\[\]]+)', column)
                if parsed and parsed.group(1).upper() not in _TABLE_CONSTRAINT:
                    _add_model_column(tables, table, parsed.group(1).lower(), parsed.group(2).lower(), relative)
        for match in _ALTER_ADD_COLUMN.finditer(sql):
            table = _short(match.group("t"))
            if not is_snapshot and table not in active_migrations:
                continue
            if not is_snapshot and snapshot_tables and table in snapshot_tables:
                continue
            _add_model_column(
                tables,
                table,
                match.group("c").lower(),
                match.group("ty").lower(),
                relative,
            )
    return tables, table_comments, column_comments


def data_dictionary(root: Path) -> Result:
    """Require table and non-audit-column COMMENT ON declarations in SQL migrations."""
    tables, table_comments, column_comments = schema_model(root)
    if not tables:
        return Result("data_dictionary", NO_EVALUADO, "static", ["no se encontró ningún CREATE TABLE en archivos .sql"], 0)
    bad, checked = [], 0
    for table, columns in sorted(tables.items()):
        checked += 1
        if table not in table_comments:
            bad.append(f"{table}: sin COMMENT ON TABLE")
        for column, _data_type, relative in columns:
            if column in _SELF_EXPLANATORY:
                continue
            checked += 1
            if (table, column) not in column_comments:
                bad.append(f"{relative}: {table}.{column} sin COMMENT ON COLUMN")
    return Result("data_dictionary", NO_CUMPLE if bad else CUMPLE, "static", bad[:200], checked)


def pii_classified(root: Path) -> Result:
    """Require personal-data classification in column comments, using names and project patterns only."""
    from verifiers import personal_data as pd

    tables, _table_comments, column_comments = schema_model(root)
    if not tables:
        return Result("pii_classified", NO_EVALUADO, "heuristic", ["no se encontró ningún CREATE TABLE en archivos .sql"], 0)
    classifier = pd.Classifier(pd.load_extensions(root))
    bad, found = [], 0
    for table, columns in sorted(tables.items()):
        for column, data_type, relative in columns:
            status, category, sensitive = classifier.classify(table, column)
            if status != pd.PII or category == "credential":
                continue
            found += 1
            if not pd.DECLARED_RE.search(column_comments.get((table, column), "")):
                suffix = ", sensible" if sensitive else ""
                bad.append(f"{relative}: {table}.{column} ({category}{suffix}) sin clasificación en COMMENT ON COLUMN")
            if category == "payment_card" and re.match(r"(?i)(var)?char|text|character", data_type) and not re.search(
                r"(token|hash|cifrad|encrypt|mask|last4|ultimos)", column, re.IGNORECASE
            ):
                bad.append(f"{relative}: {table}.{column} parece guardar un número de tarjeta legible (usa un token del procesador o cifra la columna)")
    if found == 0:
        checked = sum(len(columns) for columns in tables.values())
        return Result(
            "pii_classified",
            CUMPLE,
            "heuristic",
            ["ninguna columna con dato personal por nombre (la detección es por nombre: no examina valores)"],
            checked,
        )
    return Result("pii_classified", NO_CUMPLE if bad else CUMPLE, "heuristic", bad[:200], found)


# ----------------------------------------------------------------------------- session_policy
def session_policy(root: Path) -> Result:
    """HEURISTIC: session lifetime, idle timeout, cookie flags and tokens in browser storage against `.agent/session-policy.json`
    (NIST SP 800-63B-4 AAL2 maxima when the file is missing). Details and limits in verifiers/session_policy.py."""
    from verifiers import session_policy as sp
    pol, problems = sp.load_policy(root)
    if pol is None:
        return Result("session_policy", NO_EVALUADO, "heuristic", problems, 0)
    checked, bad = 0, list(problems)
    for f in _files(root, (".properties", ".yml", ".yaml")):
        rel = str(f.relative_to(root))
        if f.name.startswith(("application", "bootstrap")) and not _is_test(rel):
            n, b = sp.check_spring(rel, f, pol)
            checked, bad = checked + n, bad + b
    for f in _files(root, (".py",)):
        rel = str(f.relative_to(root))
        if _is_test(rel):
            continue
        n, b = sp.check_python(rel, f.read_text(encoding="utf-8", errors="replace"), pol)
        checked, bad = checked + n, bad + b
    for f in _files(root, (".js", ".jsx", ".mjs", ".cjs", ".ts", ".tsx")):
        rel = str(f.relative_to(root))
        if _is_test(rel) or f.name.endswith((".min.js", ".d.ts")):
            continue
        n, b = sp.check_js(rel, f.read_text(encoding="utf-8", errors="replace"), pol)
        checked, bad = checked + n, bad + b
    if checked == 0:
        return Result("session_policy", NO_CUMPLE if problems else NO_EVALUADO, "heuristic",
                      problems + [f"no se encontró configuración de sesión, cookies ni tokens en el navegador que revisar (política: {pol.source})"], 0)
    return Result("session_policy", NO_CUMPLE if bad else CUMPLE, "heuristic", bad[:200] + ([] if bad else [f"política: {pol.source}"]), checked)


# ----------------------------------------------------------------------------- on_conflict_unique
_CREATE_UNIQUE_IDX = re.compile(
    r'CREATE\s+UNIQUE\s+INDEX\s+(?:CONCURRENTLY\s+)?(?:IF\s+NOT\s+EXISTS\s+)?(?:"?\w+"?\s+)?ON\s+(?:ONLY\s+)?'
    r'(?P<table>(?:"?[\w]+"?\.)?"?[\w]+"?)\s*(?:USING\s+\w+\s*)?\((?P<cols>[^;)]*(?:\([^)]*\)[^;)]*)*)\)',
    re.IGNORECASE,
)
_ALTER_ADD_UNIQUE = re.compile(
    r'ALTER\s+TABLE\s+(?:ONLY\s+)?(?P<name>(?:"?[\w]+"?\.)?"?[\w]+"?)\s+'
    r'ADD\s+(?:CONSTRAINT\s+"?\w+"?\s+)?(?:PRIMARY\s+KEY|UNIQUE)\s*\((?P<cols>[^)]+)\)',
    re.IGNORECASE,
)
_INSERT_ON_CONFLICT = re.compile(
    r'INSERT\s+INTO\s+(?P<table>(?:"?[\w]+"?\.)?"?[\w]+"?)\b(?P<mid>[^;]*?)\bON\s+CONFLICT\s*\(\s*(?P<cols>[^)]+)\s*\)',
    re.IGNORECASE | re.DOTALL,
)


def _norm_conflict_cols(raw: str) -> tuple[str, ...]:
    cols = []
    for part in _split_columns(raw):
        cleaned = re.sub(r"\b(?:ASC|DESC|NULLS\s+FIRST|NULLS\s+LAST)\b", "", part, flags=re.IGNORECASE).strip()
        fn = re.match(r"^(?:lower|upper|trim|coalesce)\s*\(\s*\"?(\w+)\"?", cleaned, re.IGNORECASE)
        col = fn.group(1) if fn else cleaned.strip('"').split()[0] if cleaned else ""
        if col:
            cols.append(col.lower())
    return tuple(cols)


def on_conflict_unique(root: Path) -> Result:
    """STATIC/HEURISTIC: INSERT ... ON CONFLICT (<cols>) must match a real UNIQUE/PK constraint (including partition key)."""
    sql_files = _files(root, (".sql",))
    known_tables: set[str] = set()
    partitioned: Dict[str, str] = {}
    unique_sets: Dict[str, List[set[str]]] = {}

    for f in sql_files:
        sql = _strip_sql_comments(f.read_text(encoding="utf-8", errors="replace"))
        for m in _CREATE_TABLE.finditer(sql):
            t = _short(m.group("name"))
            known_tables.add(t)
            part_m = re.match(r'\s+BY\s+\w+\s*\(\s*"?(\w+)"?\s*\)', sql[m.end():], re.IGNORECASE)
            if part_m:
                partitioned[t] = part_m.group(1).lower()
            for c in _split_columns(m.group("body")):
                mt = re.match(r'^(?:CONSTRAINT\s+"?\w+"?\s+)?(?:PRIMARY\s+KEY|UNIQUE)\s*\(([^)]*)\)', c, re.IGNORECASE)
                if mt:
                    cols = {x.strip().strip('"').lower() for x in mt.group(1).split(",") if x.strip()}
                    if cols:
                        unique_sets.setdefault(t, []).append(cols)
                    continue
                cm = re.match(r'^"?(\w+)"?\s+[\w\[\]\(\), ]+?(?:\s|$)(.*)$', c, re.DOTALL)
                if cm and cm.group(1).upper() not in _TABLE_CONSTRAINT and re.search(r"\b(?:PRIMARY\s+KEY|UNIQUE)\b", cm.group(2), re.IGNORECASE):
                    unique_sets.setdefault(t, []).append({cm.group(1).lower()})
        for m in _ALTER_ADD_UNIQUE.finditer(sql):
            t = _short(m.group("name"))
            cols = {x.strip().strip('"').lower() for x in m.group("cols").split(",") if x.strip()}
            if cols:
                unique_sets.setdefault(t, []).append(cols)
        for m in _CREATE_UNIQUE_IDX.finditer(sql):
            t = _short(m.group("table"))
            cols = set(_norm_conflict_cols(m.group("cols")))
            if cols:
                unique_sets.setdefault(t, []).append(cols)

    scan_files = sql_files + [f for f in _files(root, (".py", ".java", ".kt", ".ts", ".js")) if not _is_test(str(f.relative_to(root)))]
    bad, checked = [], 0
    for f in scan_files:
        rel = str(f.relative_to(root))
        raw = f.read_text(encoding="utf-8", errors="replace")
        text = _strip_sql_comments(raw) if f.suffix.lower() == ".sql" else raw
        for m in _INSERT_ON_CONFLICT.finditer(text):
            t_raw = m.group("table").replace('"', "")
            t = _short(t_raw)
            conflict_cols = set(_norm_conflict_cols(m.group("cols")))
            if not conflict_cols:
                continue
            checked += 1
            line = text[:m.start()].count("\n") + 1
            if t in partitioned and partitioned[t] not in conflict_cols:
                bad.append(f"{rel}:{line}: INSERT INTO {t_raw} ON CONFLICT ({', '.join(sorted(conflict_cols))}) omite clave de partición '{partitioned[t]}'")
                continue
            if t in known_tables and not any(u == conflict_cols or u.issubset(conflict_cols) for u in unique_sets.get(t, [])):
                bad.append(f"{rel}:{line}: INSERT INTO {t_raw} ON CONFLICT ({', '.join(sorted(conflict_cols))}) sin índice UNIQUE/PK coincidente en .sql")

    if checked == 0:
        return Result("on_conflict_unique", NO_EVALUADO, "heuristic", ["no se encontraron sentencias INSERT ... ON CONFLICT (<cols>)"], 0)
    return Result("on_conflict_unique", NO_CUMPLE if bad else CUMPLE, "heuristic", bad[:200], checked)


# ----------------------------------------------------------------------------- ai_app_safety
# In a browser bundle every public env var (VITE_*, NEXT_PUBLIC_*, REACT_APP_*, NG_APP_*) is shipped to the client, so READING one
# that names an LLM provider exposes the key as much as writing it literally; process.env / import.meta.env is no exemption there.
_LLM_PROVIDER_TOKEN = r"(?:OPENAI|ANTHROPIC|CLAUDE|GEMINI|GOOGLE_AI|GROQ|OPENROUTER|MISTRAL|COHERE|DEEPSEEK|LLM)"
_FRONTEND_LLM_KEY_RE = re.compile(
    r"(?:\b(?:OPENAI_API_KEY|ANTHROPIC_API_KEY|GEMINI_API_KEY|GROQ_API_KEY|OPENROUTER_API_KEY|MISTRAL_API_KEY)\b"
    r"|\b(?:VITE|NEXT_PUBLIC|REACT_APP|NG_APP)_[A-Z0-9_]*" + _LLM_PROVIDER_TOKEN + r"[A-Z0-9_]*"
    r"|[\"'`](?:sk-(?:ant-|proj-)?[A-Za-z0-9_\-]{20,}|gsk_[A-Za-z0-9]{20,}|AIza[0-9A-Za-z_\-]{30,})[\"'`])"
)
_LLM_SDK_OR_CALL_RE = re.compile(
    r"""(?:\bfrom\s+(?:openai|anthropic|langchain\w*|google\.genai)\b|\bimport\s+(?:openai|anthropic|ollama)\b|new\s+(?:OpenAI|Anthropic)\s*\(|\.chat\.completions\.create\(|\.messages\.create\(|\.generate_content\(|:generateContent|(?:\+|`|\$\{[^}]+\})[^"\n`]*/chat/completions)"""
)
_LLM_CALL_INVOCATION_RE = re.compile(
    r"""(?:\.chat\.completions\.create\(|\.messages\.create\(|\.generate_content\(|:generateContent|(?:\+|`|\$\{[^}]+\})[^"\n`]*/chat/completions)"""
)


def ai_app_safety(root: Path) -> Result:
    """HEURISTIC: static checks for LLM client code (no keys in frontend, no eval/HTML sinks, timeout and max_tokens)."""
    checked, bad = 0, []
    for f in _files(root, (".py", ".js", ".jsx", ".ts", ".tsx", ".mjs")):
        rel = str(f.relative_to(root)).replace("\\", "/")
        if _is_test(rel) or rel.startswith("verifiers/") or f.name.endswith((".min.js", ".d.ts")):
            continue
        text = f.read_text(encoding="utf-8", errors="replace")
        is_frontend = rel.startswith("frontend/") or "/frontend/" in rel or "/environments/" in rel
        if is_frontend:
            for idx, line in enumerate(text.splitlines(), 1):
                if _FRONTEND_LLM_KEY_RE.search(line):
                    bad.append(f"{rel}:{idx}: clave o variable pública de proveedor LLM detectada en frontend (OWASP LLM02)")
                    checked += 1
        if not _LLM_SDK_OR_CALL_RE.search(text):
            continue
        checked += 1
        for idx, line in enumerate(text.splitlines(), 1):
            stripped = line.strip()
            if stripped.startswith(("#", "//", "*")):
                continue
            if re.search(r"\b(?:eval|exec)\s*\([^)]*(?:response|completion|llm_output|model_output|ai_reply)", stripped, re.IGNORECASE):
                bad.append(f"{rel}:{idx}: salida de LLM ejecutada con eval()/exec() (OWASP LLM06)")
            if re.search(r"(?:innerHTML\s*=|dangerouslySetInnerHTML|bypassSecurityTrustHtml)", stripped, re.IGNORECASE) and re.search(
                r"(?:response|completion|llm|assistant|ai_reply|answer)", stripped, re.IGNORECASE
            ):
                bad.append(f"{rel}:{idx}: salida de LLM inyectada como HTML sin sanitizar (OWASP LLM05)")
        if _LLM_CALL_INVOCATION_RE.search(text):
            has_timeout = bool(re.search(r"\b(?:timeout|request_timeout|deadline|AbortSignal\.timeout)\b", text))
            has_max_tokens = bool(re.search(r"\b(?:max_tokens|max_output_tokens|max_completion_tokens|num_predict)\b", text))
            if not has_timeout:
                bad.append(f"{rel}:1: llamada a LLM sin `timeout` explícito (OWASP LLM10)")
            if not has_max_tokens:
                bad.append(f"{rel}:1: llamada a LLM sin límite `max_tokens`/`max_output_tokens` (OWASP LLM10)")

    if checked == 0:
        return Result("ai_app_safety", NO_EVALUADO, "heuristic", ["sin código cliente de LLM ni llaves de LLM en frontend"], 0)
    return Result("ai_app_safety", NO_CUMPLE if bad else CUMPLE, "heuristic", bad[:200], checked)


# ----------------------------------------------------------------------------- mobile_security
_MOBILE_SENSITIVE_KEY_RE = re.compile(
    r"(?:access_?token|refresh_?token|id_?token|auth_?token|jwt|session_?token|password|secret|credential|api_?key)",
    re.IGNORECASE,
)
_MOBILE_INSECURE_STORAGE_RE = re.compile(
    r"(?:"
    r"AsyncStorage\.setItem"
    r"|(?:SharedPreferences|prefs|preferences)[^\n]*\.putString"
    r"|(?:SharedPreferences|prefs|sharedPreferences|preferences)[^\n]*\.setString(?:List)?"
    r"|GetStorage\([^)]*\)\.write"
    r"|UserDefaults(?:\.standard|\([^)]*\))\.set"
    r"|@AppStorage"
    r"|(?:Preferences|Storage)\.set\s*\(\s*\{[^}]*?\bkey\s*:\s*['\"][^'\"]*"
    r"|Preferences(?:\.Default)?\.Set"
    r")\s*(?:\(\s*)?[^;)\n]*"
    + _MOBILE_SENSITIVE_KEY_RE.pattern,
    re.IGNORECASE | re.DOTALL,
)
_MOBILE_PUBLIC_ENV_SECRET_RE = re.compile(
    r"(?:"
    r"\bEXPO_PUBLIC_[A-Z0-9_]*(?:SECRET|PRIVATE_KEY|PASSWORD|API_KEY|CLIENT_SECRET|ACCESS_TOKEN)\b"
    r"|String\.fromEnvironment\(\s*['\"][A-Z0-9_]*(?:SECRET|PRIVATE_KEY|PASSWORD|API_KEY|CLIENT_SECRET|ACCESS_TOKEN)['\"]"
    r"|--dart-define\s*=?\s*[A-Z0-9_]*(?:SECRET|PRIVATE_KEY|PASSWORD|API_KEY|CLIENT_SECRET|ACCESS_TOKEN)\b"
    r"|buildConfigField\s*\(?\s*['\"]String['\"]\s*,\s*['\"][A-Z0-9_]*(?:SECRET|PRIVATE_KEY|PASSWORD|API_KEY|CLIENT_SECRET|ACCESS_TOKEN)['\"]"
    r")"
)
_MOBILE_TLS_BYPASS_RE = re.compile(
    r"(?:"
    r"badCertificateCallback\s*=\s*\([^)]*\)\s*(?:=>\s*true|\{\s*return\s+true\s*;?\s*\})"
    r"|\b(?:TrustAllCerts|ALLOW_ALL_HOSTNAME_VERIFIER|DisabledTrustEvaluator)\b"
    r"|HostnameVerifier\s*\{[^}]*return\s+true"
    r"|override\s+fun\s+verify\s*\([^)]*\)\s*(?:=\s*true|\{[^}]*return\s+true)"
    r"|allowsInvalidSSLCertificates\s*=\s*true"
    r"|ServerCertificateCustomValidationCallback\s*=\s*\([^)]*\)\s*=>\s*true"
    r")",
    re.DOTALL,
)
_MOBILE_WEBVIEW_INJECTION_RE = re.compile(
    r"(?:allowUniversalAccessFromFileURLs\s*(?:=|:|\{)\s*true"
    r"|allowFileAccessFromFileURLs\s*(?:=|:|\{)\s*true"
    r"|setAllow(?:Universal|File)AccessFromFileURLs\(\s*true\s*\))"
)
_MOBILE_INDICATOR_FILES = (
    "AndroidManifest.xml",
    "Info.plist",
    "app.config.ts",
    "app.config.js",
    "eas.json",
    "Podfile",
    "Package.swift",
)


def _strip_comment_lines(text: str) -> str:
    return "\n".join(line for line in text.splitlines() if not line.lstrip().startswith(("#", "//", "*")))


def _has_mobile_project(root: Path) -> bool:
    for marker in _MOBILE_INDICATOR_FILES:
        for f in root.rglob(marker):
            rel = str(f.relative_to(root)).replace("\\", "/")
            if not any(part in rel.split("/") for part in ("node_modules", ".git", "build", "dist", ".expo")):
                return True
    for p in root.rglob("*.xcodeproj"):
        rel = str(p.relative_to(root)).replace("\\", "/")
        if p.is_dir() and not any(part in rel.split("/") for part in ("node_modules", ".git", "build", "dist")):
            return True
    for grad_name in ("build.gradle", "build.gradle.kts"):
        for g in root.rglob(grad_name):
            rel = str(g.relative_to(root)).replace("\\", "/")
            if any(part in rel.split("/") for part in (".git", "build", ".gradle")):
                continue
            if "com.android.application" in g.read_text(encoding="utf-8", errors="ignore"):
                return True
    for csproj in root.rglob("*.csproj"):
        rel = str(csproj.relative_to(root)).replace("\\", "/")
        if not any(part in rel.split("/") for part in (".git", "bin", "obj")) and "UseMaui" in csproj.read_text(encoding="utf-8", errors="ignore"):
            return True
    pkg = root / "package.json"
    if pkg.is_file():
        txt = pkg.read_text(encoding="utf-8", errors="ignore")
        if re.search(r'"(?:react-native|expo|@capacitor/core|@ionic/angular|@ionic/react)"', txt):
            return True
    pubspec = root / "pubspec.yaml"
    if pubspec.is_file() and "flutter" in pubspec.read_text(encoding="utf-8", errors="ignore").lower():
        return True
    return False


def mobile_security(root: Path) -> Result:
    """HEURISTIC: OWASP MASVS static checks for RN/Expo, Flutter/Dart, Android Kotlin, iOS Swift, Capacitor and .NET MAUI."""
    if not _has_mobile_project(root):
        return Result("mobile_security", NO_EVALUADO, "heuristic", ["sin archivos de aplicación móvil Android/iOS en el repositorio"], 0)

    checked, bad = 0, []
    for f in _files(root, (".ts", ".tsx", ".js", ".jsx", ".kt", ".kts", ".java", ".swift", ".dart", ".cs", ".xml", ".plist", ".gradle")):
        rel = str(f.relative_to(root)).replace("\\", "/")
        if _is_test(rel) or rel.startswith("verifiers/") or f.name.endswith((".min.js", ".d.ts")):
            continue
        checked += 1
        text = f.read_text(encoding="utf-8", errors="replace")
        code_text = _strip_comment_lines(text)
        if f.suffix not in (".xml", ".plist"):
            if _MOBILE_INSECURE_STORAGE_RE.search(code_text):
                bad.append(f"{rel}: token/secreto guardado en almacenamiento sin cifrado por hardware (MOBILE-INSECURE-TOKEN-STORAGE)")
            if _MOBILE_TLS_BYPASS_RE.search(code_text):
                bad.append(f"{rel}: verificación de certificado TLS desactivada (MOBILE-TLS-CERT-BYPASS)")
            if _MOBILE_WEBVIEW_INJECTION_RE.search(code_text):
                bad.append(f"{rel}: WebView habilita acceso a archivos/URLs locales file:// (MOBILE-WEBVIEW-JS-INJECTION)")
            for idx, line in enumerate(text.splitlines(), 1):
                stripped = line.strip()
                if stripped.startswith(("#", "//", "*")):
                    continue
                if _MOBILE_PUBLIC_ENV_SECRET_RE.search(stripped):
                    bad.append(f"{rel}:{idx}: secreto/credencial expuesto en constante o build pública móvil (MOBILE-PUBLIC-ENV-SECRET)")
        if f.name == "AndroidManifest.xml":
            if re.search(r'android:usesCleartextTraffic\s*=\s*"true"', text):
                bad.append(f"{rel}: android:usesCleartextTraffic=\"true\" detectado (MOBILE-CLEARTEXT-TRAFFIC)")
            if re.search(r'android:allowBackup\s*=\s*"true"', text):
                bad.append(f"{rel}: android:allowBackup=\"true\" detectado (MOBILE-ANDROID-BACKUP-ENABLED)")
            if re.search(r'android:debuggable\s*=\s*"true"', text):
                bad.append(f"{rel}: android:debuggable=\"true\" detectado (MOBILE-ANDROID-DEBUGGABLE)")
        elif f.name == "network_security_config.xml":
            if re.search(r'<base-config[^>]*cleartextTrafficPermitted\s*=\s*"true"', text):
                bad.append(f"{rel}: <base-config cleartextTrafficPermitted=\"true\"> habilita tráfico claro fuera de debug-overrides (MOBILE-CLEARTEXT-TRAFFIC)")
        elif f.name == "Info.plist" and re.search(r"<key>\s*NSAllowsArbitraryLoads\s*</key>\s*<true\s*/>", text):
            bad.append(f"{rel}: NSAllowsArbitraryLoads=true en Info.plist (MOBILE-CLEARTEXT-TRAFFIC)")

    if checked == 0:
        return Result("mobile_security", NO_EVALUADO, "heuristic", ["proyecto móvil sin archivos fuente inspeccionables"], 0)
    return Result("mobile_security", NO_CUMPLE if bad else CUMPLE, "heuristic", bad[:200], checked)


REGISTRY: Dict[str, Callable[..., Result]] = {"data_dictionary": data_dictionary, "pii_classified": pii_classified,
                                              "pk_uuid": pk_uuid, "compose_volumes": compose_volumes, "audit_triggers": audit_triggers,
                                              "on_conflict_unique": on_conflict_unique,
                                              "endpoints_auth": endpoints_auth,
                                              "endpoints_function_authz": endpoints_function_authz, "versions_current": versions_current,
                                              "dependencies_current": dependencies_current,
                                              "no_stubs": no_stubs, "tests_isolated": tests_isolated, "no_silent_except": no_silent_except,
                                              "webhooks_fail_closed": webhooks_fail_closed,
                                              "spec_traceability": spec_traceability,
                                              "observability_min": observability_min,
                                              "observability_production": observability_production,
                                              "session_policy": session_policy,
                                              "ai_app_safety": ai_app_safety,
                                              "mobile_security": mobile_security,
                                              "sql_zero_downtime": lambda root: sql_zero_downtime(root),
                                              "dr_readiness": lambda root: dr_readiness(root)}


# ----------------------------------------------------------------------------- sql_zero_downtime & dr_readiness
_SQL_CREATE_INDEX_RE = re.compile(
    r"\bCREATE\s+(?:UNIQUE\s+)?INDEX\s+(?!CONCURRENTLY\b)(?:IF\s+NOT\s+EXISTS\s+)?"
    r"(?:\"[\w]+\"|[\w]+)?\s*ON\s+(?!ONLY\b)(?P<table>(?:\"[\w]+\"\.|[\w]+\.)?(?:\"[\w]+\"|[\w]+))",
    re.IGNORECASE,
)
_SQL_ALTER_LOCKING_RE = re.compile(
    r"\bALTER\s+TABLE\s+(?:IF\s+EXISTS\s+)?(?:ONLY\s+)?(?P<table>(?:\"[\w]+\"\.|[\w]+\.)?(?:\"[\w]+\"|[\w]+))\s+"
    r"(?P<action>ADD\s+COLUMN|ADD\s+CONSTRAINT|ALTER\s+COLUMN|DROP\s+COLUMN|RENAME\b|VALIDATE\s+CONSTRAINT)\b(?P<tail>[^;]*)",
    re.IGNORECASE | re.DOTALL,
)
_SQL_ADD_CHECK_FK_RE = re.compile(
    r"\bADD\s+(?:CONSTRAINT\s+(?:\"[\w]+\"|[\w]+)\s+)?(?:CHECK|FOREIGN\s+KEY)\b",
    re.IGNORECASE,
)


def _strip_sql_comments_and_plpgsql_exec(sql: str) -> str:
    cleaned = _strip_sql_comments(sql)
    return re.sub(r"EXECUTE\s+format\s*\([^;]*\)", " ", cleaned, flags=re.IGNORECASE | re.DOTALL)


def sql_zero_downtime(root: Path) -> Result:
    """STATIC: PostgreSQL zero-downtime DDL checks on .sql migrations modifying pre-existing tables."""
    checked, bad = 0, []
    for f in _files(root, (".sql",)):
        rel = str(f.relative_to(root)).replace("\\", "/")
        if _is_test(rel) or rel.startswith("verifiers/") or rel == "sql/auditoria_estandar_completo.sql":
            continue
        raw = f.read_text(encoding="utf-8", errors="replace")
        sql = _strip_sql_comments_and_plpgsql_exec(raw)
        created_tables = {_short(m.group("name")) for m in _CREATE_TABLE.finditer(sql)}
        has_lock_timeout = bool(re.search(r"\bSET\s+(?:LOCAL\s+)?lock_timeout\s*=", sql, re.IGNORECASE))
        file_has_external_ddl = False

        for m in _SQL_CREATE_INDEX_RE.finditer(sql):
            tbl_raw = m.group("table").replace('"', "")
            if re.match(r"(?i)^auditoria(?:_control)?\.", tbl_raw):
                continue
            if _short(tbl_raw) in created_tables:
                continue
            file_has_external_ddl = True
            line = sql[:m.start()].count("\n") + 1
            bad.append(f"{rel}:{line}: CREATE INDEX sin CONCURRENTLY sobre tabla existente `{tbl_raw}` (SQL-INDEX-NOT-CONCURRENT)")

        missing_lt_reported = False
        for m in _SQL_ALTER_LOCKING_RE.finditer(sql):
            tbl_raw = m.group("table").replace('"', "")
            if re.match(r"(?i)^auditoria(?:_control)?\.", tbl_raw):
                continue
            if _short(tbl_raw) in created_tables:
                continue
            file_has_external_ddl = True
            line = sql[:m.start()].count("\n") + 1
            if not has_lock_timeout and not missing_lt_reported:
                bad.append(f"{rel}:{line}: ALTER TABLE sobre `{tbl_raw}` sin `SET lock_timeout` en el archivo (SQL-DDL-WITHOUT-LOCK-TIMEOUT)")
                missing_lt_reported = True
            tail = m.group("action") + " " + m.group("tail")
            if _SQL_ADD_CHECK_FK_RE.search(tail) and not re.search(r"\bNOT\s+VALID\b", tail, re.IGNORECASE):
                bad.append(f"{rel}:{line}: ADD CONSTRAINT CHECK/FK sobre `{tbl_raw}` sin `NOT VALID` (SQL-CONSTRAINT-WITHOUT-NOT-VALID)")

        if file_has_external_ddl:
            checked += 1

    if checked == 0:
        return Result("sql_zero_downtime", NO_EVALUADO, "static", ["sin DDL de migración sobre tablas preexistentes en archivos .sql"], 0)
    return Result("sql_zero_downtime", NO_CUMPLE if bad else CUMPLE, "static", bad[:200], checked)


def _check_dr_policy_file(p: Path, bad: List[str]) -> int:
    try:
        data = json.loads(p.read_text(encoding="utf-8", errors="replace"))
    except (OSError, json.JSONDecodeError) as exc:
        bad.append(f".agent/dr-policy.json: JSON inválido ({exc})")
        return 1
    if not isinstance(data, dict):
        bad.append(".agent/dr-policy.json: debe ser un objeto JSON")
        return 1
    rto = data.get("rto_minutes")
    rpo = data.get("rpo_minutes")
    if not isinstance(rto, (int, float)) or isinstance(rto, bool) or rto <= 0:
        bad.append(".agent/dr-policy.json: falta `rto_minutes` numérico > 0")
    if not isinstance(rpo, (int, float)) or isinstance(rpo, bool) or rpo < 0:
        bad.append(".agent/dr-policy.json: falta `rpo_minutes` numérico >= 0")
    if not str(data.get("backup_strategy") or "").strip():
        bad.append(".agent/dr-policy.json: falta `backup_strategy`")
    if not str(data.get("restore_command") or "").strip():
        bad.append(".agent/dr-policy.json: falta `restore_command` verificable")
    return 1


def _check_compose_dr(f: Path, rel: str, bad: List[str]) -> int:
    import yaml
    try:
        data = yaml.safe_load(f.read_text(encoding="utf-8", errors="replace"))
    except (OSError, yaml.YAMLError) as exc:
        bad.append(f"{rel}: YAML inválido ({exc})")
        return 1
    if not isinstance(data, dict) or not isinstance(data.get("services"), dict):
        return 0
    checked_svc = 0
    skip_profiles = {"test", "tools", "dev", "screenshots", "mobile-mast"}
    for name, svc in data["services"].items():
        if not isinstance(svc, dict):
            continue
        if not (svc.get("image") or svc.get("build")):
            continue
        profiles = {str(p).lower() for p in (svc.get("profiles") or [])}
        if profiles & skip_profiles:
            continue
        entry = svc.get("entrypoint")
        if entry == ["true"] or entry == "true" or svc.get("restart") == "no":
            continue
        checked_svc += 1
        if not svc.get("healthcheck"):
            bad.append(f"{rel}: servicio `{name}` sin `healthcheck`")
        if not svc.get("restart"):
            bad.append(f"{rel}: servicio `{name}` sin política `restart`")
    return checked_svc


def _check_k8s_dr(f: Path, rel: str, bad: List[str]) -> int:
    import yaml
    raw = f.read_text(encoding="utf-8", errors="replace")
    if "kind:" not in raw or ("Deployment" not in raw and "StatefulSet" not in raw):
        return 0
    checked_k8s = 0
    try:
        docs = list(yaml.safe_load_all(raw))
    except yaml.YAMLError as exc:
        bad.append(f"{rel}: YAML K8s inválido ({exc})")
        return 1
    for doc in docs:
        if not isinstance(doc, dict) or doc.get("kind") not in ("Deployment", "StatefulSet"):
            continue
        checked_k8s += 1
        spec = (doc.get("spec") or {}).get("template", {}).get("spec", {}) or {}
        containers = spec.get("containers") or []
        if not containers:
            continue
        if not any(isinstance(c, dict) and c.get("readinessProbe") for c in containers):
            bad.append(f"{rel}: {doc.get('kind')} sin `readinessProbe`")
        if not any(isinstance(c, dict) and c.get("livenessProbe") for c in containers):
            bad.append(f"{rel}: {doc.get('kind')} sin `livenessProbe`")
        if not any(isinstance(c, dict) and isinstance(c.get("resources"), dict) and c["resources"].get("limits") for c in containers):
            bad.append(f"{rel}: {doc.get('kind')} sin `resources.limits`")
    return checked_k8s


def dr_readiness(root: Path) -> Result:
    """STATIC: checks DR policy (.agent/dr-policy.json), Compose healthcheck/restart and K8s probes/limits."""
    checked, bad = 0, []
    dr_policy = root / ".agent" / "dr-policy.json"
    if dr_policy.is_file():
        checked += _check_dr_policy_file(dr_policy, bad)
    for f in _files(root, (".yml", ".yaml")):
        rel = str(f.relative_to(root)).replace("\\", "/")
        if _is_test(rel) or rel.startswith(("templates/", ".github/", ".gitlab/")):
            continue
        if re.match(r"^(?:docker-)?compose.*\.ya?ml$", f.name):
            checked += _check_compose_dr(f, rel, bad)
        else:
            checked += _check_k8s_dr(f, rel, bad)
    if checked == 0:
        return Result("dr_readiness", NO_EVALUADO, "static", ["sin .agent/dr-policy.json, docker-compose ni manifiestos K8s evaluables"], 0)
    return Result("dr_readiness", NO_CUMPLE if bad else CUMPLE, "static", bad[:200], checked)
