from functools import wraps
from datetime import datetime, timezone
from flask import jsonify
from flask_login import current_user
from models import ConsentRequest, PatientProfile


def role_required(*roles):
    def decorator(fn):
        @wraps(fn)
        def wrapper(*args, **kwargs):
            if not current_user.is_authenticated:
                return jsonify({"error": "Authentication required."}), 401
            if current_user.status != "active":
                return jsonify({"error": "Account is suspended or pending verification."}), 403
            if current_user.role not in roles:
                return jsonify({"error": "Access denied for your role."}), 403
            return fn(*args, **kwargs)
        return wrapper
    return decorator


def has_active_consent(patient_id: int, requester_user_id: int) -> bool:
    now_iso = datetime.now(timezone.utc).isoformat()
    row = ConsentRequest.query.filter(
        ConsentRequest.patient_id == patient_id,
        ConsentRequest.requester_user_id == requester_user_id,
        ConsentRequest.status == "Approved",
        ConsentRequest.expires_at > now_iso,
    ).first()
    return row is not None


def get_patient_for_user(user_id: int) -> PatientProfile | None:
    return PatientProfile.query.filter_by(user_id=user_id).first()
