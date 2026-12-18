import os
import secrets
from pathlib import Path
from dotenv import load_dotenv

BASE_DIR = Path(__file__).resolve().parent
load_dotenv(BASE_DIR / ".env")


class Config:
    SECRET_KEY = os.getenv("SECRET_KEY") or secrets.token_hex(32)
    QR_SIGNING_SECRET = os.getenv("QR_SIGNING_SECRET") or secrets.token_hex(32)

    INSTANCE_DIR = BASE_DIR / "instance"
    UPLOAD_FOLDER = BASE_DIR / "static" / "uploads"
    BACKUP_FOLDER = INSTANCE_DIR / "backups"

    INSTANCE_DIR.mkdir(parents=True, exist_ok=True)
    UPLOAD_FOLDER.mkdir(parents=True, exist_ok=True)
    BACKUP_FOLDER.mkdir(parents=True, exist_ok=True)

    _db_url = os.getenv("DATABASE_URL", "").strip()
    SQLALCHEMY_DATABASE_URI = _db_url or f"sqlite:///{INSTANCE_DIR / 'medivault.db'}"
    SQLALCHEMY_TRACK_MODIFICATIONS = False

    MAX_CONTENT_LENGTH = 10 * 1024 * 1024  # 10 MB upload cap
    ALLOWED_EXTENSIONS = {"pdf", "jpg", "jpeg", "png"}

    SESSION_COOKIE_HTTPONLY = True
    SESSION_COOKIE_SAMESITE = "Lax"
    SESSION_COOKIE_SECURE = os.getenv("FLASK_ENV") == "production"

    GEMINI_API_KEY = os.getenv("GEMINI_API_KEY", "").strip()
    TESSERACT_CMD = os.getenv("TESSERACT_CMD", "").strip()
    SMS_PROVIDER_API_KEY = os.getenv("SMS_PROVIDER_API_KEY", "").strip()

    SUPER_ADMIN_EMAIL = os.getenv("SUPER_ADMIN_EMAIL", "").strip().lower()
    SUPER_ADMIN_PASSWORD = os.getenv("SUPER_ADMIN_PASSWORD", "").strip()
