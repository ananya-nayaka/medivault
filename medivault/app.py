from flask import Flask, render_template
from flask_login import LoginManager
from config import Config
from models import (
    DoctorProfile,
    EmergencyProfile,
    Hospital,
    Laboratory,
    PatientProfile,
    Pharmacy,
    QRToken,
    User,
    db,
)
from routes.admin import admin_bp
from routes.ai import ai_bp
from routes.auth import auth_bp
from routes.doctor import doctor_bp
from routes.hospital import hospital_bp
from routes.laboratory import lab_bp
from routes.patient import patient_bp
from routes.pharmacy import pharmacy_bp
from routes.qr import consent_bp, qr_bp
from services.qr_service import default_expiry_iso, generate_token_id, sign_qr_token


def create_app() -> Flask:
    app = Flask(__name__)
    app.config.from_object(Config)

    db.init_app(app)

    login_manager = LoginManager()
    login_manager.init_app(app)

    @login_manager.user_loader
    def load_user(user_id: str):
        return User.query.get(int(user_id))

    for bp in (auth_bp, patient_bp, doctor_bp, hospital_bp, lab_bp, pharmacy_bp, admin_bp, qr_bp, consent_bp, ai_bp):
        app.register_blueprint(bp)

    @app.get("/")
    def index():
        return render_template("index.html")

    with app.app_context():
        db.create_all()
        _sync_env_super_admin(app)
        _seed_demo_data(app)

    return app


def _sync_env_super_admin(app: Flask) -> None:
    email = app.config.get("SUPER_ADMIN_EMAIL")
    pw = app.config.get("SUPER_ADMIN_PASSWORD")
    if not email or not pw:
        return
    admin = User.query.filter_by(role="super_admin").first()
    if admin:
        admin.email = email
        admin.set_password(pw)
        admin.status = "active"
    else:
        admin = User(email=email, role="super_admin", full_name="Platform Owner", status="active")
        admin.set_password(pw)
        db.session.add(admin)
    db.session.commit()


def _seed_demo_data(app: Flask) -> None:
    if User.query.filter(User.role != "super_admin").count() > 0:
        return

    h_user = User(email="admin@stjudemeridian.org", role="hospital", full_name="St. Jude Meridian Medical Center", status="active")
    h_user.set_password("MediVault#2026")
    db.session.add(h_user)
    db.session.flush()
    hosp = Hospital(user_id=h_user.id, name="St. Jude Meridian Medical Center", registration_no="HOSP-CA-90412", city="San Francisco, CA")
    db.session.add(hosp)
    db.session.flush()

    d_user = User(email="dr.vance@stjudemeridian.org", role="doctor", full_name="Dr. Eleanor Vance, MD", status="active")
    d_user.set_password("MediVault#2026")
    db.session.add(d_user)
    db.session.flush()
    db.session.add(DoctorProfile(user_id=d_user.id, hospital_id=hosp.id, license_number="MD-CA-774921", specialization="Internal Medicine"))

    l_user = User(email="lab@apexdiagnostics.org", role="laboratory", full_name="Apex Diagnostics & Genomics", status="active")
    l_user.set_password("MediVault#2026")
    db.session.add(l_user)
    db.session.flush()
    db.session.add(Laboratory(user_id=l_user.id, name="Apex Diagnostics & Genomics", accreditation_no="CAP-ISO-15189-442"))

    ph_user = User(email="rx@carepluspharmacy.org", role="pharmacy", full_name="CarePlus Clinical Pharmacy", status="active")
    ph_user.set_password("MediVault#2026")
    db.session.add(ph_user)
    db.session.flush()
    db.session.add(Pharmacy(user_id=ph_user.id, name="CarePlus Clinical Pharmacy", license_no="RX-CA-559102"))

    p_user = User(email="ananya.sharma@patient.medivault.org", role="patient", full_name="Ananya Sharma", status="active")
    p_user.set_password("MediVault#2026")
    db.session.add(p_user)
    db.session.flush()
    pat = PatientProfile(user_id=p_user.id, patient_uid="MV-PAT-2026-8841", blood_group="O+", allergies="Penicillin (Severe anaphylaxis)", emergency_contact_name="Vikram Sharma", emergency_contact_phone="+1-415-555-0144")
    db.session.add(pat)
    db.session.flush()
    db.session.add(EmergencyProfile(patient_id=pat.id, critical_instructions="Penicillin allergy documented."))
    exp = default_expiry_iso(30)
    tid = generate_token_id()
    sig = sign_qr_token(tid, pat.patient_uid, "standard", exp)
    db.session.add(QRToken(patient_id=pat.id, token_id=tid, signature=sig, mode="standard", status="active", expires_at=exp))
    db.session.commit()


if __name__ == "__main__":
    application = create_app()
    application.run(host="127.0.0.1", port=5000, debug=True)
