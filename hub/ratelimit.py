"""Tiny in-memory sliding-window rate limiter for sh-hub (PB-136)."""

from __future__ import annotations

import threading
import time
from collections import deque
from typing import Callable

MAX_KEYS = 10000


class RateLimiter:
    def __init__(self, clock: Callable[[], float] = time.monotonic) -> None:
        self._clock = clock
        self._lock = threading.Lock()
        self._hits: dict[tuple[str, str], deque[float]] = {}

    def _prune(self, dq: deque[float], window: float, now: float) -> None:
        while dq and now - dq[0] > window:
            dq.popleft()

    def blocked(self, bucket: str, key: str, limit: int, window: float) -> bool:
        """True when `limit` hits were already recorded inside `window` seconds (does not count)."""
        now = self._clock()
        with self._lock:
            dq = self._hits.get((bucket, key))
            if not dq:
                return False
            self._prune(dq, window, now)
            return len(dq) >= limit

    def hit(self, bucket: str, key: str, window: float) -> None:
        now = self._clock()
        with self._lock:
            if len(self._hits) >= MAX_KEYS:
                for k in [k for k, v in self._hits.items() if not v or now - v[-1] > window]:
                    del self._hits[k]
                if len(self._hits) >= MAX_KEYS:
                    self._hits.clear()
            self._hits.setdefault((bucket, key), deque()).append(now)

    def allow(self, bucket: str, key: str, limit: int, window: float) -> bool:
        """Count one attempt; False when it exceeds `limit` per `window` seconds."""
        if self.blocked(bucket, key, limit, window):
            return False
        self.hit(bucket, key, window)
        return True

    def clear(self, bucket: str, key: str) -> None:
        with self._lock:
            self._hits.pop((bucket, key), None)
