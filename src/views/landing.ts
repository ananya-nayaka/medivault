import { apiFetch, esc, setAuthToken, showToast } from '../utils/api';
import { decodeQrFromImageFile } from '../utils/qrDecode';
import {
  lookupQrTokenInFirestore,
  signInWithGoogleFirebase,
  syncUserProfileToFirestore,
} from '../utils/firebaseVault';

export interface AuthSession {
  token: string;
  user: {
    id: number;
    email: string;
    role: string;
    full_name: string;
    status: string;
    avatar_url?: string;
  };
}

interface PortalMeta {
  role: string;
  tabLabel: string;
  title: string;
  identity: string;
  summary: string;
  highlights: string[];
  accentText: string;
  isRestricted?: boolean;
}

const PORTALS: PortalMeta[] = [
  {
    role: 'patient',
    tabLabel: 'Patient',
    title: 'Patient Health Vault',
    identity: 'Personal Health Record · Smart Health QR Card',
    summary: 'Carry a cryptographically signed Smart Health QR Card, manage consent approvals, track medications, and review AI-extracted lab insights.',
    highlights: [
      'Downloadable Smart Health QR Card (PDF & PNG) with instant rotate or revoke',
      'Upload PDF, JPG, or PNG reports with Gemini AI parameter extraction & trend charts',
      'Approve or revoke doctor access requests with full access transparency logs',
    ],
    accentText: 'text-blue-600 dark:text-blue-400',
  },
  {
    role: 'doctor',
    tabLabel: 'Doctor',
    title: 'Doctor Clinical Workspace',
    identity: 'Licensed Physicians · Consent-Gated Clinical Charts',
    summary: 'Scan patient QR cards via camera or image, request consent, review AI-synthesized clinical charts, and issue digital PDF prescriptions.',
    highlights: [
      'Live HTML5 QR camera & image scanner with server-side signature verification',
      'Consent-gated clinical history, allergies, lab ordering, and PDF prescriptions',
      'Automated drug-allergy & pharmacological interaction safety checker',
    ],
    accentText: 'text-teal-600 dark:text-teal-400',
  },
  {
    role: 'hospital',
    tabLabel: 'Hospital',
    title: 'Hospital Operations Portal',
    identity: 'Healthcare Facilities · Front-Desk Check-In & Roster',
    summary: 'Coordinate physician rosters, confirm patient appointments, verify front-desk check-in QR codes, and monitor facility analytics.',
    highlights: [
      'Manage physician availability statuses and consultation hours in real time',
      'Confirm, complete, or reschedule outpatient appointments across departments',
      'Inspect appointment analytics and hospital-wide security activity logs',
    ],
    accentText: 'text-blue-600 dark:text-blue-400',
  },
  {
    role: 'laboratory',
    tabLabel: 'Laboratory',
    title: 'Laboratory Diagnostics Portal',
    identity: 'Diagnostic Centers · Specimen Tracking & Reports',
    summary: 'Track incoming diagnostic orders through every specimen stage and publish verified reports directly to patient timelines.',
    highlights: [
      'Five-stage diagnostic workflow: Pending, Accepted, Sample collected, Processing, Completed',
      'Upload lab reports that automatically sync to patient records and medical timelines',
      'Maintain accredited test histories with automated patient notifications',
    ],
    accentText: 'text-teal-600 dark:text-teal-400',
  },
  {
    role: 'pharmacy',
    tabLabel: 'Pharmacy',
    title: 'Pharmacy Dispensing Portal',
    identity: 'Dispensaries · Digital Prescription Verification',
    summary: 'Verify authorized digital prescriptions, manage medication stock availability, and log dispensing records accurately.',
    highlights: [
      'Digital prescription inbox linked directly to prescribing physicians',
      'One-click prescription verification and dispensing confirmation',
      'Live stock availability tracker with instant restock updates',
    ],
    accentText: 'text-blue-600 dark:text-blue-400',
  },
  {
    role: 'super_admin',
    tabLabel: 'Owner Admin',
    title: 'Super Administrator Console',
    identity: 'Website Owner Only · Public Registration Disabled',
    summary: 'Monitor platform-wide analytics, activate or suspend accounts across all clinical entities, audit security logs, and export backups.',
    highlights: [
      'Real-time entity analytics across Patients, Doctors, Hospitals, Labs, and Pharmacies',
      'Searchable user governance table with instant account activation or suspension',
      'System-wide security audit log viewer and one-click database snapshots',
    ],
    accentText: 'text-teal-600 dark:text-teal-400',
    isRestricted: true,
  },
];

let selectedLandingRole = 'patient';

export function renderLandingPage(params: {
  darkMode: boolean;
  superAdminConfigured: boolean;
}): string {
  const activePortal = PORTALS.find((p) => p.role === selectedLandingRole) || PORTALS[0];

  return `
    <div class="min-h-screen mv-workspace-bg text-slate-900 dark:text-slate-100">
      <!-- Clean 3-Zone Header -->
      <header class="sticky top-0 z-30 bg-white/80 dark:bg-slate-900/85 mv-glass border-b border-blue-100 dark:border-slate-800">
        <div class="max-w-6xl mx-auto px-6 h-16 flex items-center justify-between gap-8">
          <a href="#top" class="flex items-center gap-2.5 whitespace-nowrap shrink-0">
            <span class="w-9 h-9 rounded-xl bg-gradient-to-br from-sky-400 to-blue-600 flex items-center justify-center shadow-md shadow-sky-500/20">
              <svg class="w-5 h-5 text-white" viewBox="0 0 24 24" fill="currentColor">
                <path d="M12 21.35l-1.45-1.32C5.4 15.36 2 12.28 2 8.5 2 5.42 4.42 3 7.5 3c1.74 0 3.41.81 4.5 2.09C13.09 3.81 14.76 3 16.5 3 19.58 3 22 5.42 22 8.5c0 3.78-3.4 6.86-8.55 11.54L12 21.35z"/>
                <path d="M11 8h2v3h3v2h-3v3h-2v-3H8v-2h3V8z" fill="#071A36"/>
              </svg>
            </span>
            <div>
              <div class="text-base font-extrabold tracking-tight text-slate-900 dark:text-white leading-none">MediVault</div>
              <div class="text-[10px] font-medium text-blue-600 dark:text-sky-400 mt-0.5">Your Health, Our Priority</div>
            </div>
          </a>

          <nav class="hidden md:flex items-center gap-8 text-sm font-medium text-slate-600 dark:text-slate-300">
            <a href="#portals" class="hover:text-blue-600 dark:hover:text-sky-400 transition-colors whitespace-nowrap shrink-0">Portals</a>
            <a href="#workflow" class="hover:text-blue-600 dark:hover:text-sky-400 transition-colors whitespace-nowrap shrink-0">How It Works</a>
            <a href="#emergency" class="hover:text-blue-600 dark:hover:text-sky-400 transition-colors whitespace-nowrap shrink-0">Emergency QR</a>
            <a href="#security" class="hover:text-blue-600 dark:hover:text-sky-400 transition-colors whitespace-nowrap shrink-0">Security</a>
          </nav>

          <div class="flex items-center gap-3 shrink-0">
            <button type="button" id="lp-theme-btn" title="Toggle Dark Mode"
              class="p-2 rounded-xl bg-white dark:bg-slate-800 border border-blue-100 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-blue-50 dark:hover:bg-slate-700 transition-colors shadow-xs">
              ${
                params.darkMode
                  ? `<svg class="w-4 h-4 text-amber-400" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="4"/><path d="M12 2v2m0 16v2M4.93 4.93l1.41 1.41m11.32 11.32 1.41 1.41M2 12h2m16 0h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41"/></svg>`
                  : `<svg class="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z"/></svg>`
              }
            </button>
            <button type="button" id="lp-nav-login" class="px-4 py-2 rounded-xl text-sm font-semibold border border-blue-200 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-blue-50 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-100 whitespace-nowrap shrink-0 transition-colors">
              Login
            </button>
            <button type="button" id="lp-open-signup" class="mv-btn-primary px-4 py-2 rounded-xl text-sm font-semibold whitespace-nowrap shrink-0">
              Sign Up
            </button>
          </div>
        </div>
      </header>

      <!-- Focused Split Hero -->
      <section id="top" class="max-w-6xl mx-auto px-6 pt-12 pb-14 lg:pt-16 lg:pb-18">
        <div class="grid lg:grid-cols-12 gap-12 items-stretch">
          <div class="lg:col-span-6 flex flex-col justify-center">
            <p class="text-xs font-bold tracking-wide text-blue-600 dark:text-sky-400 mb-3">
              MediVault Clinical Cloud · Signed Smart Health QR
            </p>
            <h1 class="text-4xl sm:text-[44px] font-extrabold tracking-tight text-slate-900 dark:text-white leading-[1.12] [text-wrap:balance]">
              Your Complete Medical Identity, One <span class="text-blue-600 dark:text-sky-400">Consent-Gated QR</span> Away.
            </h1>
            <p class="mt-5 text-base text-slate-600 dark:text-slate-300 leading-relaxed max-w-xl">
              Connect patients, physicians, hospitals, diagnostic labs, and pharmacies on a single privacy-first health network with revocable QR verification and Gemini clinical intelligence.
            </p>

            <div class="mt-8 flex flex-wrap items-center gap-3.5">
              <button type="button" id="lp-hero-signup" class="mv-btn-primary px-6 py-3 rounded-xl text-sm font-semibold whitespace-nowrap shrink-0">
                Create Health Vault Account
              </button>
              <button type="button" id="lp-hero-login" class="px-5 py-3 rounded-xl text-sm font-semibold border border-blue-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-blue-50 dark:hover:bg-slate-800 whitespace-nowrap shrink-0 shadow-xs">
                Login to Portal
              </button>
            </div>

            <div class="mt-10 pt-6 border-t border-blue-200/70 dark:border-slate-800 flex flex-wrap items-center gap-x-8 gap-y-3 text-xs text-slate-600 dark:text-slate-400">
              <span><strong class="text-slate-900 dark:text-white font-mono">6</strong> Role Portals</span>
              <span aria-hidden="true">·</span>
              <span><strong class="text-blue-600 dark:text-sky-400 font-mono">HMAC-256</strong> Signed QR Tokens</span>
              <span aria-hidden="true">·</span>
              <span><strong class="text-emerald-600 dark:text-emerald-400 font-mono">100%</strong> Consent Audited</span>
            </div>
          </div>

          <div class="lg:col-span-6">
            <div class="h-full min-h-[340px] rounded-[22px] overflow-hidden border border-blue-200/80 dark:border-slate-800 bg-slate-900 relative shadow-xl">
              <img src="/src/assets/images/hero_medivault_clinical_1797502843898.jpg"
                alt="Physician reviewing MediVault clinical analytics"
                referrerpolicy="no-referrer"
                class="w-full h-full object-cover" />
              <div class="absolute inset-x-0 bottom-0 p-6 bg-gradient-to-t from-[#061A38]/95 via-[#061A38]/65 to-transparent text-white">
                <div class="text-[11px] font-mono text-sky-300">Zero-PII QR Architecture · Revocable Token Reference</div>
                <div class="text-sm font-medium mt-1">Medical records never live inside a QR code and stay locked until the patient approves access.</div>
              </div>
            </div>
          </div>
        </div>
      </section>

      <!-- Organized Portal Explorer (Clean Segmented Tabs + Single Spotlight Panel) -->
      <section id="portals" class="max-w-6xl mx-auto px-6 py-14 border-t border-blue-200/60 dark:border-slate-800">
        <div class="flex flex-col md:flex-row md:items-end justify-between gap-4 mb-8">
          <div>
            <h2 class="text-2xl font-extrabold text-slate-900 dark:text-white">Explore Clinical Portals</h2>
            <p class="text-sm text-slate-600 dark:text-slate-400 mt-1">Select a role below to preview its workspace or sign in directly.</p>
          </div>
          <div id="lp-portal-tabs" class="inline-flex flex-wrap items-center gap-1 p-1.5 bg-white/80 dark:bg-slate-900 border border-blue-100 dark:border-slate-800 rounded-2xl shadow-xs">
            ${PORTALS.map((p) => {
              const active = p.role === activePortal.role;
              return `<button type="button" data-portal-tab="${esc(p.role)}"
                class="px-3.5 py-2 rounded-xl text-xs font-semibold transition-all whitespace-nowrap ${
                  active
                    ? 'mv-nav-active text-white'
                    : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white hover:bg-blue-50 dark:hover:bg-slate-800'
                }">${esc(p.tabLabel)}</button>`;
            }).join('')}
          </div>
        </div>

        <div id="lp-portal-spotlight" class="mv-card p-7 sm:p-9 grid lg:grid-cols-12 gap-8 items-center">
          <div class="lg:col-span-7 space-y-4">
            <div class="text-xs font-mono ${activePortal.accentText}">${esc(activePortal.identity)}</div>
            <h3 class="text-2xl font-extrabold text-slate-900 dark:text-white">${esc(activePortal.title)}</h3>
            <p class="text-sm text-slate-600 dark:text-slate-300 leading-relaxed">${esc(activePortal.summary)}</p>

            <div class="pt-3 flex flex-wrap items-center gap-3">
              ${
                activePortal.isRestricted
                  ? `<button type="button" id="lp-spotlight-admin-btn" class="mv-btn-emerald px-5 py-2.5 rounded-xl text-xs font-semibold whitespace-nowrap">
                       ${params.superAdminConfigured ? 'Owner Super Admin Login' : 'Claim Owner Super Admin'}
                     </button>`
                  : `<button type="button" data-login-role="${esc(activePortal.role)}" class="mv-btn-primary px-5 py-2.5 rounded-xl text-xs font-semibold whitespace-nowrap">
                       Login to ${esc(activePortal.tabLabel)} Portal
                     </button>
                     <button type="button" data-signup-role="${esc(activePortal.role)}" class="px-4 py-2.5 rounded-xl text-xs font-semibold border border-blue-200 dark:border-slate-700 hover:bg-blue-50 dark:hover:bg-slate-800 whitespace-nowrap">
                       Sign Up as ${esc(activePortal.tabLabel)}
                     </button>`
              }
            </div>
          </div>

          <div class="lg:col-span-5 p-5 rounded-2xl mv-tile space-y-3">
            <div class="text-xs font-bold text-slate-900 dark:text-white">Core Workspace Capabilities</div>
            <ul class="space-y-2.5 text-xs text-slate-600 dark:text-slate-300">
              ${activePortal.highlights
                .map(
                  (h) => `<li class="flex items-start gap-2.5">
                    <svg class="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><polyline points="20 6 9 17 4 12"/></svg>
                    <span>${esc(h)}</span>
                  </li>`,
                )
                .join('')}
            </ul>
          </div>
        </div>
      </section>

      <!-- Clean 3-Step Workflow -->
      <section id="workflow" class="max-w-6xl mx-auto px-6 py-14 border-t border-blue-200/60 dark:border-slate-800">
        <h2 class="text-2xl font-extrabold text-slate-900 dark:text-white mb-8">How MediVault Protects Every Record</h2>
        <div class="grid md:grid-cols-3 gap-6">
          <div class="mv-card p-6">
            <div class="text-xs font-mono font-semibold text-blue-600 dark:text-sky-400">01. Signed QR Token</div>
            <h3 class="text-base font-bold mt-2">Zero-PII Digital Health Card</h3>
            <p class="text-sm text-slate-600 dark:text-slate-400 mt-2 leading-relaxed">
              Each QR code stores only a random token ID and HMAC-SHA256 signature. Patients can rotate or revoke tokens immediately.
            </p>
          </div>
          <div class="mv-card p-6">
            <div class="text-xs font-mono font-semibold text-teal-600 dark:text-teal-400">02. Explicit Consent</div>
            <h3 class="text-base font-bold mt-2">Provider Scan & Approval</h3>
            <p class="text-sm text-slate-600 dark:text-slate-400 mt-2 leading-relaxed">
              When a physician scans a QR card, MediVault verifies identity and alerts the patient to approve or reject record access.
            </p>
          </div>
          <div id="security" class="mv-card p-6">
            <div class="text-xs font-mono font-semibold text-blue-600 dark:text-sky-400">03. Clinical AI & Audit</div>
            <h3 class="text-base font-bold mt-2">Structured Care & Logs</h3>
            <p class="text-sm text-slate-600 dark:text-slate-400 mt-2 leading-relaxed">
              Gemini AI summarizes authorized labs and checks drug-allergy conflicts while every access event is written to the audit log.
            </p>
          </div>
        </div>
      </section>

      <!-- Deep Navy Security & Emergency Banner -->
      <section id="emergency" class="max-w-6xl mx-auto px-6 pb-16">
        <div class="mv-security-bar p-6 sm:p-8 flex flex-col sm:flex-row sm:items-center justify-between gap-4 relative overflow-hidden">
          <svg class="absolute right-32 inset-y-0 h-full w-64 text-sky-400/15 pointer-events-none" viewBox="0 0 320 72" fill="none">
            <path d="M0 36 H90 L108 18 L124 54 L142 10 L158 58 L174 34 H320" stroke="currentColor" stroke-width="2"/>
          </svg>
          <div class="relative z-10">
            <div class="text-xs font-mono text-sky-300">First Responder Utility · Signed Zero-PII QR</div>
            <h3 class="text-lg font-bold text-white mt-1">Verify an Emergency QR Token</h3>
            <p class="text-sm text-blue-100/80 mt-1">
              Returns only patient-approved emergency fields (Blood Group, Allergies, Emergency Contact) without exposing medical history.
            </p>
          </div>
          <button type="button" id="lp-open-emergency-verify" class="relative z-10 mv-btn-emerald px-5 py-2.5 rounded-xl text-xs font-semibold whitespace-nowrap shrink-0">
            Verify Emergency QR →
          </button>
        </div>
      </section>

      <footer class="border-t border-blue-200/60 dark:border-slate-800 py-8 px-6 text-center text-xs text-slate-500 dark:text-slate-400">
        MediVault – AI-Powered Smart Health QR Card · Informational AI insights never replace licensed medical advice.
      </footer>

      <div id="lp-modal-root"></div>
    </div>
  `;
}

export function bindLandingEvents(params: {
  darkMode: boolean;
  superAdminConfigured: boolean;
  onToggleTheme: () => void;
  onAuthenticated: (session: AuthSession) => Promise<void> | void;
  onRerenderLanding: () => void;
}): void {
  document.getElementById('lp-theme-btn')?.addEventListener('click', params.onToggleTheme);

  document.querySelectorAll<HTMLElement>('[data-portal-tab]').forEach((tabBtn) => {
    tabBtn.addEventListener('click', () => {
      selectedLandingRole = tabBtn.dataset.portalTab || 'patient';
      params.onRerenderLanding();
    });
  });

  const openModal = (html: string, backAction?: () => void) => {
    const root = document.getElementById('lp-modal-root');
    if (!root) return;
    root.innerHTML = `
      <div id="lp-modal-overlay" class="fixed inset-0 z-50 bg-slate-950/60 mv-glass flex items-center justify-center p-4">
        <div class="w-full max-w-md rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-2xl p-6 mv-fade-in max-h-[90vh] overflow-y-auto">
          ${
            backAction
              ? `<button type="button" id="lp-modal-back" class="inline-flex items-center gap-1 text-xs font-semibold text-slate-500 hover:text-slate-900 dark:hover:text-white mb-3">
                   <svg class="w-3.5 h-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><path d="m15 18-6-6 6-6"/></svg>
                   Back
                 </button>`
              : ''
          }
          ${html}
        </div>
      </div>
    `;
    document.getElementById('lp-modal-overlay')?.addEventListener('click', (e) => {
      if ((e.target as HTMLElement).id === 'lp-modal-overlay') root.innerHTML = '';
    });
    document.getElementById('lp-modal-close')?.addEventListener('click', () => {
      root.innerHTML = '';
    });
    if (backAction) {
      document.getElementById('lp-modal-back')?.addEventListener('click', backAction);
    }
  };

  const handleGoogleAuth = async (
    role: string,
    extras?: { orgName?: string; licenseNo?: string; bloodGroup?: string },
  ) => {
    try {
      const fbUser = await signInWithGoogleFirebase();
      const idToken = await fbUser.getIdToken();
      const data = await apiFetch<AuthSession & { patientUid?: string; bloodGroup?: string }>(
        '/api/auth/firebase-google',
        {
          method: 'POST',
          body: JSON.stringify({ idToken, role, ...extras }),
        },
      );
      setAuthToken(data.token);
      try {
        await syncUserProfileToFirestore({
          role: data.user.role,
          displayName: data.user.full_name,
          email: data.user.email,
          patientUid: data.patientUid,
          bloodGroup: data.bloodGroup || extras?.bloodGroup,
          photoUrl: fbUser.photoURL || data.user.avatar_url,
        });
      } catch (err) {
        console.warn('Firestore profile sync deferred:', err);
      }
      showToast(`Signed in via Google (${data.user.role.replace('_', ' ')})`, 'success', 'Firebase Authenticated');
      await params.onAuthenticated(data);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Google Sign-In failed', 'error', 'Authentication Error');
    }
  };

  const openLoginModal = (defaultRole = 'patient') => {
    const emailHints: Record<string, string> = {
      patient: 'patient@example.com',
      doctor: 'doctor@clinic.org',
      hospital: 'operations@hospital.org',
      laboratory: 'diagnostics@lab.org',
      pharmacy: 'dispensary@pharmacy.org',
      super_admin: 'owner@medivault.org',
    };
    const roleOptions = [
      ['patient', 'Patient Portal'],
      ['doctor', 'Doctor Portal'],
      ['hospital', 'Hospital Portal'],
      ['laboratory', 'Laboratory Portal'],
      ['pharmacy', 'Pharmacy Portal'],
      ['super_admin', 'Owner Admin Portal'],
    ];
    openModal(
      `
      <div class="flex items-center justify-between mb-1">
        <h3 class="text-lg font-bold">Login to MediVault</h3>
        <button id="lp-modal-close" type="button" class="text-slate-400 hover:text-slate-700 dark:hover:text-white text-xl">&times;</button>
      </div>
      <p class="text-xs text-slate-500 dark:text-slate-400 mb-4">Access your Patient, Doctor, Hospital, Lab, Pharmacy, or Owner Admin account.</p>
      <form id="lp-login-form" class="space-y-4">
        <div>
          <label class="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">Portal Role</label>
          <select id="lp-login-role-sel" name="role" class="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-sm">
            ${roleOptions
              .map(([val, label]) => `<option value="${val}" ${val === defaultRole ? 'selected' : ''}>${label}</option>`)
              .join('')}
          </select>
        </div>
        <div id="lp-login-admin-claim-note" class="${defaultRole === 'super_admin' && !params.superAdminConfigured ? '' : 'hidden'} p-2.5 rounded-lg bg-teal-50 dark:bg-teal-950/40 border border-teal-200 dark:border-teal-800 text-xs text-teal-800 dark:text-teal-200 flex items-center justify-between gap-2">
          <span>No Owner Admin password set yet?</span>
          <button type="button" id="lp-login-to-claim-admin" class="font-bold underline whitespace-nowrap">Claim Admin Setup →</button>
        </div>
        <div>
          <label class="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">Registered Email Address</label>
          <input id="lp-login-email-input" name="email" type="email" required placeholder="${esc(emailHints[defaultRole] || 'name@example.org')}" class="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-sm" />
        </div>
        <div>
          <label class="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">Password</label>
          <input name="password" type="password" required placeholder="••••••••" class="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-sm" />
        </div>
        <div class="flex items-center justify-between text-xs">
          <button type="button" id="lp-forgot-link" class="text-blue-600 dark:text-blue-400 hover:underline">Forgot password (OTP)?</button>
        </div>
        <button type="submit" class="w-full mv-btn-primary py-2.5 rounded-xl text-sm font-semibold">Login</button>
        <div class="relative py-1">
          <div class="absolute inset-0 flex items-center"><div class="w-full border-t border-slate-200 dark:border-slate-800"></div></div>
          <div class="relative flex justify-center text-[11px] uppercase"><span class="bg-white dark:bg-slate-900 px-2 text-slate-400">Or</span></div>
        </div>
        <button type="button" id="lp-google-login-btn" class="w-full py-2.5 px-4 rounded-xl text-xs font-semibold border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 flex items-center justify-center gap-2 transition-colors">
          <svg class="w-4 h-4" viewBox="0 0 24 24"><path fill="#4285F4" d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.665-5.17 3.665-9.17Z"/><path fill="#34A853" d="M12 24c3.3 0 6.08-1.09 8.11-2.96l-3.88-3.05c-1.09.73-2.48 1.16-4.23 1.16-3.25 0-6-2.19-6.98-5.14H1.01v3.14C3.05 21.19 7.21 24 12 24Z"/><path fill="#FBBC05" d="M5.02 14.01c-.25-.73-.39-1.51-.39-2.31s.14-1.58.39-2.31V6.25H1.01A11.98 11.98 0 0 0 0 11.7c0 1.93.46 3.76 1.01 5.45l4.01-3.14Z"/><path fill="#EA4335" d="M12 4.65c1.8 0 3.41.62 4.68 1.83l3.51-3.51C18.07 1.09 15.3 0 12 0 7.21 0 3.05 2.81 1.01 6.85l4.01 3.14C6 7.04 8.75 4.65 12 4.65Z"/></svg>
          Continue with Google (Firebase)
        </button>
        <div class="text-center text-xs text-slate-500 pt-1 border-t border-slate-100 dark:border-slate-800">
          Don't have an account yet?
          <button type="button" id="lp-switch-to-signup" class="text-blue-600 dark:text-sky-400 font-semibold hover:underline ml-1">Sign Up →</button>
        </div>
      </form>
    `,
      () => {
        const root = document.getElementById('lp-modal-root');
        if (root) root.innerHTML = '';
      },
    );

    const loginRoleSel = document.getElementById('lp-login-role-sel') as HTMLSelectElement | null;
    const loginEmailInp = document.getElementById('lp-login-email-input') as HTMLInputElement | null;
    const adminClaimNote = document.getElementById('lp-login-admin-claim-note');
    loginRoleSel?.addEventListener('change', () => {
      if (loginEmailInp) loginEmailInp.placeholder = emailHints[loginRoleSel.value] || 'name@example.org';
      if (adminClaimNote) {
        adminClaimNote.classList.toggle('hidden', !(loginRoleSel.value === 'super_admin' && !params.superAdminConfigured));
      }
    });

    document.getElementById('lp-login-to-claim-admin')?.addEventListener('click', () => openAdminModal());
    document.getElementById('lp-google-login-btn')?.addEventListener('click', () => {
      void handleGoogleAuth(loginRoleSel?.value || defaultRole);
    });
    document.getElementById('lp-forgot-link')?.addEventListener('click', () => openForgotModal(loginRoleSel?.value || defaultRole));
    document.getElementById('lp-switch-to-signup')?.addEventListener('click', () => {
      const chosen = loginRoleSel?.value || 'patient';
      openRegisterModal(chosen === 'super_admin' ? 'patient' : chosen);
    });
    document.getElementById('lp-login-form')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const fd = new FormData(e.target as HTMLFormElement);
      try {
        const data = await apiFetch<AuthSession>('/api/auth/login', {
          method: 'POST',
          body: JSON.stringify(Object.fromEntries(fd)),
        });
        setAuthToken(data.token);
        showToast('Logged in successfully', 'success', 'Welcome Back');
        await params.onAuthenticated(data);
      } catch (err) {
        showToast(err instanceof Error ? err.message : 'Login failed', 'error', 'Authentication Failed');
      }
    });
  };

  const openRegisterModal = (defaultRole = 'patient') => {
    openModal(
      `
      <div class="flex items-center justify-between mb-1">
        <h3 class="text-lg font-bold">Sign Up — Create Account</h3>
        <button id="lp-modal-close" type="button" class="text-slate-400 hover:text-slate-700 dark:hover:text-white text-xl">&times;</button>
      </div>
      <p class="text-xs text-slate-500 dark:text-slate-400 mb-4">Fields adapt to your role. Patients receive an instant Smart Health QR Card.</p>
      <form id="lp-reg-form" class="space-y-3.5">
        <div>
          <label class="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">Account Type</label>
          <select name="role" class="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-sm">
            ${['patient', 'doctor', 'hospital', 'laboratory', 'pharmacy']
              .map((r) => `<option value="${r}" ${r === defaultRole ? 'selected' : ''}>${r.charAt(0).toUpperCase() + r.slice(1)}</option>`)
              .join('')}
          </select>
        </div>
        <div>
          <label id="lp-reg-name-label" class="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">Full Name</label>
          <input name="fullName" required placeholder="e.g. Maya Patel" class="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-sm" />
        </div>
        <div class="grid grid-cols-2 gap-3">
          <div>
            <label class="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">Email</label>
            <input name="email" type="email" required placeholder="maya@example.org" class="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-sm" />
          </div>
          <div>
            <label class="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">Phone</label>
            <input name="phone" placeholder="+1-415-555-0100" class="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-sm" />
          </div>
        </div>
        <div id="lp-reg-blood-wrap">
          <label class="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">Blood Group</label>
          <select name="bloodGroup" class="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-sm">
            ${['O+', 'O-', 'A+', 'A-', 'B+', 'B-', 'AB+', 'AB-'].map((b) => `<option value="${b}">${b}</option>`).join('')}
          </select>
        </div>
        <div id="lp-reg-provider-wrap" class="hidden grid grid-cols-2 gap-3">
          <div>
            <label id="lp-reg-org-label" class="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">Specialization / Facility</label>
            <input name="orgName" disabled placeholder="e.g. Cardiology" class="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-sm" />
          </div>
          <div>
            <label id="lp-reg-license-label" class="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">License / Reg ID</label>
            <input name="licenseNo" disabled placeholder="e.g. MD-2026-4410" class="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-sm" />
          </div>
        </div>
        <div>
          <label class="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">Create Password (min 8 characters)</label>
          <input name="password" type="password" minlength="8" required class="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-sm" />
        </div>
        <button id="lp-reg-submit-btn" type="submit" class="w-full mv-btn-primary py-2.5 rounded-xl text-sm font-semibold">Create Patient Account & Provision QR</button>
        <button type="button" id="lp-google-signup-btn" class="w-full py-2.5 px-4 rounded-xl text-xs font-semibold border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 flex items-center justify-center gap-2 transition-colors">
          <svg class="w-4 h-4" viewBox="0 0 24 24"><path fill="#4285F4" d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.665-5.17 3.665-9.17Z"/><path fill="#34A853" d="M12 24c3.3 0 6.08-1.09 8.11-2.96l-3.88-3.05c-1.09.73-2.48 1.16-4.23 1.16-3.25 0-6-2.19-6.98-5.14H1.01v3.14C3.05 21.19 7.21 24 12 24Z"/><path fill="#FBBC05" d="M5.02 14.01c-.25-.73-.39-1.51-.39-2.31s.14-1.58.39-2.31V6.25H1.01A11.98 11.98 0 0 0 0 11.7c0 1.93.46 3.76 1.01 5.45l4.01-3.14Z"/><path fill="#EA4335" d="M12 4.65c1.8 0 3.41.62 4.68 1.83l3.51-3.51C18.07 1.09 15.3 0 12 0 7.21 0 3.05 2.81 1.01 6.85l4.01 3.14C6 7.04 8.75 4.65 12 4.65Z"/></svg>
          Sign Up with Google (Firebase)
        </button>
        <div class="text-center text-xs text-slate-500 pt-1 border-t border-slate-100 dark:border-slate-800">
          Already registered?
          <button type="button" id="lp-switch-to-login" class="text-blue-600 dark:text-sky-400 font-semibold hover:underline ml-1">Login →</button>
        </div>
      </form>
    `,
      () => {
        const root = document.getElementById('lp-modal-root');
        if (root) root.innerHTML = '';
      },
    );

    const regForm = document.getElementById('lp-reg-form') as HTMLFormElement | null;
    const roleSelect = regForm?.querySelector<HTMLSelectElement>('select[name="role"]');
    const bloodWrap = document.getElementById('lp-reg-blood-wrap');
    const providerWrap = document.getElementById('lp-reg-provider-wrap');
    const orgInput = regForm?.querySelector<HTMLInputElement>('input[name="orgName"]');
    const licenseInput = regForm?.querySelector<HTMLInputElement>('input[name="licenseNo"]');
    const bloodSelect = regForm?.querySelector<HTMLSelectElement>('select[name="bloodGroup"]');
    const nameLabel = document.getElementById('lp-reg-name-label');
    const orgLabel = document.getElementById('lp-reg-org-label');
    const licenseLabel = document.getElementById('lp-reg-license-label');
    const submitBtn = document.getElementById('lp-reg-submit-btn');

    const syncRoleFields = () => {
      const role = roleSelect?.value || 'patient';
      const isPatient = role === 'patient';

      if (bloodWrap) bloodWrap.classList.toggle('hidden', !isPatient);
      if (bloodSelect) bloodSelect.disabled = !isPatient;

      if (providerWrap) providerWrap.classList.toggle('hidden', isPatient);
      if (orgInput) {
        orgInput.disabled = isPatient;
        orgInput.required = !isPatient;
        if (isPatient) orgInput.value = '';
      }
      if (licenseInput) {
        licenseInput.disabled = isPatient;
        licenseInput.required = !isPatient;
        if (isPatient) licenseInput.value = '';
      }

      if (nameLabel) {
        nameLabel.textContent = isPatient ? 'Full Name' : role === 'doctor' ? 'Physician Full Name' : 'Admin / Contact Name';
      }
      if (orgLabel && orgInput) {
        if (role === 'doctor') {
          orgLabel.textContent = 'Specialization';
          orgInput.placeholder = 'e.g. Internal Medicine';
        } else if (role === 'hospital') {
          orgLabel.textContent = 'Hospital Name';
          orgInput.placeholder = 'e.g. City General Hospital';
        } else if (role === 'laboratory') {
          orgLabel.textContent = 'Laboratory Name';
          orgInput.placeholder = 'e.g. Precision Diagnostics';
        } else {
          orgLabel.textContent = 'Pharmacy Name';
          orgInput.placeholder = 'e.g. MedCare Pharmacy';
        }
      }
      if (licenseLabel && licenseInput) {
        if (role === 'doctor') {
          licenseLabel.textContent = 'Medical License No';
          licenseInput.placeholder = 'e.g. MD-2026-4410';
        } else if (role === 'hospital') {
          licenseLabel.textContent = 'Hospital Registration No';
          licenseInput.placeholder = 'e.g. HOSP-REG-102';
        } else if (role === 'laboratory') {
          licenseLabel.textContent = 'CAP / ISO Accreditation No';
          licenseInput.placeholder = 'e.g. LAB-ISO-8821';
        } else {
          licenseLabel.textContent = 'Pharmacy License No';
          licenseInput.placeholder = 'e.g. RX-LIC-3309';
        }
      }
      if (submitBtn) {
        submitBtn.textContent = isPatient
          ? 'Create Patient Account & Provision QR'
          : `Register ${role.charAt(0).toUpperCase() + role.slice(1)} Account`;
      }
    };
    syncRoleFields();
    roleSelect?.addEventListener('change', syncRoleFields);

    document.getElementById('lp-google-signup-btn')?.addEventListener('click', () => {
      const role = roleSelect?.value || 'patient';
      void handleGoogleAuth(role, {
        bloodGroup: bloodSelect?.value || 'O+',
        orgName: orgInput?.value.trim() || undefined,
        licenseNo: licenseInput?.value.trim() || undefined,
      });
    });

    document.getElementById('lp-switch-to-login')?.addEventListener('click', () => openLoginModal(roleSelect?.value || 'patient'));

    regForm?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const fd = new FormData(e.target as HTMLFormElement);
      try {
        const data = await apiFetch<AuthSession>('/api/auth/register', {
          method: 'POST',
          body: JSON.stringify(Object.fromEntries(fd)),
        });
        setAuthToken(data.token);
        showToast('Account created successfully', 'success', 'Welcome to MediVault');
        await params.onAuthenticated(data);
      } catch (err) {
        showToast(err instanceof Error ? err.message : 'Registration failed', 'error', 'Registration Error');
      }
    });
  };

  const openForgotModal = (returnRole = 'patient') => {
    openModal(
      `
      <div class="flex items-center justify-between mb-4">
        <h3 class="text-lg font-bold">Password Reset (OTP Verification)</h3>
        <button id="lp-modal-close" type="button" class="text-slate-400 hover:text-slate-700 dark:hover:text-white text-xl">&times;</button>
      </div>
      <div class="space-y-4">
        <div class="flex gap-2">
          <input id="otp-email-input" type="email" placeholder="Registered email" class="flex-1 px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-sm" />
          <button id="otp-send-btn" type="button" class="mv-btn-emerald px-3 py-2 rounded-lg text-xs font-semibold whitespace-nowrap">Send OTP</button>
        </div>
        <div id="otp-dev-banner" class="hidden p-3 rounded-lg bg-blue-50 dark:bg-blue-950/40 border border-blue-200 dark:border-blue-800 text-xs"></div>
        <form id="otp-reset-form" class="space-y-3">
          <input name="otp" required placeholder="6-digit OTP code" class="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-sm font-mono" />
          <input name="newPassword" type="password" minlength="8" required placeholder="New password (min 8 chars)" class="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-sm" />
          <button type="submit" class="w-full mv-btn-primary py-2.5 rounded-xl text-sm font-semibold">Reset Password</button>
        </form>
      </div>
    `,
      () => openLoginModal(returnRole),
    );

    document.getElementById('otp-send-btn')?.addEventListener('click', async () => {
      const email = (document.getElementById('otp-email-input') as HTMLInputElement).value.trim();
      if (!email) return showToast('Enter your email address first', 'warning', 'Email Required');
      try {
        const res = await apiFetch<{ message: string; devMockOtp?: string }>('/api/auth/request-otp', {
          method: 'POST',
          body: JSON.stringify({ target: email, purpose: 'password_reset' }),
        });
        const banner = document.getElementById('otp-dev-banner');
        if (banner) {
          banner.classList.remove('hidden');
          banner.innerHTML = res.devMockOtp
            ? `Development Mode Mock OTP: <strong class="font-mono">${esc(res.devMockOtp)}</strong> (Configure <code class="font-mono">SMS_PROVIDER_API_KEY</code> for live SMS delivery).`
            : esc(res.message);
        }
        showToast('OTP verification code ready', 'info', 'OTP Generated');
      } catch (err) {
        showToast(err instanceof Error ? err.message : 'Failed to generate OTP', 'error');
      }
    });

    document.getElementById('otp-reset-form')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const email = (document.getElementById('otp-email-input') as HTMLInputElement).value.trim();
      const fd = new FormData(e.target as HTMLFormElement);
      try {
        await apiFetch('/api/auth/reset-password', {
          method: 'POST',
          body: JSON.stringify({ email, otp: fd.get('otp'), newPassword: fd.get('newPassword') }),
        });
        showToast('Password updated! Please sign in.', 'success', 'Password Reset');
        openLoginModal(returnRole);
      } catch (err) {
        showToast(err instanceof Error ? err.message : 'OTP reset failed', 'error');
      }
    });
  };

  const openAdminModal = () => {
    const closeRoot = () => {
      const root = document.getElementById('lp-modal-root');
      if (root) root.innerHTML = '';
    };

    const googleOwnerBtn = `
      <div class="relative py-1">
        <div class="absolute inset-0 flex items-center"><div class="w-full border-t border-slate-200 dark:border-slate-800"></div></div>
        <div class="relative flex justify-center text-[11px] uppercase"><span class="bg-white dark:bg-slate-900 px-2 text-slate-400">Or</span></div>
      </div>
      <button type="button" id="lp-google-admin-btn" class="w-full py-2.5 px-4 rounded-xl text-xs font-semibold border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 flex items-center justify-center gap-2 transition-colors">
        <svg class="w-4 h-4" viewBox="0 0 24 24"><path fill="#4285F4" d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.665-5.17 3.665-9.17Z"/><path fill="#34A853" d="M12 24c3.3 0 6.08-1.09 8.11-2.96l-3.88-3.05c-1.09.73-2.48 1.16-4.23 1.16-3.25 0-6-2.19-6.98-5.14H1.01v3.14C3.05 21.19 7.21 24 12 24Z"/><path fill="#FBBC05" d="M5.02 14.01c-.25-.73-.39-1.51-.39-2.31s.14-1.58.39-2.31V6.25H1.01A11.98 11.98 0 0 0 0 11.7c0 1.93.46 3.76 1.01 5.45l4.01-3.14Z"/><path fill="#EA4335" d="M12 4.65c1.8 0 3.41.62 4.68 1.83l3.51-3.51C18.07 1.09 15.3 0 12 0 7.21 0 3.05 2.81 1.01 6.85l4.01 3.14C6 7.04 8.75 4.65 12 4.65Z"/></svg>
        Continue with Google (Owner Account)
      </button>
    `;

    if (!params.superAdminConfigured) {
      openModal(
        `
        <div class="flex items-center justify-between mb-4">
          <h3 class="text-lg font-bold">Owner Super Admin Setup</h3>
          <button id="lp-modal-close" type="button" class="text-slate-400 hover:text-slate-700 dark:hover:text-white text-xl">&times;</button>
        </div>
        <p class="text-xs text-slate-600 dark:text-slate-400 mb-4">
          Super Administrator access is restricted exclusively to the website owner. Claim one-time owner credentials below or sign in with your owner Google account.
        </p>
        <form id="lp-claim-admin-form" class="space-y-3.5">
          <div>
            <label class="block text-xs font-medium mb-1">Owner Full Name</label>
            <input name="fullName" required value="Platform Owner" class="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-sm" />
          </div>
          <div>
            <label class="block text-xs font-medium mb-1">Owner Email</label>
            <input name="email" type="email" required placeholder="owner@medivault.org" class="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-sm" />
          </div>
          <div>
            <label class="block text-xs font-medium mb-1">Owner Password (min 8 chars)</label>
            <input name="password" type="password" minlength="8" required class="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-sm" />
          </div>
          <button type="submit" class="w-full mv-btn-emerald py-2.5 rounded-xl text-sm font-semibold">Claim Owner Super Admin</button>
          ${googleOwnerBtn}
        </form>
      `,
        closeRoot,
      );
      document.getElementById('lp-claim-admin-form')?.addEventListener('submit', async (e) => {
        e.preventDefault();
        const fd = new FormData(e.target as HTMLFormElement);
        try {
          const data = await apiFetch<AuthSession>('/api/auth/claim-super-admin', {
            method: 'POST',
            body: JSON.stringify(Object.fromEntries(fd)),
          });
          setAuthToken(data.token);
          showToast('Super Administrator access provisioned', 'success', 'Owner Console Ready');
          await params.onAuthenticated(data);
        } catch (err) {
          showToast(err instanceof Error ? err.message : 'Claim failed', 'error');
        }
      });
    } else {
      openModal(
        `
        <div class="flex items-center justify-between mb-4">
          <h3 class="text-lg font-bold">Super Administrator Sign In</h3>
          <button id="lp-modal-close" type="button" class="text-slate-400 hover:text-slate-700 dark:hover:text-white text-xl">&times;</button>
        </div>
        <p class="text-xs text-slate-500 dark:text-slate-400 mb-4">Owner credentials required. Public registration is disabled.</p>
        <form id="lp-admin-login-form" class="space-y-4">
          <input name="email" type="email" required placeholder="Owner email" class="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-sm" />
          <input name="password" type="password" required placeholder="Owner password" class="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-sm" />
          <button type="submit" class="w-full mv-btn-emerald py-2.5 rounded-xl text-sm font-semibold">Sign In as Owner</button>
          ${googleOwnerBtn}
        </form>
      `,
        closeRoot,
      );
      document.getElementById('lp-admin-login-form')?.addEventListener('submit', async (e) => {
        e.preventDefault();
        const fd = new FormData(e.target as HTMLFormElement);
        try {
          const data = await apiFetch<AuthSession>('/api/auth/login', {
            method: 'POST',
            body: JSON.stringify({ ...Object.fromEntries(fd), role: 'super_admin' }),
          });
          setAuthToken(data.token);
          showToast('Signed in to Super Administrator Console', 'success', 'Owner Authenticated');
          await params.onAuthenticated(data);
        } catch (err) {
          showToast(err instanceof Error ? err.message : 'Admin sign-in failed', 'error');
        }
      });
    }

    document.getElementById('lp-google-admin-btn')?.addEventListener('click', () => {
      void handleGoogleAuth('super_admin');
    });
  };

  const openEmergencyVerifyModal = () => {
    openModal(
      `
      <div class="flex items-center justify-between mb-4">
        <h3 class="text-lg font-bold">Emergency QR Verification</h3>
        <button id="lp-modal-close" type="button" class="text-slate-400 hover:text-slate-700 dark:hover:text-white text-xl">&times;</button>
      </div>
      <p class="text-xs text-slate-600 dark:text-slate-400 mb-3">
        Unauthenticated scans return ONLY patient-approved emergency fields (Blood Group, Allergies, Emergency Contact). Upload a QR PNG/JPG or enter a Token ID (<code class="font-mono">QR-...</code>) / Patient ID (<code class="font-mono">MV-PAT-...</code>).
      </p>
      <div id="lp-em-qr-scan-host" class="fixed -left-[9999px] top-0 w-72 h-72 opacity-0 pointer-events-none"></div>
      <form id="lp-em-verify-form" class="space-y-3">
        <textarea id="lp-em-raw-input" name="rawPayload" rows="3" required placeholder='Paste QR JSON, Token ID (e.g. QR-...), or Patient ID (e.g. MV-PAT-2026-...)' class="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs font-mono"></textarea>
        <div class="flex flex-wrap gap-2">
          <button type="submit" class="flex-1 mv-btn-emerald py-2.5 px-4 rounded-xl text-sm font-semibold">Verify Emergency Profile</button>
          <label class="px-3.5 py-2.5 rounded-xl text-xs font-semibold border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer inline-flex items-center">
            Scan QR Image
            <input id="lp-em-qr-file" type="file" accept="image/*" class="hidden" />
          </label>
        </div>
      </form>
      <div id="lp-em-result" class="mt-4"></div>
    `,
      () => {
        const root = document.getElementById('lp-modal-root');
        if (root) root.innerHTML = '';
      },
    );

    const runEmergencyVerify = async (rawPayload: string) => {
      const out = document.getElementById('lp-em-result');
      try {
        const res = await apiFetch<{ patient: Record<string, string>; accessLevel: string }>('/api/qr/verify', {
          method: 'POST',
          body: JSON.stringify({ rawPayload, mode: 'emergency' }),
        });
        showToast('Emergency profile verified', 'info', 'Emergency QR');
        if (out) {
          out.innerHTML = `
            <div class="p-4 rounded-xl bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-900 space-y-1.5 text-xs">
              <div class="flex items-center justify-between gap-2">
                <span class="font-bold text-red-800 dark:text-red-300">EMERGENCY SUMMARY · ${esc(res.patient.patient_uid)}</span>
                <span class="font-mono text-[11px] text-red-700 dark:text-red-400">${esc(res.patient.token_id || '')}</span>
              </div>
              <div><strong>Patient:</strong> ${esc(res.patient.full_name)}</div>
              <div><strong>DOB / Gender:</strong> ${esc(res.patient.dob || '—')} · ${esc(res.patient.gender || '—')}</div>
              <div><strong>Blood Group:</strong> ${esc(res.patient.blood_group)}</div>
              <div><strong>Allergies:</strong> ${esc(res.patient.allergies)}</div>
              <div><strong>Conditions:</strong> ${esc(res.patient.chronic_conditions)}</div>
              <div><strong>Emergency Contact:</strong> ${esc(res.patient.emergency_contact)}</div>
              <div><strong>Critical Instructions:</strong> ${esc(res.patient.critical_instructions)}</div>
            </div>
          `;
        }
      } catch (err) {
        let tokenId = rawPayload.trim();
        try {
          const parsed = JSON.parse(rawPayload.trim()) as { tokenId?: string };
          if (parsed.tokenId) tokenId = parsed.tokenId.trim();
        } catch {
          if (/^https?:\/\//i.test(rawPayload.trim())) {
            try {
              const url = new URL(rawPayload.trim());
              tokenId = (url.searchParams.get('tokenId') || tokenId).trim();
            } catch {
              // ignore
            }
          } else {
            const match = rawPayload.match(/\b(QR-[A-Z0-9-]+)\b/i);
            if (match) tokenId = match[1];
          }
        }
        if (/^QR-/i.test(tokenId)) {
          try {
            const cloudQr = await lookupQrTokenInFirestore(tokenId.toUpperCase());
            if (cloudQr && cloudQr.status === 'active' && cloudQr.mode === 'emergency' && out) {
              out.innerHTML = `
                <div class="p-4 rounded-xl bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-900 space-y-1.5 text-xs">
                  <div class="flex items-center justify-between gap-2">
                    <span class="font-bold text-red-800 dark:text-red-300">CLOUD EMERGENCY QR · ${esc(cloudQr.patientUid)}</span>
                    <span class="font-mono text-[11px] text-red-700 dark:text-red-400">${esc(cloudQr.tokenId)}</span>
                  </div>
                  <div><strong>Patient:</strong> ${esc(cloudQr.patientName)}</div>
                  <div><strong>Blood Group:</strong> ${esc(cloudQr.bloodGroup)}</div>
                  <div><strong>Allergies:</strong> ${esc(cloudQr.allergies || 'None recorded')}</div>
                  <div><strong>Emergency Contact:</strong> ${esc(cloudQr.emergencyContact || 'Not set')}</div>
                </div>
              `;
              showToast('Verified via Cloud Firestore Emergency Vault', 'info', 'Emergency QR');
              return;
            }
          } catch {
            // fall through to standard error display
          }
        }
        if (out) out.innerHTML = `<div class="p-3 rounded-lg bg-red-50 dark:bg-red-950/40 text-red-700 dark:text-red-300 text-xs">${esc(err instanceof Error ? err.message : 'Verification failed')}</div>`;
      }
    };

    document.getElementById('lp-em-qr-file')?.addEventListener('change', async (e) => {
      const inputEl = e.target as HTMLInputElement;
      const file = inputEl.files?.[0];
      if (!file) return;
      try {
        const decoded = await decodeQrFromImageFile(file, 'lp-em-qr-scan-host');
        const txt = document.getElementById('lp-em-raw-input') as HTMLTextAreaElement | null;
        if (txt) txt.value = decoded;
        await runEmergencyVerify(decoded);
      } catch (err) {
        showToast(err instanceof Error ? err.message : 'Could not decode QR from image', 'error');
      } finally {
        inputEl.value = '';
      }
    });

    document.getElementById('lp-em-verify-form')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const fd = new FormData(e.target as HTMLFormElement);
      const raw = String(fd.get('rawPayload') || '').trim();
      if (raw) await runEmergencyVerify(raw);
    });
  };

  document.getElementById('lp-nav-login')?.addEventListener('click', () => openLoginModal('patient'));
  document.getElementById('lp-hero-login')?.addEventListener('click', () => openLoginModal('patient'));
  document.getElementById('lp-open-signup')?.addEventListener('click', () => openRegisterModal('patient'));
  document.getElementById('lp-hero-signup')?.addEventListener('click', () => openRegisterModal('patient'));
  document.getElementById('lp-spotlight-admin-btn')?.addEventListener('click', openAdminModal);
  document.getElementById('lp-open-emergency-verify')?.addEventListener('click', openEmergencyVerifyModal);
  document.querySelectorAll<HTMLElement>('[data-login-role]').forEach((btn) => {
    btn.addEventListener('click', () => openLoginModal(btn.dataset.loginRole || 'patient'));
  });
  document.querySelectorAll<HTMLElement>('[data-signup-role]').forEach((btn) => {
    btn.addEventListener('click', () => openRegisterModal(btn.dataset.signupRole || 'patient'));
  });
}
