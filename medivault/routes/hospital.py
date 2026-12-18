from flask import Blueprint, jsonify, request
from flask_login import current_user
from models import Appointment, DoctorProfile, Hospital, User, db
from routes import role_required

hospital_bp = Blueprint("hospital", __name__, url_prefix="/api/hospital")


@hospital_bp.get("/overview")
@role_required("hospital")
def overview():
    hosp = Hospital.query.filter_by(user_id=current_user.id).first_or_404()
    docs = DoctorProfile.query.filter_by(hospital_id=hosp.id).all()
    apts = Appointment.query.filter_by(hospital_id=hosp.id).all()
    return jsonify({
        "hospital": {"id": hosp.id, "name": hosp.name, "registration_no": hosp.registration_no, "bed_capacity": hosp.bed_capacity},
        "doctors": [{"id": d.id, "full_name": User.query.get(d.user_id).full_name, "specialization": d.specialization, "availability_status": d.availability_status} for d in docs],
        "appointments": [{"id": a.id, "scheduled_at": a.scheduled_at, "reason": a.reason, "status": a.status} for a in apts],
    })


@hospital_bp.patch("/doctors/<int:doctor_id>/availability")
@role_required("hospital")
def update_availability(doctor_id: int):
    hosp = Hospital.query.filter_by(user_id=current_user.id).first_or_404()
    doc = DoctorProfile.query.filter_by(id=doctor_id, hospital_id=hosp.id).first_or_404()
    data = request.get_json(silent=True) or {}
    doc.availability_status = data.get("availability_status", doc.availability_status)
    doc.consultation_hours = data.get("consultation_hours", doc.consultation_hours)
    db.session.commit()
    return jsonify({"message": "Doctor availability updated."})
