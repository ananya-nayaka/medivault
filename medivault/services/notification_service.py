from models import AuditLog, Notification, db


def create_notification(user_id: int, category: str, title: str, message: str) -> None:
    notif = Notification(user_id=user_id, category=category, title=title, message=message)
    db.session.add(notif)


def log_audit(
    actor_user_id: int | None,
    actor_name: str,
    actor_role: str,
    action: str,
    resource: str,
    details: str = "",
    patient_id: int | None = None,
    consent_verified: bool = False,
    ip_address: str = "127.0.0.1",
) -> None:
    entry = AuditLog(
        actor_user_id=actor_user_id,
        actor_name=actor_name,
        actor_role=actor_role,
        patient_id=patient_id,
        action=action,
        resource=resource,
        details=details,
        consent_verified=consent_verified,
        ip_address=ip_address,
    )
    db.session.add(entry)
