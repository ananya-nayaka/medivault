import Chart from 'chart.js/auto';
import { apiFetch, esc, showToast } from '../utils/api';
import { decodeQrFromImageFile } from '../utils/qrDecode';
import { lookupQrTokenInFirestore } from '../utils/firebaseVault';
import type { NavItem } from '../components/shell';

export const HOSPITAL_NAV: NavItem[] = [
  { id: 'dashboard', label: 'Hospital Dashboard', iconSvg: '<svg class="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M3 21h18M5 21V7l8-4v18M19 21V11l-6-4"/></svg>' },
  { id: 'doctors', label: 'Doctors & Availability', iconSvg: '<svg class="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/></svg>' },
  { id: 'appointments', label: 'Appointments & QR', iconSvg: '<svg class="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="4" width="18" height="18" rx="2"/><line x1="3" y1="10" x2="21" y2="10"/></svg>' },
  { id: 'logs', label: 'Activity Logs', iconSvg: '<svg class="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/></svg>' },
];

export const LAB_NAV: NavItem[] = [
  { id: 'dashboard', label: 'Laboratory Queue', iconSvg: '<svg class="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M9 3h6M10 3v6l-5 9a2 2 0 0 0 1.7 3h10.6a2 2 0 0 0 1.7-3l-5-9V3"/></svg>' },
  { id: 'history', label: 'Completed Reports', iconSvg: '<svg class="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/></svg>' },
];

export const PHARMACY_NAV: NavItem[] = [
  { id: 'dashboard', label: 'Prescription Inbox', iconSvg: '<svg class="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="m10.5 20.5 10-10a4.95 4.95 0 1 0-7-7l-10 10a4.95 4.95 0 1 0 7 7Z"/></svg>' },
  { id: 'inventory', label: 'Medicine Inventory', iconSvg: '<svg class="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z"/></svg>' },
];

export const ADMIN_NAV: NavItem[] = [
  { id: 'dashboard', label: 'Platform Analytics', iconSvg: '<svg class="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><line x1="18" y1="20" x2="18" y2="10"/><line x1="12" y1="20" x2="12" y2="4"/><line x1="6" y1="20" x2="6" y2="14"/></svg>' },
  { id: 'users', label: 'User Management', iconSvg: '<svg class="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M23 21v-2a4 4 0 0 0-3-3.87"/></svg>' },
  { id: 'facilities', label: 'Facilities Registry', iconSvg: '<svg class="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M3 21h18M5 21V7l8-4v18M19 21V11l-6-4"/></svg>' },
  { id: 'audit', label: 'Security Audit Logs', iconSvg: '<svg class="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/></svg>' },
];

let portalCharts: Chart[] = [];
function clearPortalCharts(): void {
  portalCharts.forEach((c) => c.destroy());
  portalCharts = [];
}

// ---------------- HOSPITAL PORTAL ----------------
export interface HospitalData {
  hospital: Record<string, unknown>;
  doctors: Array<Record<string, unknown>>;
  appointments: Array<Record<string, unknown>>;
  patients: Array<Record<string, unknown>>;
  logs: Array<Record<string, unknown>>;
}

export function renderHospitalView(data: HospitalData, tab: string, searchQuery: string): string {
  const h = data.hospital;
  const q = searchQuery.toLowerCase();

  if (tab === 'dashboard') {
    return `
      <div class="space-y-6">
        <div class="mv-hero-banner p-6 sm:p-7 relative overflow-hidden">
          <svg class="absolute inset-x-0 bottom-2 w-full h-20 text-sky-400/15 pointer-events-none" viewBox="0 0 800 100" fill="none" preserveAspectRatio="none">
            <path d="M0 60 H200 L220 35 L240 80 L262 18 L285 84 L305 55 H540 L562 40 L580 76 L602 22 L622 82 L642 56 H800" stroke="currentColor" stroke-width="2"/>
          </svg>
          <div class="relative z-10">
            <span class="inline-flex items-center px-3 py-1 rounded-full bg-white/12 border border-white/20 text-xs font-semibold text-sky-200 mb-3">Hospital Operations Portal</span>
            <h1 class="text-2xl sm:text-3xl font-extrabold text-white">${esc(h.name)}</h1>
            <p class="text-sm text-blue-100/85 mt-1">
              Reg <span class="font-mono text-sky-200">${esc(h.registration_no)}</span> · ${esc(h.address)}, ${esc(h.city)} · Capacity ${esc(h.bed_capacity)} beds
            </p>
          </div>
        </div>

        <div class="grid sm:grid-cols-2 lg:grid-cols-4 gap-4">
          <div class="mv-card p-5"><div class="text-xs text-slate-500">Roster Physicians</div><div class="text-2xl font-extrabold font-mono tabular-nums mt-1 text-blue-600 dark:text-sky-400">${data.doctors.length}</div></div>
          <div class="mv-card p-5"><div class="text-xs text-slate-500">Registered Patients</div><div class="text-2xl font-extrabold font-mono tabular-nums mt-1">${data.patients.length}</div></div>
          <div class="mv-card p-5"><div class="text-xs text-slate-500">Total Appointments</div><div class="text-2xl font-extrabold font-mono tabular-nums mt-1">${data.appointments.length}</div></div>
          <div class="mv-card p-5"><div class="text-xs text-slate-500">Facility Status</div><div class="text-2xl font-extrabold mt-1 text-emerald-600 dark:text-emerald-400">${h.verified ? 'Verified' : 'Pending'}</div></div>
        </div>

        <div class="grid lg:grid-cols-12 gap-6">
          <div class="lg:col-span-7 mv-card p-6">
            <h3 class="text-base font-bold mb-4">Appointment Status Distribution</h3>
            <div class="h-64 relative"><canvas id="hosp-chart"></canvas></div>
          </div>
          <div class="lg:col-span-5 mv-card p-6 space-y-3">
            <h3 class="text-base font-bold">Hospital QR Verification</h3>
            <p class="text-xs text-slate-500">Verify a patient's Health QR token, QR image, or Patient ID at front-desk check-in.</p>
            <div id="hosp-qr-scan-host" class="fixed -left-[9999px] top-0 w-72 h-72 opacity-0 pointer-events-none"></div>
            <form id="hosp-qr-form" class="space-y-3">
              <textarea id="hosp-qr-payload-input" name="rawPayload" rows="3" required placeholder='Paste QR JSON, Token ID (QR-...), or Patient ID (MV-PAT-...)' class="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs font-mono"></textarea>
              <div class="flex flex-wrap gap-2">
                <button type="submit" class="flex-1 mv-btn-primary py-2 px-3 rounded-xl text-xs font-semibold">Verify Check-In QR</button>
                <label class="mv-btn-emerald px-3 py-2 rounded-xl text-xs font-semibold cursor-pointer inline-flex items-center">
                  Scan QR Image
                  <input id="hosp-qr-file-input" type="file" accept="image/*" class="hidden" />
                </label>
              </div>
            </form>
            <div id="hosp-qr-result"></div>
          </div>
        </div>
      </div>
    `;
  }

  if (tab === 'doctors') {
    return `
      <div class="space-y-6">
        <h1 class="text-2xl font-bold">Doctor Management & Live Availability</h1>
        ${
          data.doctors.length === 0
            ? `<div class="mv-card p-8 text-center text-sm text-slate-500">No physicians affiliated with this hospital yet.</div>`
            : `<div class="grid md:grid-cols-2 gap-5">
          ${data.doctors
            .map(
              (d) => `
              <div class="mv-card p-6 space-y-4">
                <div class="flex items-start justify-between gap-2">
                  <div>
                    <div class="text-lg font-bold">${esc(d.full_name)}</div>
                    <div class="text-xs text-slate-500">${esc(d.specialization)} · License <span class="font-mono">${esc(d.license_number)}</span></div>
                  </div>
                  <span class="text-xs font-semibold ${d.availability_status === 'Available' ? 'text-teal-600' : 'text-amber-600'}">${esc(d.availability_status)}</span>
                </div>
                <form data-hosp-doc-form="${esc(d.id)}" class="grid grid-cols-2 gap-2 pt-3 border-t border-slate-100 dark:border-slate-800">
                  <select name="availability_status" class="px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs">
                    ${['Available', 'In Consultation', 'On Call', 'Off Duty']
                      .map((s) => `<option ${d.availability_status === s ? 'selected' : ''}>${s}</option>`)
                      .join('')}
                  </select>
                  <input name="consultation_hours" value="${esc(d.consultation_hours)}" class="px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs" />
                  <button type="submit" class="col-span-2 mv-btn-primary py-1.5 rounded-lg text-xs font-semibold">Update Schedule</button>
                </form>
              </div>
            `,
            )
            .join('')}
        </div>`
        }
      </div>
    `;
  }

  if (tab === 'appointments') {
    const filtered = data.appointments.filter((a) => !q || `${a.patient_name} ${a.doctor_name} ${a.reason}`.toLowerCase().includes(q));
    return `
      <div class="space-y-6">
        <h1 class="text-2xl font-bold">Hospital Appointment Management</h1>
        <div class="mv-card p-6 overflow-x-auto">
          <table class="w-full text-left text-sm">
            <thead class="text-xs text-slate-500 border-b border-slate-200 dark:border-slate-800">
              <tr><th class="pb-3">Time</th><th class="pb-3">Patient</th><th class="pb-3">Doctor</th><th class="pb-3">Reason</th><th class="pb-3">Status</th><th class="pb-3 text-right">Update</th></tr>
            </thead>
            <tbody class="divide-y divide-slate-100 dark:divide-slate-800">
              ${
                filtered.length === 0
                  ? `<tr><td colspan="6" class="py-8 text-center text-sm text-slate-500">No appointments scheduled yet.</td></tr>`
                  : filtered
                      .map(
                        (a) => `
                  <tr>
                    <td class="py-3 font-mono text-xs tabular-nums">${esc(a.scheduled_at)}</td>
                    <td class="py-3 font-semibold">${esc(a.patient_name)} <span class="font-mono text-xs text-slate-500">(${esc(a.patient_uid)})</span></td>
                    <td class="py-3 text-xs">${esc(a.doctor_name)}</td>
                    <td class="py-3 text-xs">${esc(a.reason)}</td>
                    <td class="py-3 text-xs font-semibold">${esc(a.status)}</td>
                    <td class="py-3 text-right">
                      <select data-hosp-apt-status="${esc(a.id)}" class="px-2 py-1 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs">
                        ${['Scheduled', 'Confirmed', 'Completed', 'Cancelled']
                          .map((s) => `<option ${a.status === s ? 'selected' : ''}>${s}</option>`)
                          .join('')}
                      </select>
                    </td>
                  </tr>
                `,
                      )
                      .join('')
              }
            </tbody>
          </table>
        </div>
      </div>
    `;
  }

  return `
    <div class="space-y-6">
      <h1 class="text-2xl font-bold">Hospital Activity Logs</h1>
      <div class="mv-card p-6 overflow-x-auto">
        <table class="w-full text-left text-xs">
          <thead class="text-slate-500 border-b border-slate-200 dark:border-slate-800">
            <tr><th class="pb-3">Timestamp</th><th class="pb-3">Actor</th><th class="pb-3">Action</th><th class="pb-3">Details</th></tr>
          </thead>
          <tbody class="divide-y divide-slate-100 dark:divide-slate-800">
            ${
              data.logs.length === 0
                ? `<tr><td colspan="4" class="py-8 text-center text-sm text-slate-500">No activity events recorded yet.</td></tr>`
                : data.logs
                    .map(
                      (l) => `<tr><td class="py-2.5 font-mono tabular-nums">${esc(String(l.created_at).slice(0, 19))}</td><td class="py-2.5 font-semibold">${esc(l.actor_name)}</td><td class="py-2.5 font-mono">${esc(l.action)}</td><td class="py-2.5">${esc(l.details)}</td></tr>`,
                    )
                    .join('')
            }
          </tbody>
        </table>
      </div>
    </div>
  `;
}

export function bindHospitalEvents(data: HospitalData, tab: string, onRefresh: () => Promise<void>): void {
  clearPortalCharts();
  if (tab === 'dashboard') {
    const canvas = document.getElementById('hosp-chart') as HTMLCanvasElement | null;
    if (canvas) {
      const counts = ['Scheduled', 'Confirmed', 'Completed', 'Cancelled'].map(
        (s) => data.appointments.filter((a) => a.status === s).length,
      );
      portalCharts.push(
        new Chart(canvas, {
          type: 'bar',
          data: {
            labels: ['Scheduled', 'Confirmed', 'Completed', 'Cancelled'],
            datasets: [{ label: 'Appointments', data: counts, backgroundColor: ['#0B5ED7', '#0D9488', '#16A34A', '#DC2626'], borderRadius: 6 }],
          },
          options: { responsive: true, maintainAspectRatio: false, plugins: { legend: { display: false } } },
        }),
      );
    }
    const verifyHospitalQr = async (rawPayload: string) => {
      const out = document.getElementById('hosp-qr-result');
      if (out) {
        out.innerHTML = `<div class="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/70 text-xs text-slate-500">Verifying patient check-in QR...</div>`;
      }
      try {
        const res = await apiFetch<{
          accessLevel: string;
          patient: {
            full_name: string;
            patient_uid: string;
            blood_group?: string;
            dob?: string;
            gender?: string;
            allergies?: string;
            chronic_conditions?: string;
            emergency_contact?: string;
            token_id?: string;
          };
        }>('/api/qr/verify', {
          method: 'POST',
          body: JSON.stringify({ rawPayload }),
        });
        const pt = res.patient;
        const upcoming = data.appointments.filter(
          (a) => String(a.patient_uid) === pt.patient_uid && (a.status === 'Scheduled' || a.status === 'Confirmed'),
        );
        if (out) {
          out.innerHTML = `
            <div class="p-3.5 rounded-xl bg-teal-50 dark:bg-teal-950/30 border border-teal-200 dark:border-teal-900 text-xs space-y-1.5">
              <div class="flex items-center justify-between gap-2">
                <span class="font-bold text-teal-800 dark:text-teal-300">CHECK-IN VERIFIED · ${esc(res.accessLevel.toUpperCase())}</span>
                <span class="font-mono text-[11px] text-teal-700 dark:text-teal-400">${esc(pt.token_id || '')}</span>
              </div>
              <div class="text-sm font-bold text-slate-900 dark:text-white">${esc(pt.full_name)} <span class="font-mono text-xs font-normal text-slate-500">(${esc(pt.patient_uid)})</span></div>
              <div><strong>Blood Group:</strong> ${esc(pt.blood_group || '—')} · <strong>DOB:</strong> ${esc(pt.dob || '—')}</div>
              <div><strong>Allergies:</strong> ${esc(pt.allergies || 'None recorded')}</div>
              <div><strong>Emergency Contact:</strong> ${esc(pt.emergency_contact || 'Not set')}</div>
              ${
                upcoming.length > 0
                  ? `<div class="pt-1 border-t border-teal-200/70 dark:border-teal-800"><strong>Upcoming Visit:</strong> ${esc(upcoming[0].scheduled_at)} with ${esc(upcoming[0].doctor_name)} (${esc(upcoming[0].status)})</div>`
                  : `<div class="pt-1 border-t border-teal-200/70 dark:border-teal-800 text-slate-500">No active appointment on today's schedule.</div>`
              }
            </div>
          `;
        }
        showToast(`Checked in ${pt.full_name}`, 'success');
      } catch (err) {
        let parsedUid = '';
        let parsedTokenId = rawPayload.trim();
        try {
          const parsed = JSON.parse(rawPayload.trim()) as { patientUid?: string; tokenId?: string };
          if (parsed.patientUid) parsedUid = parsed.patientUid.trim().toUpperCase();
          if (parsed.tokenId) parsedTokenId = parsed.tokenId.trim().toUpperCase();
        } catch {
          const qrMatch = rawPayload.match(/\b(QR-[A-Z0-9-]+)\b/i);
          const patMatch = rawPayload.match(/\b(MV-PAT-[A-Z0-9-]+)\b/i);
          if (qrMatch) parsedTokenId = qrMatch[1].toUpperCase();
          if (patMatch) parsedUid = patMatch[1].toUpperCase();
        }
        if (/^QR-/i.test(parsedTokenId)) {
          try {
            const cloudQr = await lookupQrTokenInFirestore(parsedTokenId.toUpperCase());
            if (cloudQr && out) {
              out.innerHTML = `
                <div class="p-3.5 rounded-xl bg-blue-50 dark:bg-blue-950/30 border border-blue-200 dark:border-blue-900 text-xs space-y-1.5">
                  <div class="flex items-center justify-between gap-2">
                    <span class="font-bold text-blue-800 dark:text-blue-300">CLOUD QR CHECK-IN · ${esc(cloudQr.status.toUpperCase())}</span>
                    <span class="font-mono text-[11px] text-blue-700 dark:text-blue-400">${esc(cloudQr.tokenId)}</span>
                  </div>
                  <div class="text-sm font-bold text-slate-900 dark:text-white">${esc(cloudQr.patientName)} <span class="font-mono text-xs font-normal text-slate-500">(${esc(cloudQr.patientUid)})</span></div>
                  <div><strong>Blood Group:</strong> ${esc(cloudQr.bloodGroup)}</div>
                  <div><strong>Allergies:</strong> ${esc(cloudQr.allergies || 'None recorded')}</div>
                  <div><strong>Emergency Contact:</strong> ${esc(cloudQr.emergencyContact || 'Not set')}</div>
                </div>
              `;
              showToast(`Cloud check-in verified for ${cloudQr.patientName}`, 'success');
              return;
            }
          } catch {
            // fall through to error display
          }
        }
        const errMessage = err instanceof Error ? err.message : 'Failed';
        const showUidFallback =
          Boolean(parsedUid) && (errMessage.includes('Verify using Patient ID') || errMessage.includes('verify using Patient ID'));
        if (out) {
          out.innerHTML = `
            <div class="p-3 rounded-xl bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-red-700 dark:text-red-300 text-xs space-y-2 break-words">
              <div>${esc(errMessage)}</div>
              ${
                showUidFallback
                  ? `<button type="button" id="hosp-qr-fallback-uid" data-uid="${esc(parsedUid)}" class="px-3 py-1.5 rounded-lg bg-white dark:bg-slate-900 border border-red-200 dark:border-red-800 text-slate-800 dark:text-slate-100 font-semibold hover:bg-red-100/60">
                       Verify by Patient ID (${esc(parsedUid)}) →
                     </button>`
                  : ''
              }
            </div>
          `;
          if (showUidFallback) {
            document.getElementById('hosp-qr-fallback-uid')?.addEventListener('click', (ev) => {
              const uid = (ev.currentTarget as HTMLElement).dataset.uid || parsedUid;
              const inp = document.getElementById('hosp-qr-payload-input') as HTMLTextAreaElement | null;
              if (inp) inp.value = uid;
              void verifyHospitalQr(uid);
            });
          }
        }
      }
    };

    document.getElementById('hosp-qr-form')?.addEventListener('submit', (e) => {
      e.preventDefault();
      const fd = new FormData(e.target as HTMLFormElement);
      const raw = String(fd.get('rawPayload') || '').trim();
      if (raw) void verifyHospitalQr(raw);
    });

    document.getElementById('hosp-qr-file-input')?.addEventListener('change', async (e) => {
      const inputEl = e.target as HTMLInputElement;
      const file = inputEl.files?.[0];
      if (!file) return;
      try {
        const decoded = await decodeQrFromImageFile(file, 'hosp-qr-scan-host');
        const inp = document.getElementById('hosp-qr-payload-input') as HTMLTextAreaElement | null;
        if (inp) inp.value = decoded;
        await verifyHospitalQr(decoded);
      } catch (err) {
        showToast(err instanceof Error ? err.message : 'Could not decode QR from image', 'error');
      } finally {
        inputEl.value = '';
      }
    });
  }

  document.querySelectorAll<HTMLFormElement>('[data-hosp-doc-form]').forEach((form) => {
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const fd = new FormData(form);
      try {
        await apiFetch(`/api/hospital/doctors/${form.dataset.hospDocForm}/availability`, {
          method: 'PATCH',
          body: JSON.stringify(Object.fromEntries(fd)),
        });
        showToast('Doctor availability updated', 'success');
        await onRefresh();
      } catch (err) {
        showToast(err instanceof Error ? err.message : 'Update failed', 'error');
      }
    });
  });

  document.querySelectorAll<HTMLSelectElement>('[data-hosp-apt-status]').forEach((sel) => {
    sel.addEventListener('change', async () => {
      try {
        await apiFetch(`/api/hospital/appointments/${sel.dataset.hospAptStatus}/status`, {
          method: 'PATCH',
          body: JSON.stringify({ status: sel.value }),
        });
        showToast('Appointment updated', 'success');
        await onRefresh();
      } catch (err) {
        showToast(err instanceof Error ? err.message : 'Update failed', 'error');
      }
    });
  });
}

// ---------------- LABORATORY PORTAL ----------------
export interface LabData {
  lab: Record<string, unknown>;
  requests: Array<Record<string, unknown>>;
}

export function renderLabView(data: LabData, tab: string): string {
  const activeReqs = data.requests.filter((r) => r.status !== 'Completed');
  const completedReqs = data.requests.filter((r) => r.status === 'Completed');

  if (tab === 'history') {
    return `
      <div class="space-y-6">
        <h1 class="text-2xl font-bold">Completed Diagnostic Reports (${completedReqs.length})</h1>
        <div class="mv-card p-6 divide-y divide-slate-100 dark:divide-slate-800">
          ${
            completedReqs.length === 0
              ? `<div class="py-8 text-center text-sm text-slate-500">No completed lab reports yet.</div>`
              : completedReqs
                  .map(
                    (r) => `
                    <div class="py-3.5 first:pt-0 last:pb-0 flex items-center justify-between">
                      <div>
                        <div class="font-bold text-sm">${esc(r.test_name)}</div>
                        <div class="text-xs text-slate-500">${esc(r.patient_name)} (${esc(r.patient_uid)}) · Ordered by ${esc(r.doctor_name || 'Physician')}</div>
                      </div>
                      <div class="text-xs font-mono text-teal-600">Published · Record #${esc(r.report_record_id || '—')}</div>
                    </div>
                  `,
                  )
                  .join('')
          }
        </div>
      </div>
    `;
  }

  return `
    <div class="space-y-6">
      <div class="mv-hero-banner p-6 sm:p-7 relative overflow-hidden">
        <div class="relative z-10">
          <span class="inline-flex items-center px-3 py-1 rounded-full bg-white/12 border border-white/20 text-xs font-semibold text-sky-200 mb-3">Laboratory Diagnostics Portal</span>
          <h1 class="text-2xl sm:text-3xl font-extrabold text-white">${esc(data.lab.name)}</h1>
          <p class="text-sm text-blue-100/85 mt-1">CAP/ISO Accreditation <span class="font-mono text-sky-200">${esc(data.lab.accreditation_no)}</span> · Published reports automatically sync to Patient Records & Timeline.</p>
        </div>
      </div>

      <div class="grid sm:grid-cols-4 gap-4">
        <div class="mv-card p-5"><div class="text-xs text-slate-500">Pending / Active</div><div class="text-2xl font-extrabold font-mono mt-1 text-blue-600 dark:text-sky-400">${activeReqs.length}</div></div>
        <div class="mv-card p-5"><div class="text-xs text-slate-500">Completed Reports</div><div class="text-2xl font-extrabold font-mono mt-1 text-emerald-600 dark:text-emerald-400">${completedReqs.length}</div></div>
        <div class="mv-card p-5"><div class="text-xs text-slate-500">Total Orders</div><div class="text-2xl font-extrabold font-mono mt-1">${data.requests.length}</div></div>
        <div class="mv-card p-5"><div class="text-xs text-slate-500">Accreditation</div><div class="text-2xl font-extrabold mt-1 text-blue-600 dark:text-sky-400">Verified</div></div>
      </div>

      <div class="mv-card p-6 space-y-4">
        <h3 class="text-base font-bold">Incoming Diagnostic Requests</h3>
        ${
          data.requests.length === 0
            ? `<div class="py-8 text-center text-sm text-slate-500">No incoming diagnostic requests yet.</div>`
            : data.requests
                .map(
                  (r) => `
            <div class="p-4 rounded-xl border border-slate-200 dark:border-slate-800 space-y-3">
              <div class="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <div class="text-xs font-mono text-blue-600">${esc(r.priority)} · ${esc(r.patient_uid)} · Blood ${esc(r.blood_group)}</div>
                  <div class="text-base font-bold mt-0.5">${esc(r.test_name)} — ${esc(r.patient_name)}</div>
                  <div class="text-xs text-slate-500">Ordered by ${esc(r.doctor_name || 'Physician')} · ${esc(r.clinical_notes)}</div>
                </div>
                <select data-lab-status-select="${esc(r.id)}" class="px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs font-semibold">
                  ${['Pending', 'Accepted', 'Sample collected', 'Processing', 'Completed']
                    .map((s) => `<option ${r.status === s ? 'selected' : ''}>${s}</option>`)
                    .join('')}
                </select>
              </div>
              ${
                r.status !== 'Completed'
                  ? `<form data-lab-upload-form="${esc(r.id)}" class="grid sm:grid-cols-12 gap-2 pt-3 border-t border-slate-100 dark:border-slate-800 items-center">
                       <input name="findingsSummary" required placeholder="Validated diagnostic summary / measurements" class="sm:col-span-6 px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs" />
                       <input name="file" type="file" accept=".pdf,.jpg,.jpeg,.png" class="sm:col-span-4 text-xs" />
                       <button type="submit" class="sm:col-span-2 mv-btn-emerald py-1.5 px-3 rounded-lg text-xs font-semibold">Publish Report</button>
                     </form>`
                  : `<div class="text-xs font-semibold text-teal-600 dark:text-teal-400">Report published to patient timeline.</div>`
              }
            </div>
          `,
                )
                .join('')
        }
      </div>
    </div>
  `;
}

export function bindLabEvents(onRefresh: () => Promise<void>): void {
  document.querySelectorAll<HTMLSelectElement>('[data-lab-status-select]').forEach((sel) => {
    sel.addEventListener('change', async () => {
      try {
        await apiFetch(`/api/laboratory/requests/${sel.dataset.labStatusSelect}/status`, {
          method: 'PATCH',
          body: JSON.stringify({ status: sel.value }),
        });
        showToast(`Status updated to ${sel.value}`, 'success');
        await onRefresh();
      } catch (err) {
        showToast(err instanceof Error ? err.message : 'Status update failed', 'error');
      }
    });
  });

  document.querySelectorAll<HTMLFormElement>('[data-lab-upload-form]').forEach((form) => {
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const fd = new FormData(form);
      try {
        await apiFetch(`/api/laboratory/requests/${form.dataset.labUploadForm}/upload-report`, {
          method: 'POST',
          body: fd,
        });
        showToast('Lab report published to patient Medical Records & Timeline', 'success');
        await onRefresh();
      } catch (err) {
        showToast(err instanceof Error ? err.message : 'Upload failed', 'error');
      }
    });
  });
}

// ---------------- PHARMACY PORTAL ----------------
export interface PharmacyData {
  pharmacy: Record<string, unknown>;
  prescriptions: Array<Record<string, unknown>>;
}

export function renderPharmacyView(data: PharmacyData, tab: string): string {
  const inventory = JSON.parse(String(data.pharmacy.inventory_json || '[]')) as Array<{
    name: string;
    stock: number;
    unit: string;
    status: string;
  }>;

  if (tab === 'inventory') {
    return `
      <div class="space-y-6">
        <h1 class="text-2xl font-bold">Medicine Availability & Stock</h1>
        <div class="mv-card p-6 overflow-x-auto">
          <table class="w-full text-left text-sm">
            <thead class="text-xs text-slate-500 border-b border-slate-200 dark:border-slate-800">
              <tr><th class="pb-3">Medication</th><th class="pb-3">Stock</th><th class="pb-3">Availability</th><th class="pb-3 text-right">Quick Restock</th></tr>
            </thead>
            <tbody class="divide-y divide-slate-100 dark:divide-slate-800">
              ${
                inventory.length === 0
                  ? `<tr><td colspan="4" class="py-8 text-center text-sm text-slate-500">No inventory items configured yet.</td></tr>`
                  : inventory
                      .map(
                        (item, idx) => `
                  <tr>
                    <td class="py-3 font-semibold">${esc(item.name)}</td>
                    <td class="py-3 font-mono tabular-nums">${esc(item.stock)} ${esc(item.unit)}</td>
                    <td class="py-3 text-xs font-semibold ${item.stock > 30 ? 'text-teal-600' : 'text-amber-600'}">${esc(item.status)}</td>
                    <td class="py-3 text-right">
                      <button type="button" data-restock-idx="${idx}" class="mv-btn-primary px-3 py-1 rounded-lg text-xs font-semibold">+50 Units</button>
                    </td>
                  </tr>
                `,
                      )
                      .join('')
              }
            </tbody>
          </table>
        </div>
      </div>
    `;
  }

  return `
    <div class="space-y-6">
      <div class="mv-hero-banner p-6 sm:p-7 relative overflow-hidden">
        <div class="relative z-10">
          <span class="inline-flex items-center px-3 py-1 rounded-full bg-white/12 border border-white/20 text-xs font-semibold text-sky-200 mb-3">Pharmacy Dispensing Portal</span>
          <h1 class="text-2xl sm:text-3xl font-extrabold text-white">${esc(data.pharmacy.name)}</h1>
          <p class="text-sm text-blue-100/85 mt-1">Pharmacy License <span class="font-mono text-sky-200">${esc(data.pharmacy.license_no)}</span> · Digital Prescription Verification & Dispensing</p>
        </div>
      </div>

      <div class="mv-card p-6 space-y-4">
        <h3 class="text-base font-bold">Digital Prescription Inbox (${data.prescriptions.length})</h3>
        ${
          data.prescriptions.length === 0
            ? `<div class="py-8 text-center text-sm text-slate-500">No digital prescriptions routed to this pharmacy yet.</div>`
            : data.prescriptions
                .map((rx) => {
                  const meds = (rx.medications as Array<Record<string, string>>) || [];
                  return `
              <div class="p-4 rounded-xl border border-slate-200 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                <div>
                  <div class="text-xs font-mono text-blue-600">RX-${esc(rx.id)} · ${esc(rx.patient_uid)} · ${esc(rx.status)}</div>
                  <div class="text-base font-bold mt-0.5">${esc(rx.patient_name)} — ${esc(rx.diagnosis)}</div>
                  <div class="text-xs text-slate-500 mt-0.5">Prescribed by ${esc(rx.doctor_name)}</div>
                  <div class="text-xs mt-2 space-y-1">
                    ${meds.map((m) => `<div>• <strong>${esc(m.name)}</strong> (${esc(m.dosage)}) — ${esc(m.frequency)}, ${esc(m.duration)}</div>`).join('')}
                  </div>
                </div>
                <div class="shrink-0">
                  ${
                    rx.status === 'Active'
                      ? `<button type="button" data-dispense-rx="${esc(rx.id)}" class="mv-btn-emerald px-4 py-2 rounded-xl text-xs font-semibold">Verify & Dispense</button>`
                      : `<div class="text-xs font-mono text-teal-600 dark:text-teal-400">Dispensed ${esc(String(rx.dispensed_at || '').slice(0, 10))}</div>`
                  }
                </div>
              </div>
            `;
                })
                .join('')
        }
      </div>
    </div>
  `;
}

export function bindPharmacyEvents(data: PharmacyData, onRefresh: () => Promise<void>): void {
  document.querySelectorAll<HTMLElement>('[data-dispense-rx]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      try {
        await apiFetch(`/api/pharmacy/prescriptions/${btn.dataset.dispenseRx}/dispense`, { method: 'PATCH' });
        showToast('Prescription verified and dispensed', 'success');
        await onRefresh();
      } catch (err) {
        showToast(err instanceof Error ? err.message : 'Dispense failed', 'error');
      }
    });
  });

  document.querySelectorAll<HTMLElement>('[data-restock-idx]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const idx = Number(btn.dataset.restockIdx);
      const inventory = JSON.parse(String(data.pharmacy.inventory_json || '[]')) as Array<{
        name: string;
        stock: number;
        unit: string;
        status: string;
      }>;
      if (inventory[idx]) {
        inventory[idx].stock += 50;
        inventory[idx].status = 'In Stock';
        await apiFetch('/api/pharmacy/inventory', { method: 'PUT', body: JSON.stringify({ inventory }) });
        showToast(`Restocked ${inventory[idx].name}`, 'success');
        await onRefresh();
      }
    });
  });
}

// ---------------- SUPER ADMINISTRATOR PORTAL ----------------
export interface AdminData {
  counts: Record<string, number>;
  users: Array<Record<string, unknown>>;
  auditLogs: Array<Record<string, unknown>>;
  hospitals: Array<Record<string, unknown>>;
  laboratories: Array<Record<string, unknown>>;
  pharmacies: Array<Record<string, unknown>>;
}

export function renderAdminView(data: AdminData, tab: string, searchQuery: string): string {
  const c = data?.counts || {};
  const users = data?.users || [];
  const auditLogs = data?.auditLogs || [];
  const hospitals = data?.hospitals || [];
  const laboratories = data?.laboratories || [];
  const pharmacies = data?.pharmacies || [];
  const q = searchQuery.toLowerCase();

  if (tab === 'dashboard') {
    return `
      <div class="space-y-6">
        <div class="mv-hero-banner p-6 sm:p-7 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <span class="inline-flex items-center px-3 py-1 rounded-full bg-white/12 border border-white/20 text-xs font-semibold text-sky-200 mb-3">Owner-Only Governance</span>
            <h1 class="text-2xl sm:text-3xl font-extrabold text-white">Super Administrator Console</h1>
            <p class="text-sm text-blue-100/85 mt-1">Owner-exclusive platform telemetry, entity governance, and database backup.</p>
          </div>
          <button type="button" id="adm-backup-btn" class="mv-btn-emerald px-5 py-2.5 rounded-xl text-xs font-semibold whitespace-nowrap">Create SQLite Backup</button>
        </div>

        <div class="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-4">
          ${[
            ['Total Users', c.totalUsers ?? 0],
            ['Patients', c.patients ?? 0],
            ['Doctors', c.doctors ?? 0],
            ['Hospitals', c.hospitals ?? 0],
            ['Laboratories', c.laboratories ?? 0],
            ['Pharmacies', c.pharmacies ?? 0],
            ['Active Users', c.activeUsers ?? 0],
            ['Pending Verify', c.pendingVerification ?? 0],
            ['Appointments', c.appointments ?? 0],
            ['Medical Reports', c.reports ?? 0],
            ['Consent Grants', c.consents ?? 0],
            ['Audit Events', auditLogs.length],
          ]
            .map(
              ([label, val]) => `
              <div class="mv-card p-4">
                <div class="text-[11px] text-slate-500">${label}</div>
                <div class="text-xl font-bold font-mono tabular-nums mt-1">${val}</div>
              </div>
            `,
            )
            .join('')}
        </div>

        <div class="grid lg:grid-cols-2 gap-6">
          <div class="mv-card p-6">
            <h3 class="text-base font-bold mb-4">Registered Portal Entities</h3>
            <div class="h-64 relative"><canvas id="adm-roles-chart"></canvas></div>
          </div>
          <div class="mv-card p-6">
            <h3 class="text-base font-bold mb-4">Clinical Activity Overview</h3>
            <div class="h-64 relative"><canvas id="adm-activity-chart"></canvas></div>
          </div>
        </div>
      </div>
    `;
  }

  if (tab === 'users') {
    const filtered = users.filter((u) => !q || `${u.full_name} ${u.email} ${u.role}`.toLowerCase().includes(q));
    return `
      <div class="space-y-6">
        <div class="flex flex-wrap items-center justify-between gap-3">
          <h1 class="text-2xl font-bold">User & Role Governance (${filtered.length})</h1>
          <select id="adm-role-filter" class="px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs font-medium">
            <option value="">All Roles</option>
            <option value="patient">Patients</option>
            <option value="doctor">Doctors</option>
            <option value="hospital">Hospitals</option>
            <option value="laboratory">Laboratories</option>
            <option value="pharmacy">Pharmacies</option>
          </select>
        </div>

        <div class="mv-card p-6 overflow-x-auto">
          <table class="w-full text-left text-sm">
            <thead class="text-xs text-slate-500 border-b border-slate-200 dark:border-slate-800">
              <tr><th class="pb-3">Name</th><th class="pb-3">Email</th><th class="pb-3">Role</th><th class="pb-3">Status</th><th class="pb-3 text-right">Account Control</th></tr>
            </thead>
            <tbody class="divide-y divide-slate-100 dark:divide-slate-800">
              ${
                filtered.length === 0
                  ? `<tr><td colspan="5" class="py-8 text-center text-sm text-slate-500">No users match the current filter.</td></tr>`
                  : filtered
                      .map(
                        (u) => `
                  <tr data-adm-role="${esc(u.role)}">
                    <td class="py-3 font-semibold">${esc(u.full_name)}</td>
                    <td class="py-3 font-mono text-xs">${esc(u.email)}</td>
                    <td class="py-3 text-xs">${esc(u.role)}</td>
                    <td class="py-3 text-xs font-semibold ${u.status === 'active' ? 'text-teal-600' : 'text-red-600'}">${esc(u.status)}</td>
                    <td class="py-3 text-right">
                      ${
                        u.role === 'super_admin'
                          ? `<span class="text-xs text-slate-400">Owner Protected</span>`
                          : `<select data-adm-user-status="${esc(u.id)}" class="px-2 py-1 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs">
                               <option value="active" ${u.status === 'active' ? 'selected' : ''}>Active</option>
                               <option value="pending" ${u.status === 'pending' ? 'selected' : ''}>Pending</option>
                               <option value="suspended" ${u.status === 'suspended' ? 'selected' : ''}>Suspended</option>
                             </select>`
                      }
                    </td>
                  </tr>
                `,
                      )
                      .join('')
              }
            </tbody>
          </table>
        </div>
      </div>
    `;
  }

  if (tab === 'facilities') {
    return `
      <div class="space-y-6">
        <h1 class="text-2xl font-bold">Hospitals, Laboratories & Pharmacies</h1>
        <div class="grid lg:grid-cols-3 gap-6">
          <div class="mv-card p-6">
            <h3 class="text-base font-bold mb-3">Hospitals (${hospitals.length})</h3>
            ${
              hospitals.length === 0
                ? `<div class="py-4 text-xs text-slate-500">No hospitals registered yet.</div>`
                : hospitals.map((h) => `<div class="py-2 border-b border-slate-100 dark:border-slate-800 text-xs"><div class="font-bold text-sm">${esc(h.name)}</div><div>Reg: ${esc(h.registration_no)} · Beds: ${esc(h.bed_capacity)}</div></div>`).join('')
            }
          </div>
          <div class="mv-card p-6">
            <h3 class="text-base font-bold mb-3">Laboratories (${laboratories.length})</h3>
            ${
              laboratories.length === 0
                ? `<div class="py-4 text-xs text-slate-500">No laboratories registered yet.</div>`
                : laboratories.map((l) => `<div class="py-2 border-b border-slate-100 dark:border-slate-800 text-xs"><div class="font-bold text-sm">${esc(l.name)}</div><div>Accreditation: ${esc(l.accreditation_no)}</div></div>`).join('')
            }
          </div>
          <div class="mv-card p-6">
            <h3 class="text-base font-bold mb-3">Pharmacies (${pharmacies.length})</h3>
            ${
              pharmacies.length === 0
                ? `<div class="py-4 text-xs text-slate-500">No pharmacies registered yet.</div>`
                : pharmacies.map((p) => `<div class="py-2 border-b border-slate-100 dark:border-slate-800 text-xs"><div class="font-bold text-sm">${esc(p.name)}</div><div>License: ${esc(p.license_no)}</div></div>`).join('')
            }
          </div>
        </div>
      </div>
    `;
  }

  const filteredLogs = auditLogs.filter((l) => !q || `${l.actor_name} ${l.action} ${l.details}`.toLowerCase().includes(q));
  return `
    <div class="space-y-6">
      <h1 class="text-2xl font-bold">System Security Audit Logs (${auditLogs.length})</h1>
      <div class="mv-card p-6 overflow-x-auto">
        <table class="w-full text-left text-xs">
          <thead class="text-slate-500 border-b border-slate-200 dark:border-slate-800">
            <tr><th class="pb-3">Timestamp</th><th class="pb-3">Actor</th><th class="pb-3">Action</th><th class="pb-3">Resource</th><th class="pb-3">Consent</th><th class="pb-3">Details</th></tr>
          </thead>
          <tbody class="divide-y divide-slate-100 dark:divide-slate-800">
            ${
              filteredLogs.length === 0
                ? `<tr><td colspan="6" class="py-8 text-center text-sm text-slate-500">No security audit events recorded yet.</td></tr>`
                : filteredLogs
                    .map(
                      (l) => `
                <tr>
                  <td class="py-2.5 font-mono tabular-nums">${esc(String(l.created_at).slice(0, 19))}</td>
                  <td class="py-2.5 font-semibold">${esc(l.actor_name)} (${esc(l.actor_role)})</td>
                  <td class="py-2.5 font-mono">${esc(l.action)}</td>
                  <td class="py-2.5 font-mono">${esc(l.resource)}</td>
                  <td class="py-2.5">${l.consent_verified ? 'Yes' : 'No'}</td>
                  <td class="py-2.5">${esc(l.details)}</td>
                </tr>
              `,
                    )
                    .join('')
            }
          </tbody>
        </table>
      </div>
    </div>
  `;
}

export function bindAdminEvents(data: AdminData, tab: string, onRefresh: () => Promise<void>): void {
  clearPortalCharts();
  const c = data?.counts || {};
  const auditLogs = data?.auditLogs || [];
  if (tab === 'dashboard') {
    const c1 = document.getElementById('adm-roles-chart') as HTMLCanvasElement | null;
    if (c1) {
      portalCharts.push(
        new Chart(c1, {
          type: 'doughnut',
          data: {
            labels: ['Patients', 'Doctors', 'Hospitals', 'Laboratories', 'Pharmacies'],
            datasets: [
              {
                data: [
                  c.patients ?? 0,
                  c.doctors ?? 0,
                  c.hospitals ?? 0,
                  c.laboratories ?? 0,
                  c.pharmacies ?? 0,
                ],
                backgroundColor: ['#0B5ED7', '#0D9488', '#3B82F6', '#10B981', '#6366F1'],
              },
            ],
          },
          options: { responsive: true, maintainAspectRatio: false, plugins: { legend: { position: 'bottom' } } },
        }),
      );
    }
    const c2 = document.getElementById('adm-activity-chart') as HTMLCanvasElement | null;
    if (c2) {
      portalCharts.push(
        new Chart(c2, {
          type: 'bar',
          data: {
            labels: ['Appointments', 'Medical Reports', 'Consent Grants', 'Audit Events'],
            datasets: [
              {
                label: 'Platform Volume',
                data: [c.appointments ?? 0, c.reports ?? 0, c.consents ?? 0, auditLogs.length],
                backgroundColor: '#0B5ED7',
                borderRadius: 6,
              },
            ],
          },
          options: { responsive: true, maintainAspectRatio: false, plugins: { legend: { display: false } } },
        }),
      );
    }
    document.getElementById('adm-backup-btn')?.addEventListener('click', async () => {
      try {
        const res = await apiFetch<{ fileName: string }>('/api/admin/backup', { method: 'POST' });
        showToast(`Backup created: ${res.fileName}`, 'success');
        await onRefresh();
      } catch (err) {
        showToast(err instanceof Error ? err.message : 'Backup failed', 'error');
      }
    });
  }

  document.getElementById('adm-role-filter')?.addEventListener('change', (e) => {
    const val = (e.target as HTMLSelectElement).value;
    document.querySelectorAll<HTMLElement>('[data-adm-role]').forEach((row) => {
      row.style.display = !val || row.dataset.admRole === val ? '' : 'none';
    });
  });

  document.querySelectorAll<HTMLSelectElement>('[data-adm-user-status]').forEach((sel) => {
    sel.addEventListener('change', async () => {
      try {
        await apiFetch(`/api/admin/users/${sel.dataset.admUserStatus}/status`, {
          method: 'PATCH',
          body: JSON.stringify({ status: sel.value }),
        });
        showToast('Account status updated', 'success');
        await onRefresh();
      } catch (err) {
        showToast(err instanceof Error ? err.message : 'Update failed', 'error');
      }
    });
  });
}
