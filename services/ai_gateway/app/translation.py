"""Rate-aware UI translation: per-string caching, a character budget and batching.

Why this exists: the gateway used to cache whole dictionaries by a hash of the
entire request. Any copy change, or a browser asking for a different subset of
keys, missed the cache and re-sent the full UI (about 34,000 characters) to
Azure in a few seconds. That exceeds the Translator per-minute character limit
and surfaced as ``429`` errors in the language picker.

Now each English string is translated once per target language and stored on
its own, so only genuinely new strings ever reach a provider. Calls are paced by
a shared character budget and retried on ``429`` with ``Retry-After``. When the
budget is exhausted the caller gets everything already translated plus a count
of strings still pending; the browser shows English for those and asks again
shortly after. Users never see provider errors.

Only UI strings pass through here, never report, journal or mailbox content.
"""

from __future__ import annotations

import asyncio
import hashlib
import os
import time
from collections import OrderedDict
from collections.abc import Awaitable, Callable, Iterable

DEFAULT_CHARS_PER_MINUTE = 30_000  # below the Azure F0 limit of ~33,300/min
AZURE_MAX_ITEMS = 100              # Azure accepts at most 100 elements per request
BATCH_MAX_CHARS = 8_000            # keep each call small so the budget paces evenly
MAX_WAIT_SECONDS = 20.0            # longest a single HTTP request will wait for budget


def chars_per_minute() -> int:
    try:
        return max(1_000, int(os.getenv('TRANSLATOR_CHARS_PER_MINUTE', DEFAULT_CHARS_PER_MINUTE)))
    except ValueError:
        return DEFAULT_CHARS_PER_MINUTE


def string_key(source_locale: str, target_locale: str, text: str) -> str:
    """Cache key for one string in one language pair (fits the 256-char column)."""
    digest = hashlib.sha256(text.encode('utf-8')).hexdigest()
    return f'{source_locale}->{target_locale}:s:{digest}'


def plan_batches(texts: list[str], max_items: int = AZURE_MAX_ITEMS,
                 max_chars: int = BATCH_MAX_CHARS) -> list[list[str]]:
    """Split texts into order-preserving batches within item and character limits.

    A single string longer than ``max_chars`` gets a batch of its own.
    """
    batches: list[list[str]] = []
    current: list[str] = []
    size = 0
    for text in texts:
        length = len(text)
        if current and (len(current) >= max_items or size + length > max_chars):
            batches.append(current)
            current, size = [], 0
        current.append(text)
        size += length
    if current:
        batches.append(current)
    return batches


class CharBudget:
    """Sliding-window character budget shared by every request in the process.

    ``try_acquire`` waits until ``n`` characters fit within the last 60 seconds,
    or returns ``False`` without spending anything if that would take longer than
    ``max_wait``. ``penalise`` reacts to a provider ``429`` by treating the window
    as full until ``retry_after`` has passed.
    """

    def __init__(self, per_minute: int, clock: Callable[[], float] = time.monotonic,
                 sleep: Callable[[float], Awaitable[None]] = asyncio.sleep) -> None:
        self.per_minute = per_minute
        self._clock = clock
        self._sleep = sleep
        self._spent: list[tuple[float, int]] = []
        self._blocked_until = 0.0
        self._lock = asyncio.Lock()

    def _used(self, now: float) -> int:
        self._spent = [(t, n) for t, n in self._spent if now - t < 60.0]
        return sum(n for _, n in self._spent)

    def wait_needed(self, n: int, now: float | None = None) -> float:
        now = self._clock() if now is None else now
        if now < self._blocked_until:
            return self._blocked_until - now
        n = min(n, self.per_minute)  # an oversized batch still gets through on an empty window
        used = self._used(now)
        if used + n <= self.per_minute:
            return 0.0
        released = 0
        for t, spent in self._spent:  # oldest first
            released += spent
            if used - released + n <= self.per_minute:
                return max(0.0, 60.0 - (now - t))
        return 60.0

    async def try_acquire(self, n: int, max_wait: float) -> bool:
        async with self._lock:
            wait = self.wait_needed(n)
            if wait > max_wait:
                return False
            if wait > 0:
                await self._sleep(wait)
            self._spent.append((self._clock(), n))
            return True

    def penalise(self, retry_after: float) -> None:
        self._blocked_until = max(self._blocked_until, self._clock() + max(1.0, retry_after))

    def retry_hint(self, n: int) -> int:
        """Whole seconds a client should wait before asking again for ``n`` chars."""
        return max(1, int(round(self.wait_needed(n))) or 5)


def parse_retry_after(value: str | None, default: float = 10.0) -> float:
    try:
        return min(120.0, max(1.0, float(value))) if value else default
    except ValueError:
        return default


class StringCache:
    """Small in-process LRU over per-string translations (the database is authoritative)."""

    def __init__(self, max_items: int = 50_000) -> None:
        self.max_items = max_items
        self._data: OrderedDict[str, str] = OrderedDict()

    def get_many(self, keys: Iterable[str]) -> dict[str, str]:
        found: dict[str, str] = {}
        for key in keys:
            if key in self._data:
                self._data.move_to_end(key)
                found[key] = self._data[key]
        return found

    def put_many(self, values: dict[str, str]) -> None:
        for key, value in values.items():
            self._data[key] = value
            self._data.move_to_end(key)
        while len(self._data) > self.max_items:
            self._data.popitem(last=False)
