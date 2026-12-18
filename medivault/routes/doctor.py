from datetime import datetime, timezone
from flask import Blueprint, jsonify, request
from flask_login import current_user
from models import DoctorProfile, MedicalRecord, MedicalTimeline, Medication, PatientProfile, Prescription, User, db
from routes import has_active_consent, role_required
from services.notification_service import create_notification, log_audit

doctor_bp = Blueprint("doctor", __name__, url_prefix="/api/doctor")


@doctor_bp.get("/patients/<int:patient_id>/chart")
@role_required("doctor")
def patient_chart(patient_id: int):
    if not has_active_consent(patient_id, current_user.id):
        return jsonify({"error": "Patient consent is required."}), 403
    pat = PatientProfile.query.get_or_404(patient_id)
    pat_user = User.query.get(pat.user_id)
    records = MedicalRecord.query.filter_by(patient_id=pat.id).all()
    timeline = MedicalTimeline.query.filter_by(patient_id=pat.id).order_by(MedicalTimeline.event_date.desc()).all()
    log_audit(current_user.id, current_user.full_name, "doctor", "VIEW_PATIENT_CHART", f"PatientProfile#{pat.id}", "Opened consented chart", pat.id, True)
    db.session.commit()
    return jsonify({
        "patient": {"id": pat.id, "patient_uid": pat.patient_uid, "full_name": pat_user.full_name, "blood_group": pat.blood_group, "allergies": pat.allergies},
        "records": [{"id": r.id, "title": r.title, "category": r.category, "record_date": r.record_date} for r in records],
        "timeline": [{"event_type": t.event_type, "title": t.title, "description": t.description, "event_date": t.event_date} for t in timeline],
    })


@doctor_bp.post("/prescriptions")
@role_required("doctor")
def create_prescription():
    data = request.get_json(silent=True) or {}
    patient_id = int(data.get("patientId") or 0)
    if not has_active_consent(patient_id, current_user.id):
        return jsonify({"error": "Valid patient consent required."}), 403
    doc = DoctorProfile.query.filter_by(user_id=current_user.id).first_or_404()
    pat = PatientProfile.query.get_or_404(patient_id)
    rx = Prescription(
        patient_id=pat.id,
        doctor_id=doc.id,
        hospital_id=doc.hospital_id,
        diagnosis=data.get("diagnosis", ""),
        symptoms=data.get("symptoms", ""),
        observations=data.get("observations", ""),
        advice=data.get("advice", ""),
        follow_up_date=data.get("followUpDate", ""),
        pharmacy_id=data.get("pharmacyId"),
    )
    db.session.add(rx)
    db.session.flush()
    for m in data.get("medications", []):
        db.session.add(Medication(prescription_id=rx.id, name=m["name"], dosage=m["dosage"], frequency=m.get("frequency", "Once daily"), duration=m["duration"], instructions=m.get("instructions", "")))
    today = datetime.now(timezone.utc).strftime("%Y-%m-%d")
    db.session.add(MedicalTimeline(patient_id=pat.id, event_type="Prescription", title=f"Diagnosis: {rx.diagnosis}", description="Digital prescription issued", provider_name=current_user.full_name, event_date=today, ref_id=f"RX-{rx.id}"))
    create_notification(pat.user_id, "prescription", "New Digital Prescription", f"{current_user.full_name} issued a prescription.")
    log_audit(current_user.id, current_user.full_name, "doctor", "CREATE_PRESCRIPTION", f"Prescription#{rx.id}", rx.diagnosis, pat.id, True)
    db.session.commit()
    return jsonify({"id": rx.id, "message": "Prescription issued."}), 201
