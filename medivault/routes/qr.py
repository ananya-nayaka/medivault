import json
from datetime import datetime, timedelta, timezone
from flask import Blueprint, jsonify, request
from flask_login import current_user
from models import ConsentRequest, EmergencyProfile, PatientProfile, QRToken, User, db
from routes import get_patient_for_user, has_active_consent, role_required
from services.notification_service import create_notification, log_audit
from services.qr_service import default_expiry_iso, generate_qr_data_url, generate_token_id, sign_qr_token, verify_qr_signature

qr_bp = Blueprint("qr", __name__, url_prefix="/api/qr")
consent_bp = Blueprint("consent", __name__, url_prefix="/api/consent")


@qr_bp.post("/rotate")
@role_required("patient")
def rotate_qr():
    pat = get_patient_for_user(current_user.id)
    mode = "emergency" if (request.get_json(silent=True) or {}).get("mode") == "emergency" else "standard"
    QRToken.query.filter_by(patient_id=pat.id, status="active").update({"status": "revoked", "revoked_at": datetime.now(timezone.utc)})
    tid = generate_token_id()
    exp = default_expiry_iso(30)
    sig = sign_qr_token(tid, pat.patient_uid, mode, exp)
    db.session.add(QRToken(patient_id=pat.id, token_id=tid, signature=sig, mode=mode, status="active", expires_at=exp))
    log_audit(current_user.id, current_user.full_name, "patient", "ROTATE_QR_TOKEN", tid, f"Issued {mode} QR", pat.id, True)
    db.session.commit()
    return jsonify({"token_id": tid, "mode": mode, "expires_at": exp, "qrDataUrl": generate_qr_data_url(tid, sig, mode)})


@qr_bp.post("/verify")
def verify_qr():
    data = request.get_json(silent=True) or {}
    raw = data.get("rawPayload") or ""
    token_id = data.get("tokenId") or ""
    sig = data.get("sig") or ""
    if raw:
        try:
            parsed = json.loads(raw)
            token_id = parsed.get("tokenId", raw)
            sig = parsed.get("sig", "")
        except Exception:
            token_id = raw.strip()

    token = QRToken.query.filter_by(token_id=token_id).first()
    if not token:
        return jsonify({"error": "QR token not found."}), 404
    if token.status != "active" or token.expires_at < datetime.now(timezone.utc).isoformat():
        return jsonify({"error": "QR token revoked or expired."}), 403
    pat = PatientProfile.query.get(token.patient_id)
    pat_user = User.query.get(pat.user_id)
    if not verify_qr_signature(token.token_id, pat.patient_uid, token.mode, token.expires_at, sig or token.signature):
        return jsonify({"error": "QR signature invalid."}), 403

    if data.get("mode") == "emergency" or token.mode == "emergency" or not current_user.is_authenticated:
        em = EmergencyProfile.query.filter_by(patient_id=pat.id).first()
        log_audit(current_user.id if current_user.is_authenticated else None, "Emergency Scan", "emergency_scan", "QR_EMERGENCY_VERIFY", token.token_id, "Emergency fields only", pat.id, False)
        db.session.commit()
        return jsonify({
            "verified": True,
            "accessLevel": "emergency_only",
            "patient": {
                "patient_uid": pat.patient_uid,
                "full_name": pat_user.full_name,
                "blood_group": pat.blood_group if (not em or em.show_blood_group) else "Restricted",
                "allergies": pat.allergies if (not em or em.show_allergies) else "Restricted",
                "emergency_contact": f"{pat.emergency_contact_name} ({pat.emergency_contact_phone})" if (not em or em.show_emergency_contact) else "Restricted",
            },
        })

    consented = current_user.id == pat.user_id or has_active_consent(pat.id, current_user.id)
    if not consented:
        exp = (datetime.now(timezone.utc) + timedelta(days=7)).isoformat()
        req = ConsentRequest(patient_id=pat.id, requester_user_id=current_user.id, requester_role=current_user.role, requester_name=current_user.full_name, purpose="QR Scan Access", status="Pending", expires_at=exp)
        db.session.add(req)
        create_notification(pat.user_id, "consent", "QR Access Request", f"{current_user.full_name} scanned your QR card.")
        db.session.commit()
        return jsonify({"verified": True, "accessLevel": "consent_required", "consentRequestId": req.id, "patient": {"id": pat.id, "patient_uid": pat.patient_uid, "full_name": pat_user.full_name}})

    return jsonify({"verified": True, "accessLevel": "authorized", "patient": {"id": pat.id, "patient_uid": pat.patient_uid, "full_name": pat_user.full_name}})


@consent_bp.patch("/<int:req_id>")
@role_required("patient")
def respond_consent(req_id: int):
    pat = get_patient_for_user(current_user.id)
    decision = (request.get_json(silent=True) or {}).get("decision")
    if decision not in {"Approved", "Rejected", "Revoked"}:
        return jsonify({"error": "Invalid decision."}), 400
    cr = ConsentRequest.query.filter_by(id=req_id, patient_id=pat.id).first_or_404()
    cr.status = decision
    cr.responded_at = datetime.now(timezone.utc)
    log_audit(current_user.id, current_user.full_name, "patient", f"CONSENT_{decision.upper()}", f"ConsentRequest#{cr.id}", f"{decision} {cr.requester_name}", pat.id, decision == "Approved")
    db.session.commit()
    return jsonify({"message": f"Consent {decision}."})
