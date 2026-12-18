import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { hashPassword, INSTANCE_ROOT, setQrSigningSecret, signQrToken, verifyQrSignature } from './security.js';

fs.mkdirSync(INSTANCE_ROOT, { recursive: true });

export const DB_PATH = path.resolve(INSTANCE_ROOT, 'medivault.db');
export const db = new DatabaseSync(DB_PATH);

db.exec('PRAGMA busy_timeout = 5000;');
db.exec('PRAGMA foreign_keys = ON;');
try {
  db.exec('PRAGMA journal_mode = WAL;');
} catch {
  // Continue if WAL is already set by another handle during transient startup overlap
}

export function closeDatabase(): void {
  try {
    db.close();
  } catch {
    // ignore if already closed
  }
}

let dbInitialized = false;

export function initDatabase(): void {
  if (dbInitialized) return;
  dbInitialized = true;
  db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      email TEXT UNIQUE NOT NULL,
      password_hash TEXT NOT NULL,
      role TEXT NOT NULL CHECK(role IN ('patient','doctor','hospital','laboratory','pharmacy','super_admin')),
      full_name TEXT NOT NULL,
      phone TEXT DEFAULT '',
      status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active','pending','suspended')),
      avatar_url TEXT DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      last_login TEXT
    );

    CREATE TABLE IF NOT EXISTS patient_profiles (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER UNIQUE NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      patient_uid TEXT UNIQUE NOT NULL,
      dob TEXT DEFAULT '',
      gender TEXT DEFAULT '',
      blood_group TEXT DEFAULT 'O+',
      allergies TEXT DEFAULT '',
      chronic_conditions TEXT DEFAULT '',
      emergency_contact_name TEXT DEFAULT '',
      emergency_contact_phone TEXT DEFAULT '',
      emergency_notes TEXT DEFAULT '',
      photo_url TEXT DEFAULT '',
      address TEXT DEFAULT ''
    );

    CREATE TABLE IF NOT EXISTS hospitals (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER UNIQUE NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      registration_no TEXT NOT NULL,
      address TEXT DEFAULT '',
      city TEXT DEFAULT '',
      phone TEXT DEFAULT '',
      departments_json TEXT DEFAULT '[]',
      bed_capacity INTEGER DEFAULT 120,
      verified INTEGER DEFAULT 1
    );

    CREATE TABLE IF NOT EXISTS doctor_profiles (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER UNIQUE NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      hospital_id INTEGER REFERENCES hospitals(id) ON DELETE SET NULL,
      license_number TEXT NOT NULL,
      specialization TEXT NOT NULL,
      department TEXT DEFAULT 'Internal Medicine',
      availability_status TEXT DEFAULT 'Available',
      consultation_hours TEXT DEFAULT '09:00 - 17:00'
    );

    CREATE TABLE IF NOT EXISTS laboratories (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER UNIQUE NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      accreditation_no TEXT NOT NULL,
      address TEXT DEFAULT '',
      phone TEXT DEFAULT '',
      tests_offered_json TEXT DEFAULT '[]',
      verified INTEGER DEFAULT 1
    );

    CREATE TABLE IF NOT EXISTS pharmacies (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER UNIQUE NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      license_no TEXT NOT NULL,
      address TEXT DEFAULT '',
      phone TEXT DEFAULT '',
      inventory_json TEXT DEFAULT '[]',
      verified INTEGER DEFAULT 1
    );

    CREATE TABLE IF NOT EXISTS medical_records (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      patient_id INTEGER NOT NULL REFERENCES patient_profiles(id) ON DELETE CASCADE,
      uploaded_by_user_id INTEGER NOT NULL REFERENCES users(id),
      title TEXT NOT NULL,
      category TEXT NOT NULL,
      file_name TEXT NOT NULL,
      file_path TEXT NOT NULL,
      mime_type TEXT NOT NULL,
      file_size INTEGER DEFAULT 0,
      notes TEXT DEFAULT '',
      record_date TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS report_analyses (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      record_id INTEGER REFERENCES medical_records(id) ON DELETE CASCADE,
      patient_id INTEGER NOT NULL REFERENCES patient_profiles(id) ON DELETE CASCADE,
      report_type TEXT NOT NULL,
      summary TEXT NOT NULL,
      parameters_json TEXT DEFAULT '[]',
      abnormal_flags_json TEXT DEFAULT '[]',
      raw_text TEXT DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS prescriptions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      patient_id INTEGER NOT NULL REFERENCES patient_profiles(id) ON DELETE CASCADE,
      doctor_id INTEGER NOT NULL REFERENCES doctor_profiles(id) ON DELETE CASCADE,
      hospital_id INTEGER REFERENCES hospitals(id) ON DELETE SET NULL,
      diagnosis TEXT NOT NULL,
      symptoms TEXT DEFAULT '',
      observations TEXT DEFAULT '',
      advice TEXT DEFAULT '',
      follow_up_date TEXT DEFAULT '',
      status TEXT NOT NULL DEFAULT 'Active' CHECK(status IN ('Active','Dispensed','Cancelled')),
      pharmacy_id INTEGER REFERENCES pharmacies(id) ON DELETE SET NULL,
      dispensed_at TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS medications (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      prescription_id INTEGER NOT NULL REFERENCES prescriptions(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      dosage TEXT NOT NULL,
      frequency TEXT DEFAULT 'Once daily',
      duration TEXT NOT NULL,
      instructions TEXT DEFAULT '',
      dispensed_qty INTEGER DEFAULT 0
    );

    CREATE TABLE IF NOT EXISTS appointments (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      patient_id INTEGER NOT NULL REFERENCES patient_profiles(id) ON DELETE CASCADE,
      doctor_id INTEGER NOT NULL REFERENCES doctor_profiles(id) ON DELETE CASCADE,
      hospital_id INTEGER REFERENCES hospitals(id) ON DELETE SET NULL,
      scheduled_at TEXT NOT NULL,
      reason TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'Scheduled' CHECK(status IN ('Scheduled','Confirmed','Completed','Cancelled')),
      notes TEXT DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS consent_requests (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      patient_id INTEGER NOT NULL REFERENCES patient_profiles(id) ON DELETE CASCADE,
      requester_user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      requester_role TEXT NOT NULL,
      requester_name TEXT NOT NULL,
      purpose TEXT NOT NULL,
      scope TEXT NOT NULL DEFAULT 'full_clinical',
      status TEXT NOT NULL DEFAULT 'Pending' CHECK(status IN ('Pending','Approved','Rejected','Revoked','Expired')),
      expires_at TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      responded_at TEXT
    );

    CREATE TABLE IF NOT EXISTS qr_tokens (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      patient_id INTEGER NOT NULL REFERENCES patient_profiles(id) ON DELETE CASCADE,
      token_id TEXT UNIQUE NOT NULL,
      signature TEXT NOT NULL,
      mode TEXT NOT NULL DEFAULT 'standard' CHECK(mode IN ('standard','emergency')),
      status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active','revoked','expired')),
      expires_at TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      revoked_at TEXT
    );

    CREATE TABLE IF NOT EXISTS lab_requests (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      patient_id INTEGER NOT NULL REFERENCES patient_profiles(id) ON DELETE CASCADE,
      doctor_id INTEGER REFERENCES doctor_profiles(id) ON DELETE SET NULL,
      lab_id INTEGER NOT NULL REFERENCES laboratories(id) ON DELETE CASCADE,
      test_name TEXT NOT NULL,
      priority TEXT NOT NULL DEFAULT 'Routine' CHECK(priority IN ('Routine','Urgent','STAT')),
      clinical_notes TEXT DEFAULT '',
      status TEXT NOT NULL DEFAULT 'Pending' CHECK(status IN ('Pending','Accepted','Sample collected','Processing','Completed')),
      report_record_id INTEGER REFERENCES medical_records(id) ON DELETE SET NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS notifications (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      category TEXT NOT NULL,
      title TEXT NOT NULL,
      message TEXT NOT NULL,
      is_read INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS medical_timeline (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      patient_id INTEGER NOT NULL REFERENCES patient_profiles(id) ON DELETE CASCADE,
      event_type TEXT NOT NULL,
      title TEXT NOT NULL,
      description TEXT NOT NULL,
      provider_name TEXT DEFAULT '',
      event_date TEXT NOT NULL,
      ref_id TEXT DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS audit_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      actor_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
      actor_name TEXT NOT NULL,
      actor_role TEXT NOT NULL,
      patient_id INTEGER REFERENCES patient_profiles(id) ON DELETE SET NULL,
      action TEXT NOT NULL,
      resource TEXT NOT NULL,
      details TEXT DEFAULT '',
      consent_verified INTEGER NOT NULL DEFAULT 0,
      ip_address TEXT DEFAULT '127.0.0.1',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS emergency_profiles (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      patient_id INTEGER UNIQUE NOT NULL REFERENCES patient_profiles(id) ON DELETE CASCADE,
      show_blood_group INTEGER NOT NULL DEFAULT 1,
      show_allergies INTEGER NOT NULL DEFAULT 1,
      show_conditions INTEGER NOT NULL DEFAULT 1,
      show_emergency_contact INTEGER NOT NULL DEFAULT 1,
      critical_instructions TEXT DEFAULT ''
    );

    CREATE TABLE IF NOT EXISTS family_profiles (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      patient_id INTEGER NOT NULL REFERENCES patient_profiles(id) ON DELETE CASCADE,
      member_name TEXT NOT NULL,
      relationship TEXT NOT NULL,
      member_patient_uid TEXT NOT NULL,
      blood_group TEXT DEFAULT 'A+',
      consent_status TEXT NOT NULL DEFAULT 'Active' CHECK(consent_status IN ('Active','Revoked')),
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS medication_schedules (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      patient_id INTEGER NOT NULL REFERENCES patient_profiles(id) ON DELETE CASCADE,
      medicine_name TEXT NOT NULL,
      dosage TEXT NOT NULL,
      schedule_time TEXT NOT NULL,
      adherence_status TEXT NOT NULL DEFAULT 'Pending' CHECK(adherence_status IN ('Pending','Taken','Missed')),
      last_taken_at TEXT,
      notes TEXT DEFAULT ''
    );

    CREATE TABLE IF NOT EXISTS otp_codes (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      target TEXT NOT NULL,
      code TEXT NOT NULL,
      purpose TEXT NOT NULL,
      expires_at TEXT NOT NULL,
      used INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS system_settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );
  `);

  ensurePersistentQrSecret();
  syncEnvSuperAdmin();
  seedDemoData();
  resignMismatchedActiveQrTokens();
}

function ensurePersistentQrSecret(): void {
  const row = db.prepare(`SELECT value FROM system_settings WHERE key = 'qr_signing_secret'`).get() as { value: string } | undefined;
  if (row?.value && row.value.length >= 32) {
    setQrSigningSecret(row.value);
    return;
  }
  const generated = crypto.randomBytes(32).toString('hex');
  db.prepare(`INSERT OR REPLACE INTO system_settings (key, value) VALUES ('qr_signing_secret', ?)`).run(generated);
  setQrSigningSecret(generated);
}

function resignMismatchedActiveQrTokens(): void {
  const rows = db
    .prepare(
      `SELECT qt.id, qt.token_id, qt.signature, qt.mode, qt.expires_at, pp.patient_uid
       FROM qr_tokens qt
       JOIN patient_profiles pp ON qt.patient_id = pp.id
       WHERE qt.status = 'active'`,
    )
    .all() as Array<{ id: number; token_id: string; signature: string; mode: string; expires_at: string; patient_uid: string }>;
  for (const row of rows) {
    if (!verifyQrSignature(row.token_id, row.patient_uid, row.mode, row.expires_at, row.signature)) {
      const nextSig = signQrToken(row.token_id, row.patient_uid, row.mode, row.expires_at);
      db.prepare(`UPDATE qr_tokens SET signature = ? WHERE id = ?`).run(nextSig, row.id);
    }
  }
}

function syncEnvSuperAdmin(): void {
  const envEmail = process.env.SUPER_ADMIN_EMAIL?.trim().toLowerCase();
  const envPassword = process.env.SUPER_ADMIN_PASSWORD?.trim();
  if (!envEmail || !envPassword) return;

  const existing = db.prepare(`SELECT id FROM users WHERE role = 'super_admin' LIMIT 1`).get() as { id: number } | undefined;
  const pwHash = hashPassword(envPassword);
  if (existing) {
    db.prepare(`UPDATE users SET email = ?, password_hash = ?, status = 'active' WHERE id = ?`).run(
      envEmail,
      pwHash,
      existing.id,
    );
  } else {
    db.prepare(
      `INSERT INTO users (email, password_hash, role, full_name, phone, status) VALUES (?, ?, 'super_admin', 'Platform Owner', '+1-800-555-0100', 'active')`,
    ).run(envEmail, pwHash);
  }
}

export function logAudit(params: {
  actorUserId: number | null;
  actorName: string;
  actorRole: string;
  patientId?: number | null;
  action: string;
  resource: string;
  details?: string;
  consentVerified?: boolean;
  ipAddress?: string;
}): void {
  db.prepare(
    `INSERT INTO audit_logs (actor_user_id, actor_name, actor_role, patient_id, action, resource, details, consent_verified, ip_address)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    params.actorUserId,
    params.actorName,
    params.actorRole,
    params.patientId ?? null,
    params.action,
    params.resource,
    params.details ?? '',
    params.consentVerified ? 1 : 0,
    params.ipAddress ?? '127.0.0.1',
  );
}

function seedDemoData(): void {
  const userCount = (db.prepare(`SELECT COUNT(*) as c FROM users WHERE role != 'super_admin'`).get() as { c: number }).c;
  if (userCount > 0) return;

  const demoPasswordHash = hashPassword('MediVault#2026');

  // 1. Hospital
  const hospUser = db
    .prepare(
      `INSERT INTO users (email, password_hash, role, full_name, phone, status) VALUES (?, ?, 'hospital', ?, ?, 'active')`,
    )
    .run('admin@stjudemeridian.org', demoPasswordHash, 'St. Jude Meridian Medical Center', '+1-415-890-2200');
  const hosp = db
    .prepare(
      `INSERT INTO hospitals (user_id, name, registration_no, address, city, phone, departments_json, bed_capacity, verified)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1)`,
    )
    .run(
      hospUser.lastInsertRowid,
      'St. Jude Meridian Medical Center',
      'HOSP-CA-90412',
      '450 Meridian Health Plaza, Suite 100',
      'San Francisco, CA',
      '+1-415-890-2200',
      JSON.stringify(['Internal Medicine', 'Cardiology', 'Endocrinology', 'Diagnostics', 'Emergency Care']),
      340,
    );
  const hospitalId = Number(hosp.lastInsertRowid);

  // 2. Doctor
  const docUser = db
    .prepare(
      `INSERT INTO users (email, password_hash, role, full_name, phone, status, avatar_url) VALUES (?, ?, 'doctor', ?, ?, 'active', ?)`,
    )
    .run(
      'dr.vance@stjudemeridian.org',
      demoPasswordHash,
      'Dr. Eleanor Vance, MD',
      '+1-415-890-2241',
      '/src/assets/images/avatar_doctor_demo_1797502843053.jpg',
    );
  const doc = db
    .prepare(
      `INSERT INTO doctor_profiles (user_id, hospital_id, license_number, specialization, department, availability_status, consultation_hours)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      docUser.lastInsertRowid,
      hospitalId,
      'MD-CA-774921',
      'Internal Medicine & Preventive Cardiology',
      'Internal Medicine',
      'Available',
      'Mon–Fri 08:30 – 17:30',
    );
  const doctorId = Number(doc.lastInsertRowid);

  // Secondary Doctor for hospital roster
  const doc2User = db
    .prepare(
      `INSERT INTO users (email, password_hash, role, full_name, phone, status) VALUES (?, ?, 'doctor', ?, ?, 'active')`,
    )
    .run('dr.kapoor@stjudemeridian.org', demoPasswordHash, 'Dr. Rohan Kapoor, MD', '+1-415-890-2248');
  db.prepare(
    `INSERT INTO doctor_profiles (user_id, hospital_id, license_number, specialization, department, availability_status, consultation_hours)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
  ).run(doc2User.lastInsertRowid, hospitalId, 'MD-CA-812034', 'Endocrinology', 'Endocrinology', 'In Consultation', 'Mon–Sat 09:00 – 16:00');

  // 3. Laboratory
  const labUser = db
    .prepare(
      `INSERT INTO users (email, password_hash, role, full_name, phone, status) VALUES (?, ?, 'laboratory', ?, ?, 'active')`,
    )
    .run('lab@apexdiagnostics.org', demoPasswordHash, 'Apex Diagnostics & Genomics', '+1-415-890-3300');
  const lab = db
    .prepare(
      `INSERT INTO laboratories (user_id, name, accreditation_no, address, phone, tests_offered_json, verified)
       VALUES (?, ?, ?, ?, ?, ?, 1)`,
    )
    .run(
      labUser.lastInsertRowid,
      'Apex Diagnostics & Genomics',
      'CAP-ISO-15189-442',
      '210 Bioscience Parkway',
      '+1-415-890-3300',
      JSON.stringify(['Complete Blood Count (CBC)', 'Lipid Panel', 'HbA1c', 'Comprehensive Metabolic Panel', 'Thyroid TSH', '12-Lead ECG']),
    );
  const labId = Number(lab.lastInsertRowid);

  // 4. Pharmacy
  const pharmUser = db
    .prepare(
      `INSERT INTO users (email, password_hash, role, full_name, phone, status) VALUES (?, ?, 'pharmacy', ?, ?, 'active')`,
    )
    .run('rx@carepluspharmacy.org', demoPasswordHash, 'CarePlus Clinical Pharmacy', '+1-415-890-4400');
  const pharm = db
    .prepare(
      `INSERT INTO pharmacies (user_id, name, license_no, address, phone, inventory_json, verified)
       VALUES (?, ?, ?, ?, ?, ?, 1)`,
    )
    .run(
      pharmUser.lastInsertRowid,
      'CarePlus Clinical Pharmacy',
      'RX-CA-559102',
      '455 Meridian Health Plaza, Ground Floor',
      '+1-415-890-4400',
      JSON.stringify([
        { name: 'Metformin ER 500mg', stock: 240, unit: 'tablets', status: 'In Stock' },
        { name: 'Atorvastatin 20mg', stock: 180, unit: 'tablets', status: 'In Stock' },
        { name: 'Lisinopril 10mg', stock: 165, unit: 'tablets', status: 'In Stock' },
        { name: 'Amoxicillin 500mg', stock: 95, unit: 'capsules', status: 'In Stock' },
        { name: 'Vitamin D3 2000 IU', stock: 310, unit: 'softgels', status: 'In Stock' },
        { name: 'Clarithromycin 500mg', stock: 24, unit: 'tablets', status: 'Low Stock' },
      ]),
    );
  const pharmacyId = Number(pharm.lastInsertRowid);

  // 5. Primary Demo Patient
  const patUser = db
    .prepare(
      `INSERT INTO users (email, password_hash, role, full_name, phone, status, avatar_url) VALUES (?, ?, 'patient', ?, ?, 'active', ?)`,
    )
    .run(
      'ananya.sharma@patient.medivault.org',
      demoPasswordHash,
      'Ananya Sharma',
      '+1-415-555-0192',
      '/src/assets/images/avatar_patient_demo_1797502845853.jpg',
    );
  const patUserId = Number(patUser.lastInsertRowid);
  const pat = db
    .prepare(
      `INSERT INTO patient_profiles (user_id, patient_uid, dob, gender, blood_group, allergies, chronic_conditions, emergency_contact_name, emergency_contact_phone, emergency_notes, photo_url, address)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      patUserId,
      'MV-PAT-2026-8841',
      '1994-06-14',
      'Female',
      'O+',
      'Penicillin (Severe anaphylaxis), Sulfa drugs (Rash)',
      'Mild Dyslipidemia, Pre-diabetes (controlled)',
      'Vikram Sharma (Spouse)',
      '+1-415-555-0144',
      'Carry epinephrine auto-injector. Avoid beta-lactam antibiotics.',
      '/src/assets/images/avatar_patient_demo_1797502845853.jpg',
      '1180 Howard Street, Apt 4B, San Francisco, CA',
    );
  const patientId = Number(pat.lastInsertRowid);

  // Second patient for doctor/hospital/admin directories
  const pat2User = db
    .prepare(
      `INSERT INTO users (email, password_hash, role, full_name, phone, status) VALUES (?, ?, 'patient', ?, ?, 'active')`,
    )
    .run('marcus.chen@patient.medivault.org', demoPasswordHash, 'Marcus Chen', '+1-415-555-0177');
  const pat2 = db
    .prepare(
      `INSERT INTO patient_profiles (user_id, patient_uid, dob, gender, blood_group, allergies, chronic_conditions, emergency_contact_name, emergency_contact_phone, emergency_notes)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      pat2User.lastInsertRowid,
      'MV-PAT-2026-3109',
      '1985-11-03',
      'Male',
      'A+',
      'Latex',
      'Essential Hypertension',
      'Elena Chen',
      '+1-415-555-0178',
      'Takes Lisinopril 10mg daily.',
    );
  const patient2Id = Number(pat2.lastInsertRowid);

  // Emergency Profiles
  db.prepare(
    `INSERT INTO emergency_profiles (patient_id, show_blood_group, show_allergies, show_conditions, show_emergency_contact, critical_instructions)
     VALUES (?, 1, 1, 1, 1, ?)`,
  ).run(patientId, 'Penicillin allergy documented (anaphylaxis). Blood Type O+. Contact Vikram Sharma immediately.');

  db.prepare(
    `INSERT INTO emergency_profiles (patient_id, show_blood_group, show_allergies, show_conditions, show_emergency_contact, critical_instructions)
     VALUES (?, 1, 1, 1, 1, ?)`,
  ).run(patient2Id, 'Latex allergy. Hypertensive; monitor BP before administration.');

  // Active signed QR tokens (store ONLY token reference, never medical records)
  const expDate = new Date(Date.now() + 1000 * 60 * 60 * 24 * 30).toISOString();
  const tokenId1 = 'QR-8841A1B2C3D4';
  const sig1 = signQrToken(tokenId1, 'MV-PAT-2026-8841', 'standard', expDate);
  db.prepare(
    `INSERT INTO qr_tokens (patient_id, token_id, signature, mode, status, expires_at) VALUES (?, ?, ?, 'standard', 'active', ?)`,
  ).run(patientId, tokenId1, sig1, expDate);

  const tokenId2 = 'QR-3109E5F6A7B8';
  const sig2 = signQrToken(tokenId2, 'MV-PAT-2026-3109', 'standard', expDate);
  db.prepare(
    `INSERT INTO qr_tokens (patient_id, token_id, signature, mode, status, expires_at) VALUES (?, ?, ?, 'standard', 'active', ?)`,
  ).run(patient2Id, tokenId2, sig2, expDate);

  // Medical Records + AI Report Analyses (historical comparison data!)
  const rec1 = db
    .prepare(
      `INSERT INTO medical_records (patient_id, uploaded_by_user_id, title, category, file_name, file_path, mime_type, file_size, notes, record_date)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      patientId,
      Number(labUser.lastInsertRowid),
      'Comprehensive Lipid & HbA1c Panel (Q4)',
      'Blood Report',
      'sample_lipid_hba1c_q4.txt',
      'sample_lipid_hba1c_q4.txt',
      'text/plain',
      24510,
      'Fasting 12-hour venous sample processed at Apex Diagnostics.',
      '2026-11-18',
    );
  db.prepare(
    `INSERT INTO report_analyses (record_id, patient_id, report_type, summary, parameters_json, abnormal_flags_json, raw_text)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    rec1.lastInsertRowid,
    patientId,
    'Blood Report – Lipid & Glycemic Panel',
    'LDL cholesterol improved from 148 to 124 mg/dL over 6 months, though remains mildly above optimal (<100 mg/dL). HbA1c decreased to 5.8% (prediabetic range, improving trend). HDL and Triglycerides are within reference intervals.',
    JSON.stringify([
      { name: 'Total Cholesterol', value: 196, unit: 'mg/dL', reference: '< 200', status: 'Normal' },
      { name: 'LDL Cholesterol', value: 124, unit: 'mg/dL', reference: '< 100', status: 'High' },
      { name: 'HDL Cholesterol', value: 56, unit: 'mg/dL', reference: '> 50', status: 'Normal' },
      { name: 'Triglycerides', value: 118, unit: 'mg/dL', reference: '< 150', status: 'Normal' },
      { name: 'HbA1c', value: 5.8, unit: '%', reference: '4.0 - 5.6', status: 'Borderline High' },
      { name: 'Fasting Glucose', value: 102, unit: 'mg/dL', reference: '70 - 99', status: 'Borderline High' },
    ]),
    JSON.stringify(['LDL Cholesterol: 124 mg/dL (Ref < 100)', 'HbA1c: 5.8% (Ref 4.0–5.6%)', 'Fasting Glucose: 102 mg/dL (Ref 70–99)']),
    'Total Cholesterol 196 mg/dL, LDL 124 mg/dL, HDL 56 mg/dL, Triglycerides 118 mg/dL, HbA1c 5.8%, Fasting Glucose 102 mg/dL.',
  );

  const rec2 = db
    .prepare(
      `INSERT INTO medical_records (patient_id, uploaded_by_user_id, title, category, file_name, file_path, mime_type, file_size, notes, record_date)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      patientId,
      Number(labUser.lastInsertRowid),
      'Baseline Lipid & HbA1c Panel (Q2)',
      'Blood Report',
      'sample_lipid_hba1c_q2.txt',
      'sample_lipid_hba1c_q2.txt',
      'text/plain',
      22190,
      'Baseline metabolic screening prior to Atorvastatin initiation.',
      '2026-05-14',
    );
  db.prepare(
    `INSERT INTO report_analyses (record_id, patient_id, report_type, summary, parameters_json, abnormal_flags_json, raw_text)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    rec2.lastInsertRowid,
    patientId,
    'Blood Report – Lipid & Glycemic Panel',
    'Elevated LDL cholesterol (148 mg/dL) and borderline HbA1c (6.1%) noted at baseline evaluation.',
    JSON.stringify([
      { name: 'Total Cholesterol', value: 224, unit: 'mg/dL', reference: '< 200', status: 'High' },
      { name: 'LDL Cholesterol', value: 148, unit: 'mg/dL', reference: '< 100', status: 'High' },
      { name: 'HDL Cholesterol', value: 51, unit: 'mg/dL', reference: '> 50', status: 'Normal' },
      { name: 'Triglycerides', value: 136, unit: 'mg/dL', reference: '< 150', status: 'Normal' },
      { name: 'HbA1c', value: 6.1, unit: '%', reference: '4.0 - 5.6', status: 'Borderline High' },
      { name: 'Fasting Glucose', value: 111, unit: 'mg/dL', reference: '70 - 99', status: 'High' },
    ]),
    JSON.stringify(['Total Cholesterol: 224 mg/dL', 'LDL Cholesterol: 148 mg/dL', 'HbA1c: 6.1%', 'Fasting Glucose: 111 mg/dL']),
    'Total Cholesterol 224 mg/dL, LDL 148 mg/dL, HDL 51 mg/dL, Triglycerides 136 mg/dL, HbA1c 6.1%, Fasting Glucose 111 mg/dL.',
  );

  db.prepare(
    `INSERT INTO medical_records (patient_id, uploaded_by_user_id, title, category, file_name, file_path, mime_type, file_size, notes, record_date)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    patientId,
    patUserId,
    'Resting 12-Lead ECG Evaluation',
    'ECG',
    'sample_ecg_summary.txt',
    'sample_ecg_summary.txt',
    'text/plain',
    18400,
    'Normal sinus rhythm at 68 bpm. No ST-T abnormalities.',
    '2026-09-22',
  );

  // Prescriptions & Medications
  const rx1 = db
    .prepare(
      `INSERT INTO prescriptions (patient_id, doctor_id, hospital_id, diagnosis, symptoms, observations, advice, follow_up_date, status, pharmacy_id)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'Active', ?)`,
    )
    .run(
      patientId,
      doctorId,
      hospitalId,
      'Mild Dyslipidemia & Pre-diabetes Management',
      'Asymptomatic; routine preventive metabolic follow-up.',
      'BP 118/76 mmHg, HR 68 bpm. LDL decreased by 24 mg/dL since May.',
      'Continue Mediterranean-style low-saturated-fat diet, 150 min/week aerobic exercise, and repeat fasting lipids in 12 weeks.',
      '2027-01-20',
      pharmacyId,
    );
  const rx1Id = Number(rx1.lastInsertRowid);
  db.prepare(
    `INSERT INTO medications (prescription_id, name, dosage, frequency, duration, instructions, dispensed_qty)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
  ).run(rx1Id, 'Atorvastatin', '20 mg', 'Once nightly', '90 days', 'Take in the evening; avoid grapefruit juice.', 0);
  db.prepare(
    `INSERT INTO medications (prescription_id, name, dosage, frequency, duration, instructions, dispensed_qty)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
  ).run(rx1Id, 'Metformin ER', '500 mg', 'Once daily with dinner', '90 days', 'Take with evening meal to minimize GI upset.', 0);

  // Medication Adherence Schedule
  db.prepare(
    `INSERT INTO medication_schedules (patient_id, medicine_name, dosage, schedule_time, adherence_status, last_taken_at, notes)
     VALUES (?, ?, ?, ?, 'Taken', datetime('now', '-6 hours'), ?)`,
  ).run(patientId, 'Atorvastatin', '20 mg', '21:00', 'Evening lipid control');
  db.prepare(
    `INSERT INTO medication_schedules (patient_id, medicine_name, dosage, schedule_time, adherence_status, last_taken_at, notes)
     VALUES (?, ?, ?, ?, 'Pending', NULL, ?)`,
  ).run(patientId, 'Metformin ER', '500 mg', '19:30', 'Take with dinner');
  db.prepare(
    `INSERT INTO medication_schedules (patient_id, medicine_name, dosage, schedule_time, adherence_status, last_taken_at, notes)
     VALUES (?, ?, ?, ?, 'Taken', datetime('now', '-10 hours'), ?)`,
  ).run(patientId, 'Vitamin D3', '2000 IU', '08:30', 'Morning supplement');

  // Appointments
  db.prepare(
    `INSERT INTO appointments (patient_id, doctor_id, hospital_id, scheduled_at, reason, status, notes)
     VALUES (?, ?, ?, ?, ?, 'Confirmed', ?)`,
  ).run(patientId, doctorId, hospitalId, '2026-12-22 10:30', 'Quarterly Metabolic & Lipid Follow-up', 'Bring home blood pressure log.');
  db.prepare(
    `INSERT INTO appointments (patient_id, doctor_id, hospital_id, scheduled_at, reason, status, notes)
     VALUES (?, ?, ?, ?, ?, 'Scheduled', ?)`,
  ).run(patientId, doctorId, hospitalId, '2027-01-20 11:00', 'Annual Preventive Cardiac Review', 'Repeat fasting lipid profile prior to visit.');

  // Consent Requests (1 Approved for Dr. Vance, 1 Pending from Dr. Kapoor)
  const consentExp = new Date(Date.now() + 1000 * 60 * 60 * 24 * 7).toISOString();
  db.prepare(
    `INSERT INTO consent_requests (patient_id, requester_user_id, requester_role, requester_name, purpose, scope, status, expires_at, responded_at)
     VALUES (?, ?, 'doctor', 'Dr. Eleanor Vance, MD', 'Ongoing preventive cardiology & lipid therapy monitoring', 'full_clinical', 'Approved', ?, datetime('now', '-3 days'))`,
  ).run(patientId, Number(docUser.lastInsertRowid), consentExp);

  db.prepare(
    `INSERT INTO consent_requests (patient_id, requester_user_id, requester_role, requester_name, purpose, scope, status, expires_at)
     VALUES (?, ?, 'doctor', 'Dr. Rohan Kapoor, MD', 'Endocrinology consultation review for HbA1c trend', 'lab_and_meds', 'Pending', ?)`,
  ).run(patientId, Number(doc2User.lastInsertRowid), consentExp);

  // Lab Requests
  db.prepare(
    `INSERT INTO lab_requests (patient_id, doctor_id, lab_id, test_name, priority, clinical_notes, status)
     VALUES (?, ?, ?, 'Comprehensive Thyroid Profile (TSH, Free T4)', 'Routine', 'Evaluate baseline thyroid status alongside lipid review.', 'Processing')`,
  ).run(patientId, doctorId, labId);

  db.prepare(
    `INSERT INTO lab_requests (patient_id, doctor_id, lab_id, test_name, priority, clinical_notes, status, report_record_id)
     VALUES (?, ?, ?, 'Lipid Panel & HbA1c', 'Routine', 'Quarterly follow-up fasting blood work.', 'Completed', ?)`,
  ).run(patientId, doctorId, labId, Number(rec1.lastInsertRowid));

  // Medical Timeline
  const timelineEvents = [
    ['Lab Report', 'Q4 Lipid & HbA1c Panel Published', 'LDL improved to 124 mg/dL; HbA1c reduced to 5.8%.', 'Apex Diagnostics & Genomics', '2026-11-18', `REC-${rec1.lastInsertRowid}`],
    ['Prescription', 'Metabolic Care Plan Updated', 'Prescribed Atorvastatin 20 mg & Metformin ER 500 mg for 90 days.', 'Dr. Eleanor Vance, MD', '2026-11-19', `RX-${rx1Id}`],
    ['Diagnostic', '12-Lead Resting ECG Completed', 'Normal sinus rhythm (68 bpm), no ischemic changes.', 'St. Jude Meridian Medical Center', '2026-09-22', 'ECG-2026-09'],
    ['Consultation', 'Preventive Cardiology Follow-up', 'Reviewed lifestyle adherence and scheduled Q4 fasting panel.', 'Dr. Eleanor Vance, MD', '2026-08-10', 'APT-2026-08'],
    ['Lab Report', 'Q2 Baseline Lipid & HbA1c Panel', 'Initial screening showed LDL 148 mg/dL and HbA1c 6.1%.', 'Apex Diagnostics & Genomics', '2026-05-14', `REC-${rec2.lastInsertRowid}`],
  ];
  for (const ev of timelineEvents) {
    db.prepare(
      `INSERT INTO medical_timeline (patient_id, event_type, title, description, provider_name, event_date, ref_id)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
    ).run(patientId, ev[0], ev[1], ev[2], ev[3], ev[4], ev[5]);
  }

  // Family Profiles
  db.prepare(
    `INSERT INTO family_profiles (patient_id, member_name, relationship, member_patient_uid, blood_group, consent_status)
     VALUES (?, 'Meera Sharma', 'Mother', 'MV-PAT-2026-4410', 'B+', 'Active')`,
  ).run(patientId);
  db.prepare(
    `INSERT INTO family_profiles (patient_id, member_name, relationship, member_patient_uid, blood_group, consent_status)
     VALUES (?, 'Aarav Sharma', 'Son', 'MV-PAT-2026-9923', 'O+', 'Active')`,
  ).run(patientId);

  // Notifications
  db.prepare(
    `INSERT INTO notifications (user_id, category, title, message) VALUES (?, 'consent', 'New Record Access Request', 'Dr. Rohan Kapoor, MD requested temporary read access to your lab reports and medications.')`,
  ).run(patUserId);
  db.prepare(
    `INSERT INTO notifications (user_id, category, title, message) VALUES (?, 'appointment', 'Upcoming Cardiology Appointment', 'Confirmed visit with Dr. Eleanor Vance, MD on 2026-12-22 at 10:30.')`,
  ).run(patUserId);
  db.prepare(
    `INSERT INTO notifications (user_id, category, title, message) VALUES (?, 'report', 'Q4 Blood Report Ready', 'Apex Diagnostics uploaded Comprehensive Lipid & HbA1c Panel (Q4) with AI insights.')`,
  ).run(patUserId);

  // Audit logs
  logAudit({
    actorUserId: Number(docUser.lastInsertRowid),
    actorName: 'Dr. Eleanor Vance, MD',
    actorRole: 'doctor',
    patientId,
    action: 'VIEW_MEDICAL_RECORD',
    resource: `MedicalRecord#${rec1.lastInsertRowid}`,
    details: 'Accessed Q4 Lipid & HbA1c report via approved consent.',
    consentVerified: true,
  });
  logAudit({
    actorUserId: Number(labUser.lastInsertRowid),
    actorName: 'Apex Diagnostics & Genomics',
    actorRole: 'laboratory',
    patientId,
    action: 'UPLOAD_LAB_REPORT',
    resource: `MedicalRecord#${rec1.lastInsertRowid}`,
    details: 'Published validated lab report to patient records and timeline.',
    consentVerified: true,
  });
  logAudit({
    actorUserId: patUserId,
    actorName: 'Ananya Sharma',
    actorRole: 'patient',
    patientId,
    action: 'APPROVE_CONSENT',
    resource: 'ConsentRequest#1',
    details: 'Approved clinical read access for Dr. Eleanor Vance, MD.',
    consentVerified: true,
  });
}
