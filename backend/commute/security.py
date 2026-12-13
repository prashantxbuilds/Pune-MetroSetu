"""Security middleware, rate limiting, and input sanitization helpers."""

from collections import defaultdict, deque
from functools import wraps
import re
import threading
import time
from typing import Any

from django.conf import settings
from django.http import JsonResponse

_CONTROL_CHARS_RE = re.compile(r"[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]")
_RATE_BUCKETS: dict[str, deque[float]] = defaultdict(deque)
_RATE_LOCK = threading.Lock()


class SecurityHeadersMiddleware:
    """Attach strict HTTP security headers to every response."""

    def __init__(self, get_response):
        self.get_response = get_response

    def __call__(self, request):
        response = self.get_response(request)
        response["X-Content-Type-Options"] = "nosniff"
        response["X-Frame-Options"] = "DENY"
        response["Referrer-Policy"] = "strict-origin-when-cross-origin"
        response["Permissions-Policy"] = (
            "geolocation=(self), microphone=(self), camera=(), payment=(), usb=()"
        )
        response["X-XSS-Protection"] = "0"
        if request.path.startswith("/api/") and request.method == "POST":
            response["Cache-Control"] = "no-store"
        return response


def _get_client_ip(request) -> str:
    forwarded = request.META.get("HTTP_X_FORWARDED_FOR", "")
    if forwarded:
        return forwarded.split(",")[0].strip()
    return request.META.get("REMOTE_ADDR", "unknown")


def rate_limit(max_requests: int = 30, window_seconds: int = 60):
    """Simple sliding-window per-IP rate limiter for API endpoints."""

    def decorator(view_func):
        @wraps(view_func)
        def wrapped(request, *args, **kwargs):
            if not getattr(settings, "RATE_LIMIT_ENABLED", True):
                return view_func(request, *args, **kwargs)

            ip = _get_client_ip(request)
            key = f"{view_func.__name__}:{ip}"
            now = time.monotonic()
            cutoff = now - window_seconds

            with _RATE_LOCK:
                bucket = _RATE_BUCKETS[key]
                while bucket and bucket[0] < cutoff:
                    bucket.popleft()
                if len(bucket) >= max_requests:
                    return JsonResponse(
                        {"error": "Too many requests. Please wait a moment and try again."},
                        status=429,
                    )
                bucket.append(now)

            return view_func(request, *args, **kwargs)

        return wrapped

    return decorator


def sanitize_text(value: Any, max_len: int = 200) -> str:
    """Strip control characters and clamp string length."""
    if not isinstance(value, str):
        return ""
    cleaned = _CONTROL_CHARS_RE.sub("", value).strip()
    return cleaned[:max_len]


def sanitize_payload(payload: dict[str, Any]) -> dict[str, Any]:
    """Sanitize incoming JSON payload fields before passing to business logic."""
    cleaned = dict(payload)
    if "query" in cleaned:
        cleaned["query"] = sanitize_text(cleaned.get("query"), max_len=200)
    if "message" in cleaned:
        cleaned["message"] = sanitize_text(cleaned.get("message"), max_len=500)
    for key in ("station", "source_station", "destination_station", "time_band", "language", "direction", "towards", "platform"):
        if key in cleaned and isinstance(cleaned[key], str):
            cleaned[key] = sanitize_text(cleaned[key], max_len=100)

    if isinstance(cleaned.get("history"), list):
        safe_history = []
        for item in cleaned["history"][-6:]:
            if isinstance(item, dict):
                role = "user" if item.get("role") == "user" else "assistant"
                text = sanitize_text(item.get("text"), max_len=300)
                if text:
                    safe_history.append({"role": role, "text": text})
        cleaned["history"] = safe_history

    return cleaned
