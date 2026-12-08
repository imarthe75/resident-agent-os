"""Memory subsystem: short-term (Valkey) and long-term (PostgreSQL FTS + pgvector)."""

from typing import Any

__all__ = ["LongTermMemory", "SemanticCache", "LoopState"]


def __getattr__(name: str) -> Any:
    if name == "LongTermMemory":
        from memory.long_term_memory import LongTermMemory

        return LongTermMemory
    if name == "SemanticCache":
        from memory.semantic_cache import SemanticCache

        return SemanticCache
    if name == "LoopState":
        from memory.agent_state import LoopState

        return LoopState
    raise AttributeError(f"module {__name__!r} has no attribute {name!r}")
