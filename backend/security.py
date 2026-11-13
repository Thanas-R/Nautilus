"""Small, dependency-free HTTP hardening for the Nautilus API.

Three layers:
- a hard request-body cap, checked from the header and while streaming,
- a per-client sliding-window rate limit for AI, image and write endpoints,
- response headers that stop MIME sniffing, framing and referrer leakage and
  give the single-container SPA a conservative content security policy.
"""

import math
import os
import threading
import time
from collections import deque
from typing import Deque, Dict, Tuple

from fastapi import Request
from fastapi.responses import JSONResponse
from starlette.middleware.base import BaseHTTPMiddleware
from starlette.types import ASGIApp, Receive, Scope, Send

MAX_BODY_BYTES = int(os.getenv("MAX_REQUEST_BYTES", "12000000"))

_AI_PATHS = {"/generate-card", "/generate-flowchart", "/explain-path", "/infer-link"}
_IMAGE_PATHS = {"/image-proxy"}

# A browser only needs these origins for the app shell. Vite's dev server is a
# separate process, so this policy never affects `npm run dev`.
_CSP = (
    "default-src 'self'; "
    "script-src 'self'; "
    "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; "
    "font-src 'self' data: https://fonts.gstatic.com; "
    "img-src 'self' data: blob: https:; "
    "connect-src 'self' https:; "
    "media-src 'self' blob:; "
    "worker-src 'self' blob:; "
    "object-src 'none'; "
    "base-uri 'self'; "
    "form-action 'self'; "
    "frame-ancestors 'none'; "
    "manifest-src 'self'"
)


class _BodyTooLarge(Exception):
    pass


class BodySizeLimitMiddleware:
    """Reject oversized JSON before it reaches a parser.

    The Content-Length header catches normal requests; the receive wrapper also
    stops a chunked upload that tries to avoid declaring its size.
    """

    def __init__(self, app: ASGIApp, max_bytes: int = MAX_BODY_BYTES):
        self.app = app
        self.max_bytes = max_bytes

    async def __call__(self, scope: Scope, receive: Receive, send: Send):
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return

        declared = 0
        for name, value in scope.get("headers") or []:
            if name.lower() == b"content-length":
                try:
                    declared = int(value)
                except ValueError:
                    declared = self.max_bytes + 1
                break
        if declared > self.max_bytes:
            await self._reject(send)
            return

        received = 0
        started = False

        async def limited_send(message):
            nonlocal started
            if message["type"] == "http.response.start":
                started = True
            await send(message)

        async def limited_receive():
            nonlocal received
            message = await receive()
            if message["type"] == "http.request":
                received += len(message.get("body", b""))
                if received > self.max_bytes:
                    # Answer immediately, then stop the app from reading more.
                    if not started:
                        await self._reject(send)
                    raise _BodyTooLarge()
            return message

        try:
            await self.app(scope, limited_receive, limited_send)
        except _BodyTooLarge:
            if not started:
                await self._reject(send)

    @staticmethod
    async def _reject(send: Send):
        body = b'{"detail":"Request body is too large"}'
        await send({
            "type": "http.response.start",
            "status": 413,
            "headers": [
                (b"content-type", b"application/json"),
                (b"content-length", str(len(body)).encode()),
                (b"x-content-type-options", b"nosniff"),
            ],
        })
        await send({"type": "http.response.body", "body": body})


class SlidingWindowLimiter:
    """In-process counters. A restart clears them, which is fine for this app."""

    def __init__(self, max_keys: int = 8000):
        self._hits: Dict[str, Deque[float]] = {}
        self._lock = threading.Lock()
        self._max_keys = max_keys

    def check(self, key: str, limit: int, window: float) -> Tuple[bool, int]:
        now = time.monotonic()
        with self._lock:
            hits = self._hits.setdefault(key, deque())
            while hits and now - hits[0] >= window:
                hits.popleft()
            if len(hits) >= limit:
                retry = max(1, math.ceil(window - (now - hits[0])))
                return False, retry
            hits.append(now)
            if len(self._hits) > self._max_keys:
                for stale in [k for k, v in self._hits.items() if not v or now - v[-1] >= window]:
                    self._hits.pop(stale, None)
            return True, 0


class RateLimitMiddleware(BaseHTTPMiddleware):
    """Three cheap buckets: AI calls, image fetches and writes.

    Limits are checked per client IP and, for AI calls, also per visitor id.
    The visitor header is not trusted as an identity, so rotating it cannot
    escape the IP bucket.
    """

    def __init__(self, app):
        super().__init__(app)
        self.limiter = SlidingWindowLimiter()

    async def dispatch(self, request: Request, call_next):
        # Browser preflights must always be answered by CORS, never by a
        # rate-limit bucket that may already be exhausted.
        if request.method == "OPTIONS":
            return await call_next(request)

        path = request.url.path
        client = request.client.host if request.client else "unknown"
        visitor = (request.headers.get("x-visitor-id") or "")[:64]

        checks = []
        if path in _AI_PATHS:
            checks.append((f"ai:ip:{client}", 20, 60))
            if visitor:
                checks.append((f"ai:visitor:{visitor}", 10, 60))
        elif path in _IMAGE_PATHS:
            checks.append((f"image:ip:{client}", 240, 60))
        elif request.method in ("POST", "PUT", "DELETE", "PATCH"):
            checks.append((f"write:ip:{client}", 120, 60))

        for key, limit, window in checks:
            allowed, retry_after = self.limiter.check(key, limit, window)
            if not allowed:
                return JSONResponse(
                    {"detail": "Too many requests. Wait a moment and try again."},
                    status_code=429,
                    headers={"Retry-After": str(retry_after)},
                )
        return await call_next(request)


class SecurityHeadersMiddleware(BaseHTTPMiddleware):
    async def dispatch(self, request: Request, call_next):
        response = await call_next(request)
        headers = response.headers
        headers.setdefault("X-Content-Type-Options", "nosniff")
        headers.setdefault("X-Frame-Options", "DENY")
        headers.setdefault("Referrer-Policy", "strict-origin-when-cross-origin")
        headers.setdefault(
            "Permissions-Policy",
            "camera=(), microphone=(), geolocation=(), payment=(), usb=()",
        )
        headers.setdefault("Cross-Origin-Opener-Policy", "same-origin")
        headers.setdefault("Cross-Origin-Resource-Policy", "same-origin")
        headers.setdefault("Content-Security-Policy", _CSP)
        forwarded = (request.headers.get("x-forwarded-proto") or "").split(",", 1)[0].strip()
        if request.url.scheme == "https" or forwarded == "https":
            headers.setdefault(
                "Strict-Transport-Security",
                "max-age=31536000; includeSubDomains",
            )
        return response


def install_security(app) -> None:
    """Attach the layers in the order they should run.

    Last added runs first, so the security headers wrap every response,
    including the 413 and 429 generated by the inner layers.
    """
    app.add_middleware(BodySizeLimitMiddleware)
    app.add_middleware(RateLimitMiddleware)
    app.add_middleware(SecurityHeadersMiddleware)
