"""Tests for scripts/micro_audit.py (Micro-Centinela local standards auditor)."""

from __future__ import annotations

import json
from pathlib import Path

from scripts.micro_audit import mask_snippet, run_micro_audit


def test_micro_audit_detects_security_wcag_dev_and_cmmi_iso_violations(tmp_path: Path):
    # Código vulnerable en módulo backend/
    backend = tmp_path / "backend"
    backend.mkdir()
    (backend / "auth.py").write_text(
        'API_KEY = "AKIAIOSFODNN7EXAMPLE"\n'
        "def run_q(cur, uid):\n"
        '    cur.execute(f"SELECT * FROM users WHERE id = {uid}")\n'
        "    import subprocess\n"
        '    subprocess.run("ls -la", shell=True)\n'
        "    return True\n",
        encoding="utf-8",
    )

    # Plantilla con incumplimientos WCAG en frontend/
    frontend = tmp_path / "frontend"
    frontend.mkdir()
    (frontend / "Page.tsx").write_text(
        "export function Page() {\n"
        '  return <div><img src="/logo.png" /><span tabIndex={3}>hola</span></div>;\n'
        "}\n",
        encoding="utf-8",
    )

    # Dockerfile con :latest y sin USER no-root
    (tmp_path / "Dockerfile").write_text("FROM node:latest\nWORKDIR /app\nCMD [\"node\"]\n", encoding="utf-8")

    # Hallazgo importado desde data/hallazgos.json
    data_dir = tmp_path / "data"
    data_dir.mkdir()
    (data_dir / "hallazgos.json").write_text(
        json.dumps(
            {
                "hallazgos": [
                    {
                        "id": "SEC-99",
                        "regla": "AUTHZ-NO-METHOD-AUTHZ",
                        "titulo": "Controlador sin @PreAuthorize",
                        "severidad": "ALTA",
                        "categoria": "VULNERABILIDAD",
                        "archivo": "backend/OrderController.java",
                        "lineas": [42],
                        "estado": "abierto",
                    }
                ]
            }
        ),
        encoding="utf-8",
    )

    rep = run_micro_audit(tmp_path, data_dir=data_dir, with_network=False, with_tools=False)
    rules = {f["rule"] for f in rep["findings"]}

    assert "SEC-HARDCODED-SECRET" in rules
    assert "SEC-SQL-INJECTION" in rules
    assert "SEC-CMD-INJECTION" in rules
    assert "WCAG-IMG-ALT" in rules
    assert "WCAG-POSITIVE-TABINDEX" in rules
    assert "IAC-DOCKER-LATEST" in rules
    assert "IAC-DOCKER-ROOT" in rules
    assert "AUTHZ-NO-METHOD-AUTHZ" in rules

    # Verifica que ningún secreto aparezca en texto plano en snippets
    for f in rep["findings"]:
        assert "AKIAIOSFODNN7EXAMPLE" not in f["snippet"]

    # Verifica agrupación por módulo del desarrollo
    mod_names = {m["module"] for m in rep["modules"]}
    assert "backend" in mod_names
    assert "frontend" in mod_names

    # Verifica controles CMMI / ISO honestos (incluye NO_EVALUADO para controles humanos/físicos)
    statuses = {c["status"] for c in rep["standards_matrix"]}
    assert "NO_EVALUADO" in statuses
    assert "NO_CUMPLE" in statuses
    assert rep["summary"]["controls_no_evaluado"] >= 2


def test_micro_audit_baseline_diff_tracks_new_persisted_and_resolved(tmp_path: Path):
    app = tmp_path / "app"
    app.mkdir()
    bad_file = app / "views.py"
    bad_file.write_text('import os\ndef x(cmd):\n    os.system(cmd)\n', encoding="utf-8")
    data_dir = tmp_path / "data"
    data_dir.mkdir()

    rep1 = run_micro_audit(tmp_path, data_dir=data_dir, with_network=False, with_tools=False)
    prev_path = data_dir / "micro-audit-report.json"
    prev_path.write_text(json.dumps(rep1), encoding="utf-8")

    # Corregimos os.system y agregamos otro problema distinto
    bad_file.write_text("def safe():\n    return eval('1+1')\n", encoding="utf-8")
    rep2 = run_micro_audit(tmp_path, data_dir=data_dir, with_network=False, with_tools=False, previous_report_path=prev_path)

    assert rep2["summary"]["baseline_compared"] is True
    assert rep2["summary"]["resolved_since_previous"] >= 1
    eval_f = next(f for f in rep2["findings"] if f["rule"] == "SEC-DYNAMIC-EVAL")
    assert eval_f["diff_status"] == "NUEVO"


def test_mask_snippet_redacts_secrets():
    raw = 'API_KEY = "ghp_1234567890abcdefghij1234567890abcd"'
    masked = mask_snippet(raw)
    assert "abcdefghij1234567890abcd" not in masked
    assert "REDACTED" in masked


def _methodology_project(tmp_path: Path) -> None:
    """Proyecto con reglas del agente, manual con enlace roto, controlador Spring sin @PreAuthorize, spec incompleta y SQL sin COMMENT ON."""
    (tmp_path / "AGENTS.md").write_text("# Agentes\n", encoding="utf-8")
    (tmp_path / "README.md").write_text("# Proyecto Demo\n\nDescripción extensa de instalación y operación del sistema.\n", encoding="utf-8")
    docs = tmp_path / "docs"
    docs.mkdir()
    (docs / "manual-usuario.md").write_text("# Manual de Usuario\n\nVer [guía perdida](./no-existe.md).\nSección TBD.\n", encoding="utf-8")
    (docs / "90-acta-cierre-etapa.md").write_text("# Acta de cierre de etapa\n", encoding="utf-8")
    (docs / "ENT-07-acta.md").write_text("# Acta\n", encoding="utf-8")
    java_dir = tmp_path / "src" / "main" / "java"
    java_dir.mkdir(parents=True)
    (java_dir / "OrderController.java").write_text(
        "@RestController\npublic class OrderController { public String ok() { return \"ok\"; } }\n", encoding="utf-8")
    spec_dir = tmp_path / "docs" / "specs" / "pedidos"
    spec_dir.mkdir(parents=True)
    (spec_dir / "spec.md").write_text("# Registro de pedido\n\nEl sistema debe ser rápido y amigable para el usuario.\n", encoding="utf-8")
    sql_dir = tmp_path / "sql"
    sql_dir.mkdir()
    (sql_dir / "001_init.sql").write_text("CREATE TABLE pedidos (id uuid PRIMARY KEY DEFAULT uuidv7());\n", encoding="utf-8")


def _controls(rep):
    return {c["control_id"]: c for c in rep["standards_matrix"]}


def test_micro_audit_runs_every_methodology_check_without_any_organization(tmp_path: Path):
    """Solo con ROS se aplica la micro-auditoría completa, con textos genéricos y sin nombre de ninguna organización."""
    _methodology_project(tmp_path)
    rep = run_micro_audit(tmp_path, with_network=False, with_tools=False)
    assert rep["organization_profile"]["detected"] is False
    assert rep["documentation_audit"]["broken_links"] == 1
    assert rep["documentation_audit"]["draft_markers"] == 1

    rules = {f["rule"] for f in rep["findings"]}
    assert {"DOC-BROKEN-LINK", "DOC-DRAFT-PLACEHOLDER", "DOC-SQL-COMMENT-MISSING", "DOC-API-OPENAPI-MISSING"} <= rules
    assert {"ROS-MET-6CAMPOS", "ROS-MET-CRITERIO-SUBJETIVO"} <= rules
    assert "ROS-SPRING-PREAUTHORIZE" not in rules          # política de la organización: apagada por omisión
    assert rep["summary"]["by_pillar"]["metodologia"] >= 2

    ctl = _controls(rep)
    assert {"ROS-MET-ETAPA1", "ROS-MET-ETAPA3-QA", "ROS-MET-WCAG", "ROS-SQL-AUDIT", "ROS-AUTHZ", "ROS-SESSION", "ROS-KIT-RULES", "ROS-MET-CIERRE"} <= set(ctl)
    assert ctl["ROS-MET-ETAPA1"]["status"] == "NO_CUMPLE"
    assert ctl["ROS-MET-WCAG"]["status"] == "NO_EVALUADO"   # sin plantillas de interfaz: no se declara cumplido
    assert "docs/90-acta-cierre-etapa.md" in ctl["ROS-MET-CIERRE"]["evidence"]
    assert "ENT-07" not in ctl["ROS-MET-CIERRE"]["evidence"]
    kinds = {d["path"]: d["kind"] for d in rep["documentation_audit"]["documents"]}
    assert kinds["docs/90-acta-cierre-etapa.md"] == "Entregable de la metodología"
    assert kinds["docs/ENT-07-acta.md"] != "Entregable de la metodología"


def test_organization_profile_changes_texts_and_tightens_policies(tmp_path: Path):
    """Con `.agent/micro-audit-profile.json` las mismas comprobaciones salen con los nombres de la organización y su política."""
    _methodology_project(tmp_path)
    (tmp_path / ".agent").mkdir()
    (tmp_path / ".agent" / "micro-audit-profile.json").write_text(json.dumps({
        "perfil": "Perfil ACME", "marco": "Metodología ACME", "prefijo": "ACME", "fuente": "acme-kit",
        "metodologia": "Método ACME v2", "plantilla_requerimientos": "Guía ACME (ENT-01)",
        "entregables_regex": r"ENT-\d+", "autorizacion_por_metodo_spring": True, "accesibilidad_obligatoria": True,
        "textos": {"SQL-AUDIT": {"name": "Estándar de auditoría ACME"}},
    }), encoding="utf-8")
    rep = run_micro_audit(tmp_path, with_network=False, with_tools=False)
    prof = rep["organization_profile"]
    assert prof["detected"] is True and prof["profile"] == "Perfil ACME" and prof["framework"] == "Metodología ACME"

    rules = {f["rule"]: f for f in rep["findings"]}
    assert {"ACME-MET-6CAMPOS", "ACME-MET-CRITERIO-SUBJETIVO", "ACME-SPRING-PREAUTHORIZE"} <= set(rules)
    assert "Método ACME v2 — Etapa 1 · Guía ACME (ENT-01)" == rules["ACME-MET-6CAMPOS"]["standard"]
    assert not any(r.startswith("ROS-") for r in rules)

    ctl = _controls(rep)
    assert ctl["ACME-SQL-AUDIT"]["name"] == "Estándar de auditoría ACME"
    assert ctl["ACME-AUTHZ"]["status"] == "NO_CUMPLE" and "@PreAuthorize=0/1" in ctl["ACME-AUTHZ"]["evidence"]
    assert ctl["ACME-MET-WCAG"]["name"].endswith("(obligatoria)")
    assert "docs/ENT-07-acta.md" in ctl["ACME-MET-CIERRE"]["evidence"]
    assert all(c["framework"] == "Metodología ACME" for k, c in ctl.items() if k.startswith("ACME-"))
    kinds = {d["path"]: d["kind"] for d in rep["documentation_audit"]["documents"]}
    assert kinds["docs/ENT-07-acta.md"] == "Entregable de la metodología"


def test_malformed_organization_profile_stops_the_audit(tmp_path: Path):
    from scripts.micro_audit import main
    (tmp_path / ".agent").mkdir()
    (tmp_path / ".agent" / "micro-audit-profile.json").write_text('{"prefijo": "X", "clave_inventada": 1}', encoding="utf-8")
    assert main(["--path", str(tmp_path), "--no-tools"]) == 2


def test_consumer_project_excludes_installed_agent_kit_modules(tmp_path: Path):
    """Un proyecto consumidor con el kit instalado no debe generar hallazgos ni módulos fantasma en .agents/.claude/.agent/skills/sql/agent_memory.sql."""
    # Código real del proyecto
    app_file = tmp_path / "src" / "starters" / "app.py"
    app_file.parent.mkdir(parents=True)
    app_file.write_text("def run(x):\n    return eval(x)\n", encoding="utf-8")

    # Kit instalado junto al proyecto (con pyproject.toml del kit, .agents/, .claude/, .agent/, skills/, sql/agent_memory.sql)
    (tmp_path / "pyproject.toml").write_text('[project]\nname = "resident-agent-os"\nversion = "1.0.12"\n', encoding="utf-8")
    (tmp_path / "AGENTS.md").write_text("# Kit\n", encoding="utf-8")
    for base in (".agents/skills/demo", ".claude/skills/demo", "skills/demo"):
        p = tmp_path / base / "scripts" / "tool.js"
        p.parent.mkdir(parents=True)
        (tmp_path / base / "SKILL.md").write_text("# skill\n", encoding="utf-8")
        p.write_text("try { run(); } catch (e) {}\n", encoding="utf-8")
    (tmp_path / ".agent").mkdir(parents=True)
    (tmp_path / ".agent" / "SPECS.md").write_text("# Specs del kit\n", encoding="utf-8")
    (tmp_path / "sql").mkdir(parents=True)
    (tmp_path / "sql" / "agent_memory.sql").write_text("CREATE TABLE lessons (id uuid PRIMARY KEY, content text);\n", encoding="utf-8")

    rep = run_micro_audit(tmp_path, with_network=False, with_tools=False)
    modules = {f["module"] for f in rep["findings"]}
    files = {f["file"] for f in rep["findings"] if f["file"]}

    assert "src/starters" in modules
    for forbidden in ("agents", ".agents", "claude", ".claude", "agent", ".agent", "skills", "sql"):
        assert forbidden not in modules, f"módulo del kit filtrado inesperadamente: {forbidden} (hallazgos={rep['findings']})"
    assert not any(fp.startswith((".agents/", ".claude/", "skills/", "sql/agent_memory.sql")) for fp in files)




def test_profile_template_is_a_valid_profile(tmp_path: Path):
    """La plantilla que se documenta como ejemplo carga sin error y aplica sus nombres."""
    import shutil
    template = Path(__file__).resolve().parent.parent / "templates" / "micro-audit" / "micro-audit-profile.json"
    _methodology_project(tmp_path)
    (tmp_path / ".agent").mkdir()
    shutil.copy(template, tmp_path / ".agent" / "micro-audit-profile.json")
    rep = run_micro_audit(tmp_path, with_network=False, with_tools=False)
    assert rep["organization_profile"]["detected"] is True
    assert "MIORG-MET-ETAPA1" in {c["control_id"] for c in rep["standards_matrix"]}


def test_session_control_reports_a_token_in_local_storage(tmp_path: Path):
    """El control de sesión sale del verificador session_policy: un token en localStorage es NO_CUMPLE y deja hallazgo."""
    (tmp_path / "src").mkdir()
    (tmp_path / "src" / "auth.service.ts").write_text("localStorage.setItem('access_token', t);\n", encoding="utf-8")
    rep = run_micro_audit(tmp_path, with_network=False, with_tools=False)
    assert _controls(rep)["ROS-SESSION"]["status"] == "NO_CUMPLE"
    assert any(f["rule"] == "VERIFIER-SESSION_POLICY" and f["file"] == "src/auth.service.ts" and f["line"] == 1 for f in rep["findings"])
