import express, { type Request, type Response, type NextFunction } from 'express';
import multer from 'multer';
import path from 'node:path';
import fs from 'node:fs';
import crypto from 'node:crypto';
import QRCode from 'qrcode';
import { db, logAudit, DB_PATH } from './db.js';
import {
  hashPassword,
  verifyPassword,
  signSessionToken,
  verifySessionToken,
  signQrToken,
  verifyQrSignature,
  sealQrCardSummary,
  unsealQrCardSummary,
  resolveSafeUploadPath,
  generateSecureId,
  UPLOADS_DIR,
  BACKUPS_DIR,
  type SessionPayload,
} from './security.js';
import {
  analyzeMedicalReport,
  generateHealthSummary,
  checkDrugInteractions,
  askMedicalAssistant,
} from './ai.js';

interface AuthedRequest extends Request {
  auth?: SessionPayload & { fullName: string };
}

const ALLOWED_MIMES = new Set(['application/pdf', 'image/jpeg', 'image/png']);
const upload = multer({
  storage: multer.diskStorage({
    destination: (_req, _file, cb) => cb(null, UPLOADS_DIR),
    filename: (_req, file, cb) => {
      const ext = path.extname(file.originalname).toLowerCase() || '.bin';
      const safeExt = ['.pdf', '.jpg', '.jpeg', '.png'].includes(ext) ? ext : '.bin';
      cb(null, `rec-${Date.now()}-${crypto.randomBytes(6).toString('hex')}${safeExt}`);
    },
  }),
  limits: { fileSize: 10 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    if (!ALLOWED_MIMES.has(file.mimetype)) {
      cb(new Error('Only PDF, JPG, and PNG files up to 10 MB are allowed.'));
      return;
    }
    cb(null, true);
  },
});

function resolveOrHydrateSessionUser(
  payload: SessionPayload,
): { id: number; full_name: string; role: string; status: string } | null {
  let user = db.prepare(`SELECT id, full_name, role, status FROM users WHERE id = ?`).get(payload.userId) as
    | { id: number; full_name: string; role: string; status: string }
    | undefined;

  if (!user && payload.email) {
    user = db.prepare(`SELECT id, full_name, role, status FROM users WHERE email = ?`).get(payload.email.trim().toLowerCase()) as
      | { id: number; full_name: string; role: string; status: string }
      | undefined;
  }

  if (!user && process.env.VERCEL && payload.email) {
    const normalizedEmail = payload.email.trim().toLowerCase();
    const safeRole = ['patient', 'doctor', 'hospital', 'laboratory', 'pharmacy', 'super_admin'].includes(payload.role)
      ? payload.role
      : 'patient';
    const displayName = (payload.fullName || normalizedEmail.split('@')[0] || 'MediVault User').trim();
    const pwHash = hashPassword(crypto.randomBytes(24).toString('hex'));

    // Adopt any shadow patient record previously hydrated during cross-container QR verification
    const shadowPatient =
      safeRole === 'patient' && payload.patientUid
        ? (db
            .prepare(
              `SELECT pp.user_id FROM patient_profiles pp JOIN users u ON pp.user_id = u.id
               WHERE pp.patient_uid = ? AND u.email LIKE '%@vault.medivault.local'`,
            )
            .get(payload.patientUid) as { user_id: number } | undefined)
        : undefined;

    let hydratedUserId: number;
    if (shadowPatient) {
      db.prepare(`UPDATE users SET email = ?, password_hash = ?, full_name = ?, status = 'active' WHERE id = ?`).run(
        normalizedEmail,
        pwHash,
        displayName,
        shadowPatient.user_id,
      );
      hydratedUserId = shadowPatient.user_id;
    } else {
      const ins = db
        .prepare(`INSERT INTO users (email, password_hash, role, full_name, phone, status) VALUES (?, ?, ?, ?, '', 'active')`)
        .run(normalizedEmail, pwHash, safeRole, displayName);
      hydratedUserId = Number(ins.lastInsertRowid);
    }

    if (safeRole === 'patient' && !shadowPatient) {
      const uid = payload.patientUid || generateSecureId('MV-PAT-2026');
      const patRes = db
        .prepare(
          `INSERT INTO patient_profiles (user_id, patient_uid, blood_group, emergency_contact_name, emergency_contact_phone)
           VALUES (?, ?, ?, '', '')`,
        )
        .run(hydratedUserId, uid, payload.bloodGroup || 'O+');
      const patientId = Number(patRes.lastInsertRowid);
      db.prepare(
        `INSERT INTO emergency_profiles (patient_id, critical_instructions) VALUES (?, 'No critical emergency notes added yet.')`,
      ).run(patientId);
      const expIso = new Date(Date.now() + 1000 * 60 * 60 * 24 * 30).toISOString();
      const tokenId = generateSecureId('QR');
      const sig = signQrToken(tokenId, uid, 'standard', expIso);
      db.prepare(`INSERT INTO qr_tokens (patient_id, token_id, signature, mode, status, expires_at) VALUES (?, ?, ?, 'standard', 'active', ?)`).run(
        patientId,
        tokenId,
        sig,
        expIso,
      );
    } else if (safeRole === 'doctor') {
      db.prepare(
        `INSERT INTO doctor_profiles (user_id, license_number, specialization, department) VALUES (?, ?, 'Internal Medicine', 'General Medicine')`,
      ).run(hydratedUserId, generateSecureId('MD'));
    } else if (safeRole === 'hospital') {
      db.prepare(`INSERT INTO hospitals (user_id, name, registration_no, phone) VALUES (?, ?, ?, '')`).run(
        hydratedUserId,
        displayName,
        generateSecureId('HOSP'),
      );
    } else if (safeRole === 'laboratory') {
      db.prepare(`INSERT INTO laboratories (user_id, name, accreditation_no, phone) VALUES (?, ?, ?, '')`).run(
        hydratedUserId,
        displayName,
        generateSecureId('LAB'),
      );
    } else if (safeRole === 'pharmacy') {
      db.prepare(`INSERT INTO pharmacies (user_id, name, license_no, phone, inventory_json) VALUES (?, ?, ?, '', '[]')`).run(
        hydratedUserId,
        displayName,
        generateSecureId('RX'),
      );
    }

    user = db.prepare(`SELECT id, full_name, role, status FROM users WHERE id = ?`).get(hydratedUserId) as typeof user;
  }

  return user ?? null;
}

function requireAuth(req: AuthedRequest, res: Response, next: NextFunction): void {
  const header = req.headers.authorization || '';
  const token = header.startsWith('Bearer ') ? header.slice(7).trim() : '';
  if (!token) {
    res.status(401).json({ error: 'Authentication required.' });
    return;
  }
  const payload = verifySessionToken(token);
  if (!payload) {
    res.status(401).json({ error: 'Session expired or invalid. Please sign in again.' });
    return;
  }
  const user = resolveOrHydrateSessionUser(payload);
  if (!user || user.status !== 'active') {
    res.status(403).json({ error: 'Account is suspended or inactive.' });
    return;
  }
  req.auth = { ...payload, userId: user.id, role: user.role, fullName: user.full_name };
  next();
}

function requireRole(...roles: string[]) {
  return (req: AuthedRequest, res: Response, next: NextFunction): void => {
    if (!req.auth || !roles.includes(req.auth.role)) {
      res.status(403).json({ error: 'Access denied for your role.' });
      return;
    }
    next();
  };
}

function getPatientIdForUser(userId: number): number | null {
  const row = db.prepare(`SELECT id FROM patient_profiles WHERE user_id = ?`).get(userId) as { id: number } | undefined;
  return row ? row.id : null;
}

function hasActiveConsent(patientId: number, requesterUserId: number): boolean {
  const nowIso = new Date().toISOString();
  const row = db
    .prepare(
      `SELECT id FROM consent_requests
       WHERE patient_id = ? AND requester_user_id = ? AND status = 'Approved' AND expires_at > ?
       LIMIT 1`,
    )
    .get(patientId, requesterUserId, nowIso) as { id: number } | undefined;
  return Boolean(row);
}

function createNotification(userId: number, category: string, title: string, message: string): void {
  db.prepare(`INSERT INTO notifications (user_id, category, title, message) VALUES (?, ?, ?, ?)`).run(
    userId,
    category,
    title,
    message,
  );
}

export function createApiRouter(): express.Router {
  const router = express.Router();

  // ---------------- HEALTH & ADMIN BOOTSTRAP STATUS ----------------
  router.get('/auth/admin-setup-status', (_req, res) => {
    const admin = db.prepare(`SELECT id FROM users WHERE role = 'super_admin' LIMIT 1`).get();
    const envConfigured = Boolean(process.env.SUPER_ADMIN_EMAIL && process.env.SUPER_ADMIN_PASSWORD);
    res.json({ superAdminConfigured: Boolean(admin), envConfigured });
  });

  router.post('/auth/claim-super-admin', (req, res) => {
    const existing = db.prepare(`SELECT id FROM users WHERE role = 'super_admin' LIMIT 1`).get();
    if (existing) {
      res.status(409).json({ error: 'Super Administrator account has already been configured.' });
      return;
    }
    const { email, password, fullName } = req.body as { email?: string; password?: string; fullName?: string };
    if (!email || !password || password.length < 8) {
      res.status(400).json({ error: 'Valid email and password (minimum 8 characters) are required.' });
      return;
    }
    const normalizedEmail = email.trim().toLowerCase();
    const ownerName = (fullName || 'MediVault Owner').trim();
    const existingByEmail = db
      .prepare(`SELECT id, password_hash, role FROM users WHERE email = ?`)
      .get(normalizedEmail) as { id: number; password_hash: string; role: string } | undefined;

    let userId: number;
    if (existingByEmail) {
      if (!verifyPassword(password, existingByEmail.password_hash)) {
        res.status(409).json({
          error: 'This email is already registered. Enter its current password to claim Owner Admin, or sign in with Google (Owner Account).',
        });
        return;
      }
      db.prepare(`UPDATE users SET role = 'super_admin', full_name = ?, status = 'active' WHERE id = ?`).run(
        ownerName,
        existingByEmail.id,
      );
      userId = existingByEmail.id;
    } else {
      const pwHash = hashPassword(password);
      const result = db
        .prepare(
          `INSERT INTO users (email, password_hash, role, full_name, phone, status) VALUES (?, ?, 'super_admin', ?, '', 'active')`,
        )
        .run(normalizedEmail, pwHash, ownerName);
      userId = Number(result.lastInsertRowid);
    }

    const token = signSessionToken({ userId, role: 'super_admin', email: normalizedEmail, fullName: ownerName });
    logAudit({
      actorUserId: userId,
      actorName: ownerName,
      actorRole: 'super_admin',
      action: 'CLAIM_SUPER_ADMIN',
      resource: `User#${userId}`,
      details: 'Owner claimed initial Super Administrator access.',
      ipAddress: req.ip,
    });
    res.status(201).json({
      token,
      user: { id: userId, email: normalizedEmail, role: 'super_admin', full_name: ownerName, status: 'active' },
    });
  });

  // ---------------- AUTHENTICATION ----------------
  router.post('/auth/register', (req, res) => {
    const { email, password, fullName, phone, role, bloodGroup, orgName, licenseNo } = req.body as Record<string, string>;
    const allowedRoles = ['patient', 'doctor', 'hospital', 'laboratory', 'pharmacy'];
    if (!role || !allowedRoles.includes(role)) {
      res.status(400).json({ error: 'Invalid registration role. Super Admin registration is disabled.' });
      return;
    }
    if (!email || !password || !fullName || password.length < 8) {
      res.status(400).json({ error: 'Full name, email, and password (min 8 chars) are required.' });
      return;
    }
    const normalizedEmail = email.trim().toLowerCase();
    const dup = db.prepare(`SELECT id FROM users WHERE email = ?`).get(normalizedEmail);
    if (dup) {
      res.status(409).json({ error: 'An account with this email already exists.' });
      return;
    }

    const pwHash = hashPassword(password);
    const userInsert = db
      .prepare(`INSERT INTO users (email, password_hash, role, full_name, phone, status) VALUES (?, ?, ?, ?, ?, 'active')`)
      .run(normalizedEmail, pwHash, role, fullName.trim(), (phone || '').trim());
    const userId = Number(userInsert.lastInsertRowid);

    let registeredPatientUid = '';
    if (role === 'patient') {
      const uid = generateSecureId('MV-PAT-2026');
      registeredPatientUid = uid;
      const patRes = db
        .prepare(
          `INSERT INTO patient_profiles (user_id, patient_uid, blood_group, emergency_contact_name, emergency_contact_phone)
           VALUES (?, ?, ?, '', '')`,
        )
        .run(userId, uid, bloodGroup || 'O+');
      const patientId = Number(patRes.lastInsertRowid);
      db.prepare(`INSERT INTO emergency_profiles (patient_id, critical_instructions) VALUES (?, 'No critical emergency notes added yet.')`).run(
        patientId,
      );
      const expIso = new Date(Date.now() + 1000 * 60 * 60 * 24 * 30).toISOString();
      const tokenId = generateSecureId('QR');
      const sig = signQrToken(tokenId, uid, 'standard', expIso);
      db.prepare(`INSERT INTO qr_tokens (patient_id, token_id, signature, mode, status, expires_at) VALUES (?, ?, ?, 'standard', 'active', ?)`).run(
        patientId,
        tokenId,
        sig,
        expIso,
      );
    } else if (role === 'doctor') {
      db.prepare(
        `INSERT INTO doctor_profiles (user_id, license_number, specialization, department) VALUES (?, ?, ?, 'General Medicine')`,
      ).run(userId, licenseNo || generateSecureId('MD'), orgName || 'Internal Medicine');
    } else if (role === 'hospital') {
      db.prepare(`INSERT INTO hospitals (user_id, name, registration_no, phone) VALUES (?, ?, ?, ?)`).run(
        userId,
        orgName || fullName.trim(),
        licenseNo || generateSecureId('HOSP'),
        phone || '',
      );
    } else if (role === 'laboratory') {
      db.prepare(`INSERT INTO laboratories (user_id, name, accreditation_no, phone) VALUES (?, ?, ?, ?)`).run(
        userId,
        orgName || fullName.trim(),
        licenseNo || generateSecureId('LAB'),
        phone || '',
      );
    } else if (role === 'pharmacy') {
      db.prepare(`INSERT INTO pharmacies (user_id, name, license_no, phone, inventory_json) VALUES (?, ?, ?, ?, '[]')`).run(
        userId,
        orgName || fullName.trim(),
        licenseNo || generateSecureId('RX'),
        phone || '',
      );
    }

    const token = signSessionToken({
      userId,
      role,
      email: normalizedEmail,
      fullName: fullName.trim(),
      patientUid: registeredPatientUid || undefined,
      bloodGroup: role === 'patient' ? bloodGroup || 'O+' : undefined,
    });
    logAudit({
      actorUserId: userId,
      actorName: fullName.trim(),
      actorRole: role,
      action: 'REGISTER_ACCOUNT',
      resource: `User#${userId}`,
      details: `Registered new ${role} account.`,
      ipAddress: req.ip,
    });
    res.status(201).json({
      token,
      user: { id: userId, email: normalizedEmail, role, full_name: fullName.trim(), status: 'active' },
    });
  });

  router.post('/auth/login', (req, res) => {
    const { email, password, role } = req.body as { email?: string; password?: string; role?: string };
    if (!email || !password) {
      res.status(400).json({ error: 'Email and password are required.' });
      return;
    }
    const normalizedEmail = email.trim().toLowerCase();
    const user = db.prepare(`SELECT * FROM users WHERE email = ?`).get(normalizedEmail) as
      | { id: number; email: string; password_hash: string; role: string; full_name: string; status: string; avatar_url: string }
      | undefined;

    if (!user || !verifyPassword(password, user.password_hash)) {
      logAudit({
        actorUserId: null,
        actorName: normalizedEmail,
        actorRole: role || 'unknown',
        action: 'LOGIN_FAILED',
        resource: 'Auth',
        details: 'Invalid email or password.',
        ipAddress: req.ip,
      });
      res.status(401).json({ error: 'Invalid email or password.' });
      return;
    }
    if (role && user.role !== role) {
      res.status(403).json({ error: `This account is registered under the ${user.role.replace('_', ' ')} portal.` });
      return;
    }
    if (user.status !== 'active') {
      res.status(403).json({ error: `Account status is "${user.status}". Contact the Super Administrator.` });
      return;
    }

    db.prepare(`UPDATE users SET last_login = datetime('now') WHERE id = ?`).run(user.id);
    let loginPatUid = '';
    let loginBloodGroup = '';
    if (user.role === 'patient') {
      const pat = db.prepare(`SELECT patient_uid, blood_group FROM patient_profiles WHERE user_id = ?`).get(user.id) as
        | { patient_uid: string; blood_group: string }
        | undefined;
      loginPatUid = pat?.patient_uid || '';
      loginBloodGroup = pat?.blood_group || 'O+';
    }
    const token = signSessionToken({
      userId: user.id,
      role: user.role,
      email: user.email,
      fullName: user.full_name,
      patientUid: loginPatUid || undefined,
      bloodGroup: loginBloodGroup || undefined,
    });
    logAudit({
      actorUserId: user.id,
      actorName: user.full_name,
      actorRole: user.role,
      action: 'LOGIN_SUCCESS',
      resource: `User#${user.id}`,
      details: 'Signed in via credentials.',
      ipAddress: req.ip,
    });
    res.json({
      token,
      user: { id: user.id, email: user.email, role: user.role, full_name: user.full_name, status: user.status, avatar_url: user.avatar_url },
    });
  });

  // Google Sign-In (Firebase Auth) -> Verified Express Session Bridge
  router.post('/auth/firebase-google', async (req, res) => {
    try {
      const { idToken, role, orgName, licenseNo, bloodGroup } = req.body as {
        idToken?: string;
        role?: string;
        orgName?: string;
        licenseNo?: string;
        bloodGroup?: string;
      };
      if (!idToken || typeof idToken !== 'string') {
        res.status(400).json({ error: 'Firebase ID token is required.' });
        return;
      }

      let firebaseApiKey = process.env.FIREBASE_API_KEY || '';
      if (!firebaseApiKey) {
        const cfgPath = path.resolve(process.cwd(), 'firebase-applet-config.json');
        if (fs.existsSync(cfgPath)) {
          const cfg = JSON.parse(fs.readFileSync(cfgPath, 'utf8')) as { apiKey?: string };
          firebaseApiKey = cfg.apiKey || '';
        }
      }
      if (!firebaseApiKey) {
        res.status(500).json({ error: 'Firebase API key is not configured on the server.' });
        return;
      }

      const verifyRes = await fetch(
        `https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${encodeURIComponent(firebaseApiKey)}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ idToken }),
        },
      );
      if (!verifyRes.ok) {
        res.status(401).json({ error: 'Invalid or expired Google Firebase session.' });
        return;
      }
      const lookup = (await verifyRes.json()) as {
        users?: Array<{
          localId?: string;
          email?: string;
          emailVerified?: boolean;
          displayName?: string;
          photoUrl?: string;
        }>;
      };
      const fbAccount = lookup.users?.[0];
      if (!fbAccount?.email || !fbAccount.emailVerified) {
        res.status(401).json({ error: 'Google account email must be verified.' });
        return;
      }

      const normalizedEmail = fbAccount.email.trim().toLowerCase();
      const requestedRole = (role || 'patient').trim();
      const publicRoles = ['patient', 'doctor', 'hospital', 'laboratory', 'pharmacy'];

      let user = db.prepare(`SELECT * FROM users WHERE email = ?`).get(normalizedEmail) as
        | { id: number; email: string; role: string; full_name: string; status: string; avatar_url: string }
        | undefined;

      let newlyCreated = false;
      const allowedOwnerEmail = (process.env.SUPER_ADMIN_EMAIL || 'ananya.nayaka1212@gmail.com').trim().toLowerCase();
      if (user) {
        if (role && user.role !== requestedRole) {
          if (requestedRole === 'super_admin' && normalizedEmail === allowedOwnerEmail) {
            const existingOtherAdmin = db
              .prepare(`SELECT id FROM users WHERE role = 'super_admin' AND id != ? LIMIT 1`)
              .get(user.id);
            if (!existingOtherAdmin) {
              db.prepare(`UPDATE users SET role = 'super_admin', status = 'active' WHERE id = ?`).run(user.id);
              user.role = 'super_admin';
              user.status = 'active';
            } else {
              res.status(403).json({ error: 'Super Administrator is already configured under another account.' });
              return;
            }
          } else {
            res.status(403).json({
              error: `This Google email is already registered under the ${user.role.replace('_', ' ')} portal.`,
            });
            return;
          }
        }
        if (user.status !== 'active') {
          res.status(403).json({ error: `Account status is "${user.status}". Contact the Super Administrator.` });
          return;
        }
        db.prepare(`UPDATE users SET last_login = datetime('now'), avatar_url = COALESCE(NULLIF(avatar_url, ''), ?) WHERE id = ?`).run(
          fbAccount.photoUrl || '',
          user.id,
        );
      } else {
        if (requestedRole === 'super_admin') {
          const existingAdmin = db.prepare(`SELECT id FROM users WHERE role = 'super_admin' LIMIT 1`).get();
          if (existingAdmin || normalizedEmail !== allowedOwnerEmail) {
            res.status(403).json({ error: 'Super Administrator access is restricted to the platform owner.' });
            return;
          }
        } else if (!publicRoles.includes(requestedRole)) {
          res.status(400).json({ error: 'Invalid portal role requested.' });
          return;
        }

        newlyCreated = true;
        const displayName = (fbAccount.displayName || normalizedEmail.split('@')[0] || 'MediVault User').trim();
        const randomPwHash = hashPassword(crypto.randomBytes(24).toString('hex'));

        const deterministicPatUid =
          requestedRole === 'patient' && fbAccount.localId
            ? `MV-PAT-2026-${crypto.createHash('sha256').update(fbAccount.localId).digest('hex').slice(0, 12).toUpperCase()}`
            : '';

        const shadowPat =
          requestedRole === 'patient' && deterministicPatUid
            ? (db
                .prepare(
                  `SELECT pp.user_id FROM patient_profiles pp JOIN users u ON pp.user_id = u.id
                   WHERE pp.patient_uid = ? AND u.email LIKE '%@vault.medivault.local'`,
                )
                .get(deterministicPatUid) as { user_id: number } | undefined)
            : undefined;

        let userId: number;
        if (shadowPat) {
          db.prepare(
            `UPDATE users SET email = ?, password_hash = ?, full_name = ?, status = 'active', avatar_url = ? WHERE id = ?`,
          ).run(normalizedEmail, randomPwHash, displayName, fbAccount.photoUrl || '', shadowPat.user_id);
          userId = shadowPat.user_id;
        } else {
          const userIns = db
            .prepare(
              `INSERT INTO users (email, password_hash, role, full_name, phone, status, avatar_url)
               VALUES (?, ?, ?, ?, '', 'active', ?)`,
            )
            .run(normalizedEmail, randomPwHash, requestedRole, displayName, fbAccount.photoUrl || '');
          userId = Number(userIns.lastInsertRowid);
        }

        if (requestedRole === 'patient' && !shadowPat) {
          const uid = deterministicPatUid || generateSecureId('MV-PAT-2026');
          const patRes = db
            .prepare(
              `INSERT INTO patient_profiles (user_id, patient_uid, blood_group, emergency_contact_name, emergency_contact_phone, photo_url)
               VALUES (?, ?, ?, '', '', ?)`,
            )
            .run(userId, uid, bloodGroup || 'O+', fbAccount.photoUrl || '');
          const patientId = Number(patRes.lastInsertRowid);
          db.prepare(
            `INSERT INTO emergency_profiles (patient_id, critical_instructions) VALUES (?, 'No critical emergency notes added yet.')`,
          ).run(patientId);
          const expIso = new Date(Date.now() + 1000 * 60 * 60 * 24 * 30).toISOString();
          const tokenId = generateSecureId('QR');
          const sig = signQrToken(tokenId, uid, 'standard', expIso);
          db.prepare(
            `INSERT INTO qr_tokens (patient_id, token_id, signature, mode, status, expires_at) VALUES (?, ?, ?, 'standard', 'active', ?)`,
          ).run(patientId, tokenId, sig, expIso);
        } else if (requestedRole === 'doctor') {
          db.prepare(
            `INSERT INTO doctor_profiles (user_id, license_number, specialization, department) VALUES (?, ?, ?, 'General Medicine')`,
          ).run(userId, licenseNo || generateSecureId('MD'), orgName || 'Internal Medicine');
        } else if (requestedRole === 'hospital') {
          db.prepare(`INSERT INTO hospitals (user_id, name, registration_no, phone) VALUES (?, ?, ?, '')`).run(
            userId,
            orgName || displayName,
            licenseNo || generateSecureId('HOSP'),
          );
        } else if (requestedRole === 'laboratory') {
          db.prepare(`INSERT INTO laboratories (user_id, name, accreditation_no, phone) VALUES (?, ?, ?, '')`).run(
            userId,
            orgName || displayName,
            licenseNo || generateSecureId('LAB'),
          );
        } else if (requestedRole === 'pharmacy') {
          db.prepare(`INSERT INTO pharmacies (user_id, name, license_no, phone, inventory_json) VALUES (?, ?, ?, '', '[]')`).run(
            userId,
            orgName || displayName,
            licenseNo || generateSecureId('RX'),
          );
        }

        user = db.prepare(`SELECT * FROM users WHERE id = ?`).get(userId) as typeof user;
      }

      let patientUid = '';
      let patientBloodGroup = 'O+';
      if (user!.role === 'patient') {
        const pat = db
          .prepare(`SELECT patient_uid, blood_group FROM patient_profiles WHERE user_id = ?`)
          .get(user!.id) as { patient_uid: string; blood_group: string } | undefined;
        patientUid = pat?.patient_uid || '';
        patientBloodGroup = pat?.blood_group || 'O+';
      }
      const token = signSessionToken({
        userId: user!.id,
        role: user!.role,
        email: user!.email,
        fullName: user!.full_name,
        patientUid: patientUid || undefined,
        bloodGroup: user!.role === 'patient' ? patientBloodGroup : undefined,
      });

      logAudit({
        actorUserId: user!.id,
        actorName: user!.full_name,
        actorRole: user!.role,
        action: 'GOOGLE_FIREBASE_AUTH',
        resource: `User#${user!.id}`,
        details: newlyCreated ? 'Provisioned account via Firebase Google Sign-In.' : 'Signed in via Firebase Google Auth.',
        ipAddress: req.ip,
      });

      res.json({
        token,
        user: {
          id: user!.id,
          email: user!.email,
          role: user!.role,
          full_name: user!.full_name,
          status: user!.status,
          avatar_url: user!.avatar_url,
        },
        patientUid,
        bloodGroup: patientBloodGroup,
        newlyCreated,
      });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Google Firebase authentication failed.' });
    }
  });

  router.post('/auth/request-otp', (req, res) => {
    const { target, purpose } = req.body as { target?: string; purpose?: string };
    if (!target) {
      res.status(400).json({ error: 'Email or mobile number is required.' });
      return;
    }
    const code = String(crypto.randomInt(100000, 999999));
    const expiresAt = new Date(Date.now() + 10 * 60 * 1000).toISOString();
    db.prepare(`INSERT INTO otp_codes (target, code, purpose, expires_at) VALUES (?, ?, ?, ?)`).run(
      target.trim().toLowerCase(),
      code,
      purpose || 'password_reset',
      expiresAt,
    );
    const hasSmsProvider = Boolean(process.env.SMS_PROVIDER_API_KEY);
    // Integration hook: when SMS_PROVIDER_API_KEY is configured, dispatch via provider SDK here.
    res.json({
      message: hasSmsProvider ? 'OTP dispatched via SMS provider.' : 'Development mode: mock OTP generated.',
      devMockOtp: hasSmsProvider ? undefined : code,
      expiresAt,
    });
  });

  router.post('/auth/reset-password', (req, res) => {
    const { email, otp, newPassword } = req.body as { email?: string; otp?: string; newPassword?: string };
    if (!email || !otp || !newPassword || newPassword.length < 8) {
      res.status(400).json({ error: 'Email, 6-digit OTP, and new password (min 8 chars) are required.' });
      return;
    }
    const normalized = email.trim().toLowerCase();
    const record = db
      .prepare(`SELECT * FROM otp_codes WHERE target = ? AND code = ? AND used = 0 ORDER BY id DESC LIMIT 1`)
      .get(normalized, otp.trim()) as { id: number; expires_at: string } | undefined;
    if (!record || record.expires_at < new Date().toISOString()) {
      res.status(400).json({ error: 'OTP is invalid or expired.' });
      return;
    }
    const user = db.prepare(`SELECT id, full_name, role FROM users WHERE email = ?`).get(normalized) as
      | { id: number; full_name: string; role: string }
      | undefined;
    if (!user) {
      res.status(404).json({ error: 'No matching account found.' });
      return;
    }
    db.prepare(`UPDATE otp_codes SET used = 1 WHERE id = ?`).run(record.id);
    db.prepare(`UPDATE users SET password_hash = ? WHERE id = ?`).run(hashPassword(newPassword), user.id);
    logAudit({
      actorUserId: user.id,
      actorName: user.full_name,
      actorRole: user.role,
      action: 'PASSWORD_RESET',
      resource: `User#${user.id}`,
      details: 'Password reset verified via OTP.',
      ipAddress: req.ip,
    });
    res.json({ message: 'Password updated successfully. You can now sign in.' });
  });

  router.get('/auth/me', requireAuth, (req: AuthedRequest, res) => {
    const user = db
      .prepare(`SELECT id, email, role, full_name, phone, status, avatar_url, created_at, last_login FROM users WHERE id = ?`)
      .get(req.auth!.userId);
    const unreadNotifications = (
      db.prepare(`SELECT COUNT(*) as c FROM notifications WHERE user_id = ? AND is_read = 0`).get(req.auth!.userId) as { c: number }
    ).c;
    res.json({ user, unreadNotifications });
  });

  // ---------------- PATIENT PORTAL ----------------
  router.get('/patient/overview', requireAuth, requireRole('patient'), async (req: AuthedRequest, res) => {
    const patientId = getPatientIdForUser(req.auth!.userId);
    if (!patientId) {
      res.status(404).json({ error: 'Patient profile not found.' });
      return;
    }

    const profile = db
      .prepare(
        `SELECT p.*, u.full_name, u.email, u.phone, u.avatar_url
         FROM patient_profiles p JOIN users u ON p.user_id = u.id WHERE p.id = ?`,
      )
      .get(patientId) as Record<string, unknown>;

    const emergencyProfile = db.prepare(`SELECT * FROM emergency_profiles WHERE patient_id = ?`).get(patientId) as
      | {
          show_blood_group?: number;
          show_allergies?: number;
          show_conditions?: number;
          show_emergency_contact?: number;
        }
      | undefined;
    const activeQr = db
      .prepare(`SELECT * FROM qr_tokens WHERE patient_id = ? AND status = 'active' ORDER BY id DESC LIMIT 1`)
      .get(patientId) as { token_id: string; signature: string; mode: string; expires_at: string } | undefined;

    let qrDataUrl = '';
    let qrPayload = '';
    if (activeQr) {
      const isEm = activeQr.mode === 'emergency';
      const sealedRef = sealQrCardSummary({
        u: String(profile.patient_uid),
        n: String(profile.full_name || 'MediVault Patient'),
        b: isEm && emergencyProfile?.show_blood_group === 0 ? 'Restricted' : String(profile.blood_group || 'O+'),
        d: String(profile.dob || ''),
        g: String(profile.gender || ''),
        a: isEm && emergencyProfile?.show_allergies === 0 ? 'Restricted' : String(profile.allergies || ''),
        c: isEm && emergencyProfile?.show_conditions === 0 ? 'Restricted' : String(profile.chronic_conditions || ''),
        en: isEm && emergencyProfile?.show_emergency_contact === 0 ? 'Restricted' : String(profile.emergency_contact_name || ''),
        ep: isEm && emergencyProfile?.show_emergency_contact === 0 ? '' : String(profile.emergency_contact_phone || ''),
      });
      qrPayload = JSON.stringify({
        tokenId: activeQr.token_id,
        patientUid: String(profile.patient_uid),
        sig: activeQr.signature,
        mode: activeQr.mode,
        exp: activeQr.expires_at,
        ref: sealedRef,
      });
      qrDataUrl = await QRCode.toDataURL(qrPayload, {
        width: 380,
        margin: 4,
        errorCorrectionLevel: 'M',
        color: { dark: '#0F172A', light: '#FFFFFF' },
      });
    }

    const records = db
      .prepare(`SELECT * FROM medical_records WHERE patient_id = ? ORDER BY record_date DESC, id DESC`)
      .all(patientId);
    const analyses = db
      .prepare(`SELECT * FROM report_analyses WHERE patient_id = ? ORDER BY created_at DESC`)
      .all(patientId);
    const timeline = db
      .prepare(`SELECT * FROM medical_timeline WHERE patient_id = ? ORDER BY event_date DESC, id DESC`)
      .all(patientId);
    const appointments = db
      .prepare(
        `SELECT a.*, du.full_name as doctor_name, dp.specialization, h.name as hospital_name
         FROM appointments a
         JOIN doctor_profiles dp ON a.doctor_id = dp.id
         JOIN users du ON dp.user_id = du.id
         LEFT JOIN hospitals h ON a.hospital_id = h.id
         WHERE a.patient_id = ?
         ORDER BY a.scheduled_at DESC`,
      )
      .all(patientId);
    const consents = db
      .prepare(`SELECT * FROM consent_requests WHERE patient_id = ? ORDER BY created_at DESC`)
      .all(patientId);
    const prescriptions = db
      .prepare(
        `SELECT pr.*, du.full_name as doctor_name, ph.name as pharmacy_name
         FROM prescriptions pr
         JOIN doctor_profiles dp ON pr.doctor_id = dp.id
         JOIN users du ON dp.user_id = du.id
         LEFT JOIN pharmacies ph ON pr.pharmacy_id = ph.id
         WHERE pr.patient_id = ?
         ORDER BY pr.created_at DESC`,
      )
      .all(patientId) as Array<Record<string, unknown>>;

    for (const rx of prescriptions) {
      rx.medications = db.prepare(`SELECT * FROM medications WHERE prescription_id = ?`).all(Number(rx.id));
    }

    const schedules = db.prepare(`SELECT * FROM medication_schedules WHERE patient_id = ? ORDER BY schedule_time ASC`).all(patientId);
    const familyProfiles = db.prepare(`SELECT * FROM family_profiles WHERE patient_id = ? ORDER BY id DESC`).all(patientId);
    const notifications = db
      .prepare(`SELECT * FROM notifications WHERE user_id = ? ORDER BY created_at DESC LIMIT 20`)
      .all(req.auth!.userId);
    const accessLogs = db
      .prepare(`SELECT * FROM audit_logs WHERE patient_id = ? ORDER BY created_at DESC LIMIT 25`)
      .all(patientId);

    const doctors = db
      .prepare(
        `SELECT dp.id, u.full_name, dp.specialization, dp.hospital_id, h.name as hospital_name, dp.availability_status
         FROM doctor_profiles dp
         JOIN users u ON dp.user_id = u.id
         LEFT JOIN hospitals h ON dp.hospital_id = h.id
         WHERE u.status = 'active'`,
      )
      .all();

    res.json({
      profile,
      emergencyProfile,
      activeQr: activeQr ? { ...activeQr, qrDataUrl, qrPayload } : null,
      records,
      analyses,
      timeline,
      appointments,
      consents,
      prescriptions,
      schedules,
      familyProfiles,
      notifications,
      accessLogs,
      doctors,
    });
  });

  router.put('/patient/profile', requireAuth, requireRole('patient'), (req: AuthedRequest, res) => {
    const patientId = getPatientIdForUser(req.auth!.userId);
    if (!patientId) {
      res.status(404).json({ error: 'Patient profile not found.' });
      return;
    }
    const { blood_group, allergies, chronic_conditions, emergency_contact_name, emergency_contact_phone, address, dob, gender } =
      req.body as Record<string, string>;
    db.prepare(
      `UPDATE patient_profiles
       SET blood_group = ?, allergies = ?, chronic_conditions = ?, emergency_contact_name = ?, emergency_contact_phone = ?, address = ?, dob = ?, gender = ?
       WHERE id = ?`,
    ).run(
      blood_group || 'O+',
      allergies || '',
      chronic_conditions || '',
      emergency_contact_name || '',
      emergency_contact_phone || '',
      address || '',
      dob || '',
      gender || '',
      patientId,
    );
    logAudit({
      actorUserId: req.auth!.userId,
      actorName: req.auth!.fullName,
      actorRole: 'patient',
      patientId,
      action: 'UPDATE_PROFILE',
      resource: `PatientProfile#${patientId}`,
      details: 'Updated personal health and emergency contact profile.',
      consentVerified: true,
    });
    res.json({ message: 'Patient profile saved.' });
  });

  router.put('/patient/emergency-profile', requireAuth, requireRole('patient'), (req: AuthedRequest, res) => {
    const patientId = getPatientIdForUser(req.auth!.userId);
    if (!patientId) {
      res.status(404).json({ error: 'Patient profile not found.' });
      return;
    }
    const { show_blood_group, show_allergies, show_conditions, show_emergency_contact, critical_instructions } = req.body as {
      show_blood_group?: boolean;
      show_allergies?: boolean;
      show_conditions?: boolean;
      show_emergency_contact?: boolean;
      critical_instructions?: string;
    };
    db.prepare(
      `UPDATE emergency_profiles
       SET show_blood_group = ?, show_allergies = ?, show_conditions = ?, show_emergency_contact = ?, critical_instructions = ?
       WHERE patient_id = ?`,
    ).run(
      show_blood_group ? 1 : 0,
      show_allergies ? 1 : 0,
      show_conditions ? 1 : 0,
      show_emergency_contact ? 1 : 0,
      critical_instructions || '',
      patientId,
    );
    res.json({ message: 'Emergency QR visibility preferences updated.' });
  });

  router.post('/patient/records', requireAuth, requireRole('patient'), upload.single('file'), (req: AuthedRequest, res) => {
    const patientId = getPatientIdForUser(req.auth!.userId);
    if (!patientId) {
      res.status(404).json({ error: 'Patient profile not found.' });
      return;
    }
    const { title, category, notes, record_date } = req.body as Record<string, string>;
    if (!title || !category) {
      res.status(400).json({ error: 'Record title and category are required.' });
      return;
    }
    const file = req.file;
    if (!file) {
      res.status(400).json({ error: 'Please attach a PDF, JPG, or PNG file.' });
      return;
    }
    const recDate = record_date || new Date().toISOString().slice(0, 10);
    const ins = db
      .prepare(
        `INSERT INTO medical_records (patient_id, uploaded_by_user_id, title, category, file_name, file_path, mime_type, file_size, notes, record_date)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        patientId,
        req.auth!.userId,
        title.trim(),
        category.trim(),
        file.originalname,
        file.filename,
        file.mimetype,
        file.size,
        notes || '',
        recDate,
      );
    const recordId = Number(ins.lastInsertRowid);
    db.prepare(
      `INSERT INTO medical_timeline (patient_id, event_type, title, description, provider_name, event_date, ref_id)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
    ).run(patientId, category, title.trim(), notes || `Uploaded ${file.originalname}`, req.auth!.fullName, recDate, `REC-${recordId}`);
    logAudit({
      actorUserId: req.auth!.userId,
      actorName: req.auth!.fullName,
      actorRole: 'patient',
      patientId,
      action: 'UPLOAD_RECORD',
      resource: `MedicalRecord#${recordId}`,
      details: `Uploaded ${category}: ${title.trim()}`,
      consentVerified: true,
    });
    res.status(201).json({ id: recordId, message: 'Medical record uploaded successfully.' });
  });

  router.get('/records/:id/file', requireAuth, (req: AuthedRequest, res) => {
    const recordId = Number(req.params.id);
    const record = db.prepare(`SELECT * FROM medical_records WHERE id = ?`).get(recordId) as
      | {
          id: number;
          patient_id: number;
          title: string;
          category: string;
          file_name: string;
          file_path: string;
          mime_type: string;
          notes: string;
          record_date: string;
        }
      | undefined;
    if (!record) {
      res.status(404).json({ error: 'Record not found.' });
      return;
    }

    const callerPatientId = getPatientIdForUser(req.auth!.userId);
    const isOwner = callerPatientId === record.patient_id;
    const isSuperAdmin = req.auth!.role === 'super_admin';
    const hasConsent = hasActiveConsent(record.patient_id, req.auth!.userId);

    if (!isOwner && !isSuperAdmin && !hasConsent) {
      res.status(403).json({ error: 'Patient authorization required to access this file.' });
      return;
    }

    logAudit({
      actorUserId: req.auth!.userId,
      actorName: req.auth!.fullName,
      actorRole: req.auth!.role,
      patientId: record.patient_id,
      action: 'VIEW_RECORD_FILE',
      resource: `MedicalRecord#${record.id}`,
      details: `Viewed or downloaded ${record.title}`,
      consentVerified: isOwner || hasConsent,
    });

    const safePath = resolveSafeUploadPath(record.file_path);
    if (safePath && fs.existsSync(safePath)) {
      res.setHeader('Content-Type', record.mime_type);
      res.setHeader('Content-Disposition', `inline; filename="${path.basename(record.file_name)}"`);
      fs.createReadStream(safePath).pipe(res);
      return;
    }

    // Seeded sample clinical document fallback
    const analysis = db.prepare(`SELECT summary, raw_text FROM report_analyses WHERE record_id = ?`).get(record.id) as
      | { summary: string; raw_text: string }
      | undefined;
    res.setHeader('Content-Type', 'text/plain; charset=utf-8');
    res.send(
      `MEDIVAULT CLINICAL RECORD\nTitle: ${record.title}\nCategory: ${record.category}\nDate: ${record.record_date}\nNotes: ${record.notes}\n\n${
        analysis ? `Extracted Data: ${analysis.raw_text}\nAI Summary: ${analysis.summary}` : ''
      }`,
    );
  });

  router.delete('/patient/records/:id', requireAuth, requireRole('patient'), (req: AuthedRequest, res) => {
    const patientId = getPatientIdForUser(req.auth!.userId);
    const recordId = Number(req.params.id);
    const record = db.prepare(`SELECT * FROM medical_records WHERE id = ? AND patient_id = ?`).get(recordId, patientId) as
      | { id: number; file_path: string; title: string }
      | undefined;
    if (!record) {
      res.status(404).json({ error: 'Record not found.' });
      return;
    }
    const safePath = resolveSafeUploadPath(record.file_path);
    if (safePath && fs.existsSync(safePath)) {
      fs.unlinkSync(safePath);
    }
    db.prepare(`DELETE FROM medical_records WHERE id = ?`).run(record.id);
    logAudit({
      actorUserId: req.auth!.userId,
      actorName: req.auth!.fullName,
      actorRole: 'patient',
      patientId,
      action: 'DELETE_RECORD',
      resource: `MedicalRecord#${record.id}`,
      details: `Deleted record ${record.title}`,
      consentVerified: true,
    });
    res.json({ message: 'Record deleted.' });
  });

  router.post('/patient/appointments', requireAuth, requireRole('patient'), (req: AuthedRequest, res) => {
    const patientId = getPatientIdForUser(req.auth!.userId);
    if (!patientId) {
      res.status(404).json({ error: 'Patient profile not found.' });
      return;
    }
    const { doctorId, scheduledAt, reason, notes } = req.body as {
      doctorId?: number;
      scheduledAt?: string;
      reason?: string;
      notes?: string;
    };
    if (!doctorId || !scheduledAt || !reason) {
      res.status(400).json({ error: 'Doctor, date/time, and reason are required.' });
      return;
    }
    const doc = db.prepare(`SELECT id, user_id, hospital_id FROM doctor_profiles WHERE id = ?`).get(Number(doctorId)) as
      | { id: number; user_id: number; hospital_id: number | null }
      | undefined;
    if (!doc) {
      res.status(404).json({ error: 'Selected doctor not found.' });
      return;
    }
    const ins = db
      .prepare(
        `INSERT INTO appointments (patient_id, doctor_id, hospital_id, scheduled_at, reason, status, notes)
         VALUES (?, ?, ?, ?, ?, 'Scheduled', ?)`,
      )
      .run(patientId, doc.id, doc.hospital_id, scheduledAt, reason.trim(), notes || '');
    createNotification(
      doc.user_id,
      'appointment',
      'New Patient Appointment',
      `${req.auth!.fullName} booked an appointment for ${scheduledAt}: ${reason.trim()}.`,
    );
    res.status(201).json({ id: Number(ins.lastInsertRowid), message: 'Appointment scheduled.' });
  });

  router.patch('/patient/appointments/:id/cancel', requireAuth, requireRole('patient'), (req: AuthedRequest, res) => {
    const patientId = getPatientIdForUser(req.auth!.userId);
    const id = Number(req.params.id);
    const resUpd = db
      .prepare(`UPDATE appointments SET status = 'Cancelled' WHERE id = ? AND patient_id = ?`)
      .run(id, patientId);
    if (resUpd.changes === 0) {
      res.status(404).json({ error: 'Appointment not found.' });
      return;
    }
    res.json({ message: 'Appointment cancelled.' });
  });

  router.post('/patient/medications/schedule', requireAuth, requireRole('patient'), (req: AuthedRequest, res) => {
    const patientId = getPatientIdForUser(req.auth!.userId);
    const { medicine_name, dosage, schedule_time, notes } = req.body as Record<string, string>;
    if (!medicine_name || !dosage || !schedule_time) {
      res.status(400).json({ error: 'Medicine name, dosage, and time are required.' });
      return;
    }
    const ins = db
      .prepare(
        `INSERT INTO medication_schedules (patient_id, medicine_name, dosage, schedule_time, adherence_status, notes)
         VALUES (?, ?, ?, ?, 'Pending', ?)`,
      )
      .run(patientId, medicine_name.trim(), dosage.trim(), schedule_time.trim(), notes || '');
    res.status(201).json({ id: Number(ins.lastInsertRowid), message: 'Medication reminder added.' });
  });

  router.patch('/patient/medications/schedule/:id', requireAuth, requireRole('patient'), (req: AuthedRequest, res) => {
    const patientId = getPatientIdForUser(req.auth!.userId);
    const { adherence_status } = req.body as { adherence_status?: string };
    if (!adherence_status || !['Pending', 'Taken', 'Missed'].includes(adherence_status)) {
      res.status(400).json({ error: 'Invalid adherence status.' });
      return;
    }
    const lastTaken = adherence_status === 'Taken' ? new Date().toISOString() : null;
    db.prepare(`UPDATE medication_schedules SET adherence_status = ?, last_taken_at = ? WHERE id = ? AND patient_id = ?`).run(
      adherence_status,
      lastTaken,
      Number(req.params.id),
      patientId,
    );
    res.json({ message: `Marked as ${adherence_status}.` });
  });

  router.post('/patient/family', requireAuth, requireRole('patient'), (req: AuthedRequest, res) => {
    const patientId = getPatientIdForUser(req.auth!.userId);
    const { member_name, relationship, member_patient_uid, blood_group } = req.body as Record<string, string>;
    if (!member_name || !relationship || !member_patient_uid) {
      res.status(400).json({ error: 'Member name, relationship, and patient ID are required.' });
      return;
    }
    const ins = db
      .prepare(
        `INSERT INTO family_profiles (patient_id, member_name, relationship, member_patient_uid, blood_group, consent_status)
         VALUES (?, ?, ?, ?, ?, 'Active')`,
      )
      .run(patientId, member_name.trim(), relationship.trim(), member_patient_uid.trim(), blood_group || 'O+');
    res.status(201).json({ id: Number(ins.lastInsertRowid), message: 'Family profile linked.' });
  });

  router.patch('/patient/family/:id/toggle', requireAuth, requireRole('patient'), (req: AuthedRequest, res) => {
    const patientId = getPatientIdForUser(req.auth!.userId);
    const row = db.prepare(`SELECT id, consent_status FROM family_profiles WHERE id = ? AND patient_id = ?`).get(Number(req.params.id), patientId) as
      | { id: number; consent_status: string }
      | undefined;
    if (!row) {
      res.status(404).json({ error: 'Family profile not found.' });
      return;
    }
    const nextStatus = row.consent_status === 'Active' ? 'Revoked' : 'Active';
    db.prepare(`UPDATE family_profiles SET consent_status = ? WHERE id = ?`).run(nextStatus, row.id);
    res.json({ consent_status: nextStatus });
  });

  router.get('/patient/report-comparison', requireAuth, requireRole('patient'), (req: AuthedRequest, res) => {
    const patientId = getPatientIdForUser(req.auth!.userId);
    const rows = db
      .prepare(
        `SELECT ra.*, mr.title, mr.record_date
         FROM report_analyses ra
         JOIN medical_records mr ON ra.record_id = mr.id
         WHERE ra.patient_id = ?
         ORDER BY mr.record_date ASC`,
      )
      .all(patientId);
    res.json({ analyses: rows });
  });

  router.post('/patient/notifications/read-all', requireAuth, (req: AuthedRequest, res) => {
    db.prepare(`UPDATE notifications SET is_read = 1 WHERE user_id = ?`).run(req.auth!.userId);
    res.json({ message: 'All notifications marked as read.' });
  });

  // ---------------- SECURE QR & CONSENT SYSTEM ----------------
  router.post('/qr/rotate', requireAuth, requireRole('patient'), async (req: AuthedRequest, res) => {
    const patientId = getPatientIdForUser(req.auth!.userId);
    if (!patientId) {
      res.status(404).json({ error: 'Patient profile not found.' });
      return;
    }
    const { mode } = req.body as { mode?: string };
    const qrMode = mode === 'emergency' ? 'emergency' : 'standard';
    const profile = db
      .prepare(
        `SELECT pp.*, u.full_name
         FROM patient_profiles pp JOIN users u ON pp.user_id = u.id
         WHERE pp.id = ?`,
      )
      .get(patientId) as {
      patient_uid: string;
      full_name: string;
      blood_group: string;
      dob: string;
      gender: string;
      allergies: string;
      chronic_conditions: string;
      emergency_contact_name: string;
      emergency_contact_phone: string;
    };

    db.prepare(`UPDATE qr_tokens SET status = 'revoked', revoked_at = datetime('now') WHERE patient_id = ? AND status = 'active'`).run(
      patientId,
    );

    const tokenId = generateSecureId('QR');
    const expiresAt = new Date(Date.now() + 1000 * 60 * 60 * 24 * 30).toISOString();
    const signature = signQrToken(tokenId, profile.patient_uid, qrMode, expiresAt);
    db.prepare(`INSERT INTO qr_tokens (patient_id, token_id, signature, mode, status, expires_at) VALUES (?, ?, ?, ?, 'active', ?)`).run(
      patientId,
      tokenId,
      signature,
      qrMode,
      expiresAt,
    );

    const emergencyProfile = db.prepare(`SELECT * FROM emergency_profiles WHERE patient_id = ?`).get(patientId) as
      | {
          show_blood_group?: number;
          show_allergies?: number;
          show_conditions?: number;
          show_emergency_contact?: number;
        }
      | undefined;
    const isEm = qrMode === 'emergency';
    const sealedRef = sealQrCardSummary({
      u: profile.patient_uid,
      n: profile.full_name || req.auth!.fullName || 'MediVault Patient',
      b: isEm && emergencyProfile?.show_blood_group === 0 ? 'Restricted' : profile.blood_group || 'O+',
      d: profile.dob || '',
      g: profile.gender || '',
      a: isEm && emergencyProfile?.show_allergies === 0 ? 'Restricted' : profile.allergies || '',
      c: isEm && emergencyProfile?.show_conditions === 0 ? 'Restricted' : profile.chronic_conditions || '',
      en: isEm && emergencyProfile?.show_emergency_contact === 0 ? 'Restricted' : profile.emergency_contact_name || '',
      ep: isEm && emergencyProfile?.show_emergency_contact === 0 ? '' : profile.emergency_contact_phone || '',
    });
    const payload = JSON.stringify({ tokenId, patientUid: profile.patient_uid, sig: signature, mode: qrMode, exp: expiresAt, ref: sealedRef });
    const qrDataUrl = await QRCode.toDataURL(payload, {
      width: 380,
      margin: 4,
      errorCorrectionLevel: 'M',
      color: { dark: '#0F172A', light: '#FFFFFF' },
    });
    logAudit({
      actorUserId: req.auth!.userId,
      actorName: req.auth!.fullName,
      actorRole: 'patient',
      patientId,
      action: 'ROTATE_QR_TOKEN',
      resource: tokenId,
      details: `Issued new signed ${qrMode} QR token; prior active tokens revoked.`,
      consentVerified: true,
    });
    res.json({ token_id: tokenId, signature, mode: qrMode, expires_at: expiresAt, qrDataUrl, qrPayload: payload });
  });

  router.post('/qr/revoke', requireAuth, requireRole('patient'), (req: AuthedRequest, res) => {
    const patientId = getPatientIdForUser(req.auth!.userId);
    db.prepare(`UPDATE qr_tokens SET status = 'revoked', revoked_at = datetime('now') WHERE patient_id = ? AND status = 'active'`).run(
      patientId,
    );
    logAudit({
      actorUserId: req.auth!.userId,
      actorName: req.auth!.fullName,
      actorRole: 'patient',
      patientId,
      action: 'REVOKE_QR_TOKEN',
      resource: 'ActiveQR',
      details: 'Patient manually revoked active QR tokens.',
      consentVerified: true,
    });
    res.json({ message: 'Active QR code revoked.' });
  });

  router.post('/qr/verify', (req, res) => {
    const { rawPayload, tokenId: directTokenId, sig: directSig, mode: requestedMode } = req.body as {
      rawPayload?: string;
      tokenId?: string;
      sig?: string;
      mode?: string;
    };

    let tokenId = (directTokenId || '').trim();
    let sig = (directSig || '').trim();
    let patientUidLookup = '';
    let embeddedPatientUid = '';
    let embeddedExp = '';
    let embeddedMode = '';
    let embeddedRef = '';

    if (rawPayload) {
      const trimmed = rawPayload.trim();
      try {
        const parsed = JSON.parse(trimmed) as {
          tokenId?: string;
          sig?: string;
          patientUid?: string;
          exp?: string;
          mode?: string;
          ref?: string;
        };
        tokenId = (parsed.tokenId || '').trim();
        sig = (parsed.sig || '').trim();
        embeddedExp = (parsed.exp || '').trim();
        embeddedMode = (parsed.mode || '').trim();
        embeddedRef = (parsed.ref || '').trim();
        if (parsed.patientUid) {
          embeddedPatientUid = parsed.patientUid.trim().toUpperCase();
          if (!tokenId) patientUidLookup = embeddedPatientUid;
        }
      } catch {
        if (/^https?:\/\//i.test(trimmed)) {
          try {
            const url = new URL(trimmed);
            tokenId = (url.searchParams.get('tokenId') || '').trim();
            sig = (url.searchParams.get('sig') || '').trim();
            embeddedExp = (url.searchParams.get('exp') || '').trim();
            embeddedMode = (url.searchParams.get('mode') || '').trim();
            embeddedRef = (url.searchParams.get('ref') || '').trim();
            const urlUid = (url.searchParams.get('patientUid') || '').trim();
            if (urlUid) {
              embeddedPatientUid = urlUid.toUpperCase();
              if (!tokenId) patientUidLookup = embeddedPatientUid;
            }
          } catch {
            tokenId = trimmed;
          }
        } else {
          const patMatch = trimmed.match(/\b(MV-PAT-[A-Z0-9-]+)\b/i);
          const qrMatch = trimmed.match(/\b(QR-[A-Z0-9-]+)\b/i);
          if (qrMatch) {
            tokenId = qrMatch[1].toUpperCase();
            if (patMatch) embeddedPatientUid = patMatch[1].toUpperCase();
          } else if (patMatch) {
            patientUidLookup = patMatch[1].toUpperCase();
          } else {
            tokenId = trimmed;
          }
        }
      }
    }

    if (tokenId && /^QR-/i.test(tokenId)) {
      tokenId = tokenId.toUpperCase();
    }

    if (!tokenId && !patientUidLookup) {
      res.status(400).json({ error: 'QR token reference or Patient ID is missing.' });
      return;
    }

    type TokenRow = {
      id: number;
      patient_id: number;
      patient_user_id: number;
      token_id: string;
      signature: string;
      mode: string;
      status: string;
      expires_at: string;
      patient_uid: string;
      dob: string;
      gender: string;
      blood_group: string;
      allergies: string;
      chronic_conditions: string;
      emergency_contact_name: string;
      emergency_contact_phone: string;
      full_name: string;
    };

    const baseSelect = `SELECT qt.*, pp.patient_uid, pp.dob, pp.gender, pp.blood_group, pp.allergies, pp.chronic_conditions,
              pp.emergency_contact_name, pp.emergency_contact_phone, u.full_name, u.id as patient_user_id
       FROM qr_tokens qt
       JOIN patient_profiles pp ON qt.patient_id = pp.id
       JOIN users u ON pp.user_id = u.id`;

    let tokenRow = (
      tokenId
        ? db.prepare(`${baseSelect} WHERE qt.token_id = ?`).get(tokenId)
        : db.prepare(`${baseSelect} WHERE pp.patient_uid = ? AND qt.status = 'active' ORDER BY qt.id DESC LIMIT 1`).get(patientUidLookup)
    ) as TokenRow | undefined;

    // Cross-instance stateless cryptographic fallback when QR token includes exp + patientUid + valid HMAC signature
    if (!tokenRow && tokenId && embeddedPatientUid && sig && embeddedExp) {
      const normalizedMode = embeddedMode === 'emergency' ? 'emergency' : 'standard';
      if (embeddedExp < new Date().toISOString()) {
        res.status(403).json({ error: 'QR token has expired.' });
        return;
      }
      if (verifyQrSignature(tokenId, embeddedPatientUid, normalizedMode, embeddedExp, sig)) {
        const unsealed = embeddedRef ? unsealQrCardSummary(embeddedRef) : null;
        const card = unsealed && unsealed.u.toUpperCase() === embeddedPatientUid ? unsealed : null;
        let pat = db
          .prepare(
            `SELECT pp.*, u.full_name, u.email as user_email, u.id as patient_user_id
             FROM patient_profiles pp JOIN users u ON pp.user_id = u.id
             WHERE pp.patient_uid = ?`,
          )
          .get(embeddedPatientUid) as
          | {
              id: number;
              user_id: number;
              patient_user_id: number;
              user_email: string;
              patient_uid: string;
              dob: string;
              gender: string;
              blood_group: string;
              allergies: string;
              chronic_conditions: string;
              emergency_contact_name: string;
              emergency_contact_phone: string;
              full_name: string;
            }
          | undefined;

        if (!pat) {
          const shadowEmail = `patient-${embeddedPatientUid.toLowerCase()}@vault.medivault.local`;
          const existingShadow = db.prepare(`SELECT id FROM users WHERE email = ?`).get(shadowEmail) as
            | { id: number }
            | undefined;
          let shadowUserId = existingShadow?.id;
          if (!shadowUserId) {
            const insUser = db
              .prepare(
                `INSERT INTO users (email, password_hash, role, full_name, phone, status)
                 VALUES (?, ?, 'patient', ?, '', 'active')`,
              )
              .run(shadowEmail, hashPassword(crypto.randomBytes(24).toString('hex')), card?.n || 'Verified MediVault Patient');
            shadowUserId = Number(insUser.lastInsertRowid);
          }
          const insPat = db
            .prepare(
              `INSERT INTO patient_profiles (
                 user_id, patient_uid, dob, gender, blood_group, allergies, chronic_conditions,
                 emergency_contact_name, emergency_contact_phone
               ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            )
            .run(
              shadowUserId,
              embeddedPatientUid,
              card?.d || '',
              card?.g || '',
              card?.b || 'On File',
              card?.a || '',
              card?.c || '',
              card?.en || '',
              card?.ep || '',
            );
          const newPatId = Number(insPat.lastInsertRowid);
          db.prepare(
            `INSERT INTO emergency_profiles (patient_id, critical_instructions)
             VALUES (?, 'Verified via cryptographic Smart Health QR card.')`,
          ).run(newPatId);
          pat = db
            .prepare(
              `SELECT pp.*, u.full_name, u.email as user_email, u.id as patient_user_id
               FROM patient_profiles pp JOIN users u ON pp.user_id = u.id
               WHERE pp.id = ?`,
            )
            .get(newPatId) as typeof pat;
        } else if (card && pat.user_email.endsWith('@vault.medivault.local')) {
          db.prepare(`UPDATE users SET full_name = ? WHERE id = ?`).run(card.n, pat.patient_user_id);
          db.prepare(
            `UPDATE patient_profiles
             SET dob = ?, gender = ?, blood_group = ?, allergies = ?, chronic_conditions = ?,
                 emergency_contact_name = ?, emergency_contact_phone = ?
             WHERE id = ?`,
          ).run(
            card.d || '',
            card.g || '',
            card.b || pat.blood_group || 'O+',
            card.a || '',
            card.c || '',
            card.en || '',
            card.ep || '',
            pat.id,
          );
        }

        if (pat) {
          db.prepare(
            `INSERT OR IGNORE INTO qr_tokens (patient_id, token_id, signature, mode, status, expires_at)
             VALUES (?, ?, ?, ?, 'active', ?)`,
          ).run(pat.id, tokenId, sig, normalizedMode, embeddedExp);
          tokenRow = db.prepare(`${baseSelect} WHERE qt.token_id = ?`).get(tokenId) as TokenRow | undefined;
        }
      }
    }

    if (!tokenRow) {
      const patientExistsInVault = embeddedPatientUid
        ? Boolean(
            db
              .prepare(
                `SELECT pp.id FROM patient_profiles pp
                 JOIN qr_tokens qt ON qt.patient_id = pp.id
                 WHERE pp.patient_uid = ? AND qt.status = 'active' LIMIT 1`,
              )
              .get(embeddedPatientUid),
          )
        : false;
      const msg = tokenId
        ? patientExistsInVault
          ? `QR token (${tokenId}) is no longer active. Verify using Patient ID (${embeddedPatientUid}) or re-download the patient's current QR PNG.`
          : sig
          ? `QR token (${tokenId}) was issued in an earlier session or deployment and is not in this active vault. Ask the patient${embeddedPatientUid ? ` (${embeddedPatientUid})` : ''} to open Digital Health Card, refresh/rotate their QR, and scan the updated QR PNG.`
          : `QR token (${tokenId}) was not found in the active vault. Scan the patient's full QR PNG image or paste the complete QR payload.`
        : `No active QR card found for Patient ID ${patientUidLookup}. Ensure the patient has an active QR card in this environment.`;
      res.status(404).json({
        error: msg,
        suggestedPatientUid: patientExistsInVault ? embeddedPatientUid : undefined,
      });
      return;
    }
    if (tokenRow.status !== 'active') {
      res.status(403).json({ error: `QR token has been ${tokenRow.status}.` });
      return;
    }
    if (tokenRow.expires_at < new Date().toISOString()) {
      db.prepare(`UPDATE qr_tokens SET status = 'expired' WHERE id = ?`).run(tokenRow.id);
      res.status(403).json({ error: 'QR token has expired.' });
      return;
    }
    const sigToVerify = sig || tokenRow.signature;
    if (!verifyQrSignature(tokenRow.token_id, tokenRow.patient_uid, tokenRow.mode, tokenRow.expires_at, sigToVerify)) {
      res.status(403).json({ error: 'QR cryptographic signature verification failed.' });
      return;
    }

    // Check caller authentication if header provided
    const authHeader = req.headers.authorization || '';
    const bearer = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
    const caller = bearer ? verifySessionToken(bearer) : null;

    const em = db.prepare(`SELECT * FROM emergency_profiles WHERE patient_id = ?`).get(tokenRow.patient_id) as
      | {
          show_blood_group: number;
          show_allergies: number;
          show_conditions: number;
          show_emergency_contact: number;
          critical_instructions: string;
        }
      | undefined;

    const emergencySubset = {
      patient_uid: tokenRow.patient_uid,
      full_name: tokenRow.full_name,
      dob: tokenRow.dob || 'Not recorded',
      gender: tokenRow.gender || 'Not specified',
      blood_group: em?.show_blood_group ? tokenRow.blood_group : 'Restricted',
      allergies: em?.show_allergies ? tokenRow.allergies || 'None recorded' : 'Restricted',
      chronic_conditions: em?.show_conditions ? tokenRow.chronic_conditions || 'None recorded' : 'Restricted',
      emergency_contact: em?.show_emergency_contact
        ? `${tokenRow.emergency_contact_name || 'Not set'}${tokenRow.emergency_contact_phone ? ` (${tokenRow.emergency_contact_phone})` : ''}`
        : 'Restricted',
      critical_instructions: em?.critical_instructions || '',
      qr_mode: tokenRow.mode,
      token_id: tokenRow.token_id,
    };

    // Emergency Mode: ONLY patient-approved emergency subset, NEVER complete records
    if (requestedMode === 'emergency' || tokenRow.mode === 'emergency' || !caller) {
      logAudit({
        actorUserId: caller?.userId ?? null,
        actorName: caller ? caller.email : 'Emergency Responder / Unauthenticated Scan',
        actorRole: caller ? caller.role : 'emergency_scan',
        patientId: tokenRow.patient_id,
        action: 'QR_EMERGENCY_VERIFY',
        resource: tokenRow.token_id,
        details: 'Verified QR in Emergency Profile mode (limited fields only).',
        consentVerified: false,
        ipAddress: req.ip,
      });
      res.json({
        verified: true,
        accessLevel: 'emergency_only',
        patient: emergencySubset,
      });
      return;
    }

    const hydratedCaller = resolveOrHydrateSessionUser(caller);
    const callerUser = hydratedCaller && hydratedCaller.status === 'active' ? hydratedCaller : undefined;

    if (!callerUser) {
      res.status(401).json({ error: 'Authenticated user account not found.' });
      return;
    }

    const consented =
      callerUser.id === tokenRow.patient_user_id ||
      callerUser.role === 'super_admin' ||
      hasActiveConsent(tokenRow.patient_id, callerUser.id);

    if (!consented) {
      // Automatically create pending consent request if none exists
      const pending = db
        .prepare(
          `SELECT id FROM consent_requests WHERE patient_id = ? AND requester_user_id = ? AND status = 'Pending' LIMIT 1`,
        )
        .get(tokenRow.patient_id, callerUser.id) as { id: number } | undefined;

      let reqId = pending?.id;
      if (!reqId) {
        const exp = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString();
        const ins = db
          .prepare(
            `INSERT INTO consent_requests (patient_id, requester_user_id, requester_role, requester_name, purpose, scope, status, expires_at)
             VALUES (?, ?, ?, ?, 'QR Scan Clinical Access Verification', 'full_clinical', 'Pending', ?)`,
          )
          .run(tokenRow.patient_id, callerUser.id, callerUser.role, callerUser.full_name, exp);
        reqId = Number(ins.lastInsertRowid);
        createNotification(
          tokenRow.patient_user_id,
          'consent',
          'QR Access Request',
          `${callerUser.full_name} scanned your Health QR Card and requested access to your clinical records.`,
        );
      }
      logAudit({
        actorUserId: callerUser.id,
        actorName: callerUser.full_name,
        actorRole: callerUser.role,
        patientId: tokenRow.patient_id,
        action: 'QR_SCAN_CONSENT_REQUESTED',
        resource: tokenRow.token_id,
        details: 'QR signature valid; waiting for patient consent approval.',
        consentVerified: false,
        ipAddress: req.ip,
      });
      res.json({
        verified: true,
        accessLevel: 'consent_required',
        consentRequestId: reqId,
        patient: {
          id: tokenRow.patient_id,
          ...emergencySubset,
        },
      });
      return;
    }

    const recordsCount = (
      db.prepare(`SELECT COUNT(*) as c FROM medical_records WHERE patient_id = ?`).get(tokenRow.patient_id) as { c: number }
    ).c;
    const rxCount = (
      db.prepare(`SELECT COUNT(*) as c FROM prescriptions WHERE patient_id = ? AND status = 'Active'`).get(tokenRow.patient_id) as { c: number }
    ).c;
    const latestRecord = db
      .prepare(`SELECT title, category, record_date FROM medical_records WHERE patient_id = ? ORDER BY record_date DESC, id DESC LIMIT 1`)
      .get(tokenRow.patient_id) as { title: string; category: string; record_date: string } | undefined;

    logAudit({
      actorUserId: callerUser.id,
      actorName: callerUser.full_name,
      actorRole: callerUser.role,
      patientId: tokenRow.patient_id,
      action: 'QR_SCAN_AUTHORIZED',
      resource: tokenRow.token_id,
      details: 'QR verified and active patient consent confirmed.',
      consentVerified: true,
      ipAddress: req.ip,
    });
    res.json({
      verified: true,
      accessLevel: 'authorized',
      patient: {
        id: tokenRow.patient_id,
        patient_uid: tokenRow.patient_uid,
        full_name: tokenRow.full_name,
        dob: tokenRow.dob || 'Not recorded',
        gender: tokenRow.gender || 'Not specified',
        blood_group: tokenRow.blood_group,
        allergies: tokenRow.allergies || 'None recorded',
        chronic_conditions: tokenRow.chronic_conditions || 'None recorded',
        emergency_contact: `${tokenRow.emergency_contact_name || 'Not set'}${tokenRow.emergency_contact_phone ? ` (${tokenRow.emergency_contact_phone})` : ''}`,
        records_count: recordsCount,
        active_prescriptions_count: rxCount,
        latest_record: latestRecord ? `${latestRecord.title} (${latestRecord.record_date})` : 'None yet',
        qr_mode: tokenRow.mode,
        token_id: tokenRow.token_id,
      },
    });
  });

  router.post('/consent/request', requireAuth, requireRole('doctor', 'hospital', 'pharmacy', 'laboratory'), (req: AuthedRequest, res) => {
    const { patientUid, purpose, scope, patientSummary } = req.body as {
      patientUid?: string;
      purpose?: string;
      scope?: string;
      patientSummary?: { fullName?: string; bloodGroup?: string; allergies?: string; emergencyContact?: string };
    };
    if (!patientUid) {
      res.status(400).json({ error: 'Patient ID is required.' });
      return;
    }
    const cleanUid = patientUid.trim().toUpperCase();
    let patient = db
      .prepare(`SELECT id, user_id, patient_uid FROM patient_profiles WHERE patient_uid = ?`)
      .get(cleanUid) as { id: number; user_id: number; patient_uid: string } | undefined;
    if (!patient && patientSummary && /^MV-PAT-[A-Z0-9-]+$/i.test(cleanUid)) {
      const shadowEmail = `patient-${cleanUid.toLowerCase()}@vault.medivault.local`;
      const existingShadow = db.prepare(`SELECT id FROM users WHERE email = ?`).get(shadowEmail) as { id: number } | undefined;
      let shadowUserId = existingShadow?.id;
      if (!shadowUserId) {
        const insUser = db
          .prepare(
            `INSERT INTO users (email, password_hash, role, full_name, phone, status)
             VALUES (?, ?, 'patient', ?, '', 'active')`,
          )
          .run(
            shadowEmail,
            hashPassword(crypto.randomBytes(24).toString('hex')),
            (patientSummary.fullName || 'MediVault Patient').slice(0, 120),
          );
        shadowUserId = Number(insUser.lastInsertRowid);
      }
      const insPat = db
        .prepare(
          `INSERT INTO patient_profiles (
             user_id, patient_uid, blood_group, allergies, emergency_contact_name
           ) VALUES (?, ?, ?, ?, ?)`,
        )
        .run(
          shadowUserId,
          cleanUid,
          (patientSummary.bloodGroup || 'O+').slice(0, 8),
          (patientSummary.allergies || '').slice(0, 400),
          (patientSummary.emergencyContact || '').slice(0, 160),
        );
      const newPatId = Number(insPat.lastInsertRowid);
      db.prepare(
        `INSERT INTO emergency_profiles (patient_id, critical_instructions)
         VALUES (?, 'Synced from Cloud Firestore QR verification.')`,
      ).run(newPatId);
      patient = { id: newPatId, user_id: shadowUserId, patient_uid: cleanUid };
    }
    if (!patient) {
      res.status(404).json({ error: 'Patient ID not found.' });
      return;
    }
    const exp = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString();
    const ins = db
      .prepare(
        `INSERT INTO consent_requests (patient_id, requester_user_id, requester_role, requester_name, purpose, scope, status, expires_at)
         VALUES (?, ?, ?, ?, ?, ?, 'Pending', ?)`,
      )
      .run(
        patient.id,
        req.auth!.userId,
        req.auth!.role,
        req.auth!.fullName,
        purpose || 'Clinical record consultation & treatment review',
        scope || 'full_clinical',
        exp,
      );
    createNotification(
      patient.user_id,
      'consent',
      'New Clinical Access Request',
      `${req.auth!.fullName} (${req.auth!.role}) requested access: ${purpose || 'Clinical review'}.`,
    );
    logAudit({
      actorUserId: req.auth!.userId,
      actorName: req.auth!.fullName,
      actorRole: req.auth!.role,
      patientId: patient.id,
      action: 'REQUEST_CONSENT',
      resource: `ConsentRequest#${ins.lastInsertRowid}`,
      details: purpose || 'Clinical review',
      consentVerified: false,
    });
    res.status(201).json({ id: Number(ins.lastInsertRowid), message: 'Consent request sent to patient.' });
  });

  router.patch('/consent/:id', requireAuth, requireRole('patient'), (req: AuthedRequest, res) => {
    const patientId = getPatientIdForUser(req.auth!.userId);
    const id = Number(req.params.id);
    const { decision } = req.body as { decision?: string };
    if (!decision || !['Approved', 'Rejected', 'Revoked'].includes(decision)) {
      res.status(400).json({ error: 'Decision must be Approved, Rejected, or Revoked.' });
      return;
    }
    const existing = db.prepare(`SELECT * FROM consent_requests WHERE id = ? AND patient_id = ?`).get(id, patientId) as
      | { id: number; requester_user_id: number; requester_name: string }
      | undefined;
    if (!existing) {
      res.status(404).json({ error: 'Consent request not found.' });
      return;
    }
    db.prepare(`UPDATE consent_requests SET status = ?, responded_at = datetime('now') WHERE id = ?`).run(decision, id);
    createNotification(
      existing.requester_user_id,
      'consent',
      `Consent ${decision}`,
      `${req.auth!.fullName} marked your access request as ${decision}.`,
    );
    logAudit({
      actorUserId: req.auth!.userId,
      actorName: req.auth!.fullName,
      actorRole: 'patient',
      patientId,
      action: `CONSENT_${decision.toUpperCase()}`,
      resource: `ConsentRequest#${id}`,
      details: `Updated consent for ${existing.requester_name} to ${decision}.`,
      consentVerified: decision === 'Approved',
    });
    res.json({ message: `Access request ${decision.toLowerCase()}.` });
  });

  // ---------------- DOCTOR PORTAL ----------------
  router.get('/doctor/overview', requireAuth, requireRole('doctor'), (req: AuthedRequest, res) => {
    const doctor = db
      .prepare(
        `SELECT dp.*, u.full_name, u.email, u.avatar_url, h.name as hospital_name
         FROM doctor_profiles dp
         JOIN users u ON dp.user_id = u.id
         LEFT JOIN hospitals h ON dp.hospital_id = h.id
         WHERE dp.user_id = ?`,
      )
      .get(req.auth!.userId) as { id: number } & Record<string, unknown>;

    const consents = db
      .prepare(
        `SELECT cr.*, pp.patient_uid, pp.blood_group, u.full_name as patient_name
         FROM consent_requests cr
         JOIN patient_profiles pp ON cr.patient_id = pp.id
         JOIN users u ON pp.user_id = u.id
         WHERE cr.requester_user_id = ?
         ORDER BY cr.created_at DESC`,
      )
      .all(req.auth!.userId);

    const appointments = db
      .prepare(
        `SELECT a.*, pp.patient_uid, u.full_name as patient_name
         FROM appointments a
         JOIN patient_profiles pp ON a.patient_id = pp.id
         JOIN users u ON pp.user_id = u.id
         WHERE a.doctor_id = ?
         ORDER BY a.scheduled_at ASC`,
      )
      .all(doctor.id);

    const labs = db.prepare(`SELECT id, name, address FROM laboratories WHERE verified = 1`).all();
    const pharmacies = db.prepare(`SELECT id, name, address FROM pharmacies WHERE verified = 1`).all();
    const labRequests = db
      .prepare(
        `SELECT lr.*, pp.patient_uid, u.full_name as patient_name, l.name as lab_name
         FROM lab_requests lr
         JOIN patient_profiles pp ON lr.patient_id = pp.id
         JOIN users u ON pp.user_id = u.id
         JOIN laboratories l ON lr.lab_id = l.id
         WHERE lr.doctor_id = ?
         ORDER BY lr.created_at DESC`,
      )
      .all(doctor.id);

    res.json({ doctor, consents, appointments, labs, pharmacies, labRequests });
  });

  router.get('/doctor/patients/search', requireAuth, requireRole('doctor'), (req: AuthedRequest, res) => {
    const q = `%${String(req.query.q || '').trim()}%`;
    const rows = db
      .prepare(
        `SELECT pp.id, pp.patient_uid, pp.blood_group, u.full_name
         FROM patient_profiles pp
         JOIN users u ON pp.user_id = u.id
         WHERE u.full_name LIKE ? OR pp.patient_uid LIKE ?
         LIMIT 20`,
      )
      .all(q, q) as Array<{ id: number; patient_uid: string; blood_group: string; full_name: string }>;

    const enriched = rows.map((p) => ({
      ...p,
      authorized: hasActiveConsent(p.id, req.auth!.userId),
    }));
    res.json({ patients: enriched });
  });

  router.get('/doctor/patients/:patientId/chart', requireAuth, requireRole('doctor'), (req: AuthedRequest, res) => {
    const patientId = Number(req.params.patientId);
    if (!hasActiveConsent(patientId, req.auth!.userId)) {
      logAudit({
        actorUserId: req.auth!.userId,
        actorName: req.auth!.fullName,
        actorRole: 'doctor',
        patientId,
        action: 'UNAUTHORIZED_CHART_ATTEMPT',
        resource: `PatientProfile#${patientId}`,
        details: 'Blocked access attempt without approved patient consent.',
        consentVerified: false,
      });
      res.status(403).json({ error: 'Patient consent is required before accessing clinical history.' });
      return;
    }

    const patient = db
      .prepare(
        `SELECT pp.*, u.full_name, u.email, u.phone
         FROM patient_profiles pp JOIN users u ON pp.user_id = u.id WHERE pp.id = ?`,
      )
      .get(patientId);
    const records = db.prepare(`SELECT * FROM medical_records WHERE patient_id = ? ORDER BY record_date DESC`).all(patientId);
    const analyses = db.prepare(`SELECT * FROM report_analyses WHERE patient_id = ? ORDER BY created_at DESC`).all(patientId);
    const timeline = db.prepare(`SELECT * FROM medical_timeline WHERE patient_id = ? ORDER BY event_date DESC`).all(patientId);
    const prescriptions = db
      .prepare(
        `SELECT pr.*, du.full_name as doctor_name
         FROM prescriptions pr
         JOIN doctor_profiles dp ON pr.doctor_id = dp.id
         JOIN users du ON dp.user_id = du.id
         WHERE pr.patient_id = ?
         ORDER BY pr.created_at DESC`,
      )
      .all(patientId) as Array<Record<string, unknown>>;
    for (const rx of prescriptions) {
      rx.medications = db.prepare(`SELECT * FROM medications WHERE prescription_id = ?`).all(Number(rx.id));
    }

    logAudit({
      actorUserId: req.auth!.userId,
      actorName: req.auth!.fullName,
      actorRole: 'doctor',
      patientId,
      action: 'VIEW_PATIENT_CHART',
      resource: `PatientProfile#${patientId}`,
      details: 'Opened full clinical chart under active patient consent.',
      consentVerified: true,
    });
    res.json({ patient, records, analyses, timeline, prescriptions });
  });

  router.post('/doctor/prescriptions', requireAuth, requireRole('doctor'), (req: AuthedRequest, res) => {
    const { patientId, symptoms, observations, diagnosis, advice, followUpDate, pharmacyId, medications } = req.body as {
      patientId?: number;
      symptoms?: string;
      observations?: string;
      diagnosis?: string;
      advice?: string;
      followUpDate?: string;
      pharmacyId?: number;
      medications?: Array<{ name: string; dosage: string; frequency?: string; duration: string; instructions?: string }>;
    };

    if (!patientId || !diagnosis || !Array.isArray(medications) || medications.length === 0) {
      res.status(400).json({ error: 'Patient, diagnosis, and at least one medication are required.' });
      return;
    }
    if (!hasActiveConsent(Number(patientId), req.auth!.userId)) {
      res.status(403).json({ error: 'Valid patient consent is required to issue a prescription.' });
      return;
    }
    const doctor = db.prepare(`SELECT id, hospital_id FROM doctor_profiles WHERE user_id = ?`).get(req.auth!.userId) as {
      id: number;
      hospital_id: number | null;
    };
    const pat = db.prepare(`SELECT id, user_id FROM patient_profiles WHERE id = ?`).get(Number(patientId)) as {
      id: number;
      user_id: number;
    };

    const rxIns = db
      .prepare(
        `INSERT INTO prescriptions (patient_id, doctor_id, hospital_id, diagnosis, symptoms, observations, advice, follow_up_date, status, pharmacy_id)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'Active', ?)`,
      )
      .run(
        pat.id,
        doctor.id,
        doctor.hospital_id,
        diagnosis.trim(),
        symptoms || '',
        observations || '',
        advice || '',
        followUpDate || '',
        pharmacyId || null,
      );
    const rxId = Number(rxIns.lastInsertRowid);

    for (const m of medications) {
      db.prepare(
        `INSERT INTO medications (prescription_id, name, dosage, frequency, duration, instructions)
         VALUES (?, ?, ?, ?, ?, ?)`,
      ).run(rxId, m.name.trim(), m.dosage.trim(), m.frequency || 'Once daily', m.duration.trim(), m.instructions || '');
    }

    const today = new Date().toISOString().slice(0, 10);
    db.prepare(
      `INSERT INTO medical_timeline (patient_id, event_type, title, description, provider_name, event_date, ref_id)
       VALUES (?, 'Prescription', ?, ?, ?, ?, ?)`,
    ).run(
      pat.id,
      `Diagnosis: ${diagnosis.trim()}`,
      `Prescribed ${medications.map((m) => `${m.name} (${m.dosage})`).join(', ')}`,
      req.auth!.fullName,
      today,
      `RX-${rxId}`,
    );

    createNotification(
      pat.user_id,
      'prescription',
      'New Digital Prescription',
      `${req.auth!.fullName} issued a new digital prescription for ${diagnosis.trim()}.`,
    );
    logAudit({
      actorUserId: req.auth!.userId,
      actorName: req.auth!.fullName,
      actorRole: 'doctor',
      patientId: pat.id,
      action: 'CREATE_PRESCRIPTION',
      resource: `Prescription#${rxId}`,
      details: `Issued prescription for ${diagnosis.trim()}`,
      consentVerified: true,
    });
    res.status(201).json({ id: rxId, message: 'Digital prescription created and sent.' });
  });

  router.post('/doctor/lab-requests', requireAuth, requireRole('doctor'), (req: AuthedRequest, res) => {
    const { patientId, labId, testName, priority, clinicalNotes } = req.body as {
      patientId?: number;
      labId?: number;
      testName?: string;
      priority?: string;
      clinicalNotes?: string;
    };
    if (!patientId || !labId || !testName) {
      res.status(400).json({ error: 'Patient, laboratory, and test name are required.' });
      return;
    }
    if (!hasActiveConsent(Number(patientId), req.auth!.userId)) {
      res.status(403).json({ error: 'Active patient consent required.' });
      return;
    }
    const doctor = db.prepare(`SELECT id FROM doctor_profiles WHERE user_id = ?`).get(req.auth!.userId) as { id: number };
    const lab = db.prepare(`SELECT id, user_id, name FROM laboratories WHERE id = ?`).get(Number(labId)) as {
      id: number;
      user_id: number;
      name: string;
    };
    const pat = db.prepare(`SELECT id, user_id FROM patient_profiles WHERE id = ?`).get(Number(patientId)) as {
      id: number;
      user_id: number;
    };

    const ins = db
      .prepare(
        `INSERT INTO lab_requests (patient_id, doctor_id, lab_id, test_name, priority, clinical_notes, status)
         VALUES (?, ?, ?, ?, ?, ?, 'Pending')`,
      )
      .run(pat.id, doctor.id, lab.id, testName.trim(), priority || 'Routine', clinicalNotes || '');

    createNotification(lab.user_id, 'lab', 'New Lab Test Request', `${req.auth!.fullName} ordered ${testName.trim()} (${priority || 'Routine'}).`);
    createNotification(pat.user_id, 'lab', 'Laboratory Test Ordered', `${req.auth!.fullName} ordered ${testName.trim()} at ${lab.name}.`);
    res.status(201).json({ id: Number(ins.lastInsertRowid), message: 'Lab test request submitted.' });
  });

  // ---------------- HOSPITAL PORTAL ----------------
  router.get('/hospital/overview', requireAuth, requireRole('hospital'), (req: AuthedRequest, res) => {
    const hospital = db.prepare(`SELECT * FROM hospitals WHERE user_id = ?`).get(req.auth!.userId) as { id: number } & Record<string, unknown>;
    const doctors = db
      .prepare(
        `SELECT dp.*, u.full_name, u.email, u.status
         FROM doctor_profiles dp JOIN users u ON dp.user_id = u.id
         WHERE dp.hospital_id = ?`,
      )
      .all(hospital.id);
    const appointments = db
      .prepare(
        `SELECT a.*, pp.patient_uid, pu.full_name as patient_name, du.full_name as doctor_name
         FROM appointments a
         JOIN patient_profiles pp ON a.patient_id = pp.id
         JOIN users pu ON pp.user_id = pu.id
         JOIN doctor_profiles dp ON a.doctor_id = dp.id
         JOIN users du ON dp.user_id = du.id
         WHERE a.hospital_id = ?
         ORDER BY a.scheduled_at DESC`,
      )
      .all(hospital.id);
    const patients = db
      .prepare(
        `SELECT DISTINCT pp.id, pp.patient_uid, pp.blood_group, pu.full_name
         FROM appointments a
         JOIN patient_profiles pp ON a.patient_id = pp.id
         JOIN users pu ON pp.user_id = pu.id
         WHERE a.hospital_id = ?`,
      )
      .all(hospital.id);
    const logs = db.prepare(`SELECT * FROM audit_logs ORDER BY created_at DESC LIMIT 20`).all();

    res.json({ hospital, doctors, appointments, patients, logs });
  });

  router.patch('/hospital/doctors/:doctorId/availability', requireAuth, requireRole('hospital'), (req: AuthedRequest, res) => {
    const hospital = db.prepare(`SELECT id FROM hospitals WHERE user_id = ?`).get(req.auth!.userId) as { id: number };
    const { availability_status, consultation_hours } = req.body as { availability_status?: string; consultation_hours?: string };
    db.prepare(`UPDATE doctor_profiles SET availability_status = ?, consultation_hours = ? WHERE id = ? AND hospital_id = ?`).run(
      availability_status || 'Available',
      consultation_hours || '09:00 - 17:00',
      Number(req.params.doctorId),
      hospital.id,
    );
    res.json({ message: 'Doctor availability updated.' });
  });

  router.patch('/hospital/appointments/:id/status', requireAuth, requireRole('hospital'), (req: AuthedRequest, res) => {
    const hospital = db.prepare(`SELECT id FROM hospitals WHERE user_id = ?`).get(req.auth!.userId) as { id: number };
    const { status } = req.body as { status?: string };
    if (!status || !['Scheduled', 'Confirmed', 'Completed', 'Cancelled'].includes(status)) {
      res.status(400).json({ error: 'Invalid appointment status.' });
      return;
    }
    db.prepare(`UPDATE appointments SET status = ? WHERE id = ? AND hospital_id = ?`).run(status, Number(req.params.id), hospital.id);
    res.json({ message: `Appointment marked ${status}.` });
  });

  // ---------------- LABORATORY PORTAL ----------------
  router.get('/laboratory/overview', requireAuth, requireRole('laboratory'), (req: AuthedRequest, res) => {
    const lab = db.prepare(`SELECT * FROM laboratories WHERE user_id = ?`).get(req.auth!.userId) as { id: number } & Record<string, unknown>;
    const requests = db
      .prepare(
        `SELECT lr.*, pp.patient_uid, pp.blood_group, pu.full_name as patient_name, du.full_name as doctor_name
         FROM lab_requests lr
         JOIN patient_profiles pp ON lr.patient_id = pp.id
         JOIN users pu ON pp.user_id = pu.id
         LEFT JOIN doctor_profiles dp ON lr.doctor_id = dp.id
         LEFT JOIN users du ON dp.user_id = du.id
         WHERE lr.lab_id = ?
         ORDER BY lr.created_at DESC`,
      )
      .all(lab.id);
    res.json({ lab, requests });
  });

  router.patch('/laboratory/requests/:id/status', requireAuth, requireRole('laboratory'), (req: AuthedRequest, res) => {
    const lab = db.prepare(`SELECT id, name FROM laboratories WHERE user_id = ?`).get(req.auth!.userId) as { id: number; name: string };
    const { status } = req.body as { status?: string };
    const valid = ['Pending', 'Accepted', 'Sample collected', 'Processing', 'Completed'];
    if (!status || !valid.includes(status)) {
      res.status(400).json({ error: 'Invalid test status.' });
      return;
    }
    const lr = db.prepare(`SELECT * FROM lab_requests WHERE id = ? AND lab_id = ?`).get(Number(req.params.id), lab.id) as
      | { id: number; patient_id: number; test_name: string }
      | undefined;
    if (!lr) {
      res.status(404).json({ error: 'Lab request not found.' });
      return;
    }
    db.prepare(`UPDATE lab_requests SET status = ?, updated_at = datetime('now') WHERE id = ?`).run(status, lr.id);
    const pat = db.prepare(`SELECT user_id FROM patient_profiles WHERE id = ?`).get(lr.patient_id) as { user_id: number };
    createNotification(pat.user_id, 'report', 'Lab Test Update', `${lab.name}: "${lr.test_name}" status is now ${status}.`);
    res.json({ message: `Test status updated to ${status}.` });
  });

  router.post(
    '/laboratory/requests/:id/upload-report',
    requireAuth,
    requireRole('laboratory'),
    upload.single('file'),
    (req: AuthedRequest, res) => {
      const lab = db.prepare(`SELECT id, name FROM laboratories WHERE user_id = ?`).get(req.auth!.userId) as { id: number; name: string };
      const lr = db.prepare(`SELECT * FROM lab_requests WHERE id = ? AND lab_id = ?`).get(Number(req.params.id), lab.id) as
        | { id: number; patient_id: number; test_name: string }
        | undefined;
      if (!lr) {
        res.status(404).json({ error: 'Lab request not found.' });
        return;
      }
      const { notes, findingsSummary } = req.body as { notes?: string; findingsSummary?: string };
      const file = req.file;
      const recDate = new Date().toISOString().slice(0, 10);

      const fileName = file ? file.originalname : `${lr.test_name.replace(/\s+/g, '_')}.txt`;
      const filePath = file ? file.filename : `lab-${lr.id}-${Date.now()}.txt`;
      const mimeType = file ? file.mimetype : 'text/plain';
      const fileSize = file ? file.size : (findingsSummary || notes || lr.test_name).length;

      const recIns = db
        .prepare(
          `INSERT INTO medical_records (patient_id, uploaded_by_user_id, title, category, file_name, file_path, mime_type, file_size, notes, record_date)
           VALUES (?, ?, ?, 'Blood Report', ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          lr.patient_id,
          req.auth!.userId,
          lr.test_name,
          fileName,
          filePath,
          mimeType,
          fileSize,
          findingsSummary || notes || `Uploaded by ${lab.name}`,
          recDate,
        );
      const recordId = Number(recIns.lastInsertRowid);

      db.prepare(`UPDATE lab_requests SET status = 'Completed', report_record_id = ?, updated_at = datetime('now') WHERE id = ?`).run(
        recordId,
        lr.id,
      );
      db.prepare(
        `INSERT INTO medical_timeline (patient_id, event_type, title, description, provider_name, event_date, ref_id)
         VALUES (?, 'Lab Report', ?, ?, ?, ?, ?)`,
      ).run(lr.patient_id, `${lr.test_name} Completed`, findingsSummary || notes || 'Laboratory report published.', lab.name, recDate, `REC-${recordId}`);

      const pat = db.prepare(`SELECT user_id FROM patient_profiles WHERE id = ?`).get(lr.patient_id) as { user_id: number };
      createNotification(pat.user_id, 'report', 'New Laboratory Report Published', `${lab.name} uploaded ${lr.test_name} to your Medical Records.`);
      logAudit({
        actorUserId: req.auth!.userId,
        actorName: lab.name,
        actorRole: 'laboratory',
        patientId: lr.patient_id,
        action: 'PUBLISH_LAB_REPORT',
        resource: `MedicalRecord#${recordId}`,
        details: `Completed lab request #${lr.id} (${lr.test_name}).`,
        consentVerified: true,
      });
      res.status(201).json({ recordId, message: 'Lab report uploaded and published to patient timeline.' });
    },
  );

  // ---------------- PHARMACY PORTAL ----------------
  router.get('/pharmacy/overview', requireAuth, requireRole('pharmacy'), (req: AuthedRequest, res) => {
    const pharmacy = db.prepare(`SELECT * FROM pharmacies WHERE user_id = ?`).get(req.auth!.userId) as { id: number } & Record<string, unknown>;
    const prescriptions = db
      .prepare(
        `SELECT pr.*, pp.patient_uid, pu.full_name as patient_name, du.full_name as doctor_name
         FROM prescriptions pr
         JOIN patient_profiles pp ON pr.patient_id = pp.id
         JOIN users pu ON pp.user_id = pu.id
         JOIN doctor_profiles dp ON pr.doctor_id = dp.id
         JOIN users du ON dp.user_id = du.id
         WHERE pr.pharmacy_id = ? OR pr.pharmacy_id IS NULL
         ORDER BY pr.created_at DESC`,
      )
      .all(pharmacy.id) as Array<Record<string, unknown>>;
    for (const rx of prescriptions) {
      rx.medications = db.prepare(`SELECT * FROM medications WHERE prescription_id = ?`).all(Number(rx.id));
    }
    res.json({ pharmacy, prescriptions });
  });

  router.patch('/pharmacy/prescriptions/:id/dispense', requireAuth, requireRole('pharmacy'), (req: AuthedRequest, res) => {
    const pharmacy = db.prepare(`SELECT id, name FROM pharmacies WHERE user_id = ?`).get(req.auth!.userId) as { id: number; name: string };
    const rxId = Number(req.params.id);
    const rx = db.prepare(`SELECT * FROM prescriptions WHERE id = ?`).get(rxId) as
      | { id: number; patient_id: number; status: string; diagnosis: string }
      | undefined;
    if (!rx) {
      res.status(404).json({ error: 'Prescription not found.' });
      return;
    }
    db.prepare(`UPDATE prescriptions SET status = 'Dispensed', pharmacy_id = ?, dispensed_at = datetime('now') WHERE id = ?`).run(
      pharmacy.id,
      rxId,
    );
    db.prepare(`UPDATE medications SET dispensed_qty = 30 WHERE prescription_id = ?`).run(rxId);
    const pat = db.prepare(`SELECT user_id FROM patient_profiles WHERE id = ?`).get(rx.patient_id) as { user_id: number };
    createNotification(pat.user_id, 'prescription', 'Prescription Dispensed', `${pharmacy.name} dispensed your prescription for ${rx.diagnosis}.`);
    logAudit({
      actorUserId: req.auth!.userId,
      actorName: pharmacy.name,
      actorRole: 'pharmacy',
      patientId: rx.patient_id,
      action: 'DISPENSE_PRESCRIPTION',
      resource: `Prescription#${rxId}`,
      details: `Dispensed medications for ${rx.diagnosis}.`,
      consentVerified: true,
    });
    res.json({ message: 'Prescription verified and marked Dispensed.' });
  });

  router.put('/pharmacy/inventory', requireAuth, requireRole('pharmacy'), (req: AuthedRequest, res) => {
    const { inventory } = req.body as { inventory?: Array<{ name: string; stock: number; unit: string; status: string }> };
    if (!Array.isArray(inventory)) {
      res.status(400).json({ error: 'Inventory array is required.' });
      return;
    }
    db.prepare(`UPDATE pharmacies SET inventory_json = ? WHERE user_id = ?`).run(JSON.stringify(inventory), req.auth!.userId);
    res.json({ message: 'Inventory updated.' });
  });

  // ---------------- SUPER ADMINISTRATOR PORTAL ----------------
  router.get('/admin/overview', requireAuth, requireRole('super_admin'), (_req: AuthedRequest, res) => {
    const counts = {
      patients: (db.prepare(`SELECT COUNT(*) as c FROM users WHERE role = 'patient'`).get() as { c: number }).c,
      doctors: (db.prepare(`SELECT COUNT(*) as c FROM users WHERE role = 'doctor'`).get() as { c: number }).c,
      hospitals: (db.prepare(`SELECT COUNT(*) as c FROM users WHERE role = 'hospital'`).get() as { c: number }).c,
      laboratories: (db.prepare(`SELECT COUNT(*) as c FROM users WHERE role = 'laboratory'`).get() as { c: number }).c,
      pharmacies: (db.prepare(`SELECT COUNT(*) as c FROM users WHERE role = 'pharmacy'`).get() as { c: number }).c,
      totalUsers: (db.prepare(`SELECT COUNT(*) as c FROM users`).get() as { c: number }).c,
      activeUsers: (db.prepare(`SELECT COUNT(*) as c FROM users WHERE status = 'active'`).get() as { c: number }).c,
      pendingVerification: (db.prepare(`SELECT COUNT(*) as c FROM users WHERE status = 'pending'`).get() as { c: number }).c,
      appointments: (db.prepare(`SELECT COUNT(*) as c FROM appointments`).get() as { c: number }).c,
      reports: (db.prepare(`SELECT COUNT(*) as c FROM medical_records`).get() as { c: number }).c,
      consents: (db.prepare(`SELECT COUNT(*) as c FROM consent_requests`).get() as { c: number }).c,
    };
    const users = db
      .prepare(`SELECT id, email, role, full_name, phone, status, created_at, last_login FROM users ORDER BY created_at DESC`)
      .all();
    const auditLogs = db.prepare(`SELECT * FROM audit_logs ORDER BY created_at DESC LIMIT 80`).all();
    const hospitals = db.prepare(`SELECT * FROM hospitals`).all();
    const laboratories = db.prepare(`SELECT * FROM laboratories`).all();
    const pharmacies = db.prepare(`SELECT * FROM pharmacies`).all();

    res.json({ counts, users, auditLogs, hospitals, laboratories, pharmacies });
  });

  router.patch('/admin/users/:id/status', requireAuth, requireRole('super_admin'), (req: AuthedRequest, res) => {
    const targetId = Number(req.params.id);
    const { status } = req.body as { status?: string };
    if (!status || !['active', 'pending', 'suspended'].includes(status)) {
      res.status(400).json({ error: 'Status must be active, pending, or suspended.' });
      return;
    }
    const target = db.prepare(`SELECT id, role, full_name FROM users WHERE id = ?`).get(targetId) as
      | { id: number; role: string; full_name: string }
      | undefined;
    if (!target) {
      res.status(404).json({ error: 'User not found.' });
      return;
    }
    if (target.role === 'super_admin') {
      res.status(403).json({ error: 'Cannot suspend the Super Administrator.' });
      return;
    }
    db.prepare(`UPDATE users SET status = ? WHERE id = ?`).run(status, targetId);
    logAudit({
      actorUserId: req.auth!.userId,
      actorName: req.auth!.fullName,
      actorRole: 'super_admin',
      action: 'ADMIN_UPDATE_USER_STATUS',
      resource: `User#${targetId}`,
      details: `Set ${target.full_name} status to ${status}.`,
    });
    res.json({ message: `User status updated to ${status}.` });
  });

  router.post('/admin/backup', requireAuth, requireRole('super_admin'), (req: AuthedRequest, res) => {
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const dest = path.resolve(BACKUPS_DIR, `medivault-backup-${stamp}.db`);
    fs.copyFileSync(DB_PATH, dest);
    logAudit({
      actorUserId: req.auth!.userId,
      actorName: req.auth!.fullName,
      actorRole: 'super_admin',
      action: 'DATABASE_BACKUP',
      resource: path.basename(dest),
      details: 'Created SQLite database snapshot backup.',
    });
    res.json({ fileName: path.basename(dest), message: 'Database backup created successfully.' });
  });

  // ---------------- GEMINI AI ROUTES ----------------
  router.post('/ai/analyze-report', requireAuth, async (req: AuthedRequest, res) => {
    try {
      const { recordId, title, category, rawText } = req.body as {
        recordId?: number;
        title?: string;
        category?: string;
        rawText?: string;
      };

      let targetTitle = title || 'Uploaded Medical Report';
      let targetCategory = category || 'Blood Report';
      let textContent = rawText || '';
      let fileBase64: string | undefined;
      let mimeType: string | undefined;
      let patientId = getPatientIdForUser(req.auth!.userId);

      if (recordId) {
        const rec = db.prepare(`SELECT * FROM medical_records WHERE id = ?`).get(Number(recordId)) as
          | {
              id: number;
              patient_id: number;
              title: string;
              category: string;
              file_path: string;
              mime_type: string;
              notes: string;
            }
          | undefined;
        if (!rec) {
          res.status(404).json({ error: 'Record not found.' });
          return;
        }
        const isOwner = patientId === rec.patient_id;
        if (!isOwner && !hasActiveConsent(rec.patient_id, req.auth!.userId) && req.auth!.role !== 'super_admin') {
          res.status(403).json({ error: 'Not authorized to analyze this medical record.' });
          return;
        }
        patientId = rec.patient_id;
        targetTitle = rec.title;
        targetCategory = rec.category;
        mimeType = rec.mime_type;

        const safePath = resolveSafeUploadPath(rec.file_path);
        if (safePath && fs.existsSync(safePath) && (rec.mime_type === 'application/pdf' || rec.mime_type.startsWith('image/'))) {
          fileBase64 = fs.readFileSync(safePath).toString('base64');
        } else {
          const existing = db.prepare(`SELECT raw_text FROM report_analyses WHERE record_id = ?`).get(rec.id) as
            | { raw_text: string }
            | undefined;
          textContent = existing?.raw_text || rec.notes || rec.title;
        }
      }

      const result = await analyzeMedicalReport({
        title: targetTitle,
        category: targetCategory,
        textContent,
        fileBase64,
        mimeType,
      });

      if (patientId) {
        db.prepare(
          `INSERT INTO report_analyses (record_id, patient_id, report_type, summary, parameters_json, abnormal_flags_json, raw_text)
           VALUES (?, ?, ?, ?, ?, ?, ?)`,
        ).run(
          recordId || null,
          patientId,
          result.reportType,
          result.summary,
          JSON.stringify(result.parameters),
          JSON.stringify(result.abnormalFlags),
          result.rawText,
        );
      }

      res.json(result);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'AI report analysis failed.';
      res.status(500).json({ error: message });
    }
  });

  router.post('/ai/health-summary', requireAuth, async (req: AuthedRequest, res) => {
    try {
      const requestedPatientId = Number((req.body as { patientId?: number }).patientId || 0);
      const callerPatientId = getPatientIdForUser(req.auth!.userId);
      const targetPatientId = requestedPatientId || callerPatientId;
      if (!targetPatientId) {
        res.status(400).json({ error: 'Patient ID is required.' });
        return;
      }
      const isOwner = callerPatientId === targetPatientId;
      if (!isOwner && !hasActiveConsent(targetPatientId, req.auth!.userId)) {
        res.status(403).json({ error: 'Patient consent required to generate AI Health Summary.' });
        return;
      }

      const profile = db
        .prepare(`SELECT pp.*, u.full_name FROM patient_profiles pp JOIN users u ON pp.user_id = u.id WHERE pp.id = ?`)
        .get(targetPatientId);
      const diagnoses = db.prepare(`SELECT diagnosis, symptoms, follow_up_date, created_at FROM prescriptions WHERE patient_id = ?`).all(targetPatientId);
      const medications = db
        .prepare(
          `SELECT m.name, m.dosage, m.frequency, m.duration FROM medications m JOIN prescriptions p ON m.prescription_id = p.id WHERE p.patient_id = ?`,
        )
        .all(targetPatientId);
      const analyses = db
        .prepare(`SELECT report_type, summary, abnormal_flags_json, created_at FROM report_analyses WHERE patient_id = ? ORDER BY created_at DESC LIMIT 5`)
        .all(targetPatientId);
      const appointments = db
        .prepare(`SELECT scheduled_at, reason, status FROM appointments WHERE patient_id = ? ORDER BY scheduled_at DESC LIMIT 5`)
        .all(targetPatientId);

      const summary = await generateHealthSummary({ profile, diagnoses, medications, analyses, appointments });
      res.json(summary);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Failed to generate AI health summary.';
      res.status(500).json({ error: message });
    }
  });

  router.post('/ai/drug-interactions', requireAuth, async (req: AuthedRequest, res) => {
    try {
      const { medications, allergies, patientId } = req.body as {
        medications?: string[];
        allergies?: string;
        patientId?: number;
      };
      if (!Array.isArray(medications) || medications.length === 0) {
        res.status(400).json({ error: 'Provide at least one medication name to evaluate.' });
        return;
      }
      let allergyText = allergies || '';
      if (patientId && (getPatientIdForUser(req.auth!.userId) === patientId || hasActiveConsent(patientId, req.auth!.userId))) {
        const pat = db.prepare(`SELECT allergies FROM patient_profiles WHERE id = ?`).get(patientId) as { allergies: string } | undefined;
        if (pat?.allergies) allergyText = pat.allergies;
      }
      const result = await checkDrugInteractions({ medications, allergies: allergyText });
      res.json(result);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Drug interaction check failed.';
      res.status(500).json({ error: message });
    }
  });

  router.post('/ai/chat', requireAuth, async (req: AuthedRequest, res) => {
    try {
      const { question, patientId } = req.body as { question?: string; patientId?: number };
      if (!question || !question.trim()) {
        res.status(400).json({ error: 'Question cannot be empty.' });
        return;
      }

      let authorizedContext: Record<string, unknown> = { note: 'No patient-specific records attached to this role.' };
      const callerPatientId = getPatientIdForUser(req.auth!.userId);
      const targetPatientId = callerPatientId || (patientId && hasActiveConsent(Number(patientId), req.auth!.userId) ? Number(patientId) : null);

      if (targetPatientId) {
        const profile = db
          .prepare(`SELECT patient_uid, blood_group, allergies, chronic_conditions FROM patient_profiles WHERE id = ?`)
          .get(targetPatientId);
        const records = db.prepare(`SELECT title, category, record_date, notes FROM medical_records WHERE patient_id = ?`).all(targetPatientId);
        const analyses = db.prepare(`SELECT report_type, summary, abnormal_flags_json FROM report_analyses WHERE patient_id = ?`).all(targetPatientId);
        const prescriptions = db.prepare(`SELECT diagnosis, advice, follow_up_date, status FROM prescriptions WHERE patient_id = ?`).all(targetPatientId);
        const medications = db
          .prepare(
            `SELECT m.name, m.dosage, m.frequency, m.instructions FROM medications m JOIN prescriptions p ON m.prescription_id = p.id WHERE p.patient_id = ?`,
          )
          .all(targetPatientId);
        const appointments = db.prepare(`SELECT scheduled_at, reason, status FROM appointments WHERE patient_id = ?`).all(targetPatientId);
        authorizedContext = { profile, records, analyses, prescriptions, medications, appointments };
      }

      const reply = await askMedicalAssistant({
        question: question.trim(),
        userRole: req.auth!.role,
        authorizedContext,
      });
      res.json(reply);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'AI assistant error.';
      res.status(500).json({ error: message });
    }
  });

  return router;
}
