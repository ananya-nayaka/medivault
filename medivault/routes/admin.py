import shutil
from datetime import datetime, timezone
from pathlib import Path
from flask import Blueprint, current_app, jsonify, request
from flask_login import current_user
from models import Appointment, AuditLog, ConsentRequest, MedicalRecord, User, db
from routes import role_required
from services.notification_service import log_audit

admin_bp = Blueprint("admin", __name__, url_prefix="/api/admin")


@admin_bp.get("/overview")
@role_required("super_admin")
def overview():
    counts = {
        "patients": User.query.filter_by(role="patient").count(),
        "doctors": User.query.filter_by(role="doctor").count(),
        "hospitals": User.query.filter_by(role="hospital").count(),
        "laboratories": User.query.filter_by(role="laboratory").count(),
        "pharmacies": User.query.filter_by(role="pharmacy").count(),
        "totalUsers": User.query.count(),
        "activeUsers": User.query.filter_by(status="active").count(),
        "pendingVerification": User.query.filter_by(status="pending").count(),
        "appointments": Appointment.query.count(),
        "reports": MedicalRecord.query.count(),
        "consents": ConsentRequest.query.count(),
    }
    users = User.query.order_by(User.created_at.desc()).all()
    logs = AuditLog.query.order_by(AuditLog.created_at.desc()).limit(80).all()
    return jsonify({
        "counts": counts,
        "users": [{"id": u.id, "email": u.email, "role": u.role, "full_name": u.full_name, "status": u.status} for u in users],
        "auditLogs": [{"action": l.action, "actor_name": l.actor_name, "actor_role": l.actor_role, "resource": l.resource, "details": l.details, "created_at": l.created_at.isoformat()} for l in logs],
    })


@admin_bp.patch("/users/<int:user_id>/status")
@role_required("super_admin")
def update_user_status(user_id: int):
    target = User.query.get_or_404(user_id)
    if target.role == "super_admin":
        return jsonify({"error": "Cannot modify owner status."}), 403
    status = (request.get_json(silent=True) or {}).get("status")
    if status not in {"active", "pending", "suspended"}:
        return jsonify({"error": "Invalid status."}), 400
    target.status = status
    log_audit(current_user.id, current_user.full_name, "super_admin", "ADMIN_UPDATE_USER_STATUS", f"User#{target.id}", f"Set status={status}")
    db.session.commit()
    return jsonify({"message": "User status updated."})


@admin_bp.post("/backup")
@role_required("super_admin")
def backup_database():
    db_file = Path(current_app.config["INSTANCE_DIR"]) / "medivault.db"
    if not db_file.exists():
        return jsonify({"error": "SQLite file not found (external DB configured)."}), 400
    stamp = datetime.now(timezone.utc).strftime("%Y%m%d-%H%M%S")
    dest = Path(current_app.config["BACKUP_FOLDER"]) / f"medivault-backup-{stamp}.db"
    shutil.copy2(db_file, dest)
    log_audit(current_user.id, current_user.full_name, "super_admin", "DATABASE_BACKUP", dest.name, "Created SQLite snapshot")
    db.session.commit()
    return jsonify({"fileName": dest.name, "message": "Database backup created."})
