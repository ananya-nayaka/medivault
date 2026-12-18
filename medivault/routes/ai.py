import json
from pathlib import Path
from flask import Blueprint, current_app, jsonify, request
from flask_login import current_user, login_required
from models import MedicalRecord, PatientProfile, ReportAnalysis, db
from routes import get_patient_for_user, has_active_consent
from services.ai_service import analyze_report_text, ask_assistant, check_drug_interactions, generate_health_summary
from services.ocr_service import extract_text_from_file

ai_bp = Blueprint("ai", __name__, url_prefix="/api/ai")


@ai_bp.post("/analyze-report")
@login_required
def analyze_report():
    data = request.get_json(silent=True) or {}
    rec_id = data.get("recordId")
    raw_text = data.get("rawText") or ""
    title = data.get("title") or "Medical Report"
    category = data.get("category") or "Blood Report"
    pat = get_patient_for_user(current_user.id)

    if rec_id:
        rec = MedicalRecord.query.get_or_404(int(rec_id))
        if not ((pat and pat.id == rec.patient_id) or has_active_consent(rec.patient_id, current_user.id)):
            return jsonify({"error": "Not authorized."}), 403
        title, category = rec.title, rec.category
        file_path = Path(current_app.config["UPLOAD_FOLDER"]) / Path(rec.file_path).name
        extracted = extract_text_from_file(file_path, rec.mime_type, current_app.config.get("TESSERACT_CMD", ""))
        raw_text = extracted or rec.notes or rec.title
        patient_id = rec.patient_id
    else:
        patient_id = pat.id if pat else None

    result = analyze_report_text(title, category, raw_text)
    if patient_id:
        db.session.add(ReportAnalysis(
            record_id=rec_id,
            patient_id=patient_id,
            report_type=result.get("report_type", category),
            summary=result.get("summary", ""),
            parameters_json=json.dumps(result.get("parameters", [])),
            abnormal_flags_json=json.dumps(result.get("abnormal_flags", [])),
            raw_text=raw_text,
        ))
        db.session.commit()
    return jsonify(result)


@ai_bp.post("/health-summary")
@login_required
def health_summary():
    data = request.get_json(silent=True) or {}
    pid = int(data.get("patientId") or 0)
    pat = get_patient_for_user(current_user.id)
    target_id = pid or (pat.id if pat else 0)
    if not target_id or (not (pat and pat.id == target_id) and not has_active_consent(target_id, current_user.id)):
        return jsonify({"error": "Authorization required."}), 403
    target = PatientProfile.query.get_or_404(target_id)
    return jsonify(generate_health_summary({"patient_uid": target.patient_uid, "blood_group": target.blood_group, "allergies": target.allergies, "conditions": target.chronic_conditions}))


@ai_bp.post("/drug-interactions")
@login_required
def drug_interactions():
    data = request.get_json(silent=True) or {}
    meds = data.get("medications") or []
    allergies = data.get("allergies") or ""
    return jsonify(check_drug_interactions(meds, allergies))


@ai_bp.post("/chat")
@login_required
def chat():
    data = request.get_json(silent=True) or {}
    q = (data.get("question") or "").strip()
    if not q:
        return jsonify({"error": "Question required."}), 400
    pat = get_patient_for_user(current_user.id)
    ctx = {"patient_uid": pat.patient_uid, "blood_group": pat.blood_group, "allergies": pat.allergies} if pat else {}
    return jsonify(ask_assistant(q, current_user.role, ctx))
