import json
from datetime import datetime, timezone
from flask import Blueprint, jsonify, request
from flask_login import current_user
from models import Medication, PatientProfile, Pharmacy, Prescription, db
from routes import role_required
from services.notification_service import create_notification, log_audit

pharmacy_bp = Blueprint("pharmacy", __name__, url_prefix="/api/pharmacy")


@pharmacy_bp.get("/overview")
@role_required("pharmacy")
def overview():
    pharm = Pharmacy.query.filter_by(user_id=current_user.id).first_or_404()
    rxs = Prescription.query.filter((Prescription.pharmacy_id == pharm.id) | (Prescription.pharmacy_id.is_(None))).all()
    return jsonify({
        "pharmacy": {"id": pharm.id, "name": pharm.name, "license_no": pharm.license_no, "inventory": json.loads(pharm.inventory_json or "[]")},
        "prescriptions": [{"id": r.id, "diagnosis": r.diagnosis, "status": r.status} for r in rxs],
    })


@pharmacy_bp.patch("/prescriptions/<int:rx_id>/dispense")
@role_required("pharmacy")
def dispense(rx_id: int):
    pharm = Pharmacy.query.filter_by(user_id=current_user.id).first_or_404()
    rx = Prescription.query.get_or_404(rx_id)
    rx.status = "Dispensed"
    rx.pharmacy_id = pharm.id
    rx.dispensed_at = datetime.now(timezone.utc)
    Medication.query.filter_by(prescription_id=rx.id).update({"dispensed_qty": 30})
    pat = PatientProfile.query.get(rx.patient_id)
    create_notification(pat.user_id, "prescription", "Prescription Dispensed", f"{pharm.name} dispensed RX-{rx.id}.")
    log_audit(current_user.id, pharm.name, "pharmacy", "DISPENSE_PRESCRIPTION", f"Prescription#{rx.id}", rx.diagnosis, pat.id, True)
    db.session.commit()
    return jsonify({"message": "Prescription dispensed."})
