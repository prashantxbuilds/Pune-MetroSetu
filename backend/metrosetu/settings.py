"""Django settings for metrosetu project (stateless JSON backend, no DB/auth)."""

import os
from pathlib import Path
from dotenv import load_dotenv

BASE_DIR = Path(__file__).resolve().parent.parent

# Load .env from backend/.env (or project root .env if present)
load_dotenv(BASE_DIR / ".env")
load_dotenv(BASE_DIR.parent / ".env")

GEMINI_API_KEY = os.environ.get("GEMINI_API_KEY", "").strip()
GEMINI_MODEL = os.environ.get("GEMINI_MODEL", "gemini-3.5-flash-lite").strip() or "gemini-3.5-flash-lite"

SECRET_KEY = os.environ.get(
    "DJANGO_SECRET_KEY",
    "metrosetu-dev-secret-key-not-for-production",
)

DEBUG = os.environ.get("DJANGO_DEBUG", "false").lower() == "true"

_raw_hosts = os.environ.get("DJANGO_ALLOWED_HOSTS", "").strip()
ALLOWED_HOSTS = (
    [h.strip() for h in _raw_hosts.split(",") if h.strip()]
    if _raw_hosts
    else ["127.0.0.1", "localhost", ".onrender.com", ".vercel.app"]
)

INSTALLED_APPS = [
    "corsheaders",
    "commute",
]

MIDDLEWARE = [
    "corsheaders.middleware.CorsMiddleware",
    "commute.security.SecurityHeadersMiddleware",
    "whitenoise.middleware.WhiteNoiseMiddleware",
    "django.middleware.common.CommonMiddleware",
]

ROOT_URLCONF = "metrosetu.urls"

TEMPLATES = []

WSGI_APPLICATION = "metrosetu.wsgi.application"

# No database or authentication used; all data comes from backend/data/transit.json
DATABASES = {}

LANGUAGE_CODE = "en-us"
TIME_ZONE = "Asia/Kolkata"
USE_I18N = False
USE_TZ = True

_raw_cors = os.environ.get("CORS_ALLOWED_ORIGINS", "").strip()
CORS_ALLOWED_ORIGINS = [
    "http://127.0.0.1:5173",
    "http://localhost:5173",
    *[o.strip() for o in _raw_cors.split(",") if o.strip()],
]
CORS_ALLOWED_ORIGIN_REGEXES = [
    r"^https://[a-zA-Z0-9-]+\.vercel\.app$",
    r"^https://prashantxbuilds\.github\.io$",
]

SECURE_CONTENT_TYPE_NOSNIFF = True
X_FRAME_OPTIONS = "DENY"
SECURE_REFERRER_POLICY = "strict-origin-when-cross-origin"
RATE_LIMIT_ENABLED = os.environ.get("RATE_LIMIT_ENABLED", "true").lower() == "true"

TRANSIT_DATA_PATH = BASE_DIR / "data" / "transit.json"

FRONTEND_DIST_DIR = BASE_DIR / "frontend_dist"
if FRONTEND_DIST_DIR.exists():
    WHITENOISE_ROOT = FRONTEND_DIST_DIR
    WHITENOISE_INDEX_FILE = True
