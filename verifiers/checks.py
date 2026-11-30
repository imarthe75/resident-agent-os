import json
import os
import re
from dataclasses import dataclass, field
from pathlib import Path
from typing import Callable, Dict, List

CUMPLE, NO_CUMPLE, NO_EVALUADO = "CUMPLE", "NO_CUMPLE", "NO_EVALUADO"
SKIP_DIRS = {
    ".git",
    "node_modules",
    "target",
    "build",
    "dist",
    "__pycache__",
    ".venv",
    "venv",
    "data",
    ".angular",
    ".next",
    ".nuxt",
    "coverage",
    ".cache",
    ".agents",
    ".claude",
    ".agent",
    ".cursor",
    ".opencode",
    ".gemini",
    ".codex",
}

_KIT_EXACT_RELS = frozenset({"sql/agent_memory.sql"})


def is_framework_self_repo(root: Path) -> bool:
    """True only when `root` IS the resident-agent-os framework source repo itself (not a consumer project with the kit)."""
    if not ((root / "tests" / "test_version_consistency.py").is_file() and (root / "resident-ui" / "package.json").is_file()):
        return False
    pyproject = root / "pyproject.toml"
    if pyproject.is_file():
        try:
            if re.search(r'^\s*name\s*=\s*["\']resident-agent-os["\']', pyproject.read_text(encoding="utf-8", errors="replace"), re.MULTILINE):
                return True
        except OSError:
            return False
    return False


def kit_skip_top_dirs(root: Path) -> set[str]:
    """Top-level directories belonging to an installed Resident Agent OS / CASMARTS kit in a consumer project.

    These are agent governance/tooling assets, never application source code, so they must not pollute
    project findings or show up as phantom project modules. Empty when auditing resident-agent-os itself.
    """
    if is_framework_self_repo(root):
        return set()
    skip: set[str] = set()
    has_kit_marker = (root / ".agent").is_dir() or (root / ".framework-manifest.json").is_file() or (root / "AGENTS.md").is_file()
    if (root / "verifiers" / "checks.py").is_file():
        skip.add("verifiers")
    if (root / "agent" / "cli.py").is_file() and (root / "agent" / "version.py").is_file():
        skip.add("agent")
    if (root / "memory" / "long_term_memory.py").is_file():
        skip.add("memory")
    if (root / "resident-ui" / "package.json").is_file():
        try:
            if '"resident-ui"' in (root / "resident-ui" / "package.json").read_text(encoding="utf-8", errors="replace"):
                skip.add("resident-ui")
        except OSError:
            skip.add("resident-ui")
    if (root / "skills").is_dir() and any((root / "skills").glob("*/SKILL.md")):
        skip.add("skills")
    if has_kit_marker:
        for d in ("agents", "commands", "hooks", "rules"):
            if (root / d).is_dir():
                skip.add(d)
    return skip


def is_kit_excluded_rel(root: Path, rel_posix: str) -> bool:
    """True when a repo-relative POSIX path belongs to the installed agent kit inside a consumer project."""
    if is_framework_self_repo(root):
        return False
    return rel_posix in _KIT_EXACT_RELS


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
        for f in filenames:
            if not f.endswith(tuple(suffixes)):
                continue
            p = cur / f
            if not self_repo and p.relative_to(root).as_posix() in _KIT_EXACT_RELS:
                continue
            out.append(p)
    return sorted(out)


def _strip_sql_comments(sql: str) -> str:
    sql = re.sub(r"/\*.*?\*/", " ", sql, flags=re.DOTALL)
    return re.sub(r"--[^\n]*", " ", sql)


_CREATE_TABLE = re.compile(r'CREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?(?P<name>(?:"?[\w]+"?\.)?"?[\w]+"?)\s*\((?P<body>.*?)\)\s*(?:;|PARTITION|INHERITS|WITH|TABLESPACE|$)',
                           re.IGNORECASE | re.DOTALL)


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


def pk_uuid(root: Path) -> Result:
    """Every table created in a .sql file has a primary key of type uuid (no integer/bigint/serial/identity)."""
    bad, checked = [], 0
    for f in _files(root, (".sql",)):
        sql = _strip_sql_comments(f.read_text(encoding="utf-8", errors="replace"))
        for m in _CREATE_TABLE.finditer(sql):
            name, cols = m.group("name").replace('"', ""), _split_columns(m.group("body"))
            pk_cols = []
            for c in cols:
                mt = re.match(r'^PRIMARY\s+KEY\s*\(([^)]*)\)', c, re.IGNORECASE)
                if mt:
                    pk_cols += [x.strip().strip('"') for x in mt.group(1).split(",")]
            for c in cols:
                cm = re.match(r'^"?(\w+)"?\s+([\w\[\]\(\), ]+?)(?:\s|$)(.*)$', c, re.DOTALL)
                if not cm or cm.group(1).upper() in ("CONSTRAINT", "PRIMARY", "FOREIGN", "UNIQUE", "CHECK", "EXCLUDE", "LIKE"):
                    continue
                col, typ, rest = cm.group(1), cm.group(2).strip().lower(), cm.group(3)
                is_pk = bool(re.search(r"PRIMARY\s+KEY", rest, re.IGNORECASE)) or col in pk_cols
                if not is_pk:
                    continue
                checked += 1
                if not typ.startswith("uuid") or re.search(r"GENERATED\s+(ALWAYS|BY\s+DEFAULT)\s+AS\s+IDENTITY", rest, re.IGNORECASE):
                    bad.append(f"{f.relative_to(root)}: {name}.{col} es {typ or '?'} (se esperaba uuid)")
    if checked == 0:
        return Result("pk_uuid", NO_EVALUADO, "static", ["no se encontró ninguna llave primaria en archivos .sql"], 0)
    return Result("pk_uuid", NO_CUMPLE if bad else CUMPLE, "static", bad, checked)


_STATEFUL = re.compile(r"(postgres|pgvector|mysql|mariadb|mongo|valkey|redis|seaweed|minio|elasticsearch|opensearch|rabbitmq|kafka|redpanda|clickhouse)", re.IGNORECASE)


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


def audit_triggers(root: Path) -> Result:
    """HEURISTIC: every table created in .sql files has some trigger whose name mentions 'audit'/'auditoria' on it, or is enabled with auditoria.habilitar_auditoria('schema.table') / asignar_triggers(...). It does not prove the
    trigger function logs the right thing; it proves a trigger was declared."""
    tables, trig = {}, set()
    for f in _files(root, (".sql",)):
        sql = _strip_sql_comments(f.read_text(encoding="utf-8", errors="replace"))
        for m in _CREATE_TABLE.finditer(sql):
            qualified = m.group("name").replace('"', "").lower()
            if qualified.startswith(("auditoria.", "auditoria_control.")):
                continue   # the audit installer's own tables (log, partitions, anchor) are not audited by themselves
            tables[qualified.split(".")[-1]] = f"{f.relative_to(root)}"
        for m in re.finditer(r'CREATE\s+(?:OR\s+REPLACE\s+)?TRIGGER\s+"?(\w+)"?.*?\bON\s+(?:"?\w+"?\.)?"?(\w+)"?', sql, re.IGNORECASE | re.DOTALL):
            if re.search(r"audit", m.group(1), re.IGNORECASE):
                trig.add(m.group(2).lower())
        # The standard installer enables auditing per table with a function call instead of a CREATE TRIGGER statement.
        for m in re.finditer(r"auditoria\.(?:habilitar_auditoria|asignar_triggers)\s*\(\s*'(?:\"?\w+\"?\.)?\"?(\w+)\"?'", sql, re.IGNORECASE):
            trig.add(m.group(1).lower())
    own = {t: f for t, f in tables.items() if t not in ("log_auditoria",)}
    if not own:
        return Result("audit_triggers", NO_EVALUADO, "heuristic", ["no hay tablas en archivos .sql"], 0)
    missing = [f"{f}: la tabla '{t}' no tiene trigger de auditoría declarado" for t, f in sorted(own.items()) if t not in trig]
    return Result("audit_triggers", NO_CUMPLE if missing else CUMPLE, "heuristic", missing, len(own))


_ROUTE_PY = re.compile(r"^@(?:\w+)\.(get|post|put|patch|delete)\(\s*[\"']([^\"']+)", re.MULTILINE)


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
        for m in _ROUTE_PY.finditer(text):
            if m.group(1) == "get":
                continue
            checked += 1
            end = text.find("\n@", m.end())
            block = text[m.start(): end if end != -1 else len(text)]
            sig_end = block.find("):")
            signature = block[: sig_end if sig_end != -1 else min(len(block), 600)]
            if not rx.search(m.group(0) + signature) and not _declared_public(root, m.group(1).upper(), m.group(2)):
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
    """HEURISTIC: a route whose path contains 'webhook' must authenticate the caller and fail closed: compare a configured secret in constant
    time AND answer 401/403/503 when the secret is missing or wrong. FastAPI: hmac.compare_digest. Spring: MessageDigest.isEqual.
    NestJS/Express: crypto.timingSafeEqual. The check reads the handler itself; a comparison delegated to another function or a filter is
    not seen (move it into the handler or document it). Other frameworks are NOT evaluated."""
    bad, checked = [], 0
    for f in _files(root, (".py",)):
        text = f.read_text(encoding="utf-8", errors="replace")
        for m in _ROUTE_PY.finditer(text):
            if "webhook" not in m.group(2).lower():
                continue
            checked += 1
            end = text.find("\n@", m.end())
            block = text[m.start(): end if end != -1 else len(text)]
            if not re.search(r"compare_digest", block):
                bad.append(f"{f.relative_to(root)}: {m.group(2)} no compara el secreto en tiempo constante (hmac.compare_digest)")
            if not re.search(r"\b(401|403|503)\b|HTTP_40[13]|HTTP_503", block):
                bad.append(f"{f.relative_to(root)}: {m.group(2)} no responde 401/403/503 cuando falta o no coincide el secreto")
    const_time = {"spring": r"MessageDigest\.isEqual", "nestjs": r"timingSafeEqual", "express": r"timingSafeEqual"}
    reject = r"\b(401|403|503)\b|UNAUTHORIZED|FORBIDDEN|SERVICE_UNAVAILABLE|Unauthorized\w*Exception|Forbidden\w*Exception|ServiceUnavailable\w*Exception"
    for rel, r in _stack_routes(root):
        if "webhook" not in r.path.lower():
            continue
        checked += 1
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
               "structured_log": r"logging\.structured\.format|logstash-logback-encoder|JsonLayout|net\.logstash\.logback",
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



# --------------------------------------------------------------------------------------------- data dictionary and personal data
_COMMENT_ON = re.compile(r"COMMENT\s+ON\s+(?P<kind>TABLE|COLUMN)\s+(?P<ref>[\w.\"]+)\s+IS\s+'(?P<text>(?:[^']|'')*)'", re.IGNORECASE)
_ALTER_ADD_COLUMN = re.compile(r'ALTER\s+TABLE\s+(?:IF\s+EXISTS\s+)?(?:ONLY\s+)?(?P<t>(?:"?\w+"?\.)?"?\w+"?)\s+ADD\s+COLUMN\s+(?:IF\s+NOT\s+EXISTS\s+)?"?(?P<c>\w+)"?\s+(?P<ty>[\w]+)', re.IGNORECASE)
_SELF_EXPLANATORY = {"id", "ref", "row_version", "fecha_creacion", "fecha_modificacion", "usuario_creacion", "usuario_modificacion", "activo", "borrado",
                     "created_at", "updated_at", "created_by", "updated_by"}
_TABLE_CONSTRAINT = ("CONSTRAINT", "PRIMARY", "FOREIGN", "UNIQUE", "CHECK", "EXCLUDE", "LIKE")


def _short(name: str) -> str:
    return name.replace('"', "").split(".")[-1].lower()


def schema_model(root: Path):
    """(columnas, comentarios de tabla, comentarios de columna) leídos de los .sql: {tabla: [(columna, tipo, archivo)]}, {tabla: texto}, {(tabla, col): texto}."""
    tables, tcomments, ccomments = {}, {}, {}
    for f in _files(root, (".sql",)):
        raw = f.read_text(encoding="utf-8", errors="replace")
        rel = str(f.relative_to(root))
        for m in _COMMENT_ON.finditer(raw):
            parts = [x.strip('"').lower() for x in m.group("ref").split(".")]
            text = m.group("text").replace("''", "'")
            if m.group("kind").upper() == "TABLE":
                tcomments[parts[-1]] = text
            elif len(parts) >= 2:
                ccomments[(parts[-2], parts[-1])] = text
        sql = _strip_sql_comments(raw)
        for m in _CREATE_TABLE.finditer(sql):
            name = _short(m.group("name"))
            for c in _split_columns(m.group("body")):
                cm = re.match(r'^"?(\w+)"?\s+([\w\[\]]+)', c)
                if cm and cm.group(1).upper() not in _TABLE_CONSTRAINT:
                    tables.setdefault(name, []).append((cm.group(1).lower(), cm.group(2).lower(), rel))
        for m in _ALTER_ADD_COLUMN.finditer(sql):
            tables.setdefault(_short(m.group("t")), []).append((m.group("c").lower(), m.group("ty").lower(), rel))
    return tables, tcomments, ccomments


def data_dictionary(root: Path) -> Result:
    """Every table and every column created in the migrations has a COMMENT ON (the data dictionary is generated from them:
    scripts/data_dictionary.py). Audit columns that explain themselves (id, row_version, created_at...) are exempt."""
    tables, tcomments, ccomments = schema_model(root)
    if not tables:
        return Result("data_dictionary", NO_EVALUADO, "static", ["no se encontró ningún CREATE TABLE en archivos .sql"], 0)
    bad, checked = [], 0
    for t, cols in sorted(tables.items()):
        checked += 1
        if t not in tcomments:
            bad.append(f"{t}: sin COMMENT ON TABLE")
        for c, _ty, rel in cols:
            if c in _SELF_EXPLANATORY:
                continue
            checked += 1
            if (t, c) not in ccomments:
                bad.append(f"{rel}: {t}.{c} sin COMMENT ON COLUMN")
    return Result("data_dictionary", NO_CUMPLE if bad else CUMPLE, "static", bad[:200], checked)


def pii_classified(root: Path) -> Result:
    """Every column that holds personal data (by name; see verifiers/personal_data.py, extendable in .agent/personal-data.json) declares in its
    COMMENT ON COLUMN that it is personal data and how it is classified. A card number in a text column without a token/hash/encrypted name is
    reported too. NO_EVALUADO when nothing could be examined; a column no rule decides is never reported as clean OR as personal."""
    from verifiers import personal_data as pd
    tables, _t, ccomments = schema_model(root)
    if not tables:
        return Result("pii_classified", NO_EVALUADO, "heuristic", ["no se encontró ningún CREATE TABLE en archivos .sql"], 0)
    clf = pd.Classifier(pd.load_extensions(root))
    bad, found = [], 0
    for t, cols in sorted(tables.items()):
        for c, ty, rel in cols:
            status, cat, sens = clf.classify(t, c)
            if status != pd.PII or cat == "credential":
                continue
            found += 1
            if not pd.DECLARED_RE.search(ccomments.get((t, c), "")):
                bad.append(f"{rel}: {t}.{c} ({cat}{', sensible' if sens else ''}) sin clasificación en COMMENT ON COLUMN")
            if cat == "payment_card" and re.match(r"(?i)(var)?char|text|character", ty) and not re.search(r"(token|hash|cifrad|encrypt|mask|last4|ultimos)", c, re.IGNORECASE):
                bad.append(f"{rel}: {t}.{c} parece guardar un número de tarjeta legible (usa un token del procesador o cifra la columna)")
    if found == 0:
        return Result("pii_classified", CUMPLE, "heuristic", ["ninguna columna con dato personal por nombre (la detección es por nombre: no examina valores)"], len([1 for c in tables.values() for _ in c]))
    return Result("pii_classified", NO_CUMPLE if bad else CUMPLE, "heuristic", bad[:200], found)


REGISTRY: Dict[str, Callable[..., Result]] = {"data_dictionary": data_dictionary, "pii_classified": pii_classified, "pk_uuid": pk_uuid, "compose_volumes": compose_volumes, "audit_triggers": audit_triggers,
                                              "endpoints_auth": endpoints_auth, "versions_current": versions_current,
                                              "dependencies_current": dependencies_current,
                                              "no_stubs": no_stubs, "tests_isolated": tests_isolated, "no_silent_except": no_silent_except,
                                              "webhooks_fail_closed": webhooks_fail_closed,
                                              "spec_traceability": spec_traceability,
                                              "observability_min": observability_min,
                                              "observability_production": observability_production}
