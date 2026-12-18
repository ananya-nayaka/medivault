import { jsPDF } from 'jspdf';

let inMemoryToken = '';

export function setAuthToken(token: string): void {
  inMemoryToken = token;
}

export function getAuthToken(): string {
  return inMemoryToken;
}

export function clearAuthToken(): void {
  inMemoryToken = '';
}

export function esc(value: unknown): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export async function apiFetch<T = unknown>(url: string, options: RequestInit = {}): Promise<T> {
  const headers = new Headers(options.headers || {});
  if (inMemoryToken) {
    headers.set('Authorization', `Bearer ${inMemoryToken}`);
  }
  if (!(options.body instanceof FormData) && !headers.has('Content-Type') && options.body) {
    headers.set('Content-Type', 'application/json');
  }

  const response = await fetch(url, { ...options, headers });
  const contentType = response.headers.get('content-type') || '';
  if (contentType.includes('application/json')) {
    const data = (await response.json()) as T & { error?: string };
    if (!response.ok) {
      throw new Error(data.error || `Request failed (${response.status})`);
    }
    return data;
  }
  if (!response.ok) {
    throw new Error(`Request failed (${response.status})`);
  }
  return (await response.text()) as unknown as T;
}

export async function downloadAuthorizedFile(recordId: number, fileName: string): Promise<void> {
  const headers = new Headers();
  if (inMemoryToken) headers.set('Authorization', `Bearer ${inMemoryToken}`);
  const res = await fetch(`/api/records/${recordId}/file`, { headers });
  if (!res.ok) {
    const msg = await res.text();
    throw new Error(msg || 'Failed to download file');
  }
  const blob = await res.blob();
  const blobUrl = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = blobUrl;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(blobUrl), 2000);
}

export async function previewAuthorizedFile(recordId: number): Promise<{ url: string; mime: string; text?: string }> {
  const headers = new Headers();
  if (inMemoryToken) headers.set('Authorization', `Bearer ${inMemoryToken}`);
  const res = await fetch(`/api/records/${recordId}/file`, { headers });
  if (!res.ok) {
    throw new Error('Could not load record preview.');
  }
  const mime = res.headers.get('content-type') || 'text/plain';
  if (mime.startsWith('text/')) {
    const text = await res.text();
    return { url: '', mime, text };
  }
  const blob = await res.blob();
  return { url: URL.createObjectURL(blob), mime };
}

export function showToast(message: string, type: 'info' | 'success' | 'error' | 'warning' = 'info', title?: string): void {
  let root = document.getElementById('mv-toast-root');
  if (!root) {
    root = document.createElement('div');
    root.id = 'mv-toast-root';
    root.setAttribute('role', 'status');
    root.setAttribute('aria-live', 'polite');
    root.className = 'fixed top-5 right-5 z-[70] flex flex-col gap-2.5 max-w-md w-[calc(100vw-2.5rem)] sm:w-auto';
    document.body.appendChild(root);
  }
  const el = document.createElement('div');
  const styles =
    type === 'error'
      ? {
          wrap: 'bg-red-50 dark:bg-red-950/95 text-red-900 dark:text-red-100 border-red-300 dark:border-red-800',
          icon: '<svg class="w-5 h-5 text-red-600 dark:text-red-400 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10"/><line x1="12" y1="8" x2="12" y2="12"/><line x1="12" y1="16" x2="12.01" y2="16"/></svg>',
          heading: title || 'Error Alert',
        }
      : type === 'warning'
      ? {
          wrap: 'bg-amber-50 dark:bg-amber-950/95 text-amber-900 dark:text-amber-100 border-amber-300 dark:border-amber-800',
          icon: '<svg class="w-5 h-5 text-amber-600 dark:text-amber-400 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M10.29 3.86 1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"/><line x1="12" y1="9" x2="12" y2="13"/><line x1="12" y1="17" x2="12.01" y2="17"/></svg>',
          heading: title || 'Attention Required',
        }
      : type === 'success'
      ? {
          wrap: 'bg-teal-50 dark:bg-teal-950/95 text-teal-950 dark:text-teal-50 border-teal-300 dark:border-teal-800',
          icon: '<svg class="w-5 h-5 text-teal-600 dark:text-teal-400 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M22 11.08V12a10 10 0 1 1-5.93-9.14"/><polyline points="22 4 12 14.01 9 11.01"/></svg>',
          heading: title || 'Success',
        }
      : {
          wrap: 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 border-blue-200 dark:border-blue-800',
          icon: '<svg class="w-5 h-5 text-blue-600 dark:text-blue-400 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10"/><line x1="12" y1="16" x2="12" y2="12"/><line x1="12" y1="8" x2="12.01" y2="8"/></svg>',
          heading: title || 'Notice',
        };

  el.className = `px-4 py-3.5 rounded-xl border shadow-xl mv-glass flex items-start gap-3 mv-fade-in ${styles.wrap}`;
  el.innerHTML = `
    ${styles.icon}
    <div class="flex-1 min-w-0">
      <div class="text-xs font-bold">${esc(styles.heading)}</div>
      <div class="text-xs mt-0.5 leading-relaxed">${esc(message)}</div>
    </div>
    <button type="button" aria-label="Dismiss alert" class="text-slate-400 hover:text-slate-700 dark:hover:text-white text-base leading-none px-1">&times;</button>
  `;
  el.querySelector('button')?.addEventListener('click', () => el.remove());
  root.appendChild(el);
  setTimeout(() => {
    el.remove();
  }, 5000);
}

export function generateHealthCardPdf(params: {
  fullName: string;
  patientUid: string;
  bloodGroup: string;
  dob: string;
  allergies: string;
  emergencyName: string;
  emergencyPhone: string;
  qrDataUrl: string;
  tokenId: string;
}): void {
  const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: [148, 95] });

  // Brand header bar
  doc.setFillColor(10, 37, 64);
  doc.rect(0, 0, 148, 22, 'F');
  doc.setFillColor(13, 148, 136);
  doc.rect(0, 20.5, 148, 1.5, 'F');

  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(14);
  doc.text('MediVault', 10, 11);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.text('SMART HEALTH QR CARD  ·  VERIFIED PATIENT CREDENTIAL', 10, 16.5);

  // Patient Details
  doc.setTextColor(15, 23, 42);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(14);
  doc.text(params.fullName, 10, 34);

  doc.setFont('courier', 'bold');
  doc.setFontSize(10);
  doc.setTextColor(11, 94, 215);
  doc.text(`ID: ${params.patientUid}`, 10, 41);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9);
  doc.setTextColor(51, 65, 85);
  doc.text(`Blood Group: ${params.bloodGroup}`, 10, 50);
  doc.text(`DOB: ${params.dob || 'On file'}`, 52, 50);

  doc.setFont('helvetica', 'bold');
  doc.text('Emergency Contact:', 10, 59);
  doc.setFont('helvetica', 'normal');
  doc.text(`${params.emergencyName || 'Not specified'} (${params.emergencyPhone || 'N/A'})`, 10, 64.5);

  doc.setFont('helvetica', 'bold');
  doc.text('Critical Allergies:', 10, 73);
  doc.setFont('helvetica', 'normal');
  const allergyLines = doc.splitTextToSize(params.allergies || 'None recorded', 84);
  doc.text(allergyLines.slice(0, 2), 10, 78.5);

  // QR Image
  if (params.qrDataUrl) {
    doc.setDrawColor(226, 232, 240);
    doc.roundedRect(102, 29, 36, 44, 2, 2, 'S');
    doc.addImage(params.qrDataUrl, 'PNG', 104, 31, 32, 32);
    doc.setFont('courier', 'normal');
    doc.setFontSize(6.8);
    doc.setTextColor(100, 116, 139);
    doc.text(params.tokenId, 104, 68.5);
  }

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7);
  doc.setTextColor(100, 116, 139);
  doc.text('QR stores only a revocable signed token reference. Full medical records require patient consent.', 10, 90);

  doc.save(`MediVault-HealthCard-${params.patientUid}.pdf`);
}

export function generatePrescriptionPdf(rx: {
  id: number;
  patientName: string;
  patientUid: string;
  doctorName: string;
  diagnosis: string;
  symptoms?: string;
  observations?: string;
  advice?: string;
  follow_up_date?: string;
  created_at: string;
  medications: Array<{ name: string; dosage: string; frequency?: string; duration: string; instructions?: string }>;
}): void {
  const doc = new jsPDF();
  doc.setFillColor(11, 94, 215);
  doc.rect(0, 0, 210, 26, 'F');
  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(17);
  doc.text('MediVault Digital Prescription', 16, 14);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9.5);
  doc.text(`Rx Reference #RX-${rx.id}  ·  Issued ${rx.created_at.slice(0, 10)}`, 16, 21);

  doc.setTextColor(15, 23, 42);
  doc.setFontSize(11);
  doc.setFont('helvetica', 'bold');
  doc.text(`Patient: ${rx.patientName} (${rx.patientUid})`, 16, 38);
  doc.text(`Prescribing Physician: ${rx.doctorName}`, 16, 45);

  doc.setDrawColor(226, 232, 240);
  doc.line(16, 50, 194, 50);

  let y = 59;
  doc.setFont('helvetica', 'bold');
  doc.text('Diagnosis:', 16, y);
  doc.setFont('helvetica', 'normal');
  doc.text(rx.diagnosis, 44, y);
  y += 8;

  if (rx.symptoms) {
    doc.setFont('helvetica', 'bold');
    doc.text('Symptoms:', 16, y);
    doc.setFont('helvetica', 'normal');
    const lines = doc.splitTextToSize(rx.symptoms, 148);
    doc.text(lines, 44, y);
    y += lines.length * 5.5 + 3;
  }

  if (rx.observations) {
    doc.setFont('helvetica', 'bold');
    doc.text('Observations:', 16, y);
    doc.setFont('helvetica', 'normal');
    const lines = doc.splitTextToSize(rx.observations, 144);
    doc.text(lines, 48, y);
    y += lines.length * 5.5 + 4;
  }

  y += 4;
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(12);
  doc.setTextColor(11, 94, 215);
  doc.text('Prescribed Medications', 16, y);
  y += 8;

  doc.setFontSize(10);
  doc.setTextColor(15, 23, 42);
  rx.medications.forEach((m, idx) => {
    doc.setFont('helvetica', 'bold');
    doc.text(`${idx + 1}. ${m.name} — ${m.dosage}`, 18, y);
    y += 5.5;
    doc.setFont('helvetica', 'normal');
    doc.text(`Schedule: ${m.frequency || 'As directed'}  ·  Duration: ${m.duration}`, 22, y);
    y += 5;
    if (m.instructions) {
      doc.setTextColor(71, 85, 105);
      doc.text(`Instructions: ${m.instructions}`, 22, y);
      doc.setTextColor(15, 23, 42);
      y += 6;
    }
    y += 2;
  });

  if (rx.advice) {
    y += 4;
    doc.setFont('helvetica', 'bold');
    doc.text('Clinical Advice:', 16, y);
    y += 6;
    doc.setFont('helvetica', 'normal');
    const lines = doc.splitTextToSize(rx.advice, 175);
    doc.text(lines, 16, y);
    y += lines.length * 5.5 + 4;
  }

  if (rx.follow_up_date) {
    y += 4;
    doc.setFont('helvetica', 'bold');
    doc.setTextColor(13, 148, 136);
    doc.text(`Recommended Follow-Up Date: ${rx.follow_up_date}`, 16, y);
  }

  doc.setFontSize(8);
  doc.setTextColor(100, 116, 139);
  doc.text('Generated by MediVault Clinical SaaS · Verified Consent-Gated Record', 16, 282);
  doc.save(`MediVault-Prescription-RX-${rx.id}.pdf`);
}

export function generateFullPackagePdf(bundle: {
  profile: Record<string, string>;
  records: Array<{ title: string; category: string; record_date: string; notes: string }>;
  prescriptions: Array<{ id: number; diagnosis: string; doctor_name: string; created_at: string; medications?: Array<{ name: string; dosage: string }> }>;
  timeline: Array<{ event_date: string; event_type: string; title: string; provider_name: string }>;
}): void {
  const doc = new jsPDF();
  doc.setFillColor(10, 37, 64);
  doc.rect(0, 0, 210, 24, 'F');
  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(16);
  doc.text('MediVault Complete Health Record Export', 16, 14);
  doc.setFontSize(9);
  doc.setFont('helvetica', 'normal');
  doc.text(`Patient: ${bundle.profile.full_name} (${bundle.profile.patient_uid})  ·  Blood Group: ${bundle.profile.blood_group}`, 16, 20);

  let y = 35;
  doc.setTextColor(15, 23, 42);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(11);
  doc.text('Emergency & Allergy Summary', 16, y);
  y += 6;
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9.5);
  doc.text(`Allergies: ${bundle.profile.allergies || 'None recorded'}`, 16, y);
  y += 5;
  doc.text(`Chronic Conditions: ${bundle.profile.chronic_conditions || 'None recorded'}`, 16, y);
  y += 5;
  doc.text(`Emergency Contact: ${bundle.profile.emergency_contact_name} (${bundle.profile.emergency_contact_phone})`, 16, y);
  y += 10;

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(11);
  doc.text(`Medical Records (${bundle.records.length})`, 16, y);
  y += 6;
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9);
  for (const r of bundle.records.slice(0, 12)) {
    doc.text(`• [${r.record_date}] ${r.title} (${r.category})`, 18, y);
    y += 5;
    if (y > 270) { doc.addPage(); y = 20; }
  }

  y += 6;
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(11);
  doc.text(`Prescriptions (${bundle.prescriptions.length})`, 16, y);
  y += 6;
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9);
  for (const p of bundle.prescriptions.slice(0, 10)) {
    const meds = (p.medications || []).map((m) => `${m.name} ${m.dosage}`).join(', ');
    doc.text(`• [${p.created_at.slice(0, 10)}] ${p.diagnosis} — ${p.doctor_name} (${meds})`, 18, y);
    y += 5;
    if (y > 270) { doc.addPage(); y = 20; }
  }

  y += 6;
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(11);
  doc.text('Chronological Timeline', 16, y);
  y += 6;
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9);
  for (const t of bundle.timeline.slice(0, 14)) {
    doc.text(`• [${t.event_date}] ${t.event_type}: ${t.title} (${t.provider_name})`, 18, y);
    y += 5;
    if (y > 275) { doc.addPage(); y = 20; }
  }

  doc.save(`MediVault-Export-${bundle.profile.patient_uid}.pdf`);
}
