"""Política de sesión y autenticación: lo que se puede comprobar en el código y la configuración del proyecto.

La política vive en `.agent/session-policy.json` (plantilla en `templates/session-policy/`). Sin ese archivo se usan los máximos de
NIST SP 800-63B-4 para AAL2. Los niveles y sus máximos de reautenticación:

    AAL1: sesión de hasta 30 días, sin máximo de inactividad
    AAL2: 24 horas de sesión, 60 minutos de inactividad
    AAL3: 12 horas de sesión, 15 minutos de inactividad

La política puede ser más estricta que su nivel, nunca más laxa: si declara más minutos de los que su nivel permite, eso mismo se reporta.

Qué se revisa (heurístico: lee la configuración literal; un valor calculado en tiempo de ejecución no se ve):
  - Spring Boot (`application*.properties|yml|yaml`): `server.(servlet|reactive).session.timeout` contra la inactividad;
    `...session.cookie.secure|http-only = false` y `same-site = none`.
  - Django (`settings*.py` con `INSTALLED_APPS`): `SESSION_COOKIE_AGE` (2 semanas si falta) contra la duración absoluta, salvo
    `SESSION_SAVE_EVERY_REQUEST = True`, que la vuelve inactividad; `SESSION_COOKIE_SECURE` debe ser `True`; `SESSION_COOKIE_HTTPONLY`
    no puede ser `False`.
  - Starlette/FastAPI: `SessionMiddleware` sin `max_age` (2 semanas por omisión) o por encima de la duración absoluta, y sin
    `https_only=True`; cada `set_cookie(...)` con `httponly` y `secure` en `True` y sin `samesite="none"`.
  - Express (`express-session`, `cookie-session`): `secure|httpOnly: false`, `sameSite: 'none'` y `maxAge` (milisegundos) contra la
    inactividad si `rolling: true` o contra la duración absoluta si no.
  - Navegador (TS/JS): un token (`token`, `jwt`, `access`, `refresh`, `id_token`, `auth`) guardado en `localStorage` siempre es
    NO_CUMPLE; en `sessionStorage`, solo si la política pone `"almacenamiento_tokens_navegador": "prohibido"`. También
    `OAuthStorage` de angular-oauth2-oidc apuntando a `localStorage`.

Qué NO se revisa aquí: el MFA, la política de contraseñas, el bloqueo por intentos y la duración de sesión del proveedor de identidad
(viven en el IdP; los revisa una auditoría de su configuración), el aviso accesible antes del cierre (prueba de QA) ni que el cierre de
sesión invalide el token en el servidor (prueba dinámica).
"""
import ast
import json
import re
from pathlib import Path
from typing import Dict, List, Optional, Tuple

LEVELS: Dict[str, Tuple[float, Optional[float]]] = {   # nivel -> (duración absoluta máxima en horas, inactividad máxima en minutos)
    "AAL1": (30 * 24, None),
    "AAL2": (24, 60),
    "AAL3": (12, 15),
}
STORAGE_MODES = ("prohibido", "solo_sesion", "permitido")
_TOKEN_KEY = r"[\w.:-]*(?:token|jwt|access|refresh|id_token|auth)[\w.:-]*"
_STORAGE_SET = re.compile(r"\b(localStorage|sessionStorage)\s*\.\s*setItem\s*\(\s*['\"`](" + _TOKEN_KEY + r")['\"`]", re.I)
_STORAGE_INDEX = re.compile(r"\b(localStorage|sessionStorage)\s*\[\s*['\"`](" + _TOKEN_KEY + r")['\"`]\s*\]\s*=(?!=)", re.I)
_OAUTH_STORAGE = re.compile(r"provide\s*:\s*OAuthStorage\s*,\s*use(?:Value|Factory)\s*:\s*(?:\(\s*\)\s*=>\s*)?localStorage\b")


class Policy:
    def __init__(self, level: str, absolute_h: float, idle_min: Optional[float], storage: str, source: str):
        self.level, self.absolute_h, self.idle_min, self.storage, self.source = level, absolute_h, idle_min, storage, source


def load_policy(root: Path) -> Tuple[Optional[Policy], List[str]]:
    """(política, problemas de la política). Política None = archivo ilegible: no se evalúa nada."""
    path = root / ".agent" / "session-policy.json"
    if not path.is_file():
        abs_h, idle = LEVELS["AAL2"]
        return Policy("AAL2", abs_h, idle, "solo_sesion", "máximos de NIST AAL2 (no hay .agent/session-policy.json)"), []
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError) as exc:
        return None, [f".agent/session-policy.json no se pudo leer: {exc}"]
    if not isinstance(data, dict):
        return None, [".agent/session-policy.json debe ser un objeto JSON"]
    level = str(data.get("nivel", "AAL2")).upper()
    if level not in LEVELS:
        return None, [f".agent/session-policy.json: nivel {level!r} desconocido (AAL1, AAL2 o AAL3)"]
    max_abs, max_idle = LEVELS[level]
    problems: List[str] = []
    sesion = data.get("sesion") or {}
    try:
        absolute_h = float(sesion.get("duracion_absoluta_max_horas", max_abs))
        idle_raw = sesion.get("inactividad_max_minutos", max_idle)
        idle_min = None if idle_raw is None else float(idle_raw)
    except (TypeError, ValueError):
        return None, [".agent/session-policy.json: los tiempos de «sesion» deben ser números"]
    if absolute_h > max_abs:
        problems.append(f".agent/session-policy.json: duración absoluta de {absolute_h:g} h supera el máximo de {level} ({max_abs:g} h)")
    if max_idle is not None and (idle_min is None or idle_min > max_idle):
        shown = "sin límite" if idle_min is None else f"{idle_min:g} min"
        problems.append(f".agent/session-policy.json: inactividad {shown} supera el máximo de {level} ({max_idle:g} min)")
    storage = str(data.get("almacenamiento_tokens_navegador", "solo_sesion"))
    if storage not in STORAGE_MODES:
        return None, [f".agent/session-policy.json: almacenamiento_tokens_navegador {storage!r} no es uno de {', '.join(STORAGE_MODES)}"]
    return Policy(level, absolute_h, idle_min, storage, ".agent/session-policy.json"), problems


# ----------------------------------------------------------------------------- Spring Boot
_SPRING_DURATION = re.compile(r"^\s*(\d+(?:\.\d+)?)\s*(ns|us|ms|s|m|h|d)?\s*$", re.I)
_ISO_DURATION = re.compile(r"^P(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+(?:\.\d+)?)S)?)?$", re.I)
_UNIT_MIN = {"ns": 1 / 6e10, "us": 1 / 6e7, "ms": 1 / 60000, "s": 1 / 60, "m": 1, "h": 60, "d": 1440}


def spring_duration_minutes(value: str) -> Optional[float]:
    """Duración de Spring (`30m`, `1800s`, `1800` = segundos, `PT30M`) en minutos; None si no se entiende."""
    text = str(value).strip().strip("'\"")
    m = _SPRING_DURATION.match(text)
    if m:
        return float(m.group(1)) * _UNIT_MIN[(m.group(2) or "s").lower()]
    m = _ISO_DURATION.match(text)
    if m and any(m.groups()):
        d, h, mi, s = (float(g) if g else 0.0 for g in m.groups())
        return d * 1440 + h * 60 + mi + s / 60
    return None


def _flatten(doc, prefix="") -> Dict[str, str]:
    out: Dict[str, str] = {}
    if isinstance(doc, dict):
        for k, v in doc.items():
            out.update(_flatten(v, f"{prefix}{k}."))
    elif doc is not None:
        out[prefix[:-1]] = str(doc).lower() if isinstance(doc, bool) else str(doc)
    return out


def _spring_props(path: Path) -> List[Dict[str, str]]:
    text = path.read_text(encoding="utf-8", errors="replace")
    if path.suffix == ".properties":
        props = {}
        for line in text.splitlines():
            line = line.strip()
            if not line or line.startswith(("#", "!")):
                continue
            m = re.match(r"([^=:\s]+)\s*[=:]\s*(.*)$", line)
            if m:
                props[m.group(1).strip()] = m.group(2).strip()
        return [props]
    import yaml
    try:
        return [_flatten(d) for d in yaml.safe_load_all(text) if isinstance(d, dict)]
    except yaml.YAMLError:
        return []


def check_spring(rel: str, path: Path, pol: Policy) -> Tuple[int, List[str]]:
    checked, bad = 0, []
    for props in _spring_props(path):
        for kind in ("servlet", "reactive"):
            base = f"server.{kind}.session"
            if f"{base}.timeout" in props:
                checked += 1
                minutes = spring_duration_minutes(props[f"{base}.timeout"])
                if minutes is None:
                    bad.append(f"{rel}: {base}.timeout={props[f'{base}.timeout']!r} no se entiende como duración")
                elif pol.idle_min is not None and minutes > pol.idle_min:
                    bad.append(f"{rel}: {base}.timeout = {minutes:g} min supera la inactividad máxima ({pol.idle_min:g} min, {pol.level}) [INACTIVIDAD]")
            for key, wrong in ((".cookie.secure", "false"), (".cookie.http-only", "false"), (".cookie.same-site", "none")):
                if f"{base}{key}" in props:
                    checked += 1
                    if props[f"{base}{key}"].strip().strip("'\"").lower() == wrong:
                        bad.append(f"{rel}: {base}{key}={wrong} [COOKIE]")
    return checked, bad


# ----------------------------------------------------------------------------- Python (Django, Starlette/FastAPI)
def _literal(node):
    try:
        return ast.literal_eval(node)
    except (ValueError, SyntaxError, TypeError):
        return _NOT_LITERAL


_NOT_LITERAL = object()


def _num(node):
    """Literal numérico, también expresiones como 60 * 60 * 8."""
    if isinstance(node, ast.BinOp) and isinstance(node.op, (ast.Mult, ast.Add)):
        a, b = _num(node.left), _num(node.right)
        if a is None or b is None:
            return None
        return a * b if isinstance(node.op, ast.Mult) else a + b
    value = _literal(node)
    return value if isinstance(value, (int, float)) and not isinstance(value, bool) else None


def check_python(rel: str, text: str, pol: Policy) -> Tuple[int, List[str]]:
    try:
        tree = ast.parse(text)
    except SyntaxError:
        return 0, []
    checked, bad = 0, []
    assigns = {t.id: n.value for n in tree.body if isinstance(n, ast.Assign) for t in n.targets if isinstance(t, ast.Name)}
    if "INSTALLED_APPS" in assigns:   # Django settings
        checked += 1
        every_request = _literal(assigns["SESSION_SAVE_EVERY_REQUEST"]) is True if "SESSION_SAVE_EVERY_REQUEST" in assigns else False
        age = _num(assigns["SESSION_COOKIE_AGE"]) if "SESSION_COOKIE_AGE" in assigns else 1209600
        if age is not None:
            limit_min = pol.idle_min if every_request else pol.absolute_h * 60
            if limit_min is not None and age / 60 > limit_min:
                what = "inactividad" if every_request else "duración absoluta"
                origin = "" if "SESSION_COOKIE_AGE" in assigns else " (valor por omisión de Django)"
                bad.append(f"{rel}: SESSION_COOKIE_AGE = {age / 60:g} min{origin} supera la {what} máxima ({limit_min:g} min, {pol.level}) [DURACION]")
        if "SESSION_COOKIE_SECURE" not in assigns or _literal(assigns["SESSION_COOKIE_SECURE"]) is False:
            bad.append(f"{rel}: SESSION_COOKIE_SECURE no es True (Django lo deja en False) [COOKIE]")
        if "SESSION_COOKIE_HTTPONLY" in assigns and _literal(assigns["SESSION_COOKIE_HTTPONLY"]) is False:
            bad.append(f"{rel}: SESSION_COOKIE_HTTPONLY = False [COOKIE]")
    for node in ast.walk(tree):
        if not isinstance(node, ast.Call):
            continue
        name = node.func.attr if isinstance(node.func, ast.Attribute) else node.func.id if isinstance(node.func, ast.Name) else ""
        kw = {k.arg: k.value for k in node.keywords if k.arg}
        line = node.lineno
        if name == "add_middleware" and node.args and isinstance(node.args[0], ast.Name) and node.args[0].id == "SessionMiddleware" \
                or name == "SessionMiddleware" or (name == "Middleware" and node.args and isinstance(node.args[0], ast.Name)
                                                   and node.args[0].id == "SessionMiddleware"):
            checked += 1
            max_age = _num(kw["max_age"]) if "max_age" in kw else 1209600
            if "max_age" in kw and _literal(kw["max_age"]) is None:
                max_age = None   # max_age=None: cookie de sesión del navegador, sin vencimiento propio
                bad.append(f"{rel}:{line}: SessionMiddleware con max_age=None: la sesión no vence en el servidor [DURACION]")
            elif max_age is not None and max_age / 60 > pol.absolute_h * 60:
                origin = "" if "max_age" in kw else " (valor por omisión de Starlette)"
                bad.append(f"{rel}:{line}: SessionMiddleware max_age = {max_age / 3600:g} h{origin} supera la duración absoluta máxima ({pol.absolute_h:g} h, {pol.level}) [DURACION]")
            if _literal(kw.get("https_only", ast.Constant(False))) is not True:
                bad.append(f"{rel}:{line}: SessionMiddleware sin https_only=True [COOKIE]")
        elif name == "set_cookie":
            checked += 1
            for flag in ("httponly", "secure"):
                value = _literal(kw[flag]) if flag in kw else False
                if value is False:
                    bad.append(f"{rel}:{line}: set_cookie sin {flag}=True [COOKIE]")
            if "samesite" in kw and isinstance(_literal(kw["samesite"]), str) and _literal(kw["samesite"]).lower() == "none":
                bad.append(f"{rel}:{line}: set_cookie con samesite='none' [COOKIE]")
    return checked, bad


# ----------------------------------------------------------------------------- Express y navegador
_JS_SESSION = re.compile(r"""require\(\s*['"](express-session|cookie-session)['"]\s*\)|from\s+['"](express-session|cookie-session)['"]""")
_JS_FALSE = re.compile(r"\b(secure|httpOnly)\s*:\s*false\b")
_JS_SAMESITE_NONE = re.compile(r"\bsameSite\s*:\s*['\"]none['\"]", re.I)
_JS_MAXAGE = re.compile(r"\bmaxAge\s*:\s*([\d_\s*]+?)\s*[,}\n]")


def _js_number(expr: str) -> Optional[float]:
    parts = [p.strip().replace("_", "") for p in expr.split("*")]
    if not parts or not all(p.isdigit() for p in parts):
        return None
    value = 1.0
    for p in parts:
        value *= float(p)
    return value


def _line(text: str, pos: int) -> int:
    return text.count("\n", 0, pos) + 1


def check_js(rel: str, text: str, pol: Policy) -> Tuple[int, List[str]]:
    checked, bad = 0, []
    if _JS_SESSION.search(text):
        checked += 1
        for m in _JS_FALSE.finditer(text):
            bad.append(f"{rel}:{_line(text, m.start())}: cookie de sesión con {m.group(1)}: false [COOKIE]")
        for m in _JS_SAMESITE_NONE.finditer(text):
            bad.append(f"{rel}:{_line(text, m.start())}: cookie de sesión con sameSite: 'none' [COOKIE]")
        rolling = re.search(r"\brolling\s*:\s*true\b", text) is not None
        for m in _JS_MAXAGE.finditer(text):
            ms = _js_number(m.group(1))
            if ms is None:
                continue
            limit = pol.idle_min if rolling else pol.absolute_h * 60
            if limit is not None and ms / 60000 > limit:
                what = "inactividad" if rolling else "duración absoluta"
                bad.append(f"{rel}:{_line(text, m.start())}: maxAge = {ms / 60000:g} min supera la {what} máxima ({limit:g} min, {pol.level}) [DURACION]")
    for rx in (_STORAGE_SET, _STORAGE_INDEX):
        for m in rx.finditer(text):
            checked += 1
            store = m.group(1)
            if store == "localStorage" and pol.storage != "permitido" or store == "sessionStorage" and pol.storage == "prohibido":
                bad.append(f"{rel}:{_line(text, m.start())}: token «{m.group(2)}» guardado en {store} (lo lee cualquier script de la página) [TOKEN_NAVEGADOR]")
    for m in _OAUTH_STORAGE.finditer(text):
        checked += 1
        if pol.storage != "permitido":
            bad.append(f"{rel}:{_line(text, m.start())}: OAuthStorage apunta a localStorage [TOKEN_NAVEGADOR]")
    return checked, bad
