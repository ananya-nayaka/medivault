import base64
import hashlib
import hmac
import io
import json
import secrets
from datetime import datetime, timedelta, timezone
import qrcode
from flask import current_app


def sign_qr_token(token_id: str, patient_uid: str, mode: str, expires_at_iso: str) -> str:
    secret = current_app.config["QR_SIGNING_SECRET"].encode("utf-8")
    msg = f"{token_id}|{patient_uid}|{mode}|{expires_at_iso}".encode("utf-8")
    return hmac.new(secret, msg, hashlib.sha256).hexdigest()


def verify_qr_signature(token_id: str, patient_uid: str, mode: str, expires_at_iso: str, signature: str) -> bool:
    expected = sign_qr_token(token_id, patient_uid, mode, expires_at_iso)
    return hmac.compare_digest(expected, signature)


def generate_token_id() -> str:
    return f"QR-{secrets.token_hex(6).upper()}"


def generate_qr_data_url(token_id: str, signature: str, mode: str) -> str:
    payload = json.dumps({"tokenId": token_id, "sig": signature, "mode": mode})
    qr = qrcode.QRCode(version=1, box_size=8, border=2)
    qr.add_data(payload)
    qr.make(fit=True)
    img = qr.make_image(fill_color="#0F172A", back_color="#FFFFFF")
    buf = io.BytesIO()
    img.save(buf, format="PNG")
    b64 = base64.b64encode(buf.getvalue()).decode("ascii")
    return f"data:image/png;base64,{b64}"


def default_expiry_iso(days: int = 30) -> str:
    return (datetime.now(timezone.utc) + timedelta(days=days)).isoformat()
