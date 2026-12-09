"""Clasificación de columnas con datos personales por NOMBRE (nunca por valor), genérica y ampliable.

Reglas primero, sobre el nombre de la columna y el de su tabla; la duda queda como `REVIEW` (no se marca), porque marcar de más llena los
informes de falsos positivos. Cubre los nombres más comunes en español e inglés. Un proyecto añade los suyos (identificadores
nacionales, categorías sensibles de su ley) en `.agent/personal-data.json`:

    {"patterns": [{"category": "government_id", "words": "curp|rfc|nss", "sensitive": false}],
     "person_tables": ["solicitante", "ciudadano"]}

Una regla exige que el nombre ENTERO de la columna coincida (con roles opcionales como `correo_contacto`), para que `email_enviado` no se
marque por contener la palabra. `fingerprint`/`huella` NO se marcan: casi siempre son un hash.
"""
import json
import re
import unicodedata
from pathlib import Path
from typing import List, Optional, Tuple

PII, NOT_PII, REVIEW = "PII", "NOT_PII", "REVIEW"
_ROLE_PREFIX = r"(?:(?:personal|primary|secondary|alternate|work|home|billing|customer|employee|user|contact|persona|usuario|cliente|empleado|titular|principal|particular|laboral|oficial)\s)*"
_ROLE_SUFFIX = r"(?:\s(?:personal|primary|secondary|alternate|work|home|contact|principal|particular|laboral|oficial|institucional|\d))*"


def normalize(value: Optional[str]) -> str:
    if not value:
        return ""
    text = unicodedata.normalize("NFKD", value).encode("ascii", "ignore").decode()
    text = re.sub(r"([a-z])([A-Z])", r"\1 \2", text)
    text = re.sub(r"(?<=[a-z])(?=\d)|(?<=\d)(?=[a-z])", " ", text.lower())
    return " ".join(re.sub(r"[^a-z0-9]+", " ", text).split())


def _full(words: str, prefixed: bool = True) -> "re.Pattern[str]":
    return re.compile("^" + (_ROLE_PREFIX if prefixed else "") + "(?:" + words + ")" + (_ROLE_SUFFIX if prefixed else "") + "$")


DIRECT: List[Tuple["re.Pattern[str]", str, bool]] = [
    (_full(r"email|e mail|email address|mail|correo|correo electronico"), "email_address", False),
    (_full(r"phone|phone number|mobile|mobile phone|cell phone|fax|telephone|telefono|celular|movil"), "phone_number", False),
    (_full(r"date of birth|birth date|birthdate|dob|fecha nacimiento|fecha de nacimiento|nacimiento"), "date_of_birth", False),
    (_full(r"card number|credit card|debit card|pan|cvv|cvc|numero tarjeta|tarjeta|numero de tarjeta"), "payment_card", False),
    (_full(r"bank account|bank account number|iban|swift|swift code|cuenta bancaria|clabe"), "banking", False),
    (_full(r"ssn|social security|social security number|passport|passport number|drivers license|tax id|taxpayer id|national id|dni|pasaporte|licencia conducir"), "government_id", False),
    (_full(r"password|passwd|pwd|passcode|pin|contrasena|clave acceso"), "credential", False),
    (_full(r"ip address|ip|mac address|direccion ip"), "online_identifier", False),
    (_full(r"biometric|biometrico|fingerprint scan|huella dactilar|face print|retina scan"), "biometric", True),
    (_full(r"diagnosis|disability|medical history|health condition|blood type|allergies|medications|diagnostico|enfermedad|discapacidad|padecimiento|tipo sangre|historial clinico"), "health", True),
    (_full(r"religion|ethnicity|sexual orientation|political affiliation|union membership|origen etnico|preferencia sexual|afiliacion politica|afiliacion sindical"), "sensitive_belief_origin", True),
]
CONDITIONAL: List[Tuple["re.Pattern[str]", str, bool]] = [
    (_full(r"name|first name|last name|full name|middle name|maiden name|surname|nombre|nombres|nombre completo|apellido|apellidos|apellido paterno|apellido materno", prefixed=False), "person_name", False),
    (_full(r"address|street|postal code|zip code|zip|domicilio|direccion|calle|colonia|codigo postal"), "postal_address", False),
    (_full(r"age|gender|sex|marital status|nationality|edad|sexo|genero|estado civil|nacionalidad", prefixed=False), "personal_attribute", False),
    (_full(r"salary|income|credit score|salario|sueldo|ingreso|ingresos", prefixed=False), "financial", False),
]
NOT_PII_RE = re.compile(r"^(?:(?:file|table|role|profile|state|city|module|system|server|schema|document|catalog|field|report|program|archivo|tabla|rol|perfil|estado|municipio|modulo|sistema|servidor|documento|catalogo|campo|reporte|programa)\s(?:name|nombre)|"
                        r"(?:name|nombre)\s(?:file|table|role|archivo|tabla|rol)|(?:created|updated|creado|modificado)\s(?:at|by|por)|"
                        r"(?:email|correo|mail)\s(?:sent|template|enviado|plantilla)|(?:support|soporte)\s(?:phone|telefono)|(?:phone|telefono)\s(?:support|soporte)|"
                        r"(?:email|phone|address|correo|telefono|direccion)\s(?:type|tipo)|(?:type|tipo)\s(?:email|phone|address|correo|telefono|direccion)|"
                        r"(?:password|contrasena)\s(?:policy|changed at|expires at))$")
_PERSON_NOUNS = ("person|people|user|users|customer|customers|client|clients|employee|employees|patient|patients|member|members|applicant|applicants|"
                 "persona|personas|usuario|usuarios|cliente|clientes|empleado|empleados|trabajador|trabajadores|ciudadano|ciudadanos|solicitante|solicitantes|"
                 "beneficiario|beneficiarios|paciente|pacientes|alumno|alumnos|estudiante|estudiantes|contacto|contactos|titular|titulares")


def _person_table_re(extra: List[str]) -> "re.Pattern[str]":
    nouns = _PERSON_NOUNS + ("|" + "|".join(re.escape(normalize(x)) for x in extra) if extra else "")
    return re.compile(r"^(?:(?:ct|cat|tbl|tb|dim|mst|ms)\s)?(?:" + nouns + r")(?:\s(?:fisica|fisicas|datos|personales|perfil|detalle|info|informacion|generales|profile|details|data))*$")


def load_extensions(root: Optional[Path]) -> dict:
    """Load project classification extensions; malformed configuration fails explicitly."""
    if root is None:
        return {}
    f = Path(root) / ".agent" / "personal-data.json"
    if not f.is_file():
        return {}
    try:
        data = json.loads(f.read_text(encoding="utf-8"))
    except (OSError, ValueError) as exc:
        raise RuntimeError(f"No se pudo cargar la clasificación de datos personales desde {f}") from exc
    if not isinstance(data, dict):
        raise ValueError(f"La configuración de clasificación de datos personales debe ser un objeto JSON: {f}")
    return data


class Classifier:
    def __init__(self, extensions: Optional[dict] = None) -> None:
        ext = extensions or {}
        self.direct = list(DIRECT)
        for p in ext.get("patterns", []):
            try:
                words = p["words"]
                category = p["category"]
                sensitive = p.get("sensitive", False)
                if not isinstance(words, str) or not words or not isinstance(category, str) or not category:
                    raise ValueError("words y category deben ser textos no vacíos")
                if not isinstance(sensitive, bool):
                    raise ValueError("sensitive debe ser booleano")
                self.direct.insert(0, (_full(words), category, sensitive))
            except (KeyError, TypeError, re.error, ValueError) as exc:
                raise ValueError(f"Patrón de clasificación de datos personales inválido: {p!r}") from exc
        self.person_table = _person_table_re(ext.get("person_tables", []))

    def is_person_table(self, table: Optional[str]) -> bool:
        return bool(self.person_table.match(normalize((table or "").split(".")[-1])))

    def classify(self, table: Optional[str], column: str) -> Tuple[str, Optional[str], bool]:
        """(estado, categoría, sensible). `REVIEW` = ninguna regla decide (no se marca)."""
        col = normalize(column)
        if not col:
            return REVIEW, None, False
        if NOT_PII_RE.match(col):
            return NOT_PII, None, False
        for rx, cat, sens in self.direct:
            if rx.match(col):
                return PII, cat, sens
        for rx, cat, sens in CONDITIONAL:
            if rx.match(col):
                return (PII, cat, sens) if self.is_person_table(table) else (REVIEW, None, False)
        return REVIEW, None, False


DECLARED_RE = re.compile(r"(personal data|\bpii\b|sensitive|classif|confidential|gdpr|privacy|dato[s]? personal|sensible|clasific|confidencial|privacidad)", re.IGNORECASE)
