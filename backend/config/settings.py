"""Everything that differs between machines comes from QUITS_* environment variables."""

import os
from pathlib import Path

from django.utils.csp import CSP

BASE_DIR = Path(__file__).resolve().parent.parent


def flag(name: str, default: bool = False) -> bool:
    return os.environ.get(name, str(default)).lower() in ("1", "true", "yes")


DEBUG = flag("QUITS_DEBUG")
# Where people open the app. Passkeys are bound to this host for good.
ORIGIN = os.environ.get("QUITS_ORIGIN", "http://localhost:5173").rstrip("/")
HOST = ORIGIN.split("://", 1)[1].split(":")[0]
SECRET_KEY = os.environ.get("QUITS_SECRET_KEY", "")
if not SECRET_KEY:
    if not DEBUG and "PYTEST_VERSION" not in os.environ and not flag("QUITS_BUILD"):
        raise RuntimeError("Set QUITS_SECRET_KEY")
    SECRET_KEY = "only-for-development"
# In-cluster probes and the local proxy use other names, so the pod's own IP and service name are allowed too.
ALLOWED_HOSTS = [
    HOST,
    "localhost",
    "127.0.0.1",
    *filter(None, os.environ.get("QUITS_EXTRA_HOSTS", "").split(",")),
]
CSRF_TRUSTED_ORIGINS = [ORIGIN]

DATA_DIR = Path(os.environ.get("QUITS_DATA_DIR", BASE_DIR / "data"))
PHOTO_DIR = DATA_DIR / "photos"
if not flag("QUITS_BUILD"):
    PHOTO_DIR.mkdir(parents=True, exist_ok=True)

# Reading bills. Without a key the app still works; you type the expense instead.
READER = os.environ.get("QUITS_READER", "claude" if os.environ.get("ANTHROPIC_API_KEY") else "none")
FIRST_MODEL = os.environ.get("QUITS_FIRST_MODEL", "claude-haiku-5-5")
SECOND_MODEL = os.environ.get("QUITS_SECOND_MODEL", "claude-opus-5-6")
MONTHLY_LIMIT_USD = float(os.environ.get("QUITS_MONTHLY_LIMIT_USD", "2"))  # per person
TOTAL_LIMIT_USD = float(os.environ.get("QUITS_TOTAL_LIMIT_USD", "10"))  # everybody together
FAKE_SCRIPT = os.environ.get("QUITS_FAKE_SCRIPT", "")

INSTALLED_APPS = [
    "django.contrib.contenttypes",
    "django.contrib.auth",
    "django.contrib.sessions",
    "django.contrib.staticfiles",
    "ninja",
    "quits",
]
MIDDLEWARE = [
    "django.middleware.security.SecurityMiddleware",
    "django.middleware.csp.ContentSecurityPolicyMiddleware",
    "whitenoise.middleware.WhiteNoiseMiddleware",
    "django.contrib.sessions.middleware.SessionMiddleware",
    "django.middleware.common.CommonMiddleware",
    "django.middleware.csrf.CsrfViewMiddleware",
    "django.contrib.auth.middleware.AuthenticationMiddleware",
]
ROOT_URLCONF = "config.urls"
TEMPLATES = [{"BACKEND": "django.template.backends.django.DjangoTemplates", "APP_DIRS": True}]
ASGI_APPLICATION = "config.asgi.application"

DATABASES = {
    "default": {
        "ENGINE": "django.db.backends.sqlite3",
        "NAME": DATA_DIR / "quits.db",
        "OPTIONS": {
            # Take the write lock up front: a read that turns into a write can't wait for it and fails.
            "transaction_mode": "IMMEDIATE",
            "timeout": 10,
            "init_command": "PRAGMA journal_mode=WAL; PRAGMA synchronous=NORMAL;",
        },
    }
}
DEFAULT_AUTO_FIELD = "django.db.models.BigAutoField"
AUTH_USER_MODEL = "quits.User"
USE_TZ = True
TIME_ZONE = "UTC"
DEFAULT_USER_TIMEZONE = "Asia/Kolkata"

SESSION_COOKIE_AGE = 60 * 60 * 24 * 365
SESSION_COOKIE_SAMESITE = "Lax"
SESSION_COOKIE_SECURE = CSRF_COOKIE_SECURE = ORIGIN.startswith("https://")
SECURE_CONTENT_TYPE_NOSNIFF = True
SECURE_REFERRER_POLICY = "same-origin"
X_FRAME_OPTIONS = "DENY"
SECURE_CSP = {
    "default-src": [CSP.SELF],
    "img-src": [CSP.SELF, "blob:", "data:"],
    "media-src": [CSP.SELF, "blob:"],
    "style-src": [CSP.SELF, CSP.UNSAFE_INLINE],
    "frame-ancestors": [CSP.NONE],
    "base-uri": [CSP.NONE],
    "form-action": [CSP.SELF],
}

STATIC_URL = "/static/"
STATIC_ROOT = Path(os.environ.get("QUITS_STATIC_ROOT", BASE_DIR / "staticfiles"))
# The built frontend, served from / with hashed assets cached for good.
FRONTEND_DIR = Path(os.environ.get("QUITS_FRONTEND_DIR", BASE_DIR.parent / "frontend" / "dist"))
if FRONTEND_DIR.is_dir():
    WHITENOISE_ROOT = FRONTEND_DIR
WHITENOISE_INDEX_FILE = False


def WHITENOISE_IMMUTABLE_FILE_TEST(path, url):
    return url.startswith("/assets/")


DATA_UPLOAD_MAX_MEMORY_SIZE = 5 * 1024 * 1024
MAX_PHOTO_BYTES = 25 * 1024 * 1024
MAX_PHOTOS = 4  # a long bill in parts

LOGGING = {
    "version": 1,
    "disable_existing_loggers": False,
    "handlers": {"console": {"class": "logging.StreamHandler"}},
    "root": {"handlers": ["console"], "level": "INFO"},
    "loggers": {"httpx": {"level": "WARNING"}, "httpx2": {"level": "WARNING"}},
}
