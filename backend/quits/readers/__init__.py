from functools import lru_cache

from django.conf import settings

from .base import Bill, Charge, Correction, Item, Reader, ReadError, Result

__all__ = ["Bill", "Charge", "Correction", "Item", "ReadError", "Reader", "Result", "get_reader"]


@lru_cache(maxsize=4)
def _make(name: str) -> Reader | None:
    if name == "claude":
        from .claude import ClaudeReader

        return ClaudeReader()
    if name == "fake":
        from .fake import FakeReader

        return FakeReader()
    return None


def get_reader() -> Reader | None:
    """The configured reader, or None when nothing can be read and expenses are typed."""
    return _make(settings.READER)
