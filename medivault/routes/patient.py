import json
import secrets
from datetime import datetime, timezone
from pathlib import Path
from flask import Blueprint, Response, current_app, jsonify, request, send_file
from flask_login import current_user
from werkzeug.utils import secure_filename
from models import (
    Appointment,
    AuditLog,
    ConsentRequest,
    DoctorProfile,
    EmergencyProfile,
    FamilyProfile,
    Hospital,
    MedicalRecord,
    MedicalTimeline,
    Medication,
    MedicationSchedule,
    Notification,
    Prescription,
    QRToken,
    ReportAnalysis,
    User,
    db,
)
from routes import get_patient_for_user, has_active_consent, role_required
from services.notification_service import create_notification, log_audit
from services.qr_service import generate_qr_data_url
from services.report_service import build_health_card_pdf

patient_bp = Blueprint("patient", __name__, url_prefix="/api/patient")


@patient_bp.get("/overview")
@role_required("patient")
def overview():
    pat = get_patient_for_user(current_user.id)
    if not pat:
        return jsonify({"error": "Patient profile not found."}), 404
    qr = QRToken.query.filter_by(patient_id=pat.id, status="active").order_by(QRToken.id.desc()).first()
    qr_payload = None
    if qr:
        qr_payload = {
            "token_id": qr.token_id,
            "mode": qr.mode,
            "expires_at": qr.expires_at,
            "qrDataUrl": generate_qr_data_url(qr.token_id, qr.signature, qr.mode),
        }
    em = EmergencyProfile.query.filter_by(patient_id=pat.id).first()
    records = MedicalRecord.query.filter_by(patient_id=pat.id).order_by(MedicalRecord.record_date.desc()).all()
    timeline = MedicalTimeline.query.filter_by(patient_id=pat.id).order_by(MedicalTimeline.event_date.desc()).all()
    consents = ConsentRequest.query.filter_by(patient_id=pat.id).order_by(ConsentRequest.created_at.desc()).all()
    schedules = MedicationSchedule.query.filter_by(patient_id=pat.id).all()
    family = FamilyProfile.query.filter_by(patient_id=pat.id).all()
    notifs = Notification.query.filter_by(user_id=current_user.id).order_by(Notification.created_at.desc()).limit(20).all()
    logs = AuditLog.query.filter_by(patient_id=pat.id).order_by(AuditLog.created_at.desc()).limit(25).all()

    return jsonify({
        "profile": {
            "id": pat.id,
            "patient_uid": pat.patient_uid,
            "full_name": current_user.full_name,
            "email": current_user.email,
            "blood_group": pat.blood_group,
            "allergies": pat.allergies,
            "chronic_conditions": pat.chronic_conditions,
            "emergency_contact_name": pat.emergency_contact_name,
            "emergency_contact_phone": pat.emergency_contact_phone,
            "dob": pat.dob,
            "gender": pat.gender,
            "address": pat.address,
        },
        "emergencyProfile": {
            "show_blood_group": em.show_blood_group if em else True,
            "show_allergies": em.show_allergies if em else True,
            "show_conditions": em.show_conditions if em else True,
            "show_emergency_contact": em.show_emergency_contact if em else True,
            "critical_instructions": em.critical_instructions if em else "",
        },
        "activeQr": qr_payload,
        "records": [{"id": r.id, "title": r.title, "category": r.category, "file_name": r.file_name, "record_date": r.record_date, "notes": r.notes} for r in records],
        "timeline": [{"event_type": t.event_type, "title": t.title, "description": t.description, "provider_name": t.provider_name, "event_date": t.event_date, "ref_id": t.ref_id} for t in timeline],
        "consents": [{"id": c.id, "requester_name": c.requester_name, "requester_role": c.requester_role, "purpose": c.purpose, "status": c.status, "expires_at": c.expires_at} for c in consents],
        "schedules": [{"id": s.id, "medicine_name": s.medicine_name, "dosage": s.dosage, "schedule_time": s.schedule_time, "adherence_status": s.adherence_status} for s in schedules],
        "familyProfiles": [{"id": f.id, "member_name": f.member_name, "relationship": f.relationship, "member_patient_uid": f.member_patient_uid, "blood_group": f.blood_group, "consent_status": f.consent_status} for f in family],
        "notifications": [{"id": n.id, "category": n.category, "title": n.title, "message": n.message, "is_read": n.is_read} for n in notifs],
        "accessLogs": [{"action": l.action, "actor_name": l.actor_name, "actor_role": l.actor_role, "resource": l.resource, "consent_verified": l.consent_verified, "created_at": l.created_at.isoformat()} for l in logs],
    })


@patient_bp.get("/health-card/pdf")
@role_required("patient")
def download_health_card_pdf():
    pat = get_patient_for_user(current_user.id)
    qr = QRToken.query.filter_by(patient_id=pat.id, status="active").order_by(QRToken.id.desc()).first()
    pdf_bytes = build_health_card_pdf(
        {
            "full_name": current_user.full_name,
            "patient_uid": pat.patient_uid,
            "blood_group": pat.blood_group,
            "dob": pat.dob,
            "allergies": pat.allergies,
            "emergency_contact_name": pat.emergency_contact_name,
            "emergency_contact_phone": pat.emergency_contact_phone,
        },
        qr.token_id if qr else "REVOKED",
    )
    return Response(pdf_bytes, mimetype="application/pdf", headers={"Content-Disposition": f"attachment; filename=MediVault-{pat.patient_uid}.pdf"})


@patient_bp.post("/records")
@role_required("patient")
def upload_record():
    pat = get_patient_for_user(current_user.id)
    file = request.files.get("file")
    title = (request.form.get("title") or "").strip()
    category = (request.form.get("category") or "Other").strip()
    if not file or not title:
        return jsonify({"error": "File and title are required."}), 400
    ext = Path(file.filename or "").suffix.lower().lstrip(".")
    if ext not in current_app.config["ALLOWED_EXTENSIONS"]:
        return jsonify({"error": "Only PDF, JPG, PNG allowed."}), 400

    safe_name = f"rec-{secrets.token_hex(6)}-{secure_filename(file.filename)}"
    dest = Path(current_app.config["UPLOAD_FOLDER"]) / safe_name
    file.save(dest)
    rec_date = request.form.get("record_date") or datetime.now(timezone.utc).strftime("%Y-%m-%d")

    rec = MedicalRecord(
        patient_id=pat.id,
        uploaded_by_user_id=current_user.id,
        title=title,
        category=category,
        file_name=file.filename or safe_name,
        file_path=safe_name,
        mime_type=file.mimetype or "application/octet-stream",
        file_size=dest.stat().st_size,
        notes=request.form.get("notes") or "",
        record_date=rec_date,
    )
    db.session.add(rec)
    db.session.flush()
    db.session.add(MedicalTimeline(patient_id=pat.id, event_type=category, title=title, description=rec.notes or f"Uploaded {rec.file_name}", provider_name=current_user.full_name, event_date=rec_date, ref_id=f"REC-{rec.id}"))
    log_audit(current_user.id, current_user.full_name, "patient", "UPLOAD_RECORD", f"MedicalRecord#{rec.id}", title, pat.id, True)
    db.session.commit()
    return jsonify({"id": rec.id, "message": "Medical record uploaded."}), 201


@patient_bp.get("/records/<int:record_id>/file")
@role_required("patient", "doctor", "super_admin")
def get_record_file(record_id: int):
    rec = MedicalRecord.query.get_or_404(record_id)
    pat = get_patient_for_user(current_user.id)
    is_owner = pat and pat.id == rec.patient_id
    if not is_owner and current_user.role != "super_admin" and not has_active_consent(rec.patient_id, current_user.id):
        return jsonify({"error": "Consent required."}), 403
    upload_root = Path(current_app.config["UPLOAD_FOLDER"]).resolve()
    target = (upload_root / Path(rec.file_path).name).resolve()
    if not str(target).startswith(str(upload_root)) or not target.exists():
        return jsonify({"error": "File not found on disk."}), 404
    return send_file(target, mimetype=rec.mime_type, download_name=rec.file_name)
