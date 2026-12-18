import Chart from 'chart.js/auto';
import {
  apiFetch,
  downloadAuthorizedFile,
  esc,
  generateFullPackagePdf,
  generateHealthCardPdf,
  generatePrescriptionPdf,
  previewAuthorizedFile,
  showToast,
} from '../utils/api';
import {
  deleteMedicalRecordMetaFromFirestore,
  revokeQrTokensInFirestore,
  saveMedicalRecordMetaToFirestore,
  syncQrTokenToFirestore,
  syncUserProfileToFirestore,
} from '../utils/firebaseVault';
import type { NavItem } from '../components/shell';

export const PATIENT_NAV: NavItem[] = [
  {
    id: 'dashboard',
    label: 'Dashboard',
    iconSvg: '<svg class="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="3" width="7" height="9" rx="1"/><rect x="14" y="3" width="7" height="5" rx="1"/><rect x="14" y="12" width="7" height="9" rx="1"/><rect x="3" y="16" width="7" height="5" rx="1"/></svg>',
  },
  {
    id: 'health-card',
    label: 'Digital Health Card',
    iconSvg: '<svg class="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="2" y="5" width="20" height="14" rx="2"/><rect x="14" y="9" width="4" height="4"/><path d="M6 10h5M6 14h4"/></svg>',
  },
  {
    id: 'records',
    label: 'Medical Records & AI',
    iconSvg: '<svg class="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/></svg>',
  },
  {
    id: 'timeline',
    label: 'Medical Timeline',
    iconSvg: '<svg class="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/></svg>',
  },
  {
    id: 'appointments',
    label: 'Appointments',
    iconSvg: '<svg class="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="4" width="18" height="18" rx="2"/><line x1="16" y1="2" x2="16" y2="6"/><line x1="8" y1="2" x2="8" y2="6"/><line x1="3" y1="10" x2="21" y2="10"/></svg>',
  },
  {
    id: 'consent',
    label: 'Consent & Transparency',
    iconSvg: '<svg class="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/></svg>',
  },
  {
    id: 'prescriptions',
    label: 'Prescriptions & Meds',
    iconSvg: '<svg class="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="m10.5 20.5 10-10a4.95 4.95 0 1 0-7-7l-10 10a4.95 4.95 0 1 0 7 7Z"/><path d="m8.5 8.5 7 7"/></svg>',
  },
  {
    id: 'emergency-family',
    label: 'Emergency & Family',
    iconSvg: '<svg class="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.87"/></svg>',
  },
  {
    id: 'ai-assistant',
    label: 'AI Health Assistant',
    iconSvg: '<svg class="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/></svg>',
  },
];

export interface PatientOverviewData {
  profile: Record<string, string>;
  emergencyProfile: Record<string, unknown>;
  activeQr: { token_id: string; signature: string; mode: string; expires_at: string; qrDataUrl: string; qrPayload?: string } | null;
  records: Array<Record<string, unknown>>;
  analyses: Array<Record<string, unknown>>;
  timeline: Array<Record<string, string>>;
  appointments: Array<Record<string, string>>;
  consents: Array<Record<string, string>>;
  prescriptions: Array<Record<string, unknown>>;
  schedules: Array<Record<string, string>>;
  familyProfiles: Array<Record<string, string>>;
  notifications: Array<Record<string, unknown>>;
  accessLogs: Array<Record<string, unknown>>;
  doctors: Array<Record<string, unknown>>;
}

let activeCharts: Chart[] = [];

function destroyCharts(): void {
  activeCharts.forEach((c) => c.destroy());
  activeCharts = [];
}

export function renderPatientView(data: PatientOverviewData, tab: string, searchQuery: string): string {
  const q = searchQuery.trim().toLowerCase();
  const p = data.profile;
  const firstName = (p.full_name || 'Patient').split(' ')[0];
  const patientInitials =
    (p.full_name || 'MV')
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((part) => part[0]?.toUpperCase() || '')
      .join('') || 'MV';
  const pendingConsents = data.consents.filter((c) => c.status === 'Pending');
  const upcomingApts = data.appointments.filter((a) => a.status === 'Scheduled' || a.status === 'Confirmed');
  const takenCount = data.schedules.filter((s) => s.adherence_status === 'Taken').length;
  const totalSchedules = data.schedules.length;
  const adherencePct = totalSchedules > 0 ? Math.round((takenCount / totalSchedules) * 100) : 100;

  // Deterministic Vault Readiness score derived strictly from real DB records
  const readinessScore = Math.min(
    100,
    Math.round(
      (data.activeQr ? 25 : 0) +
        (data.records.length > 0 ? 25 : 10) +
        (p.emergency_contact_name ? 15 : 0) +
        (adherencePct * 0.35),
    ),
  );
  const ringCircumference = 2 * Math.PI * 46;
  const ringOffset = Math.round(ringCircumference * (1 - readinessScore / 100));

  if (tab === 'dashboard') {
    return `
      <div class="space-y-6">
        <!-- Top Welcome & Wellness Banner Row -->
        <div class="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div>
            <h1 class="text-2xl sm:text-3xl font-extrabold tracking-tight text-slate-900 dark:text-white">
              Welcome back, <span class="text-blue-600 dark:text-sky-400">${esc(firstName)}!</span>
            </h1>
            <p class="text-sm text-slate-500 dark:text-slate-400 mt-1">
              Your health dashboard at a glance · Patient ID
              <span class="font-mono font-semibold text-blue-600 dark:text-sky-400">${esc(p.patient_uid)}</span>
            </p>
          </div>

          <div class="inline-flex items-center gap-3.5 px-4 py-2.5 rounded-2xl bg-white/85 dark:bg-slate-900/90 border border-blue-100 dark:border-slate-800 shadow-sm self-start lg:self-auto">
            <span class="w-10 h-10 rounded-full bg-gradient-to-br from-sky-400 to-blue-600 text-white flex items-center justify-center shadow-md shadow-sky-500/25 shrink-0">
              <svg class="w-5 h-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><path d="M19 14c1.49-1.46 3-3.21 3-5.5A5.5 5.5 0 0 0 16.5 3c-1.76 0-3 .5-4.5 2-1.5-1.5-2.74-2-4.5-2A5.5 5.5 0 0 0 2 8.5c0 2.3 1.5 4.05 3 5.5l7 7Z"/><path d="M3.22 12H9.5l1.5-3 2 6 1.5-3h5.27"/></svg>
            </span>
            <div>
              <div class="text-xs font-bold text-slate-900 dark:text-white">Stay Healthy. Live Better.</div>
              <div class="text-[11px] text-slate-500 dark:text-slate-400">MediVault is always here for you.</div>
            </div>
          </div>
        </div>

        <!-- Hero Clinical Banner (8 cols) + Health Summary Gauge (4 cols) -->
        <div class="grid lg:grid-cols-12 gap-6 items-stretch">
          <div class="lg:col-span-8 mv-hero-banner p-6 sm:p-7 relative overflow-hidden flex flex-col justify-center">
            <!-- Subtle ECG Pulse Line Background -->
            <svg class="absolute inset-x-0 bottom-4 w-full h-24 text-sky-400/15 pointer-events-none" viewBox="0 0 800 120" fill="none" preserveAspectRatio="none">
              <path d="M0 70 H170 L195 45 L215 95 L240 20 L265 100 L285 62 H470 L495 48 L515 88 L540 24 L562 96 L582 65 H800" stroke="currentColor" stroke-width="2.5"/>
            </svg>

            <div class="grid md:grid-cols-12 gap-6 items-center relative z-10">
              <!-- Left 3 Translucent Snapshot Tiles (100% real patient data) -->
              <div class="md:col-span-5 space-y-3">
                <div class="p-3.5 rounded-2xl bg-white/10 border border-white/15 backdrop-blur-md flex items-center gap-3.5">
                  <span class="w-10 h-10 rounded-xl bg-rose-500/20 border border-rose-300/30 text-rose-300 flex items-center justify-center shrink-0">
                    <svg class="w-5 h-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 2.69l5.66 5.66a8 8 0 1 1-11.31 0z"/></svg>
                  </span>
                  <div class="min-w-0">
                    <div class="text-[11px] text-sky-200/80">Blood Group</div>
                    <div class="text-base font-extrabold font-mono text-white">${esc(p.blood_group || 'O+')}</div>
                    <div class="text-[11px] text-sky-100/75 truncate">${esc(p.allergies ? `Allergy: ${p.allergies.split(',')[0]}` : 'No known allergies')}</div>
                  </div>
                </div>

                <div class="p-3.5 rounded-2xl bg-white/10 border border-white/15 backdrop-blur-md flex items-center gap-3.5">
                  <span class="w-10 h-10 rounded-xl bg-sky-400/20 border border-sky-300/30 text-sky-300 flex items-center justify-center shrink-0">
                    <svg class="w-5 h-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="m10.5 20.5 10-10a4.95 4.95 0 1 0-7-7l-10 10a4.95 4.95 0 1 0 7 7Z"/><path d="m8.5 8.5 7 7"/></svg>
                  </span>
                  <div class="min-w-0">
                    <div class="text-[11px] text-sky-200/80">Med Adherence</div>
                    <div class="text-base font-extrabold font-mono text-white">${takenCount}/${totalSchedules} Doses</div>
                    <div class="text-[11px] text-sky-100/75">${adherencePct}% logged today</div>
                  </div>
                </div>

                <div class="p-3.5 rounded-2xl bg-white/10 border border-white/15 backdrop-blur-md flex items-center gap-3.5">
                  <span class="w-10 h-10 rounded-xl bg-teal-400/20 border border-teal-300/30 text-teal-300 flex items-center justify-center shrink-0">
                    <svg class="w-5 h-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/></svg>
                  </span>
                  <div class="min-w-0">
                    <div class="text-[11px] text-sky-200/80">Smart QR Status</div>
                    <div class="text-base font-extrabold text-white">${data.activeQr ? 'Active · Signed' : 'Revoked'}</div>
                    <div class="text-[11px] text-sky-100/75">${data.activeQr?.mode === 'emergency' ? 'Emergency Mode' : 'Consent-Gated Privacy'}</div>
                  </div>
                </div>
              </div>

              <!-- Right Clinical Copy & Primary Actions -->
              <div class="md:col-span-7 space-y-4">
                <span class="inline-flex items-center px-3 py-1 rounded-full bg-white/12 border border-white/20 text-xs font-semibold text-sky-200">
                  Your Health Partner
                </span>
                <h2 class="text-2xl sm:text-[28px] font-extrabold leading-tight tracking-tight text-white">
                  Advanced Healthcare for a <span class="text-sky-300">Healthier</span> Tomorrow
                </h2>
                <p class="text-sm text-blue-100/85 leading-relaxed">
                  Track your health, analyze lab records with Gemini AI, and share signed QR credentials securely — all in one place.
                </p>
                <div class="flex flex-wrap items-center gap-3 pt-1">
                  <button type="button" data-quick-tab="records" class="px-5 py-2.5 rounded-xl bg-gradient-to-r from-blue-500 to-sky-400 hover:brightness-105 text-white text-xs font-bold shadow-lg shadow-blue-950/40 inline-flex items-center gap-2 transition-all">
                    <span>View Health Details</span>
                    <svg class="w-3.5 h-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4"><path d="M5 12h14m-6-6 6 6-6 6"/></svg>
                  </button>
                  <button type="button" data-quick-tab="appointments" class="px-4 py-2.5 rounded-xl bg-white/10 hover:bg-white/18 border border-white/25 text-white text-xs font-semibold inline-flex items-center gap-2 transition-all">
                    <svg class="w-3.5 h-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="4" width="18" height="18" rx="2"/><line x1="3" y1="10" x2="21" y2="10"/></svg>
                    <span>Book Appointment</span>
                  </button>
                </div>
              </div>
            </div>
          </div>

          <!-- Health Summary Ring Card -->
          <div class="lg:col-span-4 mv-card p-6 flex flex-col justify-between">
            <div class="flex items-center justify-between gap-2">
              <h3 class="text-base font-bold text-slate-900 dark:text-white">Health Summary</h3>
              <span class="text-xs font-semibold text-slate-500 dark:text-slate-400 px-2.5 py-1 rounded-lg bg-slate-100 dark:bg-slate-800">Vault Status</span>
            </div>

            <div class="my-4 flex flex-col items-center justify-center">
              <div class="relative w-32 h-32 flex items-center justify-center">
                <svg class="w-32 h-32 -rotate-90" viewBox="0 0 120 120">
                  <defs>
                    <linearGradient id="mvSummaryRingGrad" x1="0%" y1="0%" x2="100%" y2="0%">
                      <stop offset="0%" stop-color="#0EA5E9" />
                      <stop offset="100%" stop-color="#10B981" />
                    </linearGradient>
                  </defs>
                  <circle cx="60" cy="60" r="46" fill="none" stroke="currentColor" class="text-slate-100 dark:text-slate-800" stroke-width="10" />
                  <circle cx="60" cy="60" r="46" fill="none" stroke="url(#mvSummaryRingGrad)" stroke-width="10" stroke-linecap="round"
                    stroke-dasharray="${ringCircumference.toFixed(1)}" stroke-dashoffset="${ringOffset}" />
                </svg>
                <div class="absolute inset-0 flex flex-col items-center justify-center text-center">
                  <span class="text-2xl font-extrabold font-mono text-slate-900 dark:text-white">${readinessScore}%</span>
                  <span class="text-[11px] font-medium text-slate-500 dark:text-slate-400">Care Readiness</span>
                </div>
              </div>
            </div>

            <div class="space-y-2.5 text-xs">
              <div class="flex items-center gap-2.5 text-slate-700 dark:text-slate-300">
                <span class="w-4 h-4 rounded-full bg-emerald-100 dark:bg-emerald-950 text-emerald-600 dark:text-emerald-400 flex items-center justify-center shrink-0">✓</span>
                <span>${upcomingApts.length > 0 ? 'Upcoming checkup scheduled' : 'Ready to book checkup'}</span>
              </div>
              <div class="flex items-center gap-2.5 text-slate-700 dark:text-slate-300">
                <span class="w-4 h-4 rounded-full bg-emerald-100 dark:bg-emerald-950 text-emerald-600 dark:text-emerald-400 flex items-center justify-center shrink-0">✓</span>
                <span>Medications: ${takenCount}/${totalSchedules} doses logged</span>
              </div>
              <div class="flex items-center gap-2.5 text-slate-700 dark:text-slate-300">
                <span class="w-4 h-4 rounded-full bg-sky-100 dark:bg-sky-950 text-sky-600 dark:text-sky-400 flex items-center justify-center shrink-0">i</span>
                <span>${data.analyses.length} AI-analyzed clinical report${data.analyses.length === 1 ? '' : 's'}</span>
              </div>
              <div class="flex items-center gap-2.5 text-slate-700 dark:text-slate-300">
                <span class="w-4 h-4 rounded-full ${pendingConsents.length > 0 ? 'bg-amber-100 dark:bg-amber-950 text-amber-600 dark:text-amber-400' : 'bg-emerald-100 dark:bg-emerald-950 text-emerald-600 dark:text-emerald-400'} flex items-center justify-center shrink-0">${pendingConsents.length > 0 ? '!' : '✓'}</span>
                <span>${pendingConsents.length > 0 ? `${pendingConsents.length} pending consent review` : 'Consent privacy verified'}</span>
              </div>
            </div>
          </div>
        </div>

        <!-- 4-Column KPI Row matching reference card style -->
        <div class="grid sm:grid-cols-2 lg:grid-cols-4 gap-4">
          <div class="mv-card p-5 flex items-center gap-4">
            <span class="w-12 h-12 rounded-2xl bg-sky-50 dark:bg-sky-950/60 text-blue-600 dark:text-sky-400 flex items-center justify-center shrink-0">
              <svg class="w-6 h-6" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="4" width="18" height="18" rx="2"/><line x1="16" y1="2" x2="16" y2="6"/><line x1="8" y1="2" x2="8" y2="6"/><line x1="3" y1="10" x2="21" y2="10"/></svg>
            </span>
            <div class="min-w-0 flex-1">
              <div class="text-xs font-medium text-slate-500 dark:text-slate-400">Upcoming Appointment</div>
              <div class="text-sm font-bold text-slate-900 dark:text-white mt-0.5 truncate">${upcomingApts[0] ? esc(upcomingApts[0].scheduled_at) : 'None Scheduled'}</div>
              <button type="button" data-quick-tab="appointments" class="mt-1 text-xs font-semibold text-blue-600 dark:text-sky-400 hover:underline inline-flex items-center gap-1">
                <span>${upcomingApts[0] ? esc(upcomingApts[0].doctor_name) : 'Schedule visit'}</span> →
              </button>
            </div>
          </div>

          <div class="mv-card p-5 flex items-center gap-4">
            <span class="w-12 h-12 rounded-2xl bg-blue-50 dark:bg-blue-950/60 text-blue-600 dark:text-blue-400 flex items-center justify-center shrink-0">
              <svg class="w-6 h-6" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/></svg>
            </span>
            <div class="min-w-0 flex-1">
              <div class="text-xs font-medium text-slate-500 dark:text-slate-400">Medical Records</div>
              <div class="text-2xl font-extrabold font-mono tabular-nums text-slate-900 dark:text-white mt-0.5">${data.records.length}</div>
              <button type="button" data-quick-tab="records" class="mt-0.5 text-xs font-semibold text-blue-600 dark:text-sky-400 hover:underline inline-flex items-center gap-1">
                <span>View Records</span> →
              </button>
            </div>
          </div>

          <div class="mv-card p-5 flex items-center gap-4">
            <span class="w-12 h-12 rounded-2xl bg-cyan-50 dark:bg-cyan-950/60 text-cyan-600 dark:text-cyan-400 flex items-center justify-center shrink-0">
              <svg class="w-6 h-6" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="m10.5 20.5 10-10a4.95 4.95 0 1 0-7-7l-10 10a4.95 4.95 0 1 0 7 7Z"/><path d="m8.5 8.5 7 7"/></svg>
            </span>
            <div class="min-w-0 flex-1">
              <div class="text-xs font-medium text-slate-500 dark:text-slate-400">Prescriptions</div>
              <div class="text-2xl font-extrabold font-mono tabular-nums text-slate-900 dark:text-white mt-0.5">${data.prescriptions.length} Active</div>
              <button type="button" data-quick-tab="prescriptions" class="mt-0.5 text-xs font-semibold text-blue-600 dark:text-sky-400 hover:underline inline-flex items-center gap-1">
                <span>View Prescriptions</span> →
              </button>
            </div>
          </div>

          <div class="mv-card p-5 flex items-center justify-between gap-3">
            <div class="flex items-center gap-3.5 min-w-0">
              <span class="w-12 h-12 rounded-2xl bg-rose-50 dark:bg-rose-950/50 text-rose-500 flex items-center justify-center shrink-0">
                <svg class="w-6 h-6" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M19 14c1.49-1.46 3-3.21 3-5.5A5.5 5.5 0 0 0 16.5 3c-1.76 0-3 .5-4.5 2-1.5-1.5-2.74-2-4.5-2A5.5 5.5 0 0 0 2 8.5c0 2.3 1.5 4.05 3 5.5l7 7Z"/></svg>
              </span>
              <div>
                <div class="text-xs font-medium text-slate-500 dark:text-slate-400">Vault Score</div>
                <div class="text-2xl font-extrabold font-mono tabular-nums text-slate-900 dark:text-white">${readinessScore}%</div>
                <button type="button" id="pt-export-pkg-btn" class="text-[11px] font-semibold text-emerald-600 dark:text-emerald-400 hover:underline">Export PDF Package →</button>
              </div>
            </div>
            <div class="flex items-end gap-1 h-10 shrink-0" aria-hidden="true">
              <span class="w-1.5 h-4 rounded-full bg-sky-200 dark:bg-sky-900"></span>
              <span class="w-1.5 h-6 rounded-full bg-sky-300 dark:bg-sky-800"></span>
              <span class="w-1.5 h-7 rounded-full bg-sky-400 dark:bg-sky-700"></span>
              <span class="w-1.5 h-9 rounded-full bg-blue-500"></span>
              <span class="w-1.5 h-10 rounded-full bg-blue-600"></span>
            </div>
          </div>
        </div>

        <!-- Quick Access Services (8 cols) + Recent Activity (4 cols) -->
        <div class="grid lg:grid-cols-12 gap-6 items-stretch">
          <div class="lg:col-span-8 mv-card p-6 flex flex-col justify-between">
            <div class="mb-4">
              <h3 class="text-lg font-bold text-slate-900 dark:text-white">Quick Access Services</h3>
              <p class="text-xs text-slate-500 dark:text-slate-400 mt-0.5">Access essential healthcare services with one click</p>
            </div>
            <div class="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
              ${[
                {
                  tab: 'appointments',
                  label: 'Book Appointment',
                  icon: '<svg class="w-5 h-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="4" width="18" height="18" rx="2"/><line x1="3" y1="10" x2="21" y2="10"/></svg>',
                },
                {
                  tab: 'records',
                  label: 'View Records',
                  icon: '<svg class="w-5 h-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/></svg>',
                },
                {
                  tab: 'health-card',
                  label: 'Get QR Health Card',
                  icon: '<svg class="w-5 h-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="3" width="7" height="7"/><rect x="14" y="3" width="7" height="7"/><rect x="3" y="14" width="7" height="7"/><path d="M14 14h3v3h-3zM18 18h3v3h-3z"/></svg>',
                },
                {
                  tab: 'prescriptions',
                  label: 'Manage Prescriptions',
                  icon: '<svg class="w-5 h-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="m10.5 20.5 10-10a4.95 4.95 0 1 0-7-7l-10 10a4.95 4.95 0 1 0 7 7Z"/><path d="m8.5 8.5 7 7"/></svg>',
                },
                {
                  tab: 'ai-assistant',
                  label: 'AI Health Assistant',
                  icon: '<svg class="w-5 h-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/></svg>',
                },
                {
                  tab: 'consent',
                  label: 'Consent & Privacy',
                  icon: '<svg class="w-5 h-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/></svg>',
                },
              ]
                .map(
                  (svc) => `
                  <button type="button" data-quick-tab="${svc.tab}" class="mv-tile p-3.5 text-left flex flex-col justify-between gap-4 group">
                    <span class="w-10 h-10 rounded-xl bg-white dark:bg-slate-900 text-blue-600 dark:text-sky-400 shadow-xs flex items-center justify-center">
                      ${svc.icon}
                    </span>
                    <div class="flex items-end justify-between gap-1">
                      <span class="text-xs font-bold text-slate-800 dark:text-slate-100 leading-snug">${svc.label}</span>
                      <span class="w-5 h-5 rounded-full bg-blue-100 dark:bg-blue-900/60 text-blue-600 dark:text-sky-300 flex items-center justify-center text-[10px] font-bold shrink-0 group-hover:bg-blue-600 group-hover:text-white transition-colors">→</span>
                    </div>
                  </button>
                `,
                )
                .join('')}
            </div>
          </div>

          <div class="lg:col-span-4 mv-card p-6 flex flex-col">
            <div class="flex items-center justify-between mb-4">
              <h3 class="text-base font-bold text-slate-900 dark:text-white">Recent Activity</h3>
              <button type="button" data-quick-tab="timeline" class="text-xs font-semibold text-blue-600 dark:text-sky-400 hover:underline">View All →</button>
            </div>
            <div class="space-y-3 flex-1">
              ${data.timeline
                .slice(0, 3)
                .map((t, idx) => {
                  const iconStyle =
                    idx === 0
                      ? 'bg-emerald-50 dark:bg-emerald-950/60 text-emerald-600 dark:text-emerald-400'
                      : idx === 1
                      ? 'bg-sky-50 dark:bg-sky-950/60 text-blue-600 dark:text-sky-400'
                      : 'bg-indigo-50 dark:bg-indigo-950/60 text-indigo-600 dark:text-indigo-400';
                  return `
                    <div class="flex items-start gap-3">
                      <span class="w-9 h-9 rounded-xl ${iconStyle} flex items-center justify-center shrink-0 mt-0.5">
                        <svg class="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="9"/><polyline points="12 7 12 12 15 14"/></svg>
                      </span>
                      <div class="min-w-0">
                        <div class="text-xs font-bold text-slate-900 dark:text-white truncate">${esc(t.title)}</div>
                        <div class="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">${esc(t.event_date)} · ${esc(t.event_type)}</div>
                      </div>
                    </div>
                  `;
                })
                .join('')}
            </div>
          </div>
        </div>

        <!-- Digital Health QR Card + Lab Biomarker Chart -->
        <div class="grid lg:grid-cols-12 gap-6 items-stretch">
          <div class="lg:col-span-5 flex flex-col justify-between mv-health-card p-6">
            <div class="flex items-start justify-between gap-3">
              <div>
                <img src="/images/medivault-logo-dark.svg" alt="MediVault" class="h-6" />
                <div class="text-[11px] font-mono text-sky-200 mt-1">SMART HEALTH QR CREDENTIAL</div>
              </div>
              <span class="font-mono text-xs bg-white/15 px-2.5 py-1 rounded-lg">${esc(p.blood_group)}</span>
            </div>
            <div class="flex items-center gap-4 my-5">
              ${
                p.photo_url
                  ? `<img src="${esc(p.photo_url)}" alt="${esc(p.full_name)}" referrerpolicy="no-referrer"
                       class="w-16 h-16 rounded-2xl object-cover border border-white/25 bg-slate-800" />`
                  : `<span class="w-16 h-16 rounded-2xl border border-white/25 bg-gradient-to-br from-sky-400/35 to-blue-600/45 text-white text-lg font-extrabold flex items-center justify-center shrink-0">${esc(patientInitials)}</span>`
              }
              <div class="min-w-0 flex-1">
                <div class="text-lg font-bold truncate">${esc(p.full_name)}</div>
                <div class="text-xs font-mono text-sky-200">${esc(p.patient_uid)}</div>
                <div class="text-xs text-blue-100/90 mt-1 truncate">Emergency: ${esc(p.emergency_contact_name || 'Not set')}</div>
              </div>
              ${
                data.activeQr?.qrDataUrl
                  ? `<img src="${data.activeQr.qrDataUrl}" alt="Patient QR Code" class="w-20 h-20 rounded-xl bg-white p-1 shrink-0 shadow-md" />`
                  : `<div class="w-20 h-20 rounded-xl bg-white/10 flex items-center justify-center text-[11px]">Revoked</div>`
              }
            </div>
            <div class="text-xs text-blue-100/90 flex items-center justify-between pt-3 border-t border-white/15">
              <span>Allergies: ${esc((p.allergies || 'None').slice(0, 38))}</span>
              <button type="button" data-quick-tab="health-card" class="underline font-semibold whitespace-nowrap">Manage QR →</button>
            </div>
          </div>

          <div class="lg:col-span-7 mv-card p-6 flex flex-col">
            <div class="flex items-center justify-between mb-4">
              <div>
                <h3 class="text-base font-bold text-slate-900 dark:text-white">Lab Biomarker Comparison</h3>
                <p class="text-xs text-slate-500 dark:text-slate-400">Historical LDL Cholesterol (mg/dL) & Fasting Glucose tracking</p>
              </div>
              <button type="button" data-quick-tab="records" class="text-xs font-semibold text-blue-600 dark:text-sky-400 hover:underline">Full Report Comparison →</button>
            </div>
            <div class="flex-1 min-h-[210px] relative">
              <canvas id="pt-dashboard-chart"></canvas>
            </div>
          </div>
        </div>

        ${
          pendingConsents.length > 0
            ? `<div class="mv-card p-6">
                 <div class="flex items-center justify-between mb-4">
                   <h3 class="text-base font-bold text-slate-900 dark:text-white">Pending Access Consent Requests</h3>
                   <button type="button" data-quick-tab="consent" class="text-xs font-semibold text-blue-600 dark:text-sky-400 hover:underline">View All</button>
                 </div>
                 <div class="space-y-3">
                   ${pendingConsents
                     .map(
                       (c) => `
                       <div class="p-4 rounded-xl border border-blue-100 dark:border-slate-800 bg-blue-50/40 dark:bg-slate-900 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                         <div>
                           <div class="text-sm font-bold">${esc(c.requester_name)}</div>
                           <div class="text-xs text-slate-500 dark:text-slate-400 mt-0.5">${esc(c.requester_role)} · ${esc(c.purpose)}</div>
                         </div>
                         <div class="flex items-center gap-2 shrink-0">
                           <button type="button" data-consent-id="${esc(c.id)}" data-decision="Approved" class="mv-btn-emerald px-3.5 py-1.5 rounded-lg text-xs font-semibold">Approve</button>
                           <button type="button" data-consent-id="${esc(c.id)}" data-decision="Rejected" class="px-3.5 py-1.5 rounded-lg text-xs font-semibold border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800">Reject</button>
                         </div>
                       </div>
                     `,
                     )
                     .join('')}
                 </div>
               </div>`
            : ''
        }

        <!-- Bottom Security Trust Banner -->
        <div class="mv-security-bar px-6 py-4 relative overflow-hidden flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <svg class="absolute right-36 inset-y-0 h-full w-64 text-sky-400/15 pointer-events-none" viewBox="0 0 320 72" fill="none">
            <path d="M0 36 H90 L108 18 L124 54 L142 10 L158 58 L174 34 H320" stroke="currentColor" stroke-width="2"/>
          </svg>
          <div class="flex items-center gap-4 relative z-10">
            <span class="w-11 h-11 rounded-2xl bg-sky-500/20 border border-sky-400/35 text-sky-300 flex items-center justify-center shrink-0">
              <svg class="w-5 h-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/><polyline points="9 12 11 14 15 10"/></svg>
            </span>
            <div>
              <div class="text-sm font-bold text-white">Your data is secure with MediVault</div>
              <div class="text-xs text-sky-200/80">Signed HMAC-SHA256 QR tokens · Consent-gated privacy & full access logs.</div>
            </div>
          </div>
          <button type="button" data-quick-tab="consent" class="relative z-10 px-4 py-2 rounded-xl bg-white/10 hover:bg-white/18 border border-white/20 text-xs font-semibold text-white inline-flex items-center gap-2 whitespace-nowrap self-start sm:self-auto transition-colors">
            <span>Learn More</span>
            <span>→</span>
          </button>
        </div>
      </div>
    `;
  }

  if (tab === 'health-card') {
    return `
      <div class="space-y-6">
        <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <h1 class="text-2xl font-bold">Smart Digital Health QR Card</h1>
            <p class="text-sm text-slate-500 dark:text-slate-400 mt-1">
              Cryptographically signed, revocable QR reference. Contains zero medical files inside the QR payload.
            </p>
          </div>
          <div class="flex flex-wrap items-center gap-2">
            <button type="button" id="pt-download-card-pdf" class="mv-btn-primary px-4 py-2 rounded-xl text-xs font-semibold whitespace-nowrap">Download Card PDF</button>
            <button type="button" id="pt-download-qr-png" class="px-4 py-2 rounded-xl text-xs font-semibold border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap">Download QR PNG</button>
          </div>
        </div>

        <div class="grid lg:grid-cols-12 gap-6">
          <div class="lg:col-span-7">
            <div class="mv-health-card p-6 sm:p-8">
              <div class="flex items-center justify-between">
                <img src="/images/medivault-logo-dark.svg" alt="MediVault" class="h-7" />
                <div class="text-right">
                  <div class="text-[11px] font-mono text-teal-200">${data.activeQr?.mode === 'emergency' ? 'EMERGENCY QR MODE' : 'STANDARD CLINICAL QR'}</div>
                  <div class="text-xs font-mono text-white/80">${esc(data.activeQr?.token_id || 'REVOKED')}</div>
                </div>
              </div>

              <div class="mt-6 grid sm:grid-cols-12 gap-6 items-center">
                <div class="sm:col-span-7 space-y-4">
                  <div class="flex items-center gap-4">
                    ${
                      p.photo_url
                        ? `<img src="${esc(p.photo_url)}" alt="${esc(p.full_name)}" referrerpolicy="no-referrer"
                             class="w-20 h-20 rounded-2xl object-cover border-2 border-white/30 bg-slate-800" />`
                        : `<span class="w-20 h-20 rounded-2xl border-2 border-white/30 bg-gradient-to-br from-sky-400/35 to-blue-600/45 text-white text-xl font-extrabold flex items-center justify-center shrink-0">${esc(patientInitials)}</span>`
                    }
                    <div>
                      <div class="text-xl font-bold">${esc(p.full_name)}</div>
                      <div class="font-mono text-sm text-teal-200">${esc(p.patient_uid)}</div>
                      <div class="text-xs text-blue-100 mt-1">DOB: ${esc(p.dob || 'Not set')} · ${esc(p.gender || 'N/A')}</div>
                    </div>
                  </div>
                  <div class="grid grid-cols-2 gap-4 pt-3 border-t border-white/15 text-xs">
                    <div>
                      <div class="text-blue-200">Blood Group</div>
                      <div class="text-base font-bold font-mono mt-0.5">${esc(p.blood_group)}</div>
                    </div>
                    <div>
                      <div class="text-blue-200">Emergency Contact</div>
                      <div class="font-semibold mt-0.5">${esc(p.emergency_contact_name)}</div>
                      <div class="font-mono text-blue-100">${esc(p.emergency_contact_phone)}</div>
                    </div>
                  </div>
                  <div class="text-xs pt-2 border-t border-white/15">
                    <span class="text-blue-200">Documented Allergies:</span> ${esc(p.allergies || 'None recorded')}
                  </div>
                </div>

                <div class="sm:col-span-5 flex flex-col items-center">
                  ${
                    data.activeQr?.qrDataUrl
                      ? `<div class="p-3 bg-white rounded-2xl shadow-lg">
                           <img id="pt-qr-img" src="${data.activeQr.qrDataUrl}" alt="Smart Health QR" class="w-44 h-44" />
                         </div>
                         <div class="text-[11px] font-mono text-blue-100 mt-2">Expires ${esc(data.activeQr.expires_at.slice(0, 10))}</div>`
                      : `<div class="w-44 h-44 rounded-2xl bg-white/10 flex flex-col items-center justify-center text-center p-4 text-xs">
                           Active QR token revoked. Rotate below to issue a new token.
                         </div>`
                  }
                </div>
              </div>
            </div>

            <div class="mv-card p-5 mt-5 flex flex-wrap items-center justify-between gap-3">
              <div>
                <div class="text-sm font-bold">QR Token Controls</div>
                <div class="text-xs text-slate-500 dark:text-slate-400">Rotate to invalidate old cards, switch to Emergency-only QR mode, or copy token for verification.</div>
              </div>
              <div class="flex flex-wrap gap-2">
                <button type="button" id="pt-copy-patient-uid" class="px-3.5 py-2 rounded-lg text-xs font-semibold border border-blue-200 dark:border-slate-700 hover:bg-blue-50 dark:hover:bg-slate-800">Copy Patient ID</button>
                ${
                  data.activeQr
                    ? `<button type="button" id="pt-copy-qr-token" class="px-3.5 py-2 rounded-lg text-xs font-semibold border border-blue-200 dark:border-slate-700 hover:bg-blue-50 dark:hover:bg-slate-800">Copy Token ID</button>
                       <button type="button" id="pt-copy-qr-json" class="px-3.5 py-2 rounded-lg text-xs font-semibold border border-blue-200 dark:border-slate-700 hover:bg-blue-50 dark:hover:bg-slate-800">Copy QR Payload</button>`
                    : ''
                }
                <button type="button" id="pt-rotate-standard-qr" class="mv-btn-primary px-3.5 py-2 rounded-lg text-xs font-semibold">Rotate Standard QR</button>
                <button type="button" id="pt-rotate-emergency-qr" class="mv-btn-emerald px-3.5 py-2 rounded-lg text-xs font-semibold">Issue Emergency QR</button>
                <button type="button" id="pt-revoke-qr" class="px-3.5 py-2 rounded-lg text-xs font-semibold border border-red-300 dark:border-red-800 text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/30">Revoke QR</button>
              </div>
            </div>
          </div>

          <!-- Edit Profile Card -->
          <div class="lg:col-span-5 mv-card p-6">
            <h3 class="text-base font-bold mb-4">Update Health Card & Emergency Info</h3>
            <form id="pt-profile-form" class="space-y-3.5">
              <div class="grid grid-cols-2 gap-3">
                <div>
                  <label class="block text-xs font-medium mb-1">Blood Group</label>
                  <select name="blood_group" class="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-sm">
                    ${['O+', 'O-', 'A+', 'A-', 'B+', 'B-', 'AB+', 'AB-']
                      .map((bg) => `<option value="${bg}" ${p.blood_group === bg ? 'selected' : ''}>${bg}</option>`)
                      .join('')}
                  </select>
                </div>
                <div>
                  <label class="block text-xs font-medium mb-1">Date of Birth</label>
                  <input name="dob" type="date" value="${esc(p.dob || '')}" class="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-sm" />
                </div>
              </div>
              <div>
                <label class="block text-xs font-medium mb-1">Allergies</label>
                <input name="allergies" value="${esc(p.allergies || '')}" class="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-sm" />
              </div>
              <div>
                <label class="block text-xs font-medium mb-1">Chronic Conditions</label>
                <input name="chronic_conditions" value="${esc(p.chronic_conditions || '')}" class="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-sm" />
              </div>
              <div class="grid grid-cols-2 gap-3">
                <div>
                  <label class="block text-xs font-medium mb-1">Emergency Contact Name</label>
                  <input name="emergency_contact_name" value="${esc(p.emergency_contact_name || '')}" class="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-sm" />
                </div>
                <div>
                  <label class="block text-xs font-medium mb-1">Emergency Phone</label>
                  <input name="emergency_contact_phone" value="${esc(p.emergency_contact_phone || '')}" class="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-sm" />
                </div>
              </div>
              <div>
                <label class="block text-xs font-medium mb-1">Address</label>
                <input name="address" value="${esc(p.address || '')}" class="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-sm" />
              </div>
              <button type="submit" class="w-full mv-btn-primary py-2.5 rounded-xl text-sm font-semibold">Save Profile Changes</button>
            </form>
          </div>
        </div>
      </div>
    `;
  }

  if (tab === 'records') {
    const filtered = data.records.filter((r) => {
      const text = `${r.title} ${r.category} ${r.notes}`.toLowerCase();
      return !q || text.includes(q);
    });
    return `
      <div class="space-y-6">
        <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <h1 class="text-2xl font-bold">Medical Records & AI Analysis</h1>
            <p class="text-sm text-slate-500 dark:text-slate-400 mt-1">Upload PDF, JPG, or PNG reports and run Gemini AI parameter extraction.</p>
          </div>
          <div class="flex items-center gap-2">
            <select id="pt-rec-cat-filter" class="px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs font-medium">
              <option value="">All Categories</option>
              ${['Blood Report', 'ECG', 'X-ray', 'MRI', 'CT Scan', 'Other'].map((c) => `<option value="${c}">${c}</option>`).join('')}
            </select>
          </div>
        </div>

        <div class="grid lg:grid-cols-12 gap-6">
          <!-- Upload Card -->
          <div class="lg:col-span-4 mv-card p-6">
            <h3 class="text-base font-bold mb-4">Upload Medical Document</h3>
            <form id="pt-upload-form" class="space-y-3.5">
              <div>
                <label class="block text-xs font-medium mb-1">Report Title</label>
                <input name="title" required placeholder="e.g. Complete Blood Count (CBC)" class="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-sm" />
              </div>
              <div class="grid grid-cols-2 gap-3">
                <div>
                  <label class="block text-xs font-medium mb-1">Category</label>
                  <select name="category" class="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-sm">
                    <option>Blood Report</option>
                    <option>ECG</option>
                    <option>X-ray</option>
                    <option>MRI</option>
                    <option>CT Scan</option>
                    <option>Other</option>
                  </select>
                </div>
                <div>
                  <label class="block text-xs font-medium mb-1">Report Date</label>
                  <input name="record_date" type="date" value="${new Date().toISOString().slice(0, 10)}" class="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-sm" />
                </div>
              </div>
              <div>
                <label class="block text-xs font-medium mb-1">File (PDF, JPG, PNG · Max 10 MB)</label>
                <input name="file" type="file" accept=".pdf,.jpg,.jpeg,.png" required class="w-full text-xs file:mr-3 file:py-2 file:px-3 file:rounded-lg file:border-0 file:bg-blue-50 file:text-blue-700 dark:file:bg-blue-950 dark:file:text-blue-300 file:font-semibold" />
              </div>
              <div>
                <label class="block text-xs font-medium mb-1">Clinical Notes</label>
                <textarea name="notes" rows="2" placeholder="Optional physician or lab notes" class="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-sm"></textarea>
              </div>
              <div id="pt-upload-progress" class="hidden w-full bg-slate-200 dark:bg-slate-800 rounded-full h-2 overflow-hidden">
                <div id="pt-upload-bar" class="bg-blue-600 h-2 w-0 transition-all"></div>
              </div>
              <button type="submit" class="w-full mv-btn-primary py-2.5 rounded-xl text-sm font-semibold">Upload Record</button>
            </form>
          </div>

          <!-- Records Table -->
          <div class="lg:col-span-8 mv-card p-6">
            <h3 class="text-base font-bold mb-4">Stored Records (${filtered.length})</h3>
            ${
              filtered.length === 0
                ? `<div class="py-10 text-center text-sm text-slate-500">No medical records match your filter.</div>`
                : `<div class="divide-y divide-slate-100 dark:divide-slate-800">
                    ${filtered
                      .map((r) => {
                        const analysis = data.analyses.find((a) => Number(a.record_id) === Number(r.id));
                        return `
                        <div class="py-4 first:pt-0 last:pb-0 flex flex-col sm:flex-row sm:items-center justify-between gap-3" data-record-cat="${esc(r.category)}">
                          <div class="min-w-0">
                            <div class="text-xs text-slate-500 dark:text-slate-400">
                              <span class="font-semibold text-blue-600 dark:text-blue-400">${esc(r.category)}</span>
                              · <span class="font-mono tabular-nums">${esc(r.record_date)}</span>
                              · ${esc(r.file_name)}
                            </div>
                            <div class="text-sm font-bold text-slate-900 dark:text-white mt-0.5 truncate">${esc(r.title)}</div>
                            ${r.notes ? `<div class="text-xs text-slate-500 dark:text-slate-400 mt-0.5">${esc(r.notes)}</div>` : ''}
                            ${
                              analysis
                                ? `<div class="mt-2 p-3 rounded-xl bg-teal-50/70 dark:bg-teal-950/30 border border-teal-200 dark:border-teal-900 text-xs">
                                     <div class="font-semibold text-teal-800 dark:text-teal-300">AI Extracted Summary</div>
                                     <p class="text-slate-700 dark:text-slate-300 mt-0.5">${esc(analysis.summary)}</p>
                                   </div>`
                                : ''
                            }
                          </div>
                          <div class="flex flex-wrap items-center gap-2 shrink-0">
                            <button type="button" data-preview-record="${esc(r.id)}" data-record-title="${esc(r.title)}" class="px-3 py-1.5 rounded-lg text-xs font-semibold border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800">Preview</button>
                            <button type="button" data-analyze-record="${esc(r.id)}" class="mv-btn-emerald px-3 py-1.5 rounded-lg text-xs font-semibold">AI Analyze</button>
                            <button type="button" data-download-record="${esc(r.id)}" data-file-name="${esc(r.file_name)}" class="px-3 py-1.5 rounded-lg text-xs font-semibold border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800">Download</button>
                            <button type="button" data-delete-record="${esc(r.id)}" class="px-2.5 py-1.5 rounded-lg text-xs font-semibold text-red-600 hover:bg-red-50 dark:hover:bg-red-950/40">Delete</button>
                          </div>
                        </div>
                      `;
                      })
                      .join('')}
                  </div>`
            }
          </div>
        </div>

        <!-- Report Comparison Chart -->
        <div class="mv-card p-6">
          <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-2 mb-4">
            <div>
              <h3 class="text-base font-bold">Historical Report Parameter Comparison</h3>
              <p class="text-xs text-slate-500 dark:text-slate-400">Multi-date comparison across Total Cholesterol, LDL, HDL, and Fasting Glucose</p>
            </div>
            <span class="text-xs font-mono text-slate-500">Informational biomarker trends</span>
          </div>
          <div class="h-72 relative">
            <canvas id="pt-comparison-chart"></canvas>
          </div>
        </div>

        <div id="pt-record-preview-modal"></div>
      </div>
    `;
  }

  if (tab === 'timeline') {
    const filtered = data.timeline.filter((t) => !q || `${t.title} ${t.description} ${t.event_type} ${t.provider_name}`.toLowerCase().includes(q));
    return `
      <div class="space-y-6">
        <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <h1 class="text-2xl font-bold">Chronological Medical Timeline</h1>
            <p class="text-sm text-slate-500 dark:text-slate-400 mt-1">Automatically organized consultations, lab reports, diagnostics, and prescriptions.</p>
          </div>
          <div id="pt-timeline-filters" class="flex items-center gap-1 p-1 bg-slate-200/70 dark:bg-slate-800 rounded-xl">
            ${['All', 'Lab Report', 'Prescription', 'Diagnostic', 'Consultation']
              .map((type, i) => `<button type="button" data-tl-filter="${type}" class="px-3 py-1.5 text-xs font-semibold rounded-lg transition-colors ${i === 0 ? 'bg-white dark:bg-slate-900 shadow-sm' : 'text-slate-600 dark:text-slate-300'}">${type}</button>`)
              .join('')}
          </div>
        </div>

        <div class="mv-card p-6">
          ${
            filtered.length === 0
              ? `<div class="py-10 text-center text-sm text-slate-500">No timeline events found.</div>`
              : `<div class="space-y-5">
                  ${filtered
                    .map(
                      (ev) => `
                      <div class="tl-item flex gap-4 pb-5 border-b border-slate-100 dark:border-slate-800 last:border-0 last:pb-0" data-tl-type="${esc(ev.event_type)}">
                        <div class="w-28 shrink-0 text-right pt-0.5">
                          <div class="text-xs font-mono tabular-nums font-semibold text-slate-900 dark:text-white">${esc(ev.event_date)}</div>
                          <div class="text-[11px] text-blue-600 dark:text-blue-400 font-medium mt-0.5">${esc(ev.event_type)}</div>
                        </div>
                        <div class="flex-1 min-w-0">
                          <div class="text-base font-bold text-slate-900 dark:text-white">${esc(ev.title)}</div>
                          <p class="text-sm text-slate-600 dark:text-slate-300 mt-1">${esc(ev.description)}</p>
                          <div class="text-xs text-slate-500 mt-1.5">Provider: ${esc(ev.provider_name)} · Ref <span class="font-mono">${esc(ev.ref_id)}</span></div>
                        </div>
                      </div>
                    `,
                    )
                    .join('')}
                </div>`
          }
        </div>
      </div>
    `;
  }

  if (tab === 'appointments') {
    const followUps = data.prescriptions.filter((rx) => Boolean(rx.follow_up_date));
    return `
      <div class="space-y-6">
        <h1 class="text-2xl font-bold">Appointments & Smart Follow-Up Reminders</h1>
        <div class="grid lg:grid-cols-12 gap-6">
          <div class="lg:col-span-4 mv-card p-6 space-y-5">
            <div>
              <h3 class="text-base font-bold mb-3">Book New Appointment</h3>
              <form id="pt-book-apt-form" class="space-y-3">
                <div>
                  <label class="block text-xs font-medium mb-1">Select Physician</label>
                  <select name="doctorId" required class="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-sm">
                    ${
                      data.doctors.length === 0
                        ? `<option value="">No physicians registered yet</option>`
                        : data.doctors
                            .map((d) => `<option value="${esc(d.id)}">${esc(d.full_name)} · ${esc(d.specialization)}</option>`)
                            .join('')
                    }
                  </select>
                </div>
                <div>
                  <label class="block text-xs font-medium mb-1">Preferred Date & Time</label>
                  <input name="scheduledAt" type="datetime-local" required class="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-sm" />
                </div>
                <div>
                  <label class="block text-xs font-medium mb-1">Reason for Visit</label>
                  <input name="reason" required placeholder="e.g. Blood report review" class="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-sm" />
                </div>
                <button type="submit" class="w-full mv-btn-primary py-2.5 rounded-xl text-sm font-semibold">Schedule Appointment</button>
              </form>
            </div>

            <div class="pt-4 border-t border-slate-200 dark:border-slate-800">
              <h4 class="text-sm font-bold mb-2">Smart Follow-Up Reminders</h4>
              <p class="text-xs text-slate-500 mb-3">Generated strictly from recorded follow-up dates in your prescriptions and visits.</p>
              ${
                followUps.length === 0
                  ? `<div class="text-xs text-slate-500">No recorded follow-up dates yet.</div>`
                  : followUps
                      .map(
                        (rx) => `
                        <div class="p-3 rounded-xl bg-teal-50/70 dark:bg-teal-950/30 border border-teal-200 dark:border-teal-900 text-xs mb-2">
                          <div class="font-bold text-teal-800 dark:text-teal-300 font-mono">Due ${esc(rx.follow_up_date)}</div>
                          <div class="mt-0.5">${esc(rx.diagnosis)} · ${esc(rx.doctor_name)}</div>
                        </div>
                      `,
                      )
                      .join('')
              }
            </div>
          </div>

          <div class="lg:col-span-8 mv-card p-6">
            <h3 class="text-base font-bold mb-4">Appointment History (${data.appointments.length})</h3>
            <div class="overflow-x-auto">
              <table class="w-full text-left text-sm">
                <thead class="text-xs text-slate-500 border-b border-slate-200 dark:border-slate-800">
                  <tr>
                    <th class="pb-3 font-semibold">Date & Time</th>
                    <th class="pb-3 font-semibold">Physician & Facility</th>
                    <th class="pb-3 font-semibold">Reason</th>
                    <th class="pb-3 font-semibold">Status</th>
                    <th class="pb-3 font-semibold text-right">Action</th>
                  </tr>
                </thead>
                <tbody class="divide-y divide-slate-100 dark:divide-slate-800">
                  ${data.appointments
                    .map(
                      (a) => `
                      <tr>
                        <td class="py-3 font-mono text-xs tabular-nums">${esc(a.scheduled_at)}</td>
                        <td class="py-3">
                          <div class="font-semibold">${esc(a.doctor_name)}</div>
                          <div class="text-xs text-slate-500">${esc(a.hospital_name || 'Clinic')}</div>
                        </td>
                        <td class="py-3 text-xs">${esc(a.reason)}</td>
                        <td class="py-3 text-xs font-semibold ${
                          a.status === 'Confirmed'
                            ? 'text-teal-600 dark:text-teal-400'
                            : a.status === 'Cancelled'
                            ? 'text-red-600 dark:text-red-400'
                            : 'text-blue-600 dark:text-blue-400'
                        }">${esc(a.status)}</td>
                        <td class="py-3 text-right">
                          ${
                            a.status === 'Scheduled' || a.status === 'Confirmed'
                              ? `<button type="button" data-cancel-apt="${esc(a.id)}" class="text-xs font-semibold text-red-600 hover:underline">Cancel</button>`
                              : `<span class="text-xs text-slate-400">—</span>`
                          }
                        </td>
                      </tr>
                    `,
                    )
                    .join('')}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      </div>
    `;
  }

  if (tab === 'consent') {
    return `
      <div class="space-y-6">
        <div>
          <h1 class="text-2xl font-bold">Consent Governance & Access Transparency</h1>
          <p class="text-sm text-slate-500 dark:text-slate-400 mt-1">Approve, reject, or revoke provider permissions and audit every view of your health records.</p>
        </div>

        <div class="mv-card p-6">
          <h3 class="text-base font-bold mb-4">Provider Consent Permissions</h3>
          <div class="divide-y divide-slate-100 dark:divide-slate-800">
            ${data.consents
              .map(
                (c) => `
                <div class="py-4 first:pt-0 last:pb-0 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div>
                    <div class="flex items-center gap-2">
                      <span class="font-bold text-sm">${esc(c.requester_name)}</span>
                      <span class="text-xs text-slate-500">· ${esc(c.requester_role)}</span>
                      <span class="text-xs font-semibold ${
                        c.status === 'Approved'
                          ? 'text-teal-600 dark:text-teal-400'
                          : c.status === 'Pending'
                          ? 'text-amber-600 dark:text-amber-400'
                          : 'text-red-600 dark:text-red-400'
                      }">· ${esc(c.status)}</span>
                    </div>
                    <div class="text-xs text-slate-600 dark:text-slate-400 mt-1">${esc(c.purpose)} · Expires <span class="font-mono">${esc(c.expires_at.slice(0, 10))}</span></div>
                  </div>
                  <div class="flex items-center gap-2 shrink-0">
                    ${
                      c.status === 'Pending'
                        ? `<button type="button" data-consent-id="${esc(c.id)}" data-decision="Approved" class="mv-btn-emerald px-3 py-1.5 rounded-lg text-xs font-semibold">Approve</button>
                           <button type="button" data-consent-id="${esc(c.id)}" data-decision="Rejected" class="px-3 py-1.5 rounded-lg text-xs font-semibold border border-slate-300 dark:border-slate-700">Reject</button>`
                        : c.status === 'Approved'
                        ? `<button type="button" data-consent-id="${esc(c.id)}" data-decision="Revoked" class="px-3 py-1.5 rounded-lg text-xs font-semibold border border-red-300 dark:border-red-800 text-red-600 hover:bg-red-50 dark:hover:bg-red-950/30">Revoke Access</button>`
                        : `<span class="text-xs text-slate-400">Closed</span>`
                    }
                  </div>
                </div>
              `,
              )
              .join('')}
          </div>
        </div>

        <div class="mv-card p-6">
          <h3 class="text-base font-bold mb-4">Medical Data Access Transparency Log</h3>
          <div class="overflow-x-auto">
            <table class="w-full text-left text-sm">
              <thead class="text-xs text-slate-500 border-b border-slate-200 dark:border-slate-800">
                <tr>
                  <th class="pb-3 font-semibold">Timestamp</th>
                  <th class="pb-3 font-semibold">Accessor</th>
                  <th class="pb-3 font-semibold">Action & Resource</th>
                  <th class="pb-3 font-semibold">Consent Verified</th>
                </tr>
              </thead>
              <tbody class="divide-y divide-slate-100 dark:divide-slate-800">
                ${data.accessLogs
                  .map(
                    (log) => `
                    <tr>
                      <td class="py-3 font-mono text-xs tabular-nums">${esc(String(log.created_at).slice(0, 19))}</td>
                      <td class="py-3">
                        <div class="font-semibold text-xs">${esc(log.actor_name)}</div>
                        <div class="text-[11px] text-slate-500">${esc(log.actor_role)}</div>
                      </td>
                      <td class="py-3 text-xs">
                        <span class="font-mono font-semibold">${esc(log.action)}</span> · ${esc(log.resource)}
                        <div class="text-slate-500">${esc(log.details)}</div>
                      </td>
                      <td class="py-3 text-xs font-semibold ${log.consent_verified ? 'text-teal-600 dark:text-teal-400' : 'text-amber-600'}">
                        ${log.consent_verified ? 'Verified' : 'Unverified / Blocked'}
                      </td>
                    </tr>
                  `,
                  )
                  .join('')}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    `;
  }

  if (tab === 'prescriptions') {
    return `
      <div class="space-y-6">
        <h1 class="text-2xl font-bold">Digital Prescriptions & Medication Adherence</h1>

        <div class="grid lg:grid-cols-12 gap-6">
          <div class="lg:col-span-7 space-y-4">
            <h3 class="text-base font-bold">Prescriptions (${data.prescriptions.length})</h3>
            ${data.prescriptions
              .map((rx) => {
                const meds = (rx.medications as Array<Record<string, string>>) || [];
                return `
                  <div class="mv-card p-6">
                    <div class="flex flex-wrap items-start justify-between gap-3">
                      <div>
                        <div class="text-xs font-mono text-blue-600 dark:text-blue-400">RX-${esc(rx.id)} · ${esc(String(rx.created_at).slice(0, 10))} · ${esc(rx.status)}</div>
                        <h4 class="text-lg font-bold mt-1">${esc(rx.diagnosis)}</h4>
                        <div class="text-xs text-slate-500">Prescribed by ${esc(rx.doctor_name)} ${rx.pharmacy_name ? `· Pharmacy: ${esc(rx.pharmacy_name)}` : ''}</div>
                      </div>
                      <button type="button" data-download-rx="${esc(rx.id)}" class="mv-btn-primary px-3.5 py-2 rounded-lg text-xs font-semibold">Download PDF</button>
                    </div>
                    <div class="mt-4 divide-y divide-slate-100 dark:divide-slate-800 border-t border-slate-100 dark:border-slate-800 pt-3">
                      ${meds
                        .map(
                          (m) => `
                          <div class="py-2 text-xs flex flex-wrap items-center justify-between gap-2">
                            <div>
                              <span class="font-bold text-sm text-slate-900 dark:text-white">${esc(m.name)}</span>
                              <span class="font-mono text-blue-600 dark:text-blue-400 ml-2">${esc(m.dosage)}</span>
                              <div class="text-slate-500 mt-0.5">${esc(m.frequency)} · ${esc(m.duration)} · ${esc(m.instructions)}</div>
                            </div>
                          </div>
                        `,
                        )
                        .join('')}
                    </div>
                    ${rx.advice ? `<div class="mt-3 pt-3 border-t border-slate-100 dark:border-slate-800 text-xs text-slate-600 dark:text-slate-300"><strong>Advice:</strong> ${esc(rx.advice)}</div>` : ''}
                  </div>
                `;
              })
              .join('')}
          </div>

          <!-- Medication Adherence Tracker -->
          <div class="lg:col-span-5 space-y-4">
            <div class="mv-card p-6">
              <h3 class="text-base font-bold mb-4">Medication Adherence Schedule</h3>
              <div class="space-y-3 mb-5">
                ${data.schedules
                  .map(
                    (s) => `
                    <div class="p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3">
                      <div>
                        <div class="text-sm font-bold">${esc(s.medicine_name)} <span class="font-mono text-xs text-blue-600">${esc(s.dosage)}</span></div>
                        <div class="text-xs text-slate-500 font-mono">Time: ${esc(s.schedule_time)} · Status: ${esc(s.adherence_status)}</div>
                      </div>
                      <div class="flex items-center gap-1.5 shrink-0">
                        <button type="button" data-adh-id="${esc(s.id)}" data-adh-status="Taken" class="px-2.5 py-1 rounded-lg text-xs font-semibold ${s.adherence_status === 'Taken' ? 'bg-teal-600 text-white' : 'border border-slate-300 dark:border-slate-700'}">Taken</button>
                        <button type="button" data-adh-id="${esc(s.id)}" data-adh-status="Missed" class="px-2.5 py-1 rounded-lg text-xs font-semibold ${s.adherence_status === 'Missed' ? 'bg-red-600 text-white' : 'border border-slate-300 dark:border-slate-700'}">Missed</button>
                      </div>
                    </div>
                  `,
                  )
                  .join('')}
              </div>

              <h4 class="text-sm font-bold pt-4 border-t border-slate-200 dark:border-slate-800 mb-3">Add Schedule Reminder</h4>
              <form id="pt-add-schedule-form" class="space-y-2.5">
                <input name="medicine_name" required placeholder="Medicine name" class="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs" />
                <div class="grid grid-cols-2 gap-2">
                  <input name="dosage" required placeholder="Dosage (e.g. 10 mg)" class="px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs" />
                  <input name="schedule_time" type="time" required value="08:00" class="px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs" />
                </div>
                <button type="submit" class="w-full mv-btn-emerald py-2 rounded-xl text-xs font-semibold">Add Reminder</button>
              </form>
            </div>
          </div>
        </div>
      </div>
    `;
  }

  if (tab === 'emergency-family') {
    const em = data.emergencyProfile;
    return `
      <div class="space-y-6">
        <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <h1 class="text-2xl font-bold">Smart Emergency Profile & Family Vault</h1>
          <button type="button" id="pt-export-pkg-btn-2" class="mv-btn-primary px-4 py-2 rounded-xl text-xs font-semibold">Download Complete Medical PDF Package</button>
        </div>

        <div class="grid lg:grid-cols-2 gap-6">
          <div class="mv-card p-6">
            <h3 class="text-base font-bold mb-2">Emergency QR Disclosure Controls</h3>
            <p class="text-xs text-slate-500 dark:text-slate-400 mb-4">Choose exactly which emergency details appear during an unauthenticated Emergency QR scan.</p>
            <form id="pt-em-settings-form" class="space-y-3">
              ${[
                ['show_blood_group', 'Display Blood Group', em?.show_blood_group],
                ['show_allergies', 'Display Recorded Allergies', em?.show_allergies],
                ['show_conditions', 'Display Chronic Conditions', em?.show_conditions],
                ['show_emergency_contact', 'Display Emergency Contact', em?.show_emergency_contact],
              ]
                .map(
                  ([name, label, checked]) => `
                  <label class="flex items-center justify-between p-3 rounded-xl border border-slate-200 dark:border-slate-800 text-sm cursor-pointer">
                    <span>${label}</span>
                    <input type="checkbox" name="${name}" ${checked ? 'checked' : ''} class="w-4 h-4 accent-blue-600" />
                  </label>
                `,
                )
                .join('')}
              <div>
                <label class="block text-xs font-medium mb-1">Critical Paramedic Instructions</label>
                <textarea name="critical_instructions" rows="2" class="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-sm">${esc(em?.critical_instructions || '')}</textarea>
              </div>
              <button type="submit" class="w-full mv-btn-emerald py-2.5 rounded-xl text-sm font-semibold">Save Emergency Preferences</button>
            </form>
          </div>

          <div class="mv-card p-6">
            <h3 class="text-base font-bold mb-2">Linked Family Health Profiles</h3>
            <p class="text-xs text-slate-500 dark:text-slate-400 mb-4">Manage dependent or family profiles with explicit, revocable authorization.</p>
            <div class="space-y-3 mb-5">
              ${data.familyProfiles
                .map(
                  (f) => `
                  <div class="p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3">
                    <div>
                      <div class="text-sm font-bold">${esc(f.member_name)} <span class="text-xs font-normal text-slate-500">(${esc(f.relationship)})</span></div>
                      <div class="text-xs font-mono text-slate-500">${esc(f.member_patient_uid)} · Blood ${esc(f.blood_group)} · ${esc(f.consent_status)}</div>
                    </div>
                    <button type="button" data-toggle-family="${esc(f.id)}" class="px-3 py-1.5 rounded-lg text-xs font-semibold border border-slate-300 dark:border-slate-700">
                      ${f.consent_status === 'Active' ? 'Revoke' : 'Restore'}
                    </button>
                  </div>
                `,
                )
                .join('')}
            </div>

            <form id="pt-add-family-form" class="space-y-2.5 pt-4 border-t border-slate-200 dark:border-slate-800">
              <div class="text-sm font-bold">Link New Family Member</div>
              <div class="grid grid-cols-2 gap-2">
                <input name="member_name" required placeholder="Full Name" class="px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs" />
                <input name="relationship" required placeholder="Relationship (e.g. Father)" class="px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs" />
              </div>
              <div class="grid grid-cols-2 gap-2">
                <input name="member_patient_uid" required placeholder="Patient ID (MV-PAT-...)" class="px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs font-mono" />
                <select name="blood_group" class="px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs">
                  ${['O+', 'O-', 'A+', 'A-', 'B+', 'B-', 'AB+', 'AB-'].map((b) => `<option>${b}</option>`).join('')}
                </select>
              </div>
              <button type="submit" class="w-full mv-btn-primary py-2 rounded-xl text-xs font-semibold">Link Family Profile</button>
            </form>
          </div>
        </div>
      </div>
    `;
  }

  // AI Health Assistant tab
  return `
    <div class="space-y-6 max-w-4xl">
      <div>
        <h1 class="text-2xl font-bold">MediVault AI Health Assistant</h1>
        <p class="text-sm text-slate-500 dark:text-slate-400 mt-1">
          Answers strictly using your authorized MediVault records. Informational only — never replaces licensed clinical advice.
        </p>
      </div>

      <div class="mv-card p-6 space-y-4">
        <div class="flex flex-wrap gap-2">
          ${[
            'Summarize my medical history.',
            'Explain my blood report and LDL trend.',
            'Explain my current prescription.',
            'When is my next follow-up appointment?',
          ]
            .map((prompt) => `<button type="button" data-ai-prompt="${esc(prompt)}" class="px-3 py-1.5 rounded-lg text-xs font-medium border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800">${esc(prompt)}</button>`)
            .join('')}
        </div>

        <div id="pt-ai-chat-log" class="min-h-[260px] max-h-[420px] overflow-y-auto p-4 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-3 text-sm">
          <div class="text-slate-500 text-xs">Ask a question above or type below to query your authorized medical records.</div>
        </div>

        <form id="pt-ai-chat-form" class="flex gap-2">
          <input id="pt-ai-chat-input" name="question" required placeholder="Ask about your blood report, medications, allergies, or upcoming visits..." class="flex-1 px-3.5 py-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-sm" />
          <button type="submit" class="mv-btn-primary px-5 py-2.5 rounded-xl text-sm font-semibold whitespace-nowrap">Ask AI</button>
        </form>
      </div>
    </div>
  `;
}

export function bindPatientEvents(params: {
  data: PatientOverviewData;
  tab: string;
  onNavigateTab: (tab: string) => void;
  onRefresh: () => Promise<void>;
}): void {
  destroyCharts();
  const { data, tab } = params;

  document.querySelectorAll<HTMLElement>('[data-quick-tab]').forEach((btn) => {
    btn.addEventListener('click', () => params.onNavigateTab(btn.dataset.quickTab || 'dashboard'));
  });

  // Charts on Dashboard or Records Comparison
  const renderComparisonChart = async (canvasId: string) => {
    const canvas = document.getElementById(canvasId) as HTMLCanvasElement | null;
    if (!canvas) return;
    const labels: string[] = [];
    const ldlValues: number[] = [];
    const glucoseValues: number[] = [];
    const sorted = [...data.analyses].reverse();
    for (const a of sorted) {
      const rec = data.records.find((r) => Number(r.id) === Number(a.record_id));
      labels.push(String(rec?.record_date || String(a.created_at).slice(0, 10)));
      const parsed = JSON.parse(String(a.parameters_json || '[]')) as Array<{ name: string; value: number | string }>;
      const ldl = parsed.find((x) => x.name.toLowerCase().includes('ldl'));
      const glu = parsed.find((x) => x.name.toLowerCase().includes('glucose'));
      ldlValues.push(ldl ? Number(ldl.value) : 0);
      glucoseValues.push(glu ? Number(glu.value) : 0);
    }
    if (labels.length === 0) return;

    const chart = new Chart(canvas, {
      type: 'line',
      data: {
        labels,
        datasets: [
          {
            label: 'LDL Cholesterol (mg/dL)',
            data: ldlValues,
            borderColor: '#0B5ED7',
            backgroundColor: 'rgba(11, 94, 215, 0.12)',
            tension: 0.3,
            fill: true,
          },
          {
            label: 'Fasting Glucose (mg/dL)',
            data: glucoseValues,
            borderColor: '#0D9488',
            backgroundColor: 'rgba(13, 148, 136, 0.1)',
            tension: 0.3,
            fill: false,
          },
        ],
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        plugins: { legend: { position: 'bottom' } },
      },
    });
    activeCharts.push(chart);
  };

  if (tab === 'dashboard') void renderComparisonChart('pt-dashboard-chart');
  if (tab === 'records') void renderComparisonChart('pt-comparison-chart');

  // Consent approval/rejection/revocation
  document.querySelectorAll<HTMLElement>('[data-consent-id]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const id = btn.dataset.consentId;
      const decision = btn.dataset.decision;
      try {
        await apiFetch(`/api/consent/${id}`, { method: 'PATCH', body: JSON.stringify({ decision }) });
        showToast(`Access request ${decision?.toLowerCase()}`, 'success');
        await params.onRefresh();
      } catch (err) {
        showToast(err instanceof Error ? err.message : 'Consent update failed', 'error');
      }
    });
  });

  // Export package PDF
  const triggerPackageExport = () => {
    generateFullPackagePdf({
      profile: data.profile,
      records: data.records as Array<{ title: string; category: string; record_date: string; notes: string }>,
      prescriptions: data.prescriptions as Array<{
        id: number;
        diagnosis: string;
        doctor_name: string;
        created_at: string;
        medications?: Array<{ name: string; dosage: string }>;
      }>,
      timeline: data.timeline as Array<{ event_date: string; event_type: string; title: string; provider_name: string }>,
    });
    showToast('Medical record PDF package downloaded', 'success');
  };
  document.getElementById('pt-export-pkg-btn')?.addEventListener('click', triggerPackageExport);
  document.getElementById('pt-export-pkg-btn-2')?.addEventListener('click', triggerPackageExport);

  // Health Card PDF & PNG
  document.getElementById('pt-download-card-pdf')?.addEventListener('click', () => {
    generateHealthCardPdf({
      fullName: data.profile.full_name,
      patientUid: data.profile.patient_uid,
      bloodGroup: data.profile.blood_group,
      dob: data.profile.dob,
      allergies: data.profile.allergies,
      emergencyName: data.profile.emergency_contact_name,
      emergencyPhone: data.profile.emergency_contact_phone,
      qrDataUrl: data.activeQr?.qrDataUrl || '',
      tokenId: data.activeQr?.token_id || 'REVOKED',
    });
  });

  document.getElementById('pt-download-qr-png')?.addEventListener('click', () => {
    if (!data.activeQr?.qrDataUrl) return showToast('No active QR token to download', 'error');
    const a = document.createElement('a');
    a.href = data.activeQr.qrDataUrl;
    a.download = `MediVault-QR-${data.profile.patient_uid}.png`;
    a.click();
  });

  document.getElementById('pt-copy-patient-uid')?.addEventListener('click', async () => {
    const uid = data.profile.patient_uid;
    if (!uid) return;
    try {
      await navigator.clipboard.writeText(uid);
      showToast(`Copied Patient ID: ${uid}`, 'success');
    } catch {
      showToast(`Patient ID: ${uid}`, 'info');
    }
  });

  document.getElementById('pt-copy-qr-token')?.addEventListener('click', async () => {
    if (!data.activeQr?.token_id) return showToast('No active QR token available', 'error');
    try {
      await navigator.clipboard.writeText(data.activeQr.token_id);
      showToast(`Copied Token ID: ${data.activeQr.token_id}`, 'success');
    } catch {
      showToast(`Token ID: ${data.activeQr.token_id}`, 'info');
    }
  });

  document.getElementById('pt-copy-qr-json')?.addEventListener('click', async () => {
    if (!data.activeQr) return showToast('No active QR payload available', 'error');
    const payload =
      data.activeQr.qrPayload ||
      JSON.stringify({
        tokenId: data.activeQr.token_id,
        patientUid: data.profile.patient_uid,
        sig: data.activeQr.signature,
        mode: data.activeQr.mode,
        exp: data.activeQr.expires_at,
      });
    try {
      await navigator.clipboard.writeText(payload);
      showToast('Copied signed QR JSON payload', 'success');
    } catch {
      showToast('Unable to copy automatically — copy Token ID from the card', 'info');
    }
  });

  const rotateQr = async (mode: 'standard' | 'emergency') => {
    try {
      const rotated = await apiFetch<{ token_id: string; mode: 'standard' | 'emergency'; expires_at: string }>(
        '/api/qr/rotate',
        { method: 'POST', body: JSON.stringify({ mode }) },
      );
      void syncQrTokenToFirestore({
        tokenId: rotated.token_id,
        patientUid: data.profile.patient_uid,
        patientName: data.profile.full_name,
        bloodGroup: data.profile.blood_group || 'O+',
        allergies: data.profile.allergies || '',
        emergencyContact: [data.profile.emergency_contact_name, data.profile.emergency_contact_phone]
          .filter(Boolean)
          .join(' '),
        mode: rotated.mode,
        expiresAt: rotated.expires_at,
      }).catch((err) => console.warn('Firestore QR sync skipped:', err));
      showToast(`Issued new signed ${mode} QR token`, 'success');
      await params.onRefresh();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'QR rotation failed', 'error');
    }
  };
  document.getElementById('pt-rotate-standard-qr')?.addEventListener('click', () => rotateQr('standard'));
  document.getElementById('pt-rotate-emergency-qr')?.addEventListener('click', () => rotateQr('emergency'));
  document.getElementById('pt-revoke-qr')?.addEventListener('click', async () => {
    try {
      await apiFetch('/api/qr/revoke', { method: 'POST' });
      void revokeQrTokensInFirestore().catch((err) => console.warn('Firestore QR revoke skipped:', err));
      showToast('Active QR token revoked', 'info');
      await params.onRefresh();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Revocation failed', 'error');
    }
  });

  document.getElementById('pt-profile-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const fd = new FormData(e.target as HTMLFormElement);
    const payload = Object.fromEntries(fd) as Record<string, string>;
    try {
      await apiFetch('/api/patient/profile', { method: 'PUT', body: JSON.stringify(payload) });
      void syncUserProfileToFirestore({
        role: 'patient',
        displayName: data.profile.full_name,
        email: data.profile.email,
        phone: data.profile.phone,
        patientUid: data.profile.patient_uid,
        bloodGroup: payload.blood_group,
        allergies: payload.allergies,
        chronicConditions: payload.chronic_conditions,
        emergencyContactName: payload.emergency_contact_name,
        emergencyContactPhone: payload.emergency_contact_phone,
      }).catch((err) => console.warn('Firestore profile sync skipped:', err));
      showToast('Profile saved', 'success');
      await params.onRefresh();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Save failed', 'error');
    }
  });

  // Upload record
  document.getElementById('pt-upload-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const fd = new FormData(e.target as HTMLFormElement);
    const prog = document.getElementById('pt-upload-progress');
    const bar = document.getElementById('pt-upload-bar');
    if (prog && bar) {
      prog.classList.remove('hidden');
      bar.style.width = '55%';
    }
    try {
      const uploaded = await apiFetch<{ id: number }>('/api/patient/records', { method: 'POST', body: fd });
      void saveMedicalRecordMetaToFirestore({
        recordId: uploaded.id,
        title: String(fd.get('title') || 'Medical Record'),
        category: String(fd.get('category') || 'Other'),
        recordDate: String(fd.get('record_date') || new Date().toISOString().slice(0, 10)),
        notes: String(fd.get('notes') || ''),
      }).catch((err) => console.warn('Firestore record metadata sync skipped:', err));
      if (bar) bar.style.width = '100%';
      showToast('Medical record uploaded', 'success');
      await params.onRefresh();
    } catch (err) {
      if (prog) prog.classList.add('hidden');
      showToast(err instanceof Error ? err.message : 'Upload failed', 'error');
    }
  });

  // Category filter on records
  document.getElementById('pt-rec-cat-filter')?.addEventListener('change', (e) => {
    const val = (e.target as HTMLSelectElement).value;
    document.querySelectorAll<HTMLElement>('[data-record-cat]').forEach((el) => {
      el.style.display = !val || el.dataset.recordCat === val ? '' : 'none';
    });
  });

  document.querySelectorAll<HTMLElement>('[data-download-record]').forEach((btn) => {
    btn.addEventListener('click', () => {
      void downloadAuthorizedFile(Number(btn.dataset.downloadRecord), btn.dataset.fileName || 'record.pdf').catch((err) =>
        showToast(err.message, 'error'),
      );
    });
  });

  document.querySelectorAll<HTMLElement>('[data-preview-record]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const id = Number(btn.dataset.previewRecord);
      const title = btn.dataset.recordTitle || 'Record Preview';
      try {
        const res = await previewAuthorizedFile(id);
        const modal = document.getElementById('pt-record-preview-modal');
        if (!modal) return;
        let body = '';
        if (res.text) {
          body = `<pre class="p-4 rounded-xl bg-slate-100 dark:bg-slate-800 text-xs overflow-auto max-h-96 whitespace-pre-wrap">${esc(res.text)}</pre>`;
        } else if (res.mime === 'application/pdf') {
          body = `<iframe src="${res.url}" class="w-full h-[500px] rounded-xl border border-slate-200 dark:border-slate-700"></iframe>`;
        } else {
          body = `<img src="${res.url}" alt="${esc(title)}" class="max-h-[500px] mx-auto rounded-xl" />`;
        }
        modal.innerHTML = `
          <div id="pt-prev-overlay" class="fixed inset-0 z-50 bg-slate-950/65 mv-glass flex items-center justify-center p-4">
            <div class="w-full max-w-3xl bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-6">
              <div class="flex items-center justify-between mb-4">
                <h3 class="font-bold text-lg">${esc(title)}</h3>
                <button id="pt-prev-close" type="button" class="text-xl text-slate-400 hover:text-slate-700">&times;</button>
              </div>
              ${body}
            </div>
          </div>
        `;
        document.getElementById('pt-prev-close')?.addEventListener('click', () => (modal.innerHTML = ''));
        document.getElementById('pt-prev-overlay')?.addEventListener('click', (e) => {
          if ((e.target as HTMLElement).id === 'pt-prev-overlay') modal.innerHTML = '';
        });
      } catch (err) {
        showToast(err instanceof Error ? err.message : 'Preview failed', 'error');
      }
    });
  });

  document.querySelectorAll<HTMLElement>('[data-delete-record]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      try {
        const recId = btn.dataset.deleteRecord || '';
        await apiFetch(`/api/patient/records/${recId}`, { method: 'DELETE' });
        if (recId) {
          void deleteMedicalRecordMetaFromFirestore(recId).catch((err) => console.warn('Firestore record delete skipped:', err));
        }
        showToast('Record deleted', 'info');
        await params.onRefresh();
      } catch (err) {
        showToast(err instanceof Error ? err.message : 'Delete failed', 'error');
      }
    });
  });

  document.querySelectorAll<HTMLElement>('[data-analyze-record]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      btn.textContent = 'Analyzing...';
      btn.setAttribute('disabled', 'true');
      try {
        await apiFetch('/api/ai/analyze-report', {
          method: 'POST',
          body: JSON.stringify({ recordId: Number(btn.dataset.analyzeRecord) }),
        });
        showToast('Gemini AI extraction saved', 'success');
        await params.onRefresh();
      } catch (err) {
        btn.textContent = 'AI Analyze';
        btn.removeAttribute('disabled');
        showToast(err instanceof Error ? err.message : 'AI analysis failed', 'error');
      }
    });
  });

  // Timeline filters
  document.querySelectorAll<HTMLElement>('[data-tl-filter]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const f = btn.dataset.tlFilter || 'All';
      document.querySelectorAll<HTMLElement>('[data-tl-filter]').forEach((b) => {
        b.classList.remove('bg-white', 'dark:bg-slate-900', 'shadow-sm');
      });
      btn.classList.add('bg-white', 'dark:bg-slate-900', 'shadow-sm');
      document.querySelectorAll<HTMLElement>('.tl-item').forEach((item) => {
        item.style.display = f === 'All' || item.dataset.tlType === f ? '' : 'none';
      });
    });
  });

  // Appointments
  document.getElementById('pt-book-apt-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const fd = new FormData(e.target as HTMLFormElement);
    try {
      await apiFetch('/api/patient/appointments', {
        method: 'POST',
        body: JSON.stringify({
          doctorId: Number(fd.get('doctorId')),
          scheduledAt: String(fd.get('scheduledAt')).replace('T', ' '),
          reason: fd.get('reason'),
        }),
      });
      showToast('Appointment scheduled', 'success');
      await params.onRefresh();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Booking failed', 'error');
    }
  });

  document.querySelectorAll<HTMLElement>('[data-cancel-apt]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      try {
        await apiFetch(`/api/patient/appointments/${btn.dataset.cancelApt}/cancel`, { method: 'PATCH' });
        showToast('Appointment cancelled', 'info');
        await params.onRefresh();
      } catch (err) {
        showToast(err instanceof Error ? err.message : 'Cancellation failed', 'error');
      }
    });
  });

  // Prescriptions PDF + Adherence
  document.querySelectorAll<HTMLElement>('[data-download-rx]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const rx = data.prescriptions.find((x) => Number(x.id) === Number(btn.dataset.downloadRx));
      if (!rx) return;
      generatePrescriptionPdf({
        id: Number(rx.id),
        patientName: data.profile.full_name,
        patientUid: data.profile.patient_uid,
        doctorName: String(rx.doctor_name),
        diagnosis: String(rx.diagnosis),
        symptoms: String(rx.symptoms || ''),
        observations: String(rx.observations || ''),
        advice: String(rx.advice || ''),
        follow_up_date: String(rx.follow_up_date || ''),
        created_at: String(rx.created_at),
        medications: (rx.medications as Array<{ name: string; dosage: string; frequency?: string; duration: string; instructions?: string }>) || [],
      });
    });
  });

  document.querySelectorAll<HTMLElement>('[data-adh-id]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      try {
        await apiFetch(`/api/patient/medications/schedule/${btn.dataset.adhId}`, {
          method: 'PATCH',
          body: JSON.stringify({ adherence_status: btn.dataset.adhStatus }),
        });
        showToast(`Marked ${btn.dataset.adhStatus}`, 'success');
        await params.onRefresh();
      } catch (err) {
        showToast(err instanceof Error ? err.message : 'Update failed', 'error');
      }
    });
  });

  document.getElementById('pt-add-schedule-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const fd = new FormData(e.target as HTMLFormElement);
    try {
      await apiFetch('/api/patient/medications/schedule', { method: 'POST', body: JSON.stringify(Object.fromEntries(fd)) });
      showToast('Reminder added', 'success');
      await params.onRefresh();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to add reminder', 'error');
    }
  });

  // Emergency & Family
  document.getElementById('pt-em-settings-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const form = e.target as HTMLFormElement;
    const fd = new FormData(form);
    try {
      await apiFetch('/api/patient/emergency-profile', {
        method: 'PUT',
        body: JSON.stringify({
          show_blood_group: fd.has('show_blood_group'),
          show_allergies: fd.has('show_allergies'),
          show_conditions: fd.has('show_conditions'),
          show_emergency_contact: fd.has('show_emergency_contact'),
          critical_instructions: fd.get('critical_instructions'),
        }),
      });
      showToast('Emergency QR disclosure preferences saved', 'success');
      await params.onRefresh();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Update failed', 'error');
    }
  });

  document.getElementById('pt-add-family-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const fd = new FormData(e.target as HTMLFormElement);
    try {
      await apiFetch('/api/patient/family', { method: 'POST', body: JSON.stringify(Object.fromEntries(fd)) });
      showToast('Family profile linked', 'success');
      await params.onRefresh();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to link profile', 'error');
    }
  });

  document.querySelectorAll<HTMLElement>('[data-toggle-family]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      try {
        await apiFetch(`/api/patient/family/${btn.dataset.toggleFamily}/toggle`, { method: 'PATCH' });
        showToast('Family authorization updated', 'info');
        await params.onRefresh();
      } catch (err) {
        showToast(err instanceof Error ? err.message : 'Failed', 'error');
      }
    });
  });

  // AI Assistant
  const sendAiQuestion = async (question: string) => {
    const log = document.getElementById('pt-ai-chat-log');
    if (!log) return;
    log.innerHTML += `<div class="p-3 rounded-xl bg-blue-600 text-white ml-auto max-w-[80%]">${esc(question)}</div>`;
    log.innerHTML += `<div id="pt-ai-typing" class="p-3 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 max-w-[85%] text-slate-500">Reviewing authorized records...</div>`;
    log.scrollTop = log.scrollHeight;
    try {
      const reply = await apiFetch<{ answer: string; disclaimer: string }>('/api/ai/chat', {
        method: 'POST',
        body: JSON.stringify({ question }),
      });
      document.getElementById('pt-ai-typing')?.remove();
      log.innerHTML += `
        <div class="p-3.5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 max-w-[88%] space-y-2">
          <div class="whitespace-pre-wrap">${esc(reply.answer)}</div>
          <div class="text-[11px] text-slate-500 border-t border-slate-100 dark:border-slate-800 pt-1.5">${esc(reply.disclaimer)}</div>
        </div>
      `;
      log.scrollTop = log.scrollHeight;
    } catch (err) {
      document.getElementById('pt-ai-typing')?.remove();
      log.innerHTML += `<div class="p-3 rounded-xl bg-red-50 text-red-700 text-xs">${esc(err instanceof Error ? err.message : 'AI error')}</div>`;
    }
  };

  document.querySelectorAll<HTMLElement>('[data-ai-prompt]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const q = btn.dataset.aiPrompt || '';
      if (q) void sendAiQuestion(q);
    });
  });

  document.getElementById('pt-ai-chat-form')?.addEventListener('submit', (e) => {
    e.preventDefault();
    const input = document.getElementById('pt-ai-chat-input') as HTMLInputElement;
    const q = input.value.trim();
    if (!q) return;
    input.value = '';
    void sendAiQuestion(q);
  });
}
