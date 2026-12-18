from datetime import datetime, timezone
from flask_login import UserMixin
from flask_sqlalchemy import SQLAlchemy
from werkzeug.security import check_password_hash, generate_password_hash

db = SQLAlchemy()


def utcnow() -> datetime:
    return datetime.now(timezone.utc)


class User(UserMixin, db.Model):
    __tablename__ = "users"
    id = db.Column(db.Integer, primary_key=True)
    email = db.Column(db.String(180), unique=True, nullable=False, index=True)
    password_hash = db.Column(db.String(255), nullable=False)
    role = db.Column(db.String(32), nullable=False, index=True)
    full_name = db.Column(db.String(160), nullable=False)
    phone = db.Column(db.String(40), default="")
    status = db.Column(db.String(24), default="active", nullable=False)
    avatar_url = db.Column(db.String(255), default="")
    created_at = db.Column(db.DateTime, default=utcnow)
    last_login = db.Column(db.DateTime, nullable=True)

    def set_password(self, raw_password: str) -> None:
        self.password_hash = generate_password_hash(raw_password, method="scrypt")

    def check_password(self, raw_password: str) -> bool:
        return check_password_hash(self.password_hash, raw_password)


class PatientProfile(db.Model):
    __tablename__ = "patient_profiles"
    id = db.Column(db.Integer, primary_key=True)
    user_id = db.Column(db.Integer, db.ForeignKey("users.id", ondelete="CASCADE"), unique=True, nullable=False)
    patient_uid = db.Column(db.String(40), unique=True, nullable=False, index=True)
    dob = db.Column(db.String(20), default="")
    gender = db.Column(db.String(20), default="")
    blood_group = db.Column(db.String(10), default="O+")
    allergies = db.Column(db.Text, default="")
    chronic_conditions = db.Column(db.Text, default="")
    emergency_contact_name = db.Column(db.String(120), default="")
    emergency_contact_phone = db.Column(db.String(40), default="")
    emergency_notes = db.Column(db.Text, default="")
    photo_url = db.Column(db.String(255), default="")
    address = db.Column(db.String(255), default="")


class Hospital(db.Model):
    __tablename__ = "hospitals"
    id = db.Column(db.Integer, primary_key=True)
    user_id = db.Column(db.Integer, db.ForeignKey("users.id", ondelete="CASCADE"), unique=True, nullable=False)
    name = db.Column(db.String(180), nullable=False)
    registration_no = db.Column(db.String(80), nullable=False)
    address = db.Column(db.String(255), default="")
    city = db.Column(db.String(100), default="")
    phone = db.Column(db.String(40), default="")
    departments_json = db.Column(db.Text, default="[]")
    bed_capacity = db.Column(db.Integer, default=120)
    verified = db.Column(db.Boolean, default=True)


class DoctorProfile(db.Model):
    __tablename__ = "doctor_profiles"
    id = db.Column(db.Integer, primary_key=True)
    user_id = db.Column(db.Integer, db.ForeignKey("users.id", ondelete="CASCADE"), unique=True, nullable=False)
    hospital_id = db.Column(db.Integer, db.ForeignKey("hospitals.id", ondelete="SET NULL"), nullable=True)
    license_number = db.Column(db.String(80), nullable=False)
    specialization = db.Column(db.String(140), nullable=False)
    department = db.Column(db.String(100), default="Internal Medicine")
    availability_status = db.Column(db.String(40), default="Available")
    consultation_hours = db.Column(db.String(80), default="09:00 - 17:00")


class Laboratory(db.Model):
    __tablename__ = "laboratories"
    id = db.Column(db.Integer, primary_key=True)
    user_id = db.Column(db.Integer, db.ForeignKey("users.id", ondelete="CASCADE"), unique=True, nullable=False)
    name = db.Column(db.String(180), nullable=False)
    accreditation_no = db.Column(db.String(80), nullable=False)
    address = db.Column(db.String(255), default="")
    phone = db.Column(db.String(40), default="")
    tests_offered_json = db.Column(db.Text, default="[]")
    verified = db.Column(db.Boolean, default=True)


class Pharmacy(db.Model):
    __tablename__ = "pharmacies"
    id = db.Column(db.Integer, primary_key=True)
    user_id = db.Column(db.Integer, db.ForeignKey("users.id", ondelete="CASCADE"), unique=True, nullable=False)
    name = db.Column(db.String(180), nullable=False)
    license_no = db.Column(db.String(80), nullable=False)
    address = db.Column(db.String(255), default="")
    phone = db.Column(db.String(40), default="")
    inventory_json = db.Column(db.Text, default="[]")
    verified = db.Column(db.Boolean, default=True)


class MedicalRecord(db.Model):
    __tablename__ = "medical_records"
    id = db.Column(db.Integer, primary_key=True)
    patient_id = db.Column(db.Integer, db.ForeignKey("patient_profiles.id", ondelete="CASCADE"), nullable=False)
    uploaded_by_user_id = db.Column(db.Integer, db.ForeignKey("users.id"), nullable=False)
    title = db.Column(db.String(180), nullable=False)
    category = db.Column(db.String(60), nullable=False)
    file_name = db.Column(db.String(255), nullable=False)
    file_path = db.Column(db.String(255), nullable=False)
    mime_type = db.Column(db.String(80), nullable=False)
    file_size = db.Column(db.Integer, default=0)
    notes = db.Column(db.Text, default="")
    record_date = db.Column(db.String(20), nullable=False)
    created_at = db.Column(db.DateTime, default=utcnow)


class ReportAnalysis(db.Model):
    __tablename__ = "report_analyses"
    id = db.Column(db.Integer, primary_key=True)
    record_id = db.Column(db.Integer, db.ForeignKey("medical_records.id", ondelete="CASCADE"), nullable=True)
    patient_id = db.Column(db.Integer, db.ForeignKey("patient_profiles.id", ondelete="CASCADE"), nullable=False)
    report_type = db.Column(db.String(120), nullable=False)
    summary = db.Column(db.Text, nullable=False)
    parameters_json = db.Column(db.Text, default="[]")
    abnormal_flags_json = db.Column(db.Text, default="[]")
    raw_text = db.Column(db.Text, default="")
    created_at = db.Column(db.DateTime, default=utcnow)


class Prescription(db.Model):
    __tablename__ = "prescriptions"
    id = db.Column(db.Integer, primary_key=True)
    patient_id = db.Column(db.Integer, db.ForeignKey("patient_profiles.id", ondelete="CASCADE"), nullable=False)
    doctor_id = db.Column(db.Integer, db.ForeignKey("doctor_profiles.id", ondelete="CASCADE"), nullable=False)
    hospital_id = db.Column(db.Integer, db.ForeignKey("hospitals.id", ondelete="SET NULL"), nullable=True)
    diagnosis = db.Column(db.String(255), nullable=False)
    symptoms = db.Column(db.Text, default="")
    observations = db.Column(db.Text, default="")
    advice = db.Column(db.Text, default="")
    follow_up_date = db.Column(db.String(20), default="")
    status = db.Column(db.String(24), default="Active")
    pharmacy_id = db.Column(db.Integer, db.ForeignKey("pharmacies.id", ondelete="SET NULL"), nullable=True)
    dispensed_at = db.Column(db.DateTime, nullable=True)
    created_at = db.Column(db.DateTime, default=utcnow)


class Medication(db.Model):
    __tablename__ = "medications"
    id = db.Column(db.Integer, primary_key=True)
    prescription_id = db.Column(db.Integer, db.ForeignKey("prescriptions.id", ondelete="CASCADE"), nullable=False)
    name = db.Column(db.String(140), nullable=False)
    dosage = db.Column(db.String(60), nullable=False)
    frequency = db.Column(db.String(80), default="Once daily")
    duration = db.Column(db.String(60), nullable=False)
    instructions = db.Column(db.Text, default="")
    dispensed_qty = db.Column(db.Integer, default=0)


class Appointment(db.Model):
    __tablename__ = "appointments"
    id = db.Column(db.Integer, primary_key=True)
    patient_id = db.Column(db.Integer, db.ForeignKey("patient_profiles.id", ondelete="CASCADE"), nullable=False)
    doctor_id = db.Column(db.Integer, db.ForeignKey("doctor_profiles.id", ondelete="CASCADE"), nullable=False)
    hospital_id = db.Column(db.Integer, db.ForeignKey("hospitals.id", ondelete="SET NULL"), nullable=True)
    scheduled_at = db.Column(db.String(40), nullable=False)
    reason = db.Column(db.String(255), nullable=False)
    status = db.Column(db.String(24), default="Scheduled")
    notes = db.Column(db.Text, default="")
    created_at = db.Column(db.DateTime, default=utcnow)


class ConsentRequest(db.Model):
    __tablename__ = "consent_requests"
    id = db.Column(db.Integer, primary_key=True)
    patient_id = db.Column(db.Integer, db.ForeignKey("patient_profiles.id", ondelete="CASCADE"), nullable=False)
    requester_user_id = db.Column(db.Integer, db.ForeignKey("users.id", ondelete="CASCADE"), nullable=False)
    requester_role = db.Column(db.String(32), nullable=False)
    requester_name = db.Column(db.String(160), nullable=False)
    purpose = db.Column(db.String(255), nullable=False)
    scope = db.Column(db.String(60), default="full_clinical")
    status = db.Column(db.String(24), default="Pending")
    expires_at = db.Column(db.String(40), nullable=False)
    created_at = db.Column(db.DateTime, default=utcnow)
    responded_at = db.Column(db.DateTime, nullable=True)


class QRToken(db.Model):
    __tablename__ = "qr_tokens"
    id = db.Column(db.Integer, primary_key=True)
    patient_id = db.Column(db.Integer, db.ForeignKey("patient_profiles.id", ondelete="CASCADE"), nullable=False)
    token_id = db.Column(db.String(64), unique=True, nullable=False, index=True)
    signature = db.Column(db.String(128), nullable=False)
    mode = db.Column(db.String(24), default="standard")
    status = db.Column(db.String(24), default="active")
    expires_at = db.Column(db.String(40), nullable=False)
    created_at = db.Column(db.DateTime, default=utcnow)
    revoked_at = db.Column(db.DateTime, nullable=True)


class LabRequest(db.Model):
    __tablename__ = "lab_requests"
    id = db.Column(db.Integer, primary_key=True)
    patient_id = db.Column(db.Integer, db.ForeignKey("patient_profiles.id", ondelete="CASCADE"), nullable=False)
    doctor_id = db.Column(db.Integer, db.ForeignKey("doctor_profiles.id", ondelete="SET NULL"), nullable=True)
    lab_id = db.Column(db.Integer, db.ForeignKey("laboratories.id", ondelete="CASCADE"), nullable=False)
    test_name = db.Column(db.String(180), nullable=False)
    priority = db.Column(db.String(24), default="Routine")
    clinical_notes = db.Column(db.Text, default="")
    status = db.Column(db.String(32), default="Pending")
    report_record_id = db.Column(db.Integer, db.ForeignKey("medical_records.id", ondelete="SET NULL"), nullable=True)
    created_at = db.Column(db.DateTime, default=utcnow)
    updated_at = db.Column(db.DateTime, default=utcnow)


class Notification(db.Model):
    __tablename__ = "notifications"
    id = db.Column(db.Integer, primary_key=True)
    user_id = db.Column(db.Integer, db.ForeignKey("users.id", ondelete="CASCADE"), nullable=False)
    category = db.Column(db.String(40), nullable=False)
    title = db.Column(db.String(160), nullable=False)
    message = db.Column(db.Text, nullable=False)
    is_read = db.Column(db.Boolean, default=False)
    created_at = db.Column(db.DateTime, default=utcnow)


class MedicalTimeline(db.Model):
    __tablename__ = "medical_timeline"
    id = db.Column(db.Integer, primary_key=True)
    patient_id = db.Column(db.Integer, db.ForeignKey("patient_profiles.id", ondelete="CASCADE"), nullable=False)
    event_type = db.Column(db.String(60), nullable=False)
    title = db.Column(db.String(180), nullable=False)
    description = db.Column(db.Text, nullable=False)
    provider_name = db.Column(db.String(160), default="")
    event_date = db.Column(db.String(20), nullable=False)
    ref_id = db.Column(db.String(40), default="")
    created_at = db.Column(db.DateTime, default=utcnow)


class AuditLog(db.Model):
    __tablename__ = "audit_logs"
    id = db.Column(db.Integer, primary_key=True)
    actor_user_id = db.Column(db.Integer, db.ForeignKey("users.id", ondelete="SET NULL"), nullable=True)
    actor_name = db.Column(db.String(160), nullable=False)
    actor_role = db.Column(db.String(32), nullable=False)
    patient_id = db.Column(db.Integer, db.ForeignKey("patient_profiles.id", ondelete="SET NULL"), nullable=True)
    action = db.Column(db.String(80), nullable=False)
    resource = db.Column(db.String(120), nullable=False)
    details = db.Column(db.Text, default="")
    consent_verified = db.Column(db.Boolean, default=False)
    ip_address = db.Column(db.String(64), default="127.0.0.1")
    created_at = db.Column(db.DateTime, default=utcnow)


class EmergencyProfile(db.Model):
    __tablename__ = "emergency_profiles"
    id = db.Column(db.Integer, primary_key=True)
    patient_id = db.Column(db.Integer, db.ForeignKey("patient_profiles.id", ondelete="CASCADE"), unique=True, nullable=False)
    show_blood_group = db.Column(db.Boolean, default=True)
    show_allergies = db.Column(db.Boolean, default=True)
    show_conditions = db.Column(db.Boolean, default=True)
    show_emergency_contact = db.Column(db.Boolean, default=True)
    critical_instructions = db.Column(db.Text, default="")


class FamilyProfile(db.Model):
    __tablename__ = "family_profiles"
    id = db.Column(db.Integer, primary_key=True)
    patient_id = db.Column(db.Integer, db.ForeignKey("patient_profiles.id", ondelete="CASCADE"), nullable=False)
    member_name = db.Column(db.String(140), nullable=False)
    relationship = db.Column(db.String(60), nullable=False)
    member_patient_uid = db.Column(db.String(40), nullable=False)
    blood_group = db.Column(db.String(10), default="O+")
    consent_status = db.Column(db.String(20), default="Active")
    created_at = db.Column(db.DateTime, default=utcnow)


class MedicationSchedule(db.Model):
    __tablename__ = "medication_schedules"
    id = db.Column(db.Integer, primary_key=True)
    patient_id = db.Column(db.Integer, db.ForeignKey("patient_profiles.id", ondelete="CASCADE"), nullable=False)
    medicine_name = db.Column(db.String(140), nullable=False)
    dosage = db.Column(db.String(60), nullable=False)
    schedule_time = db.Column(db.String(20), nullable=False)
    adherence_status = db.Column(db.String(20), default="Pending")
    last_taken_at = db.Column(db.DateTime, nullable=True)
    notes = db.Column(db.Text, default="")
