"""Long-term semantic memory with PostgreSQL + pgvector."""

import json
import logging
import os
from contextlib import contextmanager
from typing import Any, Iterator, Optional

import psycopg2
import psycopg2.extensions
import psycopg2.pool

logger = logging.getLogger(__name__)


def _build_dsn() -> str:
    """Build PostgreSQL DSN from environment variables (auto-loading `.env` and honoring `POSTGRES_HOST_PORT` on localhost)."""
    from agent.env import resolve_pg_connection

    cfg = resolve_pg_connection()
    return (
        f"dbname={cfg['database']} "
        f"user={cfg['user']} "
        f"password={cfg['password']} "
        f"host={cfg['host']} "
        f"port={cfg['port']}"
    )


EMBEDDING_DIM = 1536
EVIDENCE_LEVELS = ("CIERTO", "PROBABLE", "HIPOTESIS")      # strongest first


def validate_evidence_level(level: str) -> str:
    from agent.exceptions import AgentMemoryError
    lv = (level or "").upper()
    if lv not in EVIDENCE_LEVELS:
        raise AgentMemoryError(f"evidence_level must be one of {EVIDENCE_LEVELS}, got {level!r}")
    return lv


def validate_embedding(embedding) -> None:
    """A memory without a real vector would be searched as if it meant something. Refuse it instead of inventing one."""
    from agent.exceptions import AgentMemoryError
    if embedding is None:
        raise AgentMemoryError("embedding required: refusing to store a memory without a real vector")
    if len(embedding) != EMBEDDING_DIM:
        raise AgentMemoryError(f"embedding has {len(embedding)} dimensions, expected {EMBEDDING_DIM}")
    if not any(embedding):
        raise AgentMemoryError("all-zero embedding refused: it carries no meaning and would pollute similarity search")


class LongTermMemory:
    """
    Motor de memoria a largo plazo basado en PostgreSQL con soporte pgvector local.
    Almacena reflexiones, decisiones y aprendizajes conceptuales del agente residente.
    Usa connection pooling y context managers para gestión de recursos.
    """

    def __init__(self, dsn: Optional[str] = None) -> None:
        if dsn is None:
            dsn = _build_dsn()
        try:
            self._pool = psycopg2.pool.ThreadedConnectionPool(
                minconn=1, maxconn=5, dsn=dsn
            )
        except psycopg2.OperationalError as e:
            logger.error(f"Failed to connect to PostgreSQL: {e}")
            raise

    @contextmanager
    def _get_conn(self) -> Iterator[psycopg2.extensions.connection]:
        """Context manager for connection pooling."""
        conn = self._pool.getconn()
        try:
            yield conn
            conn.commit()
        except Exception:
            conn.rollback()
            raise
        finally:
            self._pool.putconn(conn)

    def ping(self) -> bool:
        """Health check: verify connection to PostgreSQL."""
        try:
            with self._get_conn() as conn:
                with conn.cursor() as cur:
                    cur.execute("SELECT 1")
            return True
        except Exception as e:
            logger.warning(f"PostgreSQL ping failed: {e}")
            return False

    def schema_ready(self) -> bool:
        """Check if memory schema and tables exist."""
        try:
            with self._get_conn() as conn:
                with conn.cursor() as cur:
                    cur.execute(
                        """
                        SELECT EXISTS (
                            SELECT 1 FROM information_schema.tables
                            WHERE table_schema = 'memory' AND table_name = 'agent_memory'
                        )
                        """
                    )
                    return cur.fetchone()[0]
        except Exception as e:
            logger.warning(f"Schema readiness check failed: {e}")
            return False

    def store_lesson(self, content: str, embedding: list) -> None:
        """
        Guarda una lección aprendida en la tabla memory.lessons.
        Compatibilidad backwards con código existente.
        """
        validate_embedding(embedding)
        try:
            with self._get_conn() as conn:
                with conn.cursor() as cur:
                    cur.execute(
                        "INSERT INTO memory.lessons (content, embedding) VALUES (%s, %s)",
                        (content, embedding),
                    )
            logger.info("Lesson stored in long-term memory")
        except psycopg2.Error as e:
            logger.error(f"Failed to store lesson: {e}")
            raise

    def search_lessons(self, query_embedding: list, limit: int = 3) -> list:
        """
        Busca las lecciones más similares a la lección o consulta provista
        usando distancia de coseno en pgvector.
        """
        try:
            with self._get_conn() as conn:
                with conn.cursor() as cur:
                    cur.execute(
                        """
                        SELECT content, 1 - (embedding <=> %s::vector) AS similarity
                        FROM memory.lessons
                        ORDER BY embedding <=> %s::vector
                        LIMIT %s
                        """,
                        (query_embedding, query_embedding, limit),
                    )
                    return cur.fetchall()
        except psycopg2.Error as e:
            logger.error(f"Failed to search lessons: {e}")
            return []

    def store_memory(
        self,
        content: str,
        embedding: list,
        session_id: str,
        memory_type: str = "lesson",
        importance_score: float = 0.5,
        metadata: Optional[dict] = None,
        evidence_level: str = "HIPOTESIS",
        project_id: Optional[str] = None,
    ) -> None:
        """
        Guarda contenido en la tabla memory.agent_memory con metadatos y project_id (Hub-and-Spoke).
        """
        validate_embedding(embedding)
        evidence_level = validate_evidence_level(evidence_level)
        pid = (project_id or os.getenv("ROS_PROJECT_ID") or "default").strip() or "default"
        if metadata is None:
            metadata = {}
        try:
            with self._get_conn() as conn:
                with conn.cursor() as cur:
                    cur.execute(
                        """
                        INSERT INTO memory.agent_memory
                            (project_id, session_id, content, embedding, memory_type, importance_score, metadata, evidence_level)
                        VALUES (%s, %s, %s, %s, %s, %s, %s, %s)
                        """,
                        (
                            pid,
                            session_id,
                            content,
                            embedding,
                            memory_type,
                            importance_score,
                            json.dumps(metadata),
                            evidence_level,
                        ),
                    )
            logger.info("Memory stored: %s (project=%s)", memory_type, pid)
        except psycopg2.Error as e:
            logger.error("Failed to store memory: %s", e, exc_info=True)
            raise

    def search_memory(
        self,
        embedding: list,
        limit: int = 3,
        memory_type_filter: Optional[str] = None,
        min_evidence: Optional[str] = None,
        project_id: Optional[str] = None,
    ) -> list:
        """
        Busca en memory.agent_memory usando HNSW cosine distance. Filtros opcionales: project_id, memory_type y `min_evidence`
        (p. ej. "PROBABLE" excluye las HIPOTESIS).
        Cada fila: (content, memory_type, importance_score, similarity, evidence_level).
        """
        where, params = [], []
        if project_id:
            where.append("project_id = %s")
            params.append(project_id)
        if memory_type_filter:
            where.append("memory_type = %s")
            params.append(memory_type_filter)
        if min_evidence:
            allowed = EVIDENCE_LEVELS[: EVIDENCE_LEVELS.index(validate_evidence_level(min_evidence)) + 1]
            where.append("evidence_level = ANY(%s)")
            params.append(list(allowed))
        sql = ("SELECT content, memory_type, importance_score, 1 - (embedding <=> %s::vector) AS similarity, evidence_level "
               "FROM memory.agent_memory" + (" WHERE " + " AND ".join(where) if where else "") +
               " ORDER BY embedding <=> %s::vector LIMIT %s")
        try:
            with self._get_conn() as conn:
                with conn.cursor() as cur:
                    cur.execute(sql, (embedding, *params, embedding, limit))
                    return cur.fetchall()
        except psycopg2.Error as e:
            logger.error("Failed to search memory: %s", e, exc_info=True)
            return []

    def store_text_memory(
        self,
        content: str,
        session_id: Optional[str] = None,
        memory_type: str = "lesson",
        importance_score: float = 0.5,
        metadata: Optional[dict] = None,
        evidence_level: str = "HIPOTESIS",
        project_id: Optional[str] = None,
    ) -> str:
        """Store a memory/lesson with `embedding = NULL` (zero fabricated vectors), searchable via PostgreSQL FTS."""
        import uuid

        clean = (content or "").strip()
        if not clean:
            from agent.exceptions import AgentMemoryError
            raise AgentMemoryError("content cannot be empty")
        evidence_level = validate_evidence_level(evidence_level)
        score = max(0.0, min(1.0, float(importance_score)))
        pid = (project_id or os.getenv("ROS_PROJECT_ID") or "default").strip() or "default"
        if session_id:
            try:
                sid = str(uuid.UUID(str(session_id)))
            except ValueError:
                sid = str(uuid.uuid5(uuid.NAMESPACE_OID, str(session_id)))
        else:
            sid = str(uuid.uuid4())
        meta = dict(metadata or {})
        meta.setdefault("recall_mode", "full_text")
        try:
            with self._get_conn() as conn:
                with conn.cursor() as cur:
                    cur.execute(
                        """
                        INSERT INTO memory.agent_memory
                            (project_id, session_id, content, embedding, memory_type, importance_score, metadata, evidence_level)
                        VALUES (%s, %s::uuid, %s, NULL, %s, %s, %s, %s)
                        RETURNING id::text
                        """,
                        (pid, sid, clean, memory_type, score, json.dumps(meta), evidence_level),
                    )
                    row_id = cur.fetchone()[0]
            logger.info("Text memory stored: %s (id=%s, project=%s)", memory_type, row_id, pid)
            return row_id
        except psycopg2.Error as e:
            logger.error("Failed to store text memory: %s", e, exc_info=True)
            raise

    def search_memories_text(
        self,
        query: str,
        limit: int = 5,
        memory_type_filter: Optional[str] = None,
        min_evidence: Optional[str] = None,
        project_id: Optional[str] = None,
    ) -> list[dict[str, Any]]:
        """Search memory.agent_memory via PostgreSQL Spanish Full-Text Search (no LLM/embedding provider needed)."""
        q = (query or "").strip()
        if not q:
            return self.list_memories(project_id=project_id, limit=limit)
        where = ["(to_tsvector('spanish', coalesce(content, '')) @@ websearch_to_tsquery('spanish', %s) OR content ILIKE %s)"]
        params: list[Any] = [q, f"%{q}%"]
        if project_id:
            where.append("project_id = %s")
            params.append(project_id)
        if memory_type_filter:
            where.append("memory_type = %s")
            params.append(memory_type_filter)
        if min_evidence:
            allowed = EVIDENCE_LEVELS[: EVIDENCE_LEVELS.index(validate_evidence_level(min_evidence)) + 1]
            where.append("evidence_level = ANY(%s)")
            params.append(list(allowed))
        sql = (
            "SELECT id::text, project_id, session_id::text, content, memory_type, importance_score, "
            "evidence_level, fccreacion::text, "
            "ts_rank(to_tsvector('spanish', coalesce(content, '')), websearch_to_tsquery('spanish', %s)) AS rank "
            "FROM memory.agent_memory WHERE " + " AND ".join(where) +
            " ORDER BY rank DESC, importance_score DESC, fccreacion DESC LIMIT %s"
        )
        try:
            with self._get_conn() as conn:
                with conn.cursor() as cur:
                    cur.execute(sql, (q, *params, limit))
                    rows = cur.fetchall()
            return [
                {
                    "id": r[0], "project_id": r[1], "session_id": r[2], "content": r[3],
                    "memory_type": r[4], "importance_score": r[5], "evidence_level": r[6],
                    "created_at": r[7], "rank": float(r[8] or 0.0),
                }
                for r in rows
            ]
        except psycopg2.Error as e:
            logger.error("Failed full-text memory search: %s", e, exc_info=True)
            return []

    def store_session_summary(
        self,
        summary: str,
        session_id: Optional[str] = None,
        metrics: Optional[dict] = None,
        project_id: Optional[str] = None,
    ) -> str:
        """Persist a non-vector session summary in memory.session_summaries."""
        import uuid

        pid = (project_id or os.getenv("ROS_PROJECT_ID") or "default").strip() or "default"
        if session_id:
            try:
                sid = str(uuid.UUID(str(session_id)))
            except ValueError:
                sid = str(uuid.uuid5(uuid.NAMESPACE_OID, str(session_id)))
        else:
            sid = str(uuid.uuid4())
        try:
            with self._get_conn() as conn:
                with conn.cursor() as cur:
                    cur.execute(
                        """
                        INSERT INTO memory.session_summaries (project_id, session_id, summary, metrics)
                        VALUES (%s, %s::uuid, %s, %s::jsonb)
                        RETURNING id::text
                        """,
                        (pid, sid, summary, json.dumps(metrics or {})),
                    )
                    return cur.fetchone()[0]
        except psycopg2.Error as e:
            logger.error("Failed to store session summary: %s", e, exc_info=True)
            raise

    def list_memories(self, project_id: Optional[str] = None, limit: int = 20) -> list[dict[str, Any]]:
        """List recent non-vector metadata from memory.agent_memory (for CLI/MCP/UI inspection)."""
        where = " WHERE project_id = %s" if project_id else ""
        params = (project_id, limit) if project_id else (limit,)
        sql = (
            "SELECT id::text, project_id, session_id::text, content, memory_type, importance_score, "
            "evidence_level, fccreacion::text "
            f"FROM memory.agent_memory{where} ORDER BY fccreacion DESC LIMIT %s"
        )
        try:
            with self._get_conn() as conn:
                with conn.cursor() as cur:
                    cur.execute(sql, params)
                    rows = cur.fetchall()
            return [
                {
                    "id": r[0], "project_id": r[1], "session_id": r[2], "content": r[3],
                    "memory_type": r[4], "importance_score": r[5], "evidence_level": r[6], "created_at": r[7],
                }
                for r in rows
            ]
        except psycopg2.Error as e:
            logger.error("Failed to list memories: %s", e, exc_info=True)
            return []

    def list_session_summaries(self, project_id: Optional[str] = None, limit: int = 20) -> list[dict[str, Any]]:
        """List recent operational session summaries from memory.session_summaries."""
        where = " WHERE project_id = %s" if project_id else ""
        params = (project_id, limit) if project_id else (limit,)
        sql = (
            "SELECT id::text, project_id, session_id::text, summary, metrics, created_at::text "
            f"FROM memory.session_summaries{where} ORDER BY created_at DESC LIMIT %s"
        )
        try:
            with self._get_conn() as conn:
                with conn.cursor() as cur:
                    cur.execute(sql, params)
                    rows = cur.fetchall()
            return [
                {
                    "id": r[0], "project_id": r[1], "session_id": r[2], "summary": r[3],
                    "metrics": r[4], "created_at": r[5],
                }
                for r in rows
            ]
        except psycopg2.Error as e:
            logger.error("Failed to list session summaries: %s", e, exc_info=True)
            return []

    def close(self) -> None:
        """Close all pooled connections."""
        try:
            self._pool.closeall()
            logger.info("PostgreSQL connection pool closed")
        except Exception as e:
            logger.error(f"Error closing connection pool: {e}")


Base_Memory = LongTermMemory
