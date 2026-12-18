import { Html5Qrcode } from 'html5-qrcode';
import { apiFetch, esc, generatePrescriptionPdf, showToast } from '../utils/api';
import { decodeQrFromImageFile } from '../utils/qrDecode';
import { lookupQrTokenInFirestore } from '../utils/firebaseVault';
import type { NavItem } from '../components/shell';

export const DOCTOR_NAV: NavItem[] = [
  {
    id: 'dashboard',
    label: 'Doctor Dashboard',
    iconSvg: '<svg class="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="3" width="7" height="9" rx="1"/><rect x="14" y="3" width="7" height="5" rx="1"/><rect x="14" y="12" width="7" height="9" rx="1"/><rect x="3" y="16" width="7" height="5" rx="1"/></svg>',
  },
  {
    id: 'scanner',
    label: 'Patient QR Scanner',
    iconSvg: '<svg class="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M3 7V5a2 2 0 0 1 2-2h2M17 3h2a2 2 0 0 1 2 2v2M21 17v2a2 2 0 0 1-2 2h-2M7 21H5a2 2 0 0 1-2-2v-2"/><rect x="7" y="7" width="10" height="10" rx="1"/></svg>',
  },
  {
    id: 'patients',
    label: 'Patients & Consents',
    iconSvg: '<svg class="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/></svg>',
  },
  {
    id: 'chart',
    label: 'Patient Chart & AI',
    iconSvg: '<svg class="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><path d="M9 15h6M9 11h6"/></svg>',
  },
  {
    id: 'prescribe',
    label: 'Diagnosis & Prescribe',
    iconSvg: '<svg class="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="m10.5 20.5 10-10a4.95 4.95 0 1 0-7-7l-10 10a4.95 4.95 0 1 0 7 7Z"/><path d="m8.5 8.5 7 7"/></svg>',
  },
  {
    id: 'interactions',
    label: 'Drug Safety Checker',
    iconSvg: '<svg class="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M10.29 3.86 1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"/><line x1="12" y1="9" x2="12" y2="13"/><line x1="12" y1="17" x2="12.01" y2="17"/></svg>',
  },
];

export interface DoctorOverviewData {
  doctor: Record<string, unknown>;
  consents: Array<Record<string, unknown>>;
  appointments: Array<Record<string, unknown>>;
  labs: Array<Record<string, unknown>>;
  pharmacies: Array<Record<string, unknown>>;
  labRequests: Array<Record<string, unknown>>;
}

export interface AuthorizedPatientChart {
  patient: Record<string, string>;
  records: Array<Record<string, unknown>>;
  analyses: Array<Record<string, unknown>>;
  timeline: Array<Record<string, string>>;
  prescriptions: Array<Record<string, unknown>>;
}

let activeQrScanner: Html5Qrcode | null = null;

export async function stopDoctorScanner(): Promise<void> {
  if (activeQrScanner) {
    try {
      await activeQrScanner.stop();
      activeQrScanner.clear();
    } catch {
      // ignore if already stopped
    }
    activeQrScanner = null;
  }
}

export function renderDoctorView(
  data: DoctorOverviewData,
  tab: string,
  selectedChart: AuthorizedPatientChart | null,
  searchQuery: string,
): string {
  const doc = data.doctor;
  const approvedConsents = data.consents.filter((c) => c.status === 'Approved');
  const pendingConsents = data.consents.filter((c) => c.status === 'Pending');

  if (tab === 'dashboard') {
    return `
      <div class="space-y-6">
        <div class="mv-hero-banner p-6 sm:p-7 relative overflow-hidden flex flex-col lg:flex-row lg:items-center justify-between gap-6">
          <svg class="absolute inset-x-0 bottom-2 w-full h-20 text-sky-400/15 pointer-events-none" viewBox="0 0 800 100" fill="none" preserveAspectRatio="none">
            <path d="M0 60 H200 L220 35 L240 80 L262 18 L285 84 L305 55 H540 L562 40 L580 76 L602 22 L622 82 L642 56 H800" stroke="currentColor" stroke-width="2"/>
          </svg>
          <div class="relative z-10">
            <span class="inline-flex items-center px-3 py-1 rounded-full bg-white/12 border border-white/20 text-xs font-semibold text-sky-200 mb-3">
              Doctor Clinical Workspace
            </span>
            <h1 class="text-2xl sm:text-3xl font-extrabold text-white">${esc(doc.full_name)}</h1>
            <p class="text-sm text-blue-100/85 mt-1">
              ${esc(doc.specialization)} · ${esc(doc.hospital_name || 'Independent Practice')} · License <span class="font-mono text-sky-200">${esc(doc.license_number)}</span>
            </p>
          </div>
          <div class="relative z-10 flex flex-wrap gap-3">
            <button type="button" data-doc-tab="scanner" class="px-5 py-2.5 rounded-xl bg-gradient-to-r from-blue-500 to-sky-400 text-white text-xs font-bold shadow-lg">Scan Patient QR →</button>
            <button type="button" data-doc-tab="patients" class="px-4 py-2.5 rounded-xl bg-white/10 hover:bg-white/18 border border-white/25 text-white text-xs font-semibold">Patient Directory</button>
          </div>
        </div>

        <div class="grid sm:grid-cols-2 lg:grid-cols-4 gap-4">
          <div class="mv-card p-5 flex items-center gap-4">
            <span class="w-11 h-11 rounded-2xl bg-emerald-50 dark:bg-emerald-950/60 text-emerald-600 dark:text-emerald-400 flex items-center justify-center shrink-0">
              <svg class="w-5 h-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/></svg>
            </span>
            <div>
              <div class="text-xs text-slate-500">Authorized Patients</div>
              <div class="text-2xl font-extrabold font-mono tabular-nums text-emerald-600 dark:text-emerald-400">${approvedConsents.length}</div>
            </div>
          </div>
          <div class="mv-card p-5 flex items-center gap-4">
            <span class="w-11 h-11 rounded-2xl bg-amber-50 dark:bg-amber-950/60 text-amber-600 dark:text-amber-400 flex items-center justify-center shrink-0">
              <svg class="w-5 h-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10"/><line x1="12" y1="8" x2="12" y2="12"/><line x1="12" y1="16" x2="12.01" y2="16"/></svg>
            </span>
            <div>
              <div class="text-xs text-slate-500">Pending Requests</div>
              <div class="text-2xl font-extrabold font-mono tabular-nums text-amber-600 dark:text-amber-400">${pendingConsents.length}</div>
            </div>
          </div>
          <div class="mv-card p-5 flex items-center gap-4">
            <span class="w-11 h-11 rounded-2xl bg-sky-50 dark:bg-sky-950/60 text-blue-600 dark:text-sky-400 flex items-center justify-center shrink-0">
              <svg class="w-5 h-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="4" width="18" height="18" rx="2"/><line x1="3" y1="10" x2="21" y2="10"/></svg>
            </span>
            <div>
              <div class="text-xs text-slate-500">Scheduled Visits</div>
              <div class="text-2xl font-extrabold font-mono tabular-nums">${data.appointments.length}</div>
            </div>
          </div>
          <div class="mv-card p-5 flex items-center gap-4">
            <span class="w-11 h-11 rounded-2xl bg-indigo-50 dark:bg-indigo-950/60 text-indigo-600 dark:text-indigo-400 flex items-center justify-center shrink-0">
              <svg class="w-5 h-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M9 3h6M10 3v6l-5 9a2 2 0 0 0 1.7 3h10.6a2 2 0 0 0 1.7-3l-5-9V3"/></svg>
            </span>
            <div>
              <div class="text-xs text-slate-500">Lab Orders Tracked</div>
              <div class="text-2xl font-extrabold font-mono tabular-nums">${data.labRequests.length}</div>
            </div>
          </div>
        </div>

        <div class="grid lg:grid-cols-2 gap-6">
          <div class="mv-card p-6">
            <h3 class="text-base font-bold mb-4">Authorized Patient Access</h3>
            ${
              approvedConsents.length === 0
                ? `<div class="py-8 text-center text-sm text-slate-500">No active consented patients yet. Scan a QR code or request consent.</div>`
                : `<div class="space-y-3">
                    ${approvedConsents
                      .map(
                        (c) => `
                        <div class="mv-tile p-4 flex items-center justify-between gap-3">
                          <div>
                            <div class="font-bold text-sm">${esc(c.patient_name)}</div>
                            <div class="text-xs font-mono text-slate-500">${esc(c.patient_uid)} · Blood ${esc(c.blood_group)}</div>
                          </div>
                          <button type="button" data-open-chart="${esc(c.patient_id)}" class="mv-btn-primary px-3.5 py-1.5 rounded-lg text-xs font-semibold">Open Chart</button>
                        </div>
                      `,
                      )
                      .join('')}
                  </div>`
            }
          </div>

          <div class="mv-card p-6">
            <h3 class="text-base font-bold mb-4">Upcoming Appointments</h3>
            <div class="divide-y divide-slate-100 dark:divide-slate-800">
              ${
                data.appointments.length === 0
                  ? `<div class="py-8 text-center text-sm text-slate-500">No upcoming appointments scheduled yet.</div>`
                  : data.appointments
                      .map(
                        (a) => `
                  <div class="py-3 first:pt-0 last:pb-0 flex items-center justify-between gap-3">
                    <div>
                      <div class="text-sm font-bold">${esc(a.patient_name)} <span class="font-mono text-xs font-normal text-slate-500">(${esc(a.patient_uid)})</span></div>
                      <div class="text-xs text-slate-500">${esc(a.reason)}</div>
                    </div>
                    <div class="text-right">
                      <div class="text-xs font-mono tabular-nums font-semibold">${esc(a.scheduled_at)}</div>
                      <div class="text-[11px] text-emerald-600 dark:text-emerald-400 font-semibold">${esc(a.status)}</div>
                    </div>
                  </div>
                `,
                      )
                      .join('')
              }
            </div>
          </div>
        </div>
      </div>
    `;
  }

  if (tab === 'scanner') {
    return `
      <div class="space-y-6 max-w-4xl">
        <div>
          <h1 class="text-2xl font-bold">Patient Smart QR Scanner & Verifier</h1>
          <p class="text-sm text-slate-500 dark:text-slate-400 mt-1">
            Scan a patient's Health QR Card via webcam, upload a QR PNG image, or verify a QR token reference. Access requires patient consent.
          </p>
        </div>

        <div class="grid md:grid-cols-2 gap-6">
          <div class="mv-card p-6 space-y-4">
            <h3 class="text-base font-bold">HTML5 Camera & Image QR Scanner</h3>
            <div id="doc-qr-reader" class="w-full min-h-[240px] rounded-xl bg-slate-100 dark:bg-slate-800 border border-dashed border-slate-300 dark:border-slate-700 flex items-center justify-center text-xs text-slate-500 overflow-hidden">
              Camera preview appears here when started
            </div>
            <div id="doc-qr-file-scan-host" class="fixed -left-[9999px] top-0 w-72 h-72 opacity-0 pointer-events-none"></div>
            <div class="flex flex-wrap gap-2">
              <button type="button" id="doc-start-cam-btn" class="mv-btn-primary px-4 py-2 rounded-xl text-xs font-semibold">Start Camera Scan</button>
              <button type="button" id="doc-stop-cam-btn" class="px-4 py-2 rounded-xl text-xs font-semibold border border-slate-300 dark:border-slate-700">Stop Camera</button>
              <label class="mv-btn-emerald px-4 py-2 rounded-xl text-xs font-semibold cursor-pointer">
                Scan QR Image
                <input id="doc-qr-file-input" type="file" accept="image/*" class="hidden" />
              </label>
            </div>
          </div>

          <div class="mv-card p-6 space-y-4">
            <h3 class="text-base font-bold">Verify Token / Patient ID / Payload</h3>
            <form id="doc-qr-manual-form" class="space-y-3">
              <textarea id="doc-qr-payload-input" name="rawPayload" rows="4" required placeholder='Paste scanned QR JSON {"tokenId":"QR-...","sig":"..."}, Token ID (QR-...), or Patient ID (MV-PAT-...)' class="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs font-mono"></textarea>
              <button type="submit" class="w-full mv-btn-primary py-2.5 rounded-xl text-sm font-semibold">Verify QR & Fetch Details</button>
            </form>
            <div id="doc-qr-verify-result"></div>
          </div>
        </div>
      </div>
    `;
  }

  if (tab === 'patients') {
    return `
      <div class="space-y-6">
        <h1 class="text-2xl font-bold">Patient Search & Consent Requests</h1>
        <div class="grid lg:grid-cols-12 gap-6">
          <div class="lg:col-span-5 mv-card p-6 space-y-4">
            <h3 class="text-base font-bold">Search Patient Directory</h3>
            <form id="doc-patient-search-form" class="flex gap-2">
              <input name="q" value="${esc(searchQuery)}" placeholder="Search by name or MV-PAT-..." class="flex-1 px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-sm" />
              <button type="submit" class="mv-btn-primary px-4 py-2 rounded-xl text-xs font-semibold">Search</button>
            </form>
            <div id="doc-patient-search-results" class="space-y-2.5 text-sm">
              <div class="text-xs text-slate-500">Enter a patient name or ID (e.g. MV-PAT-...) to check consent status or request access.</div>
            </div>
          </div>

          <div class="lg:col-span-7 mv-card p-6">
            <h3 class="text-base font-bold mb-4">My Consent Requests (${data.consents.length})</h3>
            <div class="divide-y divide-slate-100 dark:divide-slate-800">
              ${
                data.consents.length === 0
                  ? `<div class="py-8 text-center text-sm text-slate-500">No consent requests sent yet. Search a patient or scan a QR card to request access.</div>`
                  : data.consents
                      .map(
                        (c) => `
                  <div class="py-3.5 first:pt-0 last:pb-0 flex items-center justify-between gap-3">
                    <div>
                      <div class="font-bold text-sm">${esc(c.patient_name)} <span class="font-mono text-xs text-slate-500">(${esc(c.patient_uid)})</span></div>
                      <div class="text-xs text-slate-500 mt-0.5">${esc(c.purpose)} · <span class="font-semibold">${esc(c.status)}</span></div>
                    </div>
                    ${
                      c.status === 'Approved'
                        ? `<button type="button" data-open-chart="${esc(c.patient_id)}" class="mv-btn-primary px-3.5 py-1.5 rounded-lg text-xs font-semibold">Open Chart</button>`
                        : `<span class="text-xs font-mono text-slate-400">${esc(c.status)}</span>`
                    }
                  </div>
                `,
                      )
                      .join('')
              }
            </div>
          </div>
        </div>
      </div>
    `;
  }

  if (tab === 'chart') {
    if (!selectedChart) {
      return `
        <div class="mv-card p-10 text-center space-y-3">
          <h2 class="text-lg font-bold">No Authorized Patient Chart Selected</h2>
          <p class="text-sm text-slate-500 max-w-md mx-auto">Select a patient with approved consent from your Dashboard or scan a patient QR card to unlock their clinical records.</p>
          <button type="button" data-doc-tab="dashboard" class="mv-btn-primary px-4 py-2 rounded-xl text-xs font-semibold">Go to Authorized Patients</button>
        </div>
      `;
    }
    const p = selectedChart.patient;
    return `
      <div class="space-y-6">
        <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <div class="text-xs font-mono text-teal-600 dark:text-teal-400">CONSENT-VERIFIED CLINICAL CHART · ${esc(p.patient_uid)}</div>
            <h1 class="text-2xl font-bold mt-1">${esc(p.full_name)}</h1>
            <p class="text-sm text-slate-500 dark:text-slate-400">Blood Group ${esc(p.blood_group)} · DOB ${esc(p.dob)} · Allergies: <strong class="text-red-600 dark:text-red-400">${esc(p.allergies || 'None')}</strong></p>
          </div>
          <div class="flex gap-2">
            <button type="button" id="doc-ai-summary-btn" data-patient-id="${esc(p.id)}" class="mv-btn-emerald px-4 py-2 rounded-xl text-xs font-semibold">Generate AI Health Summary</button>
            <button type="button" data-doc-tab="prescribe" class="mv-btn-primary px-4 py-2 rounded-xl text-xs font-semibold">Write Prescription</button>
          </div>
        </div>

        <div id="doc-ai-summary-box"></div>

        <div class="grid lg:grid-cols-2 gap-6">
          <div class="mv-card p-6">
            <h3 class="text-base font-bold mb-4">Medical Reports & Diagnostics (${selectedChart.records.length})</h3>
            <div class="divide-y divide-slate-100 dark:divide-slate-800">
              ${
                selectedChart.records.length === 0
                  ? `<div class="py-6 text-center text-xs text-slate-500">No medical reports uploaded for this patient yet.</div>`
                  : selectedChart.records
                      .map(
                        (r) => `
                  <div class="py-3 first:pt-0 last:pb-0">
                    <div class="text-xs font-mono text-blue-600 dark:text-blue-400">${esc(r.category)} · ${esc(r.record_date)}</div>
                    <div class="text-sm font-bold mt-0.5">${esc(r.title)}</div>
                    <div class="text-xs text-slate-500 mt-0.5">${esc(r.notes)}</div>
                  </div>
                `,
                      )
                      .join('')
              }
            </div>
          </div>

          <div class="mv-card p-6">
            <h3 class="text-base font-bold mb-4">Order Laboratory Test</h3>
            <form id="doc-lab-order-form" class="space-y-3">
              <input type="hidden" name="patientId" value="${esc(p.id)}" />
              <div>
                <label class="block text-xs font-medium mb-1">Laboratory Facility</label>
                <select name="labId" required class="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-sm">
                  ${
                    data.labs.length === 0
                      ? `<option value="">No registered laboratories yet</option>`
                      : data.labs.map((l) => `<option value="${esc(l.id)}">${esc(l.name)}</option>`).join('')
                  }
                </select>
              </div>
              <div class="grid grid-cols-2 gap-3">
                <div>
                  <label class="block text-xs font-medium mb-1">Test Name</label>
                  <input name="testName" required placeholder="e.g. Fasting Lipid Panel" class="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-sm" />
                </div>
                <div>
                  <label class="block text-xs font-medium mb-1">Priority</label>
                  <select name="priority" class="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-sm">
                    <option>Routine</option><option>Urgent</option><option>STAT</option>
                  </select>
                </div>
              </div>
              <div>
                <label class="block text-xs font-medium mb-1">Clinical Notes</label>
                <input name="clinicalNotes" placeholder="Indication / specimen instructions" class="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-sm" />
              </div>
              <button type="submit" class="w-full mv-btn-primary py-2.5 rounded-xl text-sm font-semibold">Submit Lab Request</button>
            </form>
          </div>
        </div>

        <div class="mv-card p-6">
          <h3 class="text-base font-bold mb-4">Chronological Medical Timeline</h3>
          <div class="divide-y divide-slate-100 dark:divide-slate-800">
            ${
              selectedChart.timeline.length === 0
                ? `<div class="py-6 text-center text-xs text-slate-500">No timeline events recorded yet.</div>`
                : selectedChart.timeline
                    .map(
                      (t) => `
                <div class="py-3 first:pt-0 last:pb-0 flex justify-between gap-4">
                  <div>
                    <div class="text-xs font-semibold text-blue-600 dark:text-blue-400">${esc(t.event_type)}</div>
                    <div class="text-sm font-bold">${esc(t.title)}</div>
                    <div class="text-xs text-slate-500">${esc(t.description)} · ${esc(t.provider_name)}</div>
                  </div>
                  <div class="text-xs font-mono tabular-nums text-slate-500 shrink-0">${esc(t.event_date)}</div>
                </div>
              `,
                    )
                    .join('')
            }
          </div>
        </div>
      </div>
    `;
  }

  if (tab === 'prescribe') {
    return `
      <div class="space-y-6 max-w-4xl">
        <div>
          <h1 class="text-2xl font-bold">Diagnosis & Digital Prescription</h1>
          <p class="text-sm text-slate-500 dark:text-slate-400 mt-1">Only authorized patients with active consent can receive prescriptions.</p>
        </div>

        <div class="mv-card p-6">
          <form id="doc-rx-form" class="space-y-4">
            <div class="grid sm:grid-cols-2 gap-4">
              <div>
                <label class="block text-xs font-medium mb-1">Authorized Patient</label>
                <select name="patientId" required class="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-sm">
                  ${
                    approvedConsents.length === 0
                      ? `<option value="">No approved patient consents yet</option>`
                      : approvedConsents
                          .map(
                            (c) => `<option value="${esc(c.patient_id)}" ${selectedChart?.patient.id == c.patient_id ? 'selected' : ''}>${esc(c.patient_name)} (${esc(c.patient_uid)})</option>`,
                          )
                          .join('')
                  }
                </select>
              </div>
              <div>
                <label class="block text-xs font-medium mb-1">Route to Pharmacy</label>
                <select name="pharmacyId" class="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-sm">
                  ${
                    data.pharmacies.length === 0
                      ? `<option value="">No registered pharmacies yet</option>`
                      : data.pharmacies.map((ph) => `<option value="${esc(ph.id)}">${esc(ph.name)}</option>`).join('')
                  }
                </select>
              </div>
            </div>

            <div class="grid sm:grid-cols-2 gap-4">
              <div>
                <label class="block text-xs font-medium mb-1">Symptoms</label>
                <input name="symptoms" required placeholder="e.g. Fatigue, mild dyspnea on exertion" class="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-sm" />
              </div>
              <div>
                <label class="block text-xs font-medium mb-1">Clinical Observations</label>
                <input name="observations" required placeholder="e.g. BP 124/78 mmHg, HR 72 bpm" class="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-sm" />
              </div>
            </div>

            <div class="grid sm:grid-cols-2 gap-4">
              <div>
                <label class="block text-xs font-medium mb-1">Diagnosis</label>
                <input name="diagnosis" required placeholder="Primary clinical diagnosis" class="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-sm" />
              </div>
              <div>
                <label class="block text-xs font-medium mb-1">Follow-Up Date</label>
                <input name="followUpDate" type="date" class="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-sm" />
              </div>
            </div>

            <div class="pt-3 border-t border-slate-200 dark:border-slate-800">
              <div class="text-sm font-bold mb-2">Prescribed Medication</div>
              <div class="grid sm:grid-cols-4 gap-3">
                <input name="medName" required placeholder="Medication (e.g. Lisinopril)" class="px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-sm" />
                <input name="medDosage" required placeholder="Dosage (e.g. 10 mg)" class="px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-sm" />
                <input name="medFrequency" value="Once daily" placeholder="Frequency" class="px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-sm" />
                <input name="medDuration" required placeholder="Duration (e.g. 30 days)" class="px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-sm" />
              </div>
              <input name="medInstructions" placeholder="Medication instructions (e.g. Take in the morning with water)" class="mt-2 w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-sm" />
            </div>

            <div>
              <label class="block text-xs font-medium mb-1">Patient Advice</label>
              <textarea name="advice" rows="2" placeholder="Lifestyle, red-flag warnings, and follow-up guidance" class="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-sm"></textarea>
            </div>

            <div class="flex flex-wrap items-center gap-3">
              <button type="submit" class="mv-btn-primary px-6 py-2.5 rounded-xl text-sm font-semibold">Issue Digital Prescription</button>
              <button type="button" id="doc-rx-check-safety" class="mv-btn-emerald px-5 py-2.5 rounded-xl text-sm font-semibold">Check Allergies & Interactions First</button>
            </div>
          </form>
          <div id="doc-rx-safety-output" class="mt-4"></div>
        </div>
      </div>
    `;
  }

  // Drug Interaction & Allergy Checker tab
  return `
    <div class="space-y-6 max-w-4xl">
      <div>
        <h1 class="text-2xl font-bold">Drug Interaction & Allergy Checker</h1>
        <p class="text-sm text-slate-500 dark:text-slate-400 mt-1">
          Evaluates candidate prescriptions against recorded patient allergies and pharmacological interactions. Decision support only.
        </p>
      </div>

      <div class="mv-card p-6 space-y-4">
        <form id="doc-interaction-form" class="space-y-4">
          <div>
            <label class="block text-xs font-medium mb-1">Medications (comma-separated)</label>
            <input name="medications" required value="Atorvastatin 20mg, Clarithromycin 500mg, Amoxicillin 500mg" class="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-sm" />
          </div>
          <div>
            <label class="block text-xs font-medium mb-1">Recorded Patient Allergies</label>
            <input name="allergies" value="${esc(selectedChart?.patient.allergies || 'Penicillin (Severe anaphylaxis), Sulfa drugs')}" class="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-sm" />
          </div>
          <button type="submit" class="mv-btn-primary px-5 py-2.5 rounded-xl text-sm font-semibold">Run Safety Check</button>
        </form>
        <div id="doc-interaction-result"></div>
      </div>
    </div>
  `;
}

export function bindDoctorEvents(params: {
  data: DoctorOverviewData;
  tab: string;
  selectedChart: AuthorizedPatientChart | null;
  onNavigateTab: (tab: string) => void;
  onLoadPatientChart: (patientId: number) => Promise<void>;
  onRefresh: () => Promise<void>;
}): void {
  document.querySelectorAll<HTMLElement>('[data-doc-tab]').forEach((btn) => {
    btn.addEventListener('click', () => params.onNavigateTab(btn.dataset.docTab || 'dashboard'));
  });

  document.querySelectorAll<HTMLElement>('[data-open-chart]').forEach((btn) => {
    btn.addEventListener('click', () => void params.onLoadPatientChart(Number(btn.dataset.openChart)));
  });

  // QR Scanner
  const verifyPayload = async (rawPayload: string) => {
    const out = document.getElementById('doc-qr-verify-result');
    if (out) {
      out.innerHTML = `<div class="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/70 text-xs text-slate-500">Verifying QR signature & fetching patient details...</div>`;
    }
    try {
      const res = await apiFetch<{
        verified: boolean;
        accessLevel: 'authorized' | 'consent_required' | 'emergency_only';
        consentRequestId?: number;
        patient: {
          id?: number;
          patient_uid: string;
          full_name: string;
          dob?: string;
          gender?: string;
          blood_group: string;
          allergies?: string;
          chronic_conditions?: string;
          emergency_contact?: string;
          critical_instructions?: string;
          records_count?: number;
          active_prescriptions_count?: number;
          latest_record?: string;
          token_id?: string;
        };
      }>('/api/qr/verify', {
        method: 'POST',
        body: JSON.stringify({ rawPayload }),
      });
      if (!out) return;
      const pt = res.patient;
      if (res.accessLevel === 'authorized') {
        out.innerHTML = `
          <div class="p-4 rounded-xl bg-teal-50 dark:bg-teal-950/30 border border-teal-200 dark:border-teal-900 text-xs space-y-2.5">
            <div class="flex items-center justify-between gap-2">
              <span class="font-bold text-teal-800 dark:text-teal-300">QR VERIFIED · ACTIVE CONSENT</span>
              <span class="font-mono text-[11px] text-teal-700 dark:text-teal-400">${esc(pt.token_id || '')}</span>
            </div>
            <div class="text-sm font-bold text-slate-900 dark:text-white">${esc(pt.full_name)} <span class="font-mono text-xs font-normal text-slate-500">(${esc(pt.patient_uid)})</span></div>
            <div class="grid grid-cols-2 gap-x-3 gap-y-1 text-slate-700 dark:text-slate-300">
              <div><strong>Blood Group:</strong> ${esc(pt.blood_group)}</div>
              <div><strong>DOB / Gender:</strong> ${esc(pt.dob || '—')} · ${esc(pt.gender || '—')}</div>
              <div class="col-span-2"><strong>Allergies:</strong> <span class="text-red-600 dark:text-red-400 font-semibold">${esc(pt.allergies || 'None recorded')}</span></div>
              <div class="col-span-2"><strong>Conditions:</strong> ${esc(pt.chronic_conditions || 'None recorded')}</div>
              <div class="col-span-2"><strong>Emergency Contact:</strong> ${esc(pt.emergency_contact || 'Not set')}</div>
              <div><strong>Records:</strong> ${esc(pt.records_count ?? 0)}</div>
              <div><strong>Active Rx:</strong> ${esc(pt.active_prescriptions_count ?? 0)}</div>
              <div class="col-span-2"><strong>Latest Report:</strong> ${esc(pt.latest_record || 'None yet')}</div>
            </div>
            ${pt.id ? `<button type="button" id="doc-qr-open-chart" class="mv-btn-primary px-3.5 py-2 rounded-lg font-semibold mt-1">Open Full Clinical Chart →</button>` : ''}
          </div>
        `;
        if (pt.id) {
          document.getElementById('doc-qr-open-chart')?.addEventListener('click', () => void params.onLoadPatientChart(pt.id!));
        }
        showToast(`Verified ${pt.full_name} (${pt.patient_uid})`, 'success');
      } else if (res.accessLevel === 'emergency_only') {
        out.innerHTML = `
          <div class="p-4 rounded-xl bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-900 text-xs space-y-2.5">
            <div class="flex items-center justify-between gap-2">
              <span class="font-bold text-red-800 dark:text-red-300">EMERGENCY QR MODE · LIMITED FIELDS</span>
              <span class="font-mono text-[11px] text-red-700 dark:text-red-400">${esc(pt.token_id || '')}</span>
            </div>
            <div class="text-sm font-bold text-slate-900 dark:text-white">${esc(pt.full_name)} <span class="font-mono text-xs font-normal text-slate-500">(${esc(pt.patient_uid)})</span></div>
            <div class="grid grid-cols-2 gap-x-3 gap-y-1 text-slate-700 dark:text-slate-300">
              <div><strong>Blood Group:</strong> ${esc(pt.blood_group)}</div>
              <div><strong>DOB / Gender:</strong> ${esc(pt.dob || '—')} · ${esc(pt.gender || '—')}</div>
              <div class="col-span-2"><strong>Allergies:</strong> <span class="text-red-600 dark:text-red-400 font-semibold">${esc(pt.allergies || 'Restricted')}</span></div>
              <div class="col-span-2"><strong>Conditions:</strong> ${esc(pt.chronic_conditions || 'Restricted')}</div>
              <div class="col-span-2"><strong>Emergency Contact:</strong> ${esc(pt.emergency_contact || 'Restricted')}</div>
              ${pt.critical_instructions ? `<div class="col-span-2"><strong>Critical Notes:</strong> ${esc(pt.critical_instructions)}</div>` : ''}
            </div>
            <button type="button" id="doc-qr-req-full" class="mv-btn-emerald px-3.5 py-1.5 rounded-lg font-semibold">Request Full Clinical Access</button>
          </div>
        `;
        document.getElementById('doc-qr-req-full')?.addEventListener('click', async () => {
          try {
            await apiFetch('/api/consent/request', {
              method: 'POST',
              body: JSON.stringify({ patientUid: pt.patient_uid, purpose: 'Emergency follow-up & full clinical review' }),
            });
            showToast('Full clinical consent request sent to patient', 'success');
            await params.onRefresh();
          } catch (err) {
            showToast(err instanceof Error ? err.message : 'Consent request failed', 'error');
          }
        });
        showToast(`Emergency details fetched for ${pt.full_name}`, 'info');
      } else {
        out.innerHTML = `
          <div class="p-4 rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-900 text-xs space-y-2">
            <div class="flex items-center justify-between gap-2">
              <span class="font-bold text-amber-800 dark:text-amber-300">QR VALID · AWAITING PATIENT CONSENT</span>
              <span class="font-mono text-[11px] text-amber-700 dark:text-amber-400">${esc(pt.token_id || '')}</span>
            </div>
            <div class="text-sm font-bold text-slate-900 dark:text-white">${esc(pt.full_name)} <span class="font-mono text-xs font-normal text-slate-500">(${esc(pt.patient_uid)})</span></div>
            <div class="grid grid-cols-2 gap-x-3 gap-y-1 text-slate-700 dark:text-slate-300">
              <div><strong>Blood Group:</strong> ${esc(pt.blood_group)}</div>
              <div><strong>Emergency Contact:</strong> ${esc(pt.emergency_contact || 'Not set')}</div>
              <div class="col-span-2"><strong>Allergies:</strong> ${esc(pt.allergies || 'None recorded')}</div>
            </div>
            <div class="pt-1 text-amber-900 dark:text-amber-200">Consent request <strong>#${esc(res.consentRequestId ?? 'pending')}</strong> sent to the patient's portal. Full records unlock upon approval.</div>
          </div>
        `;
        showToast('QR valid — consent request sent to patient', 'info');
      }
    } catch (err) {
      let parsedUid = '';
      let parsedTokenId = rawPayload.trim();
      try {
        const parsed = JSON.parse(rawPayload.trim()) as { patientUid?: string; tokenId?: string };
        if (parsed.patientUid) parsedUid = parsed.patientUid.trim().toUpperCase();
        if (parsed.tokenId) parsedTokenId = parsed.tokenId.trim().toUpperCase();
      } catch {
        if (/^https?:\/\//i.test(rawPayload.trim())) {
          try {
            const url = new URL(rawPayload.trim());
            const uTok = url.searchParams.get('tokenId');
            const uPat = url.searchParams.get('patientUid');
            if (uTok) parsedTokenId = uTok.trim().toUpperCase();
            if (uPat) parsedUid = uPat.trim().toUpperCase();
          } catch {
            // ignore URL errors
          }
        } else {
          const qrMatch = rawPayload.match(/\b(QR-[A-Z0-9-]+)\b/i);
          const patMatch = rawPayload.match(/\b(MV-PAT-[A-Z0-9-]+)\b/i);
          if (qrMatch) parsedTokenId = qrMatch[1].toUpperCase();
          if (patMatch) parsedUid = patMatch[1].toUpperCase();
        }
      }
      if (!parsedUid && err instanceof Error) {
        const msgPatMatch = err.message.match(/\b(MV-PAT-[A-Z0-9-]+)\b/i);
        if (msgPatMatch) parsedUid = msgPatMatch[1].toUpperCase();
      }
      if (/^QR-/i.test(parsedTokenId)) {
        try {
          const cloudQr = await lookupQrTokenInFirestore(parsedTokenId.toUpperCase());
          if (cloudQr && out) {
            out.innerHTML = `
              <div class="p-4 rounded-xl bg-blue-50 dark:bg-blue-950/30 border border-blue-200 dark:border-blue-900 text-xs space-y-2.5">
                <div class="flex items-center justify-between gap-2">
                  <span class="font-bold text-blue-800 dark:text-blue-300">QR VERIFIED VIA CLOUD FIRESTORE · ${esc(cloudQr.status.toUpperCase())}</span>
                  <span class="font-mono text-[11px] text-blue-700 dark:text-blue-400">${esc(cloudQr.tokenId)}</span>
                </div>
                <div class="text-sm font-bold text-slate-900 dark:text-white">${esc(cloudQr.patientName)} <span class="font-mono text-xs font-normal text-slate-500">(${esc(cloudQr.patientUid)})</span></div>
                <div class="grid grid-cols-2 gap-x-3 gap-y-1 text-slate-700 dark:text-slate-300">
                  <div><strong>Blood Group:</strong> ${esc(cloudQr.bloodGroup)}</div>
                  <div><strong>QR Mode:</strong> ${esc(cloudQr.mode)}</div>
                  <div class="col-span-2"><strong>Allergies:</strong> ${esc(cloudQr.allergies || 'None recorded')}</div>
                  <div class="col-span-2"><strong>Emergency Contact:</strong> ${esc(cloudQr.emergencyContact || 'Not set')}</div>
                </div>
                <button type="button" id="doc-cloud-qr-req-consent" class="mv-btn-emerald px-3.5 py-1.5 rounded-lg font-semibold">Request Consent by Patient ID</button>
              </div>
            `;
            document.getElementById('doc-cloud-qr-req-consent')?.addEventListener('click', async () => {
              try {
                await apiFetch('/api/consent/request', {
                  method: 'POST',
                  body: JSON.stringify({
                    patientUid: cloudQr.patientUid,
                    purpose: 'QR consultation & clinical review',
                    patientSummary: {
                      fullName: cloudQr.patientName,
                      bloodGroup: cloudQr.bloodGroup,
                      allergies: cloudQr.allergies,
                      emergencyContact: cloudQr.emergencyContact,
                    },
                  }),
                });
                showToast('Consent request sent to patient', 'success');
                await params.onRefresh();
              } catch (reqErr) {
                showToast(reqErr instanceof Error ? reqErr.message : 'Consent request failed', 'warning');
              }
            });
            showToast(`Cloud QR verified for ${cloudQr.patientName}`, 'success');
            return;
          }
        } catch {
          // continue to fallback card
        }
      }
      const errMessage = err instanceof Error ? err.message : 'Verification failed';
      const showUidFallback =
        Boolean(parsedUid) && (errMessage.includes('Verify using Patient ID') || errMessage.includes('verify using Patient ID'));
      if (out) {
        out.innerHTML = `
          <div class="p-3.5 rounded-xl bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-red-700 dark:text-red-300 text-xs space-y-2 break-words">
            <div>${esc(errMessage)}</div>
            ${
              showUidFallback
                ? `<div class="flex flex-wrap gap-2 pt-1">
                     <button type="button" id="doc-qr-fallback-uid" data-uid="${esc(parsedUid)}" class="px-3 py-1.5 rounded-lg bg-white dark:bg-slate-900 border border-red-200 dark:border-red-800 text-slate-800 dark:text-slate-100 font-semibold hover:bg-red-100/60">
                       Verify by Patient ID (${esc(parsedUid)}) →
                     </button>
                   </div>`
                : ''
            }
          </div>
        `;
        if (showUidFallback) {
          document.getElementById('doc-qr-fallback-uid')?.addEventListener('click', (ev) => {
            const uid = (ev.currentTarget as HTMLElement).dataset.uid || parsedUid;
            const inp = document.getElementById('doc-qr-payload-input') as HTMLTextAreaElement | null;
            if (inp) inp.value = uid;
            void verifyPayload(uid);
          });
        }
      }
    }
  };

  document.getElementById('doc-start-cam-btn')?.addEventListener('click', async () => {
    try {
      await stopDoctorScanner();
      activeQrScanner = new Html5Qrcode('doc-qr-reader');
      await activeQrScanner.start(
        { facingMode: 'environment' },
        { fps: 10, qrbox: { width: 220, height: 220 } },
        (decodedText) => {
          const inp = document.getElementById('doc-qr-payload-input') as HTMLTextAreaElement | null;
          if (inp) inp.value = decodedText;
          void stopDoctorScanner();
          void verifyPayload(decodedText);
        },
        () => {},
      );
    } catch (err) {
      const reader = document.getElementById('doc-qr-reader');
      if (reader) {
        reader.innerHTML = `<div class="p-4 text-center text-xs text-slate-600 dark:text-slate-300">Camera access unavailable in this browser/iframe. Use <strong>Scan QR Image</strong> below or paste the QR Token / Patient ID.</div>`;
      }
      showToast(err instanceof Error ? err.message : 'Camera unavailable; use Scan QR Image or paste token.', 'error');
    }
  });

  document.getElementById('doc-stop-cam-btn')?.addEventListener('click', () => void stopDoctorScanner());

  document.getElementById('doc-qr-file-input')?.addEventListener('change', async (e) => {
    const inputEl = e.target as HTMLInputElement;
    const file = inputEl.files?.[0];
    if (!file) return;
    try {
      await stopDoctorScanner();
      const decoded = await decodeQrFromImageFile(file, 'doc-qr-file-scan-host');
      const inp = document.getElementById('doc-qr-payload-input') as HTMLTextAreaElement | null;
      if (inp) inp.value = decoded;
      void verifyPayload(decoded);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not decode QR from image', 'error');
    } finally {
      inputEl.value = '';
    }
  });

  document.getElementById('doc-qr-manual-form')?.addEventListener('submit', (e) => {
    e.preventDefault();
    const raw = (document.getElementById('doc-qr-payload-input') as HTMLTextAreaElement).value.trim();
    if (raw) void verifyPayload(raw);
  });

  // Patient search
  const runSearch = async (query: string) => {
    const container = document.getElementById('doc-patient-search-results');
    if (!container) return;
    try {
      const res = await apiFetch<{ patients: Array<{ id: number; patient_uid: string; full_name: string; blood_group: string; authorized: boolean }> }>(
        `/api/doctor/patients/search?q=${encodeURIComponent(query)}`,
      );
      if (res.patients.length === 0) {
        container.innerHTML = `<div class="text-xs text-slate-500">No matching patients found.</div>`;
        return;
      }
      container.innerHTML = res.patients
        .map(
          (p) => `
          <div class="p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2">
            <div>
              <div class="font-bold text-sm">${esc(p.full_name)}</div>
              <div class="text-xs font-mono text-slate-500">${esc(p.patient_uid)} · Blood ${esc(p.blood_group)}</div>
            </div>
            ${
              p.authorized
                ? `<button type="button" data-search-open-chart="${p.id}" class="mv-btn-primary px-3 py-1.5 rounded-lg text-xs font-semibold">Open Chart</button>`
                : `<button type="button" data-request-consent="${esc(p.patient_uid)}" class="mv-btn-emerald px-3 py-1.5 rounded-lg text-xs font-semibold">Request Consent</button>`
            }
          </div>
        `,
        )
        .join('');
      container.querySelectorAll<HTMLElement>('[data-search-open-chart]').forEach((b) => {
        b.addEventListener('click', () => void params.onLoadPatientChart(Number(b.dataset.searchOpenChart)));
      });
      container.querySelectorAll<HTMLElement>('[data-request-consent]').forEach((b) => {
        b.addEventListener('click', async () => {
          try {
            await apiFetch('/api/consent/request', {
              method: 'POST',
              body: JSON.stringify({ patientUid: b.dataset.requestConsent, purpose: 'Clinical consultation & chart access' }),
            });
            showToast('Consent request sent to patient', 'success');
            await params.onRefresh();
          } catch (err) {
            showToast(err instanceof Error ? err.message : 'Request failed', 'error');
          }
        });
      });
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Search failed', 'error');
    }
  };

  document.getElementById('doc-patient-search-form')?.addEventListener('submit', (e) => {
    e.preventDefault();
    const fd = new FormData(e.target as HTMLFormElement);
    void runSearch(String(fd.get('q') || ''));
  });

  // AI Health Summary
  document.getElementById('doc-ai-summary-btn')?.addEventListener('click', async (e) => {
    const btn = e.target as HTMLButtonElement;
    const pid = Number(btn.dataset.patientId);
    const box = document.getElementById('doc-ai-summary-box');
    btn.textContent = 'Synthesizing...';
    btn.disabled = true;
    try {
      const s = await apiFetch<{
        overview: string;
        keyDiagnoses: string[];
        allergyAlerts: string[];
        activeMedications: string[];
        recentFindings: string[];
        upcomingFollowUps: string[];
        disclaimer: string;
      }>('/api/ai/health-summary', { method: 'POST', body: JSON.stringify({ patientId: pid }) });
      if (box) {
        box.innerHTML = `
          <div class="mv-card p-6 bg-blue-50/40 dark:bg-blue-950/20 border-blue-200 dark:border-blue-900 space-y-3">
            <div class="text-xs font-mono font-bold text-blue-700 dark:text-blue-300">GEMINI AI CLINICAL SUMMARY</div>
            <p class="text-sm text-slate-800 dark:text-slate-200">${esc(s.overview)}</p>
            <div class="grid sm:grid-cols-2 gap-4 text-xs pt-2">
              <div><strong>Allergy Alerts:</strong> ${esc(s.allergyAlerts.join('; ') || 'None')}</div>
              <div><strong>Active Medications:</strong> ${esc(s.activeMedications.join('; ') || 'None')}</div>
              <div><strong>Key Diagnoses:</strong> ${esc(s.keyDiagnoses.join('; ') || 'None')}</div>
              <div><strong>Upcoming Follow-Ups:</strong> ${esc(s.upcomingFollowUps.join('; ') || 'None')}</div>
            </div>
            <div class="text-[11px] text-slate-500 border-t border-slate-200 dark:border-slate-800 pt-2">${esc(s.disclaimer)}</div>
          </div>
        `;
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Summary failed', 'error');
    } finally {
      btn.textContent = 'Generate AI Health Summary';
      btn.disabled = false;
    }
  });

  // Lab order form
  document.getElementById('doc-lab-order-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const fd = new FormData(e.target as HTMLFormElement);
    try {
      await apiFetch('/api/doctor/lab-requests', {
        method: 'POST',
        body: JSON.stringify({
          patientId: Number(fd.get('patientId')),
          labId: Number(fd.get('labId')),
          testName: fd.get('testName'),
          priority: fd.get('priority'),
          clinicalNotes: fd.get('clinicalNotes'),
        }),
      });
      showToast('Lab request transmitted', 'success');
      await params.onRefresh();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Lab request failed', 'error');
    }
  });

  // Prescription form
  document.getElementById('doc-rx-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const fd = new FormData(e.target as HTMLFormElement);
    const patientId = Number(fd.get('patientId'));
    const diagnosis = String(fd.get('diagnosis'));
    const symptoms = String(fd.get('symptoms'));
    const observations = String(fd.get('observations'));
    const advice = String(fd.get('advice'));
    const followUpDate = String(fd.get('followUpDate'));
    const medications = [
      {
        name: String(fd.get('medName')),
        dosage: String(fd.get('medDosage')),
        frequency: String(fd.get('medFrequency')),
        duration: String(fd.get('medDuration')),
        instructions: String(fd.get('medInstructions')),
      },
    ];
    try {
      const res = await apiFetch<{ id: number }>('/api/doctor/prescriptions', {
        method: 'POST',
        body: JSON.stringify({
          patientId,
          pharmacyId: Number(fd.get('pharmacyId')),
          diagnosis,
          symptoms,
          observations,
          advice,
          followUpDate,
          medications,
        }),
      });
      showToast('Digital prescription issued', 'success');
      const consent = params.data.consents.find((c) => Number(c.patient_id) === patientId);
      generatePrescriptionPdf({
        id: res.id,
        patientName: String(consent?.patient_name || 'Patient'),
        patientUid: String(consent?.patient_uid || ''),
        doctorName: String(params.data.doctor.full_name),
        diagnosis,
        symptoms,
        observations,
        advice,
        follow_up_date: followUpDate,
        created_at: new Date().toISOString(),
        medications,
      });
      await params.onRefresh();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Prescription failed', 'error');
    }
  });

  const renderSafetyResult = (
    container: HTMLElement | null,
    res: {
      allergyConflicts: Array<{ allergy: string; medication: string; severity: string; explanation: string }>;
      drugInteractions: Array<{ pair: string; severity: string; explanation: string }>;
      clinicalSummary: string;
      disclaimer: string;
    },
  ) => {
    if (!container) return;
    container.innerHTML = `
      <div class="p-4 rounded-xl border border-slate-200 dark:border-slate-800 space-y-3 text-xs">
        ${res.allergyConflicts
          .map(
            (a) => `<div class="p-3 rounded-lg bg-red-50 dark:bg-red-950/40 text-red-800 dark:text-red-300">
              <strong>ALLERGY CONFLICT (${esc(a.severity)}): ${esc(a.medication)}</strong> — ${esc(a.explanation)}
            </div>`,
          )
          .join('')}
        ${res.drugInteractions
          .map(
            (d) => `<div class="p-3 rounded-lg bg-amber-50 dark:bg-amber-950/40 text-amber-800 dark:text-amber-300">
              <strong>INTERACTION (${esc(d.severity)}): ${esc(d.pair)}</strong> — ${esc(d.explanation)}
            </div>`,
          )
          .join('')}
        <div class="text-sm text-slate-700 dark:text-slate-300">${esc(res.clinicalSummary)}</div>
        <div class="text-[11px] text-slate-500 border-t border-slate-200 dark:border-slate-800 pt-2">${esc(res.disclaimer)}</div>
      </div>
    `;
  };

  document.getElementById('doc-rx-check-safety')?.addEventListener('click', async () => {
    const form = document.getElementById('doc-rx-form') as HTMLFormElement;
    const fd = new FormData(form);
    const medName = String(fd.get('medName') || '').trim();
    if (!medName) return showToast('Enter a medication name first', 'error');
    try {
      const res = await apiFetch<Parameters<typeof renderSafetyResult>[1]>('/api/ai/drug-interactions', {
        method: 'POST',
        body: JSON.stringify({ patientId: Number(fd.get('patientId')), medications: [medName] }),
      });
      renderSafetyResult(document.getElementById('doc-rx-safety-output'), res);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Safety check failed', 'error');
    }
  });

  document.getElementById('doc-interaction-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const fd = new FormData(e.target as HTMLFormElement);
    const medications = String(fd.get('medications') || '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    try {
      const res = await apiFetch<Parameters<typeof renderSafetyResult>[1]>('/api/ai/drug-interactions', {
        method: 'POST',
        body: JSON.stringify({ medications, allergies: String(fd.get('allergies') || '') }),
      });
      renderSafetyResult(document.getElementById('doc-interaction-result'), res);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Check failed', 'error');
    }
  });
}
