from datetime import datetime, timezone
from flask import Blueprint, jsonify, request
from flask_login import current_user
from models import LabRequest, Laboratory, MedicalRecord, MedicalTimeline, PatientProfile, db
from routes import role_required
from services.notification_service import create_notification

lab_bp = Blueprint("laboratory", __name__, url_prefix="/api/laboratory")


@lab_bp.get("/overview")
@role_required("laboratory")
def overview():
    lab = Laboratory.query.filter_by(user_id=current_user.id).first_or_404()
    reqs = LabRequest.query.filter_by(lab_id=lab.id).order_by(LabRequest.created_at.desc()).all()
    return jsonify({
        "lab": {"id": lab.id, "name": lab.name, "accreditation_no": lab.accreditation_no},
        "requests": [{"id": r.id, "test_name": r.test_name, "priority": r.priority, "status": r.status} for r in reqs],
    })


@lab_bp.patch("/requests/<int:req_id>/status")
@role_required("laboratory")
def update_status(req_id: int):
    lab = Laboratory.query.filter_by(user_id=current_user.id).first_or_404()
    lr = LabRequest.query.filter_by(id=req_id, lab_id=lab.id).first_or_404()
    status = (request.get_json(silent=True) or {}).get("status")
    if status not in {"Pending", "Accepted", "Sample collected", "Processing", "Completed"}:
        return jsonify({"error": "Invalid test status."}), 400
    lr.status = status
    lr.updated_at = datetime.now(timezone.utc)
    pat = PatientProfile.query.get(lr.patient_id)
    create_notification(pat.user_id, "report", "Lab Update", f"{lab.name}: {lr.test_name} is {status}.")
    db.session.commit()
    return jsonify({"message": "Status updated."})


@lab_bp.post("/requests/<int:req_id>/upload-report")
@role_required("laboratory")
def publish_report(req_id: int):
    lab = Laboratory.query.filter_by(user_id=current_user.id).first_or_404()
    lr = LabRequest.query.filter_by(id=req_id, lab_id=lab.id).first_or_404()
    summary = request.form.get("findingsSummary") or f"Completed {lr.test_name}"
    today = datetime.now(timezone.utc).strftime("%Y-%m-%d")
    rec = MedicalRecord(patient_id=lr.patient_id, uploaded_by_user_id=current_user.id, title=lr.test_name, category="Blood Report", file_name=f"{lr.test_name}.txt", file_path="lab.txt", mime_type="text/plain", notes=summary, record_date=today)
    db.session.add(rec)
    db.session.flush()
    lr.status = "Completed"
    lr.report_record_id = rec.id
    db.session.add(MedicalTimeline(patient_id=lr.patient_id, event_type="Lab Report", title=f"{lr.test_name} Completed", description=summary, provider_name=lab.name, event_date=today, ref_id=f"REC-{rec.id}"))
    db.session.commit()
    return jsonify({"recordId": rec.id, "message": "Lab report published."}), 201
