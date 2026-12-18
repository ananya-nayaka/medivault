import os
import secrets
from datetime import datetime, timedelta, timezone
from flask import Blueprint, jsonify, request
from flask_login import current_user, login_required, login_user, logout_user
from models import (
    DoctorProfile,
    EmergencyProfile,
    Hospital,
    Laboratory,
    PatientProfile,
    Pharmacy,
    QRToken,
    User,
    db,
)
from services.notification_service import log_audit
from services.qr_service import default_expiry_iso, generate_token_id, sign_qr_token

auth_bp = Blueprint("auth", __name__, url_prefix="/api/auth")
_MOCK_OTPS: dict[str, tuple[str, datetime]] = {}


@auth_bp.get("/admin-setup-status")
def admin_setup_status():
    admin = User.query.filter_by(role="super_admin").first()
    env_ok = bool(os.getenv("SUPER_ADMIN_EMAIL") and os.getenv("SUPER_ADMIN_PASSWORD"))
    return jsonify({"superAdminConfigured": admin is not None, "envConfigured": env_ok})


@auth_bp.post("/claim-super-admin")
def claim_super_admin():
    if User.query.filter_by(role="super_admin").first():
        return jsonify({"error": "Super Administrator has already been configured."}), 409
    data = request.get_json(silent=True) or {}
    email = (data.get("email") or "").strip().lower()
    password = data.get("password") or ""
    full_name = (data.get("fullName") or "Platform Owner").strip()
    if not email or len(password) < 8:
        return jsonify({"error": "Valid email and password (min 8 chars) required."}), 400
    user = User(email=email, role="super_admin", full_name=full_name, status="active")
    user.set_password(password)
    db.session.add(user)
    db.session.commit()
    login_user(user)
    log_audit(user.id, user.full_name, user.role, "CLAIM_SUPER_ADMIN", f"User#{user.id}", "Owner claimed initial access", ip_address=request.remote_addr or "127.0.0.1")
    db.session.commit()
    return jsonify({"user": {"id": user.id, "email": user.email, "role": user.role, "full_name": user.full_name}}), 201


@auth_bp.post("/register")
def register():
    data = request.get_json(silent=True) or {}
    role = data.get("role", "")
    if role not in {"patient", "doctor", "hospital", "laboratory", "pharmacy"}:
        return jsonify({"error": "Invalid role. Public Super Admin registration is forbidden."}), 400
    email = (data.get("email") or "").strip().lower()
    password = data.get("password") or ""
    full_name = (data.get("fullName") or "").strip()
    if not email or not full_name or len(password) < 8:
        return jsonify({"error": "Full name, email, and password (min 8 chars) are required."}), 400
    if User.query.filter_by(email=email).first():
        return jsonify({"error": "Email already registered."}), 409

    user = User(email=email, role=role, full_name=full_name, phone=(data.get("phone") or "").strip(), status="active")
    user.set_password(password)
    db.session.add(user)
    db.session.flush()

    if role == "patient":
        uid = f"MV-PAT-2026-{secrets.token_hex(2).upper()}"
        pat = PatientProfile(user_id=user.id, patient_uid=uid, blood_group=data.get("bloodGroup") or "O+")
        db.session.add(pat)
        db.session.flush()
        db.session.add(EmergencyProfile(patient_id=pat.id, critical_instructions="No critical emergency notes added yet."))
        exp = default_expiry_iso(30)
        tid = generate_token_id()
        sig = sign_qr_token(tid, uid, "standard", exp)
        db.session.add(QRToken(patient_id=pat.id, token_id=tid, signature=sig, mode="standard", status="active", expires_at=exp))
    elif role == "doctor":
        db.session.add(DoctorProfile(user_id=user.id, license_number=data.get("licenseNo") or f"MD-{secrets.token_hex(3).upper()}", specialization=data.get("orgName") or "Internal Medicine"))
    elif role == "hospital":
        db.session.add(Hospital(user_id=user.id, name=data.get("orgName") or full_name, registration_no=data.get("licenseNo") or f"HOSP-{secrets.token_hex(3).upper()}"))
    elif role == "laboratory":
        db.session.add(Laboratory(user_id=user.id, name=data.get("orgName") or full_name, accreditation_no=data.get("licenseNo") or f"LAB-{secrets.token_hex(3).upper()}"))
    elif role == "pharmacy":
        db.session.add(Pharmacy(user_id=user.id, name=data.get("orgName") or full_name, license_no=data.get("licenseNo") or f"RX-{secrets.token_hex(3).upper()}"))

    log_audit(user.id, user.full_name, user.role, "REGISTER_ACCOUNT", f"User#{user.id}", f"Registered {role}", ip_address=request.remote_addr or "127.0.0.1")
    db.session.commit()
    login_user(user)
    return jsonify({"user": {"id": user.id, "email": user.email, "role": user.role, "full_name": user.full_name}}), 201


@auth_bp.post("/login")
def login():
    data = request.get_json(silent=True) or {}
    email = (data.get("email") or "").strip().lower()
    password = data.get("password") or ""
    role = data.get("role")
    user = User.query.filter_by(email=email).first()
    if not user or not user.check_password(password):
        log_audit(None, email, role or "unknown", "LOGIN_FAILED", "Auth", "Invalid credentials", ip_address=request.remote_addr or "127.0.0.1")
        db.session.commit()
        return jsonify({"error": "Invalid email or password."}), 401
    if role and user.role != role:
        return jsonify({"error": f"Account belongs to {user.role} portal."}), 403
    if user.status != "active":
        return jsonify({"error": f"Account is {user.status}."}), 403

    user.last_login = datetime.now(timezone.utc)
    login_user(user)
    log_audit(user.id, user.full_name, user.role, "LOGIN_SUCCESS", f"User#{user.id}", "Authenticated", ip_address=request.remote_addr or "127.0.0.1")
    db.session.commit()
    return jsonify({"user": {"id": user.id, "email": user.email, "role": user.role, "full_name": user.full_name}})


@auth_bp.post("/demo-login")
def demo_login():
    data = request.get_json(silent=True) or {}
    role = data.get("role")
    demo_map = {
        "patient": "ananya.sharma@patient.medivault.org",
        "doctor": "dr.vance@stjudemeridian.org",
        "hospital": "admin@stjudemeridian.org",
        "laboratory": "lab@apexdiagnostics.org",
        "pharmacy": "rx@carepluspharmacy.org",
    }
    if role not in demo_map:
        return jsonify({"error": "Demo login not allowed for this role."}), 403
    user = User.query.filter_by(email=demo_map[role]).first()
    if not user:
        return jsonify({"error": "Demo account not seeded."}), 404
    login_user(user)
    return jsonify({"user": {"id": user.id, "email": user.email, "role": user.role, "full_name": user.full_name}})


@auth_bp.post("/request-otp")
def request_otp():
    data = request.get_json(silent=True) or {}
    target = (data.get("target") or "").strip().lower()
    if not target:
        return jsonify({"error": "Email or phone required."}), 400
    code = f"{secrets.randbelow(900000) + 100000}"
    _MOCK_OTPS[target] = (code, datetime.now(timezone.utc) + timedelta(minutes=10))
    has_sms = bool(os.getenv("SMS_PROVIDER_API_KEY"))
    # Production SMS provider integration hook goes here when SMS_PROVIDER_API_KEY is configured.
    return jsonify({
        "message": "OTP dispatched." if has_sms else "Development mock OTP generated.",
        "devMockOtp": None if has_sms else code,
    })


@auth_bp.post("/reset-password")
def reset_password():
    data = request.get_json(silent=True) or {}
    email = (data.get("email") or "").strip().lower()
    otp = (data.get("otp") or "").strip()
    new_pw = data.get("newPassword") or ""
    entry = _MOCK_OTPS.get(email)
    if not entry or entry[0] != otp or entry[1] < datetime.now(timezone.utc):
        return jsonify({"error": "OTP invalid or expired."}), 400
    user = User.query.filter_by(email=email).first()
    if not user or len(new_pw) < 8:
        return jsonify({"error": "Invalid user or password."}), 400
    user.set_password(new_pw)
    _MOCK_OTPS.pop(email, None)
    db.session.commit()
    return jsonify({"message": "Password reset successfully."})


@auth_bp.post("/logout")
@login_required
def logout():
    logout_user()
    return jsonify({"message": "Signed out."})


@auth_bp.get("/me")
@login_required
def me():
    return jsonify({"user": {"id": current_user.id, "email": current_user.email, "role": current_user.role, "full_name": current_user.full_name}})
