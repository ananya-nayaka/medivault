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
  cleanupLegacyDemoSeed();
  resignMismatchedActiveQrTokens();
}

function ensurePersistentQrSecret(): void {
  const row = db.prepare(`SELECT value FROM system_settings WHERE key = 'qr_signing_secret'`).get() as { value: string } | undefined;
  if (row?.value && row.value.length >= 32) {
    setQrSigningSecret(row.value);
    return;
  }
  if (process.env.VERCEL) {
    return;
  }
  const generated = crypto.randomBytes(32).toString('hex');
  db.prepare(`INSERT OR REPLACE INTO system_settings (key, value) VALUES ('qr_signing_secret', ?)`).run(generated);
  setQrSigningSecret(generated);
}

function cleanupLegacyDemoSeed(): void {
  const done = db.prepare(`SELECT value FROM system_settings WHERE key = 'legacy_demo_cleaned_v1'`).get() as
    | { value: string }
    | undefined;
  if (done?.value === '1') return;

  const demoEmails = [
    'admin@stjudemeridian.org',
    'dr.vance@stjudemeridian.org',
    'dr.kapoor@stjudemeridian.org',
    'lab@apexdiagnostics.org',
    'rx@carepluspharmacy.org',
    'ananya.sharma@patient.medivault.org',
    'marcus.chen@patient.medivault.org',
  ];

  const placeholders = demoEmails.map(() => '?').join(', ');
  const demoUsers = db
    .prepare(`SELECT id FROM users WHERE email IN (${placeholders})`)
    .all(...demoEmails) as Array<{ id: number }>;

  if (demoUsers.length > 0) {
    const userIds = demoUsers.map((u) => u.id);
    const idPlaceholders = userIds.map(() => '?').join(', ');

    const patIds = (
      db.prepare(`SELECT id FROM patient_profiles WHERE user_id IN (${idPlaceholders})`).all(...userIds) as Array<{ id: number }>
    ).map((r) => r.id);

    if (patIds.length > 0) {
      const pPlaceholders = patIds.map(() => '?').join(', ');
      const rxIds = (
        db.prepare(`SELECT id FROM prescriptions WHERE patient_id IN (${pPlaceholders})`).all(...patIds) as Array<{ id: number }>
      ).map((r) => r.id);
      if (rxIds.length > 0) {
        const rxPlaceholders = rxIds.map(() => '?').join(', ');
        db.prepare(`DELETE FROM medications WHERE prescription_id IN (${rxPlaceholders})`).run(...rxIds);
      }
      db.prepare(`DELETE FROM lab_requests WHERE patient_id IN (${pPlaceholders})`).run(...patIds);
      db.prepare(`DELETE FROM prescriptions WHERE patient_id IN (${pPlaceholders})`).run(...patIds);
      db.prepare(`DELETE FROM appointments WHERE patient_id IN (${pPlaceholders})`).run(...patIds);
      db.prepare(`DELETE FROM consent_requests WHERE patient_id IN (${pPlaceholders})`).run(...patIds);
      db.prepare(`DELETE FROM report_analyses WHERE patient_id IN (${pPlaceholders})`).run(...patIds);
      db.prepare(`DELETE FROM medical_records WHERE patient_id IN (${pPlaceholders})`).run(...patIds);
      db.prepare(`DELETE FROM medical_timeline WHERE patient_id IN (${pPlaceholders})`).run(...patIds);
      db.prepare(`DELETE FROM medication_schedules WHERE patient_id IN (${pPlaceholders})`).run(...patIds);
      db.prepare(`DELETE FROM family_profiles WHERE patient_id IN (${pPlaceholders})`).run(...patIds);
      db.prepare(`DELETE FROM qr_tokens WHERE patient_id IN (${pPlaceholders})`).run(...patIds);
      db.prepare(`DELETE FROM emergency_profiles WHERE patient_id IN (${pPlaceholders})`).run(...patIds);
      db.prepare(`DELETE FROM patient_profiles WHERE id IN (${pPlaceholders})`).run(...patIds);
    }

    db.prepare(`DELETE FROM doctor_profiles WHERE user_id IN (${idPlaceholders})`).run(...userIds);
    db.prepare(`DELETE FROM hospitals WHERE user_id IN (${idPlaceholders})`).run(...userIds);
    db.prepare(`DELETE FROM laboratories WHERE user_id IN (${idPlaceholders})`).run(...userIds);
    db.prepare(`DELETE FROM pharmacies WHERE user_id IN (${idPlaceholders})`).run(...userIds);
    db.prepare(`DELETE FROM notifications WHERE user_id IN (${idPlaceholders})`).run(...userIds);
    db.prepare(`DELETE FROM audit_logs WHERE actor_user_id IN (${idPlaceholders})`).run(...userIds);
    db.prepare(`DELETE FROM users WHERE id IN (${idPlaceholders})`).run(...userIds);
  }

  db.prepare(`INSERT OR REPLACE INTO system_settings (key, value) VALUES ('legacy_demo_cleaned_v1', '1')`).run();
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
