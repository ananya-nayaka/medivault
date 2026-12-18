# MediVault – AI-Powered Smart Health QR Card (VS Code Python Flask Edition)

This directory contains the complete, modular **Python 3 + Flask + SQLAlchemy** edition of **MediVault**, structured for local development in **Visual Studio Code** and ready for PostgreSQL migration.

## Quick Setup in Visual Studio Code

```bash
cd medivault
python -m venv venv

# Windows (PowerShell / CMD)
venv\Scripts\activate

# macOS / Linux
source venv/bin/activate

pip install -r requirements.txt
cp .env.example .env
python app.py
```

Open `http://127.0.0.1:5000` in your browser.

## Environment Variables (`.env`)

- `GEMINI_API_KEY`: Google Gemini API key for report extraction, health summaries, drug interaction insights, and AI assistant.
- `SUPER_ADMIN_EMAIL` & `SUPER_ADMIN_PASSWORD`: Optional website-owner Super Administrator credentials (or claim once via the UI on first run).
- `DATABASE_URL`: Leave empty for local SQLite (`instance/medivault.db`), or provide a PostgreSQL URI (`postgresql+psycopg2://...`).
- `TESSERACT_CMD`: Optional path to `tesseract` binary if not on `PATH` (for image OCR).
- `SMS_PROVIDER_API_KEY`: Optional production SMS gateway key; when omitted, OTP runs in documented development mock mode.

## Security & QR Architecture

- **Zero-PII QR Payloads**: QR codes store only `{ tokenId, sig, mode }` signed with HMAC-SHA256. Medical records are never embedded in QR codes.
- **Consent-Gated Clinical Records**: Physicians cannot open full patient charts without an active, non-expired `Approved` consent grant.
- **Role-Isolated Portals**: Six portals (Patient, Doctor, Hospital, Laboratory, Pharmacy, and restricted Owner Super Admin).
- **Audit Transparency**: Every login, QR scan, record view, upload, prescription, and admin action is recorded in `audit_logs`.
