import crypto from 'node:crypto';
import path from 'node:path';
import fs from 'node:fs';

function deriveFallbackSecret(purpose: string): string {
  try {
    const cfgPath = path.resolve(process.cwd(), 'firebase-applet-config.json');
    if (fs.existsSync(cfgPath)) {
      const raw = fs.readFileSync(cfgPath, 'utf8');
      const parsed = JSON.parse(raw) as { projectId?: string; appId?: string; apiKey?: string };
      if (parsed.projectId && parsed.appId) {
        return crypto
          .createHash('sha256')
          .update(`medivault:${purpose}:${parsed.projectId}:${parsed.appId}:${parsed.apiKey || ''}`)
          .digest('hex');
      }
    }
  } catch {
    // ignore and fall back to runtime instance secret file
  }
  const secretFile = path.resolve(
    process.env.VERCEL ? path.join('/tmp', 'medivault-instance') : path.resolve(process.cwd(), 'instance'),
    `.${purpose}.secret`,
  );
  try {
    fs.mkdirSync(path.dirname(secretFile), { recursive: true });
    if (fs.existsSync(secretFile)) {
      const existing = fs.readFileSync(secretFile, 'utf8').trim();
      if (existing.length >= 32) return existing;
    }
    const fresh = crypto.randomBytes(32).toString('hex');
    fs.writeFileSync(secretFile, fresh, { mode: 0o600 });
    return fresh;
  } catch {
    return crypto.createHash('sha256').update(`medivault-dev-fallback:${purpose}`).digest('hex');
  }
}

const SESSION_SECRET =
  process.env.SESSION_SECRET && process.env.SESSION_SECRET.length >= 16
    ? process.env.SESSION_SECRET
    : deriveFallbackSecret('session');

const qrSigningSecret =
  process.env.QR_SIGNING_SECRET && process.env.QR_SIGNING_SECRET.length >= 16
    ? process.env.QR_SIGNING_SECRET
    : deriveFallbackSecret('qr-signing');

const legacyQrSigningSecrets = new Set<string>();

export function addLegacyQrSigningSecret(secret: string): void {
  if (secret && secret.length >= 16 && secret !== qrSigningSecret) {
    legacyQrSigningSecrets.add(secret);
  }
}

export const INSTANCE_ROOT = process.env.VERCEL
  ? path.join('/tmp', 'medivault-instance')
  : path.resolve(process.cwd(), 'instance');

export const UPLOADS_DIR = path.resolve(INSTANCE_ROOT, 'uploads');
export const BACKUPS_DIR = path.resolve(INSTANCE_ROOT, 'backups');

fs.mkdirSync(INSTANCE_ROOT, { recursive: true });
fs.mkdirSync(UPLOADS_DIR, { recursive: true });
fs.mkdirSync(BACKUPS_DIR, { recursive: true });

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

export function verifyPassword(password: string, storedHash: string): boolean {
  const parts = storedHash.split(':');
  if (parts.length !== 2) return false;
  const [salt, hexKey] = parts;
  if (!salt || !hexKey) return false;
  const derived = crypto.scryptSync(password, salt, 64);
  const keyBuf = Buffer.from(hexKey, 'hex');
  if (derived.length !== keyBuf.length) return false;
  return crypto.timingSafeEqual(derived, keyBuf);
}

export interface SessionPayload {
  userId: number;
  role: string;
  email: string;
  fullName?: string;
  patientUid?: string;
  bloodGroup?: string;
  exp: number;
}

export function signSessionToken(payload: Omit<SessionPayload, 'exp'>, ttlSeconds = 60 * 60 * 12): string {
  const fullPayload: SessionPayload = {
    ...payload,
    exp: Math.floor(Date.now() / 1000) + ttlSeconds,
  };
  const encoded = Buffer.from(JSON.stringify(fullPayload)).toString('base64url');
  const sig = crypto.createHmac('sha256', SESSION_SECRET).update(encoded).digest('base64url');
  return `${encoded}.${sig}`;
}

export function verifySessionToken(token: string): SessionPayload | null {
  try {
    const parts = token.split('.');
    if (parts.length !== 2) return null;
    const [encoded, sig] = parts;
    const expectedSig = crypto.createHmac('sha256', SESSION_SECRET).update(encoded).digest('base64url');
    const sigBuf = Buffer.from(sig);
    const expectedBuf = Buffer.from(expectedSig);
    if (sigBuf.length !== expectedBuf.length || !crypto.timingSafeEqual(sigBuf, expectedBuf)) {
      return null;
    }
    const payload = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8')) as SessionPayload;
    if (!payload || typeof payload.userId !== 'number' || typeof payload.exp !== 'number') {
      return null;
    }
    if (payload.exp < Math.floor(Date.now() / 1000)) {
      return null;
    }
    return payload;
  } catch {
    return null;
  }
}

function signQrTokenWithSecret(
  secret: string,
  tokenId: string,
  patientUid: string,
  mode: string,
  expiresAtIso: string,
): string {
  const message = `${tokenId}|${patientUid}|${mode}|${expiresAtIso}`;
  return crypto.createHmac('sha256', secret).update(message).digest('hex');
}

export function signQrToken(tokenId: string, patientUid: string, mode: string, expiresAtIso: string): string {
  return signQrTokenWithSecret(qrSigningSecret, tokenId, patientUid, mode, expiresAtIso);
}

export function verifyQrSignature(
  tokenId: string,
  patientUid: string,
  mode: string,
  expiresAtIso: string,
  signature: string,
): boolean {
  const secretsToTry = [qrSigningSecret, ...legacyQrSigningSecrets];
  const provided = Buffer.from(signature);
  for (const secret of secretsToTry) {
    const expected = Buffer.from(signQrTokenWithSecret(secret, tokenId, patientUid, mode, expiresAtIso));
    if (provided.length === expected.length && crypto.timingSafeEqual(provided, expected)) {
      return true;
    }
  }
  return false;
}

export interface SealedQrCardSummary {
  u: string; // patientUid
  n: string; // full_name
  b: string; // blood_group
  d?: string; // dob
  g?: string; // gender
  a?: string; // allergies
  c?: string; // chronic_conditions
  en?: string; // emergency_contact_name
  ep?: string; // emergency_contact_phone
}

function getQrSealKey(secret = qrSigningSecret): Buffer {
  return crypto.createHash('sha256').update(`medivault:qr-seal:${secret}`).digest();
}

export function sealQrCardSummary(summary: SealedQrCardSummary): string {
  const compact: SealedQrCardSummary = {
    u: summary.u.slice(0, 48),
    n: (summary.n || 'MediVault Patient').slice(0, 80),
    b: (summary.b || 'O+').slice(0, 8),
    ...(summary.d ? { d: summary.d.slice(0, 20) } : {}),
    ...(summary.g ? { g: summary.g.slice(0, 20) } : {}),
    ...(summary.a ? { a: summary.a.slice(0, 100) } : {}),
    ...(summary.c ? { c: summary.c.slice(0, 100) } : {}),
    ...(summary.en ? { en: summary.en.slice(0, 60) } : {}),
    ...(summary.ep ? { ep: summary.ep.slice(0, 32) } : {}),
  };
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', getQrSealKey(), iv);
  const enc = Buffer.concat([cipher.update(JSON.stringify(compact), 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${iv.toString('base64url')}.${tag.toString('base64url')}.${enc.toString('base64url')}`;
}

export function unsealQrCardSummary(token: string): SealedQrCardSummary | null {
  try {
    const parts = token.split('.');
    if (parts.length !== 3) return null;
    const iv = Buffer.from(parts[0], 'base64url');
    const tag = Buffer.from(parts[1], 'base64url');
    const enc = Buffer.from(parts[2], 'base64url');
    const secretsToTry = [qrSigningSecret, ...legacyQrSigningSecrets];
    for (const secret of secretsToTry) {
      try {
        const decipher = crypto.createDecipheriv('aes-256-gcm', getQrSealKey(secret), iv);
        decipher.setAuthTag(tag);
        const plain = Buffer.concat([decipher.update(enc), decipher.final()]).toString('utf8');
        const parsed = JSON.parse(plain) as SealedQrCardSummary;
        if (parsed && typeof parsed.u === 'string' && typeof parsed.n === 'string') {
          return parsed;
        }
      } catch {
        // try next secret
      }
    }
    return null;
  } catch {
    return null;
  }
}

export function resolveSafeUploadPath(fileName: string): string | null {
  const safeBase = path.basename(fileName);
  const resolved = path.resolve(UPLOADS_DIR, safeBase);
  if (!resolved.startsWith(UPLOADS_DIR + path.sep)) {
    return null;
  }
  return resolved;
}

export function generateSecureId(prefix: string): string {
  return `${prefix}-${crypto.randomBytes(6).toString('hex').toUpperCase()}`;
}
