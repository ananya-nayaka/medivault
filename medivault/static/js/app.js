const root = document.getElementById('app-root');
const logoutBtn = document.getElementById('logout-btn');
document.getElementById('theme-btn').addEventListener('click', () => document.body.classList.toggle('dark'));

async function api(url, opts = {}) {
  const res = await fetch(url, {
    headers: opts.body instanceof FormData ? {} : { 'Content-Type': 'application/json' },
    ...opts,
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || 'Request failed');
  return data;
}

function esc(v) {
  return String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

async function renderLanding() {
  logoutBtn.style.display = 'none';
  root.innerHTML = `
    <div style="margin-bottom:24px;">
      <h1>MediVault – AI-Powered Smart Health QR Card</h1>
      <p style="color:#64748b;">Select a clinical portal demo or sign in with your registered credentials.</p>
    </div>
    <div class="grid">
      ${['patient', 'doctor', 'hospital', 'laboratory', 'pharmacy'].map(role => `
        <div class="card">
          <h3 style="text-transform:capitalize;">${role} Portal</h3>
          <p style="font-size:13px; color:#64748b;">Launch the live ${role} workspace backed by Flask & SQLAlchemy.</p>
          <button class="btn" data-demo="${role}">Enter ${role} Demo</button>
        </div>
      `).join('')}
    </div>
  `;
  root.querySelectorAll('[data-demo]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      try {
        const res = await api('/api/auth/demo-login', { method: 'POST', body: JSON.stringify({ role: btn.dataset.demo }) });
        await loadPortal(res.user);
      } catch (err) {
        alert(err.message);
      }
    });
  });
}

async function loadPortal(user) {
  logoutBtn.style.display = 'inline-block';
  logoutBtn.onclick = async () => {
    await api('/api/auth/logout', { method: 'POST' });
    await renderLanding();
  };

  if (user.role === 'patient') {
    const data = await api('/api/patient/overview');
    const p = data.profile;
    root.innerHTML = `
      <div class="health-card" style="margin-bottom:20px;">
        <div>
          <div style="font-size:12px; opacity:0.85;">SMART HEALTH QR CREDENTIAL</div>
          <h2 style="margin-top:4px;">${esc(p.full_name)} (${esc(p.patient_uid)})</h2>
          <div>Blood Group: <strong>${esc(p.blood_group)}</strong> · Allergies: ${esc(p.allergies)}</div>
          <div style="margin-top:12px; display:flex; gap:8px;">
            <a class="btn" href="/api/patient/health-card/pdf">Download PDF Card</a>
            <button id="rotate-qr-btn" class="btn btn-emerald" type="button">Rotate Signed QR</button>
          </div>
        </div>
        ${data.activeQr ? `<img src="${data.activeQr.qrDataUrl}" alt="QR Code" style="width:140px; height:140px; background:#fff; padding:6px; border-radius:10px;" />` : ''}
      </div>
      <div class="grid">
        <div class="card">
          <h3>Medical Records (${data.records.length})</h3>
          ${data.records.map(r => `<div style="padding:8px 0; border-bottom:1px solid var(--mv-border);"><strong>${esc(r.title)}</strong> (${esc(r.category)}) · ${esc(r.record_date)}</div>`).join('') || '<p>No records yet.</p>'}
        </div>
        <div class="card">
          <h3>Medical Timeline (${data.timeline.length})</h3>
          ${data.timeline.map(t => `<div style="padding:8px 0; border-bottom:1px solid var(--mv-border);"><strong>${esc(t.event_date)}</strong> · ${esc(t.title)}</div>`).join('') || '<p>No events yet.</p>'}
        </div>
      </div>
    `;
    document.getElementById('rotate-qr-btn')?.addEventListener('click', async () => {
      await api('/api/qr/rotate', { method: 'POST', body: JSON.stringify({ mode: 'standard' }) });
      await loadPortal(user);
    });
    return;
  }

  root.innerHTML = `<div class="card"><h2>${esc(user.full_name)} (${esc(user.role)})</h2><p>Authenticated Flask session active. Use the API endpoints in <code>/api/${esc(user.role)}/*</code>.</p></div>`;
}

(async function init() {
  try {
    const res = await api('/api/auth/me');
    await loadPortal(res.user);
  } catch {
    await renderLanding();
  }
})();
