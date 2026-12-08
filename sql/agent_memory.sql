/*
 * Resident Agent OS — Long-term Semantic Memory Schema
 * PostgreSQL 18 + pgvector
 *
 * Creates the memory schema and agent_memory table with HNSW vector index.
 * Idempotent: safe to run multiple times.
 */

-- Extensions
CREATE EXTENSION IF NOT EXISTS vector;
COMMENT ON EXTENSION vector IS 'pgvector extension for vector similarity search';

CREATE EXTENSION IF NOT EXISTS pgcrypto;
COMMENT ON EXTENSION pgcrypto IS 'Cryptographic functions';

-- Schema
CREATE SCHEMA IF NOT EXISTS memory;
COMMENT ON SCHEMA memory IS 'Semantic long-term memory for the Resident Agent OS.';

-- Primary table: memory.agent_memory
CREATE TABLE IF NOT EXISTS memory.agent_memory (
    id               uuid         NOT NULL DEFAULT uuidv7()    PRIMARY KEY,
    session_id       uuid         NOT NULL,
    content          text         NOT NULL,
    embedding        vector(1536),
    metadata         jsonb        NOT NULL DEFAULT '{}',
    memory_type      varchar(50)  NOT NULL DEFAULT 'lesson',
    importance_score float        NOT NULL DEFAULT 0.5
        CHECK (importance_score BETWEEN 0.0 AND 1.0),
    fccreacion       timestamptz  NOT NULL DEFAULT now(),
    fcmodificacion   timestamptz,
    uaccreacion      varchar(100) NOT NULL DEFAULT current_user,
    row_version      integer      NOT NULL DEFAULT 1
);

COMMENT ON TABLE memory.agent_memory IS
    'Semantic memory storage: lessons, decisions, facts with embeddings';
COMMENT ON COLUMN memory.agent_memory.id IS
    'UUIDv7 primary key — ordered temporal UUID';
COMMENT ON COLUMN memory.agent_memory.session_id IS
    'Session identifier for grouping memories by session';
COMMENT ON COLUMN memory.agent_memory.content IS
    'Text content of the memory (lesson, decision, fact)';
COMMENT ON COLUMN memory.agent_memory.embedding IS
    '1536-dimensional cosine embedding (OpenAI standard)';
COMMENT ON COLUMN memory.agent_memory.metadata IS
    'JSONB metadata: phase, tags, references, etc.';
COMMENT ON COLUMN memory.agent_memory.memory_type IS
    'Type: lesson, decision, fact, pattern, error, etc.';
COMMENT ON COLUMN memory.agent_memory.importance_score IS
    'Relevance/importance score 0.0-1.0 (higher = more important)';
COMMENT ON COLUMN memory.agent_memory.fccreacion IS
    'Creation timestamp (audit trail)';
COMMENT ON COLUMN memory.agent_memory.fcmodificacion IS
    'Last modification timestamp (audit trail)';
COMMENT ON COLUMN memory.agent_memory.uaccreacion IS
    'Creator user (audit trail)';
COMMENT ON COLUMN memory.agent_memory.row_version IS
    'Row version for optimistic locking';

-- Hub-and-Spoke project scoping (ADR-0006): one central memory DB serves many repositories cleanly.
ALTER TABLE memory.agent_memory
    ADD COLUMN IF NOT EXISTS project_id varchar(120) NOT NULL DEFAULT 'default';
COMMENT ON COLUMN memory.agent_memory.project_id IS
    'Project/repository identifier for Hub-and-Spoke multi-project isolation.';
CREATE INDEX IF NOT EXISTS ix_agent_memory__project_id
    ON memory.agent_memory (project_id);
COMMENT ON INDEX memory.ix_agent_memory__project_id IS
    'Index for scoping memory searches by project_id';

-- Evidence level of a lesson (ADR-0003 D6): CIERTO (reproduced with real evidence), PROBABLE (inferred from consistent evidence, not run),
-- HIPOTESIS (plausible, unverified). Rows that existed before this column were never graded, so they are HIPOTESIS, not PROBABLE.
ALTER TABLE memory.agent_memory
    ADD COLUMN IF NOT EXISTS evidence_level varchar(12) NOT NULL DEFAULT 'HIPOTESIS';
DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'ck_agent_memory__evidence_level') THEN
        ALTER TABLE memory.agent_memory
            ADD CONSTRAINT ck_agent_memory__evidence_level CHECK (evidence_level IN ('CIERTO', 'PROBABLE', 'HIPOTESIS'));
    END IF;
END
$$ LANGUAGE plpgsql;
COMMENT ON COLUMN memory.agent_memory.evidence_level IS
    'CIERTO | PROBABLE | HIPOTESIS. A HIPOTESIS must never be recalled as a fact.';

-- HNSW index (cosine distance) — PREFERRED over ivfflat per project mandate
CREATE INDEX IF NOT EXISTS ix_agent_memory__embedding_hnsw
    ON memory.agent_memory
    USING hnsw (embedding vector_cosine_ops)
    WITH (m = 16, ef_construction = 64);
COMMENT ON INDEX memory.ix_agent_memory__embedding_hnsw IS
    'HNSW index for fast cosine distance similarity search on embeddings';

-- Supporting indexes
CREATE INDEX IF NOT EXISTS ix_agent_memory__session_id
    ON memory.agent_memory (session_id);
COMMENT ON INDEX memory.ix_agent_memory__session_id IS
    'Index for fast filtering by session_id';

CREATE INDEX IF NOT EXISTS ix_agent_memory__memory_type
    ON memory.agent_memory (memory_type);
COMMENT ON INDEX memory.ix_agent_memory__memory_type IS
    'Index for fast filtering by memory_type (lesson, decision, etc.)';

CREATE INDEX IF NOT EXISTS ix_agent_memory__importance_desc
    ON memory.agent_memory (importance_score DESC);
COMMENT ON INDEX memory.ix_agent_memory__importance_desc IS
    'Index for sorting/filtering by importance score (highest first)';

CREATE INDEX IF NOT EXISTS ix_agent_memory__fccreacion_desc
    ON memory.agent_memory (fccreacion DESC);
COMMENT ON INDEX memory.ix_agent_memory__fccreacion_desc IS
    'Index for temporal queries (most recent memories first)';

-- Full-Text Search (embedding-free local recall without external LLM/Ollama)
ALTER TABLE memory.agent_memory
    ADD COLUMN IF NOT EXISTS content_tsv tsvector
    GENERATED ALWAYS AS (to_tsvector('spanish', coalesce(content, ''))) STORED;
COMMENT ON COLUMN memory.agent_memory.content_tsv IS
    'Spanish Full-Text Search vector generated from content for embedding-free local recall.';
CREATE INDEX IF NOT EXISTS ix_agent_memory__content_tsv_gin
    ON memory.agent_memory USING gin (content_tsv);
COMMENT ON INDEX memory.ix_agent_memory__content_tsv_gin IS
    'GIN index for fast embedding-free full-text recall on memory.agent_memory';

-- Backwards compatibility: keep memory.lessons with its original schema
CREATE TABLE IF NOT EXISTS memory.lessons (
    id         uuid         NOT NULL DEFAULT uuidv7() PRIMARY KEY,
    content    text         NOT NULL,
    embedding  vector(1536),
    created_at timestamptz  NOT NULL DEFAULT now()
);
COMMENT ON TABLE memory.lessons IS
    'Legacy lessons table. New code must use memory.agent_memory.';
COMMENT ON COLUMN memory.lessons.id IS
    'UUIDv7 primary key of the legacy lesson.';
COMMENT ON COLUMN memory.lessons.content IS
    'Text of a legacy lesson. New memories are written to memory.agent_memory.';
COMMENT ON COLUMN memory.lessons.embedding IS
    '1536-dimensional semantic vector for the legacy lesson content; NULL when no embedding was generated.';
COMMENT ON COLUMN memory.lessons.created_at IS
    'Time when the legacy lesson was created.';

-- HNSW on lessons for backwards-compat searches
CREATE INDEX IF NOT EXISTS ix_lessons__embedding_hnsw
    ON memory.lessons
    USING hnsw (embedding vector_cosine_ops)
    WITH (m = 16, ef_construction = 64);
COMMENT ON INDEX memory.ix_lessons__embedding_hnsw IS
    'HNSW index for legacy lessons table compatibility';

-- Session summaries (non-vector operational log written by session-end hook / loop close)
CREATE TABLE IF NOT EXISTS memory.session_summaries (
    id          uuid         NOT NULL DEFAULT uuidv7() PRIMARY KEY,
    project_id  varchar(120) NOT NULL DEFAULT 'default',
    session_id  uuid         NOT NULL,
    summary     text         NOT NULL,
    metrics     jsonb        NOT NULL DEFAULT '{}',
    created_at  timestamptz  NOT NULL DEFAULT now()
);
ALTER TABLE memory.session_summaries
    ADD COLUMN IF NOT EXISTS project_id varchar(120) NOT NULL DEFAULT 'default';
COMMENT ON TABLE memory.session_summaries IS
    'Operational session summaries (non-vector). Keeps memory.agent_memory and memory.lessons strictly for real embeddings.';
COMMENT ON COLUMN memory.session_summaries.id IS
    'UUIDv7 primary key of the session summary.';
COMMENT ON COLUMN memory.session_summaries.project_id IS
    'Project identifier used to scope the session summary.';
COMMENT ON COLUMN memory.session_summaries.session_id IS
    'Identifier of the session described by this summary.';
COMMENT ON COLUMN memory.session_summaries.summary IS
    'Text summary of the session.';
COMMENT ON COLUMN memory.session_summaries.metrics IS
    'Structured JSON metrics collected for the session.';
COMMENT ON COLUMN memory.session_summaries.created_at IS
    'Time when the session summary was created.';
CREATE INDEX IF NOT EXISTS ix_session_summaries__project_id
    ON memory.session_summaries (project_id);
CREATE INDEX IF NOT EXISTS ix_session_summaries__session_id
    ON memory.session_summaries (session_id);
CREATE INDEX IF NOT EXISTS ix_session_summaries__created_at_desc
    ON memory.session_summaries (created_at DESC);

-- Idempotent migration: copy lessons → agent_memory
DO $$
DECLARE
    v_count integer;
BEGIN
    SELECT COUNT(*) INTO v_count FROM memory.lessons;
    IF v_count > 0 THEN
        INSERT INTO memory.agent_memory
            (id, session_id, content, embedding, memory_type, fccreacion)
        SELECT
            id,
            '00000000-0000-0000-0000-000000000000'::uuid,
            content,
            embedding,
            'lesson',
            created_at
        FROM memory.lessons
        ON CONFLICT (id) DO NOTHING;
        RAISE NOTICE 'Migrated % row(s) from memory.lessons to memory.agent_memory.', v_count;
    END IF;
END
$$ LANGUAGE plpgsql;

-- Operational audit log & triggers for memory tables (satisfies verifiers/checks.py::audit_triggers)
CREATE TABLE IF NOT EXISTS memory.log_auditoria (
    id          uuid         NOT NULL DEFAULT uuidv7() PRIMARY KEY,
    table_name  varchar(120) NOT NULL,
    operation   varchar(10)  NOT NULL,
    row_id      uuid,
    changed_by  varchar(120) NOT NULL DEFAULT current_user,
    changed_at  timestamptz  NOT NULL DEFAULT now()
);
COMMENT ON TABLE memory.log_auditoria IS
    'Operational audit log recording INSERT/UPDATE/DELETE mutations on memory schema tables.';
COMMENT ON COLUMN memory.log_auditoria.id IS
    'UUIDv7 primary key of the audit event.';
COMMENT ON COLUMN memory.log_auditoria.table_name IS
    'Name of the memory-schema table changed by the operation.';
COMMENT ON COLUMN memory.log_auditoria.operation IS
    'Row operation that fired the audit trigger: INSERT, UPDATE, or DELETE.';
COMMENT ON COLUMN memory.log_auditoria.row_id IS
    'UUID of the affected row; for DELETE, this is the UUID from the deleted row.';
COMMENT ON COLUMN memory.log_auditoria.changed_by IS
    'PostgreSQL user recorded as the actor for the change.';
COMMENT ON COLUMN memory.log_auditoria.changed_at IS
    'Timestamp when the audit event was recorded.';

CREATE OR REPLACE FUNCTION memory.fn_audit_memory_changes()
RETURNS trigger AS $$
BEGIN
    INSERT INTO memory.log_auditoria (table_name, operation, row_id)
    VALUES (
        TG_TABLE_NAME,
        TG_OP,
        CASE WHEN TG_OP = 'DELETE' THEN OLD.id ELSE NEW.id END
    );
    RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END;
$$ LANGUAGE plpgsql;

CREATE OR REPLACE TRIGGER trg_audit_agent_memory
    AFTER INSERT OR UPDATE OR DELETE ON memory.agent_memory
    FOR EACH ROW EXECUTE FUNCTION memory.fn_audit_memory_changes();

CREATE OR REPLACE TRIGGER trg_audit_lessons
    AFTER INSERT OR UPDATE OR DELETE ON memory.lessons
    FOR EACH ROW EXECUTE FUNCTION memory.fn_audit_memory_changes();

CREATE OR REPLACE TRIGGER trg_audit_session_summaries
    AFTER INSERT OR UPDATE OR DELETE ON memory.session_summaries
    FOR EACH ROW EXECUTE FUNCTION memory.fn_audit_memory_changes();
