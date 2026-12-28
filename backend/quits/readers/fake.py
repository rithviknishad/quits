"""A reader for development and browser tests: it takes its answers from a file instead of a model.

QUITS_FAKE_SCRIPT points at JSON: {"first": [bill, ...], "second": [...], "understand": [...], "correct": [...]}.
Every call uses up one answer from the matching list.
"""

import json
import threading
from pathlib import Path

from django.conf import settings

from .base import Bill, Correction, ReadError, Result

_lock = threading.Lock()


class FakeReader:
    def _next(self, what: str, kind):
        path = Path(settings.FAKE_SCRIPT)
        with _lock:
            script = json.loads(path.read_text()) if settings.FAKE_SCRIPT and path.exists() else {}
            queue = script.get(what, [])
            answer = queue.pop(0) if queue else None
            if script:
                path.write_text(json.dumps(script))
        if answer in (None, "fail"):
            raise ReadError("Claude is busy. Try again in a minute.")
        return Result(kind.model_validate(answer), f"fake-{what}")

    def read(self, photos, people, *, second=False):
        return self._next("second" if second else "first", Bill)

    def understand(self, text, people, me):
        return self._next("understand", Bill)

    def correct(self, split, text, me):
        return self._next("correct", Correction)
