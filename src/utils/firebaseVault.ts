import { onAuthStateChanged, signInWithPopup, signOut, type User } from 'firebase/auth';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
} from 'firebase/firestore';
import { auth, db, googleProvider } from '../firebase';
import { handleFirestoreError, OperationType } from '../firestoreErrors';

const VALID_BLOOD_GROUPS = new Set(['O+', 'O-', 'A+', 'A-', 'B+', 'B-', 'AB+', 'AB-']);
const VALID_CATEGORIES = new Set(['Blood Report', 'ECG', 'X-ray', 'MRI', 'CT Scan', 'Prescription', 'Other']);
const VALID_PUBLIC_ROLES = new Set(['patient', 'doctor', 'hospital', 'laboratory', 'pharmacy']);

function clamp(value: string | undefined | null, maxLen: number, fallback = ''): string {
  const s = (value ?? '').trim();
  if (!s) return fallback;
  return s.length > maxLen ? s.slice(0, maxLen) : s;
}

function sanitizeId(value: string | undefined | null, fallback = 'doc'): string {
  const cleaned = (value ?? '').trim().replace(/[^a-zA-Z0-9_-]/g, '-');
  return cleaned ? cleaned.slice(0, 64) : fallback;
}

function normalizeBloodGroup(value: string | undefined | null): string {
  const candidate = (value ?? '').trim().toUpperCase();
  return VALID_BLOOD_GROUPS.has(candidate) ? candidate : 'O+';
}

function normalizeCategory(value: string | undefined | null): string {
  const candidate = (value ?? '').trim();
  return VALID_CATEGORIES.has(candidate) ? candidate : 'Other';
}

export interface FirebaseAuthState {
  authReady: boolean;
  user: User | null;
}

export function subscribeFirebaseAuth(callback: (state: FirebaseAuthState) => void): () => void {
  return onAuthStateChanged(auth, (user) => {
    callback({ authReady: true, user });
  });
}

export async function signInWithGoogleFirebase(): Promise<User> {
  const cred = await signInWithPopup(auth, googleProvider);
  return cred.user;
}

export async function signOutFirebase(): Promise<void> {
  if (auth.currentUser) {
    await signOut(auth);
  }
}

let vaultWriteQueue: Promise<void> = Promise.resolve();

function enqueueVaultWrite<T>(task: () => Promise<T>): Promise<T> {
  const run = vaultWriteQueue.then(task, task);
  vaultWriteQueue = run.then(
    () => undefined,
    () => undefined,
  );
  return run;
}

export function syncUserProfileToFirestore(params: {
  role: string;
  displayName: string;
  email: string;
  phone?: string;
  patientUid?: string;
  bloodGroup?: string;
  allergies?: string;
  chronicConditions?: string;
  emergencyContactName?: string;
  emergencyContactPhone?: string;
  photoUrl?: string;
}): Promise<void> {
  return enqueueVaultWrite(async () => {
    const fbUser = auth.currentUser;
    if (!fbUser || !fbUser.emailVerified) return;

    const uid = sanitizeId(fbUser.uid);
    const userPath = `users/${uid}`;
    const safeRole =
      params.role === 'super_admin' && fbUser.email?.toLowerCase() === 'ananya.nayaka1212@gmail.com'
        ? 'super_admin'
        : VALID_PUBLIC_ROLES.has(params.role)
        ? params.role
        : 'patient';
    const safeName = clamp(params.displayName || fbUser.displayName || 'MediVault User', 120, 'MediVault User');
    const safePhoto = clamp(params.photoUrl || fbUser.photoURL, 500);

    let userSnapExists = false;
    try {
      const snap = await getDoc(doc(db, 'users', uid));
      userSnapExists = snap.exists();
    } catch (err) {
      handleFirestoreError(err, OperationType.GET, userPath);
    }

    try {
      if (!userSnapExists) {
        const publicDoc: Record<string, unknown> = {
          uid,
          displayName: safeName,
          role: safeRole,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        };
        if (safePhoto) publicDoc.photoUrl = safePhoto;
        await setDoc(doc(db, 'users', uid), publicDoc);
      } else {
        const patch: Record<string, unknown> = {
          displayName: safeName,
          updatedAt: serverTimestamp(),
        };
        if (safePhoto) patch.photoUrl = safePhoto;
        await updateDoc(doc(db, 'users', uid), patch);
      }
    } catch (err) {
      handleFirestoreError(err, userSnapExists ? OperationType.UPDATE : OperationType.CREATE, userPath);
    }

    const safePatientUid = sanitizeId(params.patientUid || `MV-FB-${uid.slice(0, 10).toUpperCase()}`);
    const privatePath = `users/${uid}/private/info`;

    let privateExists = false;
    try {
      const pSnap = await getDoc(doc(db, 'users', uid, 'private', 'info'));
      privateExists = pSnap.exists();
    } catch (err) {
      handleFirestoreError(err, OperationType.GET, privatePath);
    }

    try {
      if (!privateExists) {
        await setDoc(doc(db, 'users', uid, 'private', 'info'), {
          ownerUid: uid,
          patientUid: safePatientUid,
          email: clamp(params.email || fbUser.email, 160, 'user@medivault.org'),
          phone: clamp(params.phone, 40),
          bloodGroup: normalizeBloodGroup(params.bloodGroup),
          allergies: clamp(params.allergies, 500),
          chronicConditions: clamp(params.chronicConditions, 500),
          emergencyContactName: clamp(params.emergencyContactName, 120),
          emergencyContactPhone: clamp(params.emergencyContactPhone, 40),
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      } else {
        await updateDoc(doc(db, 'users', uid, 'private', 'info'), {
          phone: clamp(params.phone, 40),
          bloodGroup: normalizeBloodGroup(params.bloodGroup),
          allergies: clamp(params.allergies, 500),
          chronicConditions: clamp(params.chronicConditions, 500),
          emergencyContactName: clamp(params.emergencyContactName, 120),
          emergencyContactPhone: clamp(params.emergencyContactPhone, 40),
          updatedAt: serverTimestamp(),
        });
      }
    } catch (err) {
      handleFirestoreError(err, privateExists ? OperationType.UPDATE : OperationType.CREATE, privatePath);
    }
  });
}

export function syncQrTokenToFirestore(params: {
  tokenId: string;
  patientUid: string;
  patientName: string;
  bloodGroup: string;
  allergies?: string;
  emergencyContact?: string;
  mode: 'standard' | 'emergency';
  expiresAt: string;
}): Promise<void> {
  return enqueueVaultWrite(async () => {
    const fbUser = auth.currentUser;
    if (!fbUser || !fbUser.emailVerified) return;

    const uid = sanitizeId(fbUser.uid);
    const safeTokenId = sanitizeId(params.tokenId);
    if (safeTokenId.length < 4) return;

    // Ensure parent user doc exists before writing qrTokens (required by Firestore rule exists(/users/$(uid)))
    try {
      const userDoc = await getDoc(doc(db, 'users', uid));
      if (!userDoc.exists()) {
        await setDoc(doc(db, 'users', uid), {
          uid,
          displayName: clamp(params.patientName || fbUser.displayName || 'Patient', 120, 'Patient'),
          role: 'patient',
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }
    } catch (err) {
      handleFirestoreError(err, OperationType.GET, `users/${uid}`);
    }

    // Revoke prior active cloud tokens owned by this user
    const listPath = 'qrTokens';
    try {
      const q = query(collection(db, 'qrTokens'), where('ownerUid', '==', uid), limit(25));
      const snap = await getDocs(q);
      for (const d of snap.docs) {
        const data = d.data();
        if (d.id !== safeTokenId && data.status === 'active') {
          await updateDoc(doc(db, 'qrTokens', d.id), {
            status: 'revoked',
            updatedAt: serverTimestamp(),
          });
        }
      }
    } catch (err) {
      handleFirestoreError(err, OperationType.LIST, listPath);
    }

    const tokenPath = `qrTokens/${safeTokenId}`;
    let exists = false;
    try {
      const existingSnap = await getDoc(doc(db, 'qrTokens', safeTokenId));
      exists = existingSnap.exists();
    } catch (err) {
      handleFirestoreError(err, OperationType.GET, tokenPath);
    }
    if (exists) return;

    try {
      await setDoc(doc(db, 'qrTokens', safeTokenId), {
        tokenId: safeTokenId,
        ownerUid: uid,
        patientUid: sanitizeId(params.patientUid, 'MV-PAT-CLOUD'),
        patientName: clamp(params.patientName, 120, 'MediVault Patient'),
        bloodGroup: normalizeBloodGroup(params.bloodGroup),
        allergies: clamp(params.allergies, 400),
        emergencyContact: clamp(params.emergencyContact, 160),
        mode: params.mode === 'emergency' ? 'emergency' : 'standard',
        status: 'active',
        expiresAt: clamp(params.expiresAt, 40, new Date(Date.now() + 30 * 86400_000).toISOString()),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, tokenPath);
    }
  });
}

export async function revokeQrTokensInFirestore(): Promise<void> {
  return enqueueVaultWrite(async () => {
    const fbUser = auth.currentUser;
    if (!fbUser || !fbUser.emailVerified) return;
    const uid = sanitizeId(fbUser.uid);
    try {
      const q = query(collection(db, 'qrTokens'), where('ownerUid', '==', uid), limit(25));
      const snap = await getDocs(q);
      for (const d of snap.docs) {
        if (d.data().status === 'active') {
          await updateDoc(doc(db, 'qrTokens', d.id), {
            status: 'revoked',
            updatedAt: serverTimestamp(),
          });
        }
      }
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, 'qrTokens');
    }
  });
}

export interface CloudQrTokenResult {
  tokenId: string;
  patientUid: string;
  patientName: string;
  bloodGroup: string;
  allergies: string;
  emergencyContact: string;
  mode: 'standard' | 'emergency';
  status: string;
  expiresAt: string;
}

export async function lookupQrTokenInFirestore(tokenId: string): Promise<CloudQrTokenResult | null> {
  const safeTokenId = sanitizeId(tokenId);
  if (!safeTokenId || safeTokenId.length < 4) return null;
  const path = `qrTokens/${safeTokenId}`;
  try {
    const snap = await getDoc(doc(db, 'qrTokens', safeTokenId));
    if (!snap.exists()) return null;
    const d = snap.data();
    return {
      tokenId: String(d.tokenId || safeTokenId),
      patientUid: String(d.patientUid || ''),
      patientName: String(d.patientName || ''),
      bloodGroup: String(d.bloodGroup || 'O+'),
      allergies: String(d.allergies || ''),
      emergencyContact: String(d.emergencyContact || ''),
      mode: d.mode === 'emergency' ? 'emergency' : 'standard',
      status: String(d.status || 'active'),
      expiresAt: String(d.expiresAt || ''),
    };
  } catch (err) {
    const code = typeof err === 'object' && err !== null && 'code' in err ? String((err as { code?: unknown }).code) : '';
    const msg = err instanceof Error ? err.message : String(err);
    if (
      code === 'permission-denied' ||
      code === 'unavailable' ||
      msg.includes('Missing or insufficient permissions') ||
      msg.includes('permission-denied')
    ) {
      return null;
    }
    handleFirestoreError(err, OperationType.GET, path);
  }
}

export async function saveMedicalRecordMetaToFirestore(params: {
  recordId: string | number;
  title: string;
  category: string;
  recordDate: string;
  notes?: string;
}): Promise<void> {
  const fbUser = auth.currentUser;
  if (!fbUser || !fbUser.emailVerified) return;
  const uid = sanitizeId(fbUser.uid);
  const recId = sanitizeId(String(params.recordId));
  const path = `users/${uid}/records/${recId}`;

  try {
    await setDoc(doc(db, 'users', uid, 'records', recId), {
      ownerUid: uid,
      title: clamp(params.title, 160, 'Clinical Record'),
      category: normalizeCategory(params.category),
      recordDate: clamp(params.recordDate, 32, new Date().toISOString().slice(0, 10)),
      notes: clamp(params.notes, 1000),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function deleteMedicalRecordMetaFromFirestore(recordId: string | number): Promise<void> {
  const fbUser = auth.currentUser;
  if (!fbUser || !fbUser.emailVerified) return;
  const uid = sanitizeId(fbUser.uid);
  const recId = sanitizeId(String(recordId));
  const path = `users/${uid}/records/${recId}`;

  try {
    await deleteDoc(doc(db, 'users', uid, 'records', recId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

export async function loadMedicalRecordsFromFirestore(): Promise<Array<Record<string, unknown>>> {
  const fbUser = auth.currentUser;
  if (!fbUser) return [];
  const uid = sanitizeId(fbUser.uid);
  const path = `users/${uid}/records`;

  try {
    const q = query(collection(db, 'users', uid, 'records'), where('ownerUid', '==', uid), limit(50));
    const snap = await getDocs(q);
    return snap.docs.map((d) => ({ id: d.id, ...d.data() }));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}
