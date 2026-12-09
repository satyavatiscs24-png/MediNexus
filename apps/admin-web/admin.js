import {
  buildMonitorWsUrl,
  itemKey,
  pillClass,
  summarizeOverview,
  validateSuspensionReason,
} from '/admin_helpers.mjs';

const SESSION_KEY = 'lifesaver_admin_session_v1';

const state = {
  config: { supabaseUrl: '', supabaseAnonKey: '', apiUrl: 'http://127.0.0.1:8000' },
  session: null,
  activeView: 'queue', // 'queue' | 'ops' | 'audit'
  outcomeFilter: 'needs_review',
  subjectFilter: '',
  items: [],
  selectedKey: null,
  overview: null,
  auditLogs: [],
  busy: false,
  monitorWs: null,
  monitorTimer: null,
};

const el = (id) => document.getElementById(id);

function escapeHtml(raw) {
  return String(raw ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function showBanner(type, message) {
  const b = el('globalBanner');
  if (!message) {
    b.className = 'banner hidden';
    b.textContent = '';
    return;
  }
  b.className = `banner ${type}`;
  b.textContent = message;
}

function showLoginError(message) {
  const box = el('loginError');
  if (!box) return;
  if (!message) {
    box.className = 'banner error hidden';
    box.textContent = '';
    return;
  }
  box.className = 'banner error';
  box.textContent = message;
}

function loadSavedSession() {
  try {
    const raw = sessionStorage.getItem(SESSION_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

function saveSession(session) {
  state.session = session;
  try {
    if (session) sessionStorage.setItem(SESSION_KEY, JSON.stringify(session));
    else sessionStorage.removeItem(SESSION_KEY);
  } catch {
    // ignore storage errors
  }
}

async function apiRequest(path, init = {}) {
  const baseUrl = (state.config.apiUrl || 'http://127.0.0.1:8000').replace(/\/+$/, '');
  const token = state.session?.access_token;
  const headers = {
    'Content-Type': 'application/json',
    ...(init.headers || {}),
  };
  if (token) headers.Authorization = `Bearer ${token}`;

  const res = await fetch(`${baseUrl}${path}`, { ...init, headers });
  const text = await res.text().catch(() => '');
  let body = null;
  try {
    body = text ? JSON.parse(text) : null;
  } catch {
    body = null;
  }
  if (!res.ok) {
    const detail = body?.detail || text || res.statusText;
    const err = new Error(`HTTP ${res.status}: ${detail}`);
    err.status = res.status;
    throw err;
  }
  return body;
}

async function signInAdmin(email, password) {
  const supabaseUrl = state.config.supabaseUrl.replace(/\/+$/, '');
  const anonKey = state.config.supabaseAnonKey.trim();
  if (!supabaseUrl || !anonKey) {
    throw new Error('Configure Supabase URL and publishable/anon key first.');
  }
  if (anonKey.includes('service_role')) {
    throw new Error('Never paste a service_role key into admin-web.');
  }

  const res = await fetch(`${supabaseUrl}/auth/v1/token?grant_type=password`, {
    method: 'POST',
    headers: {
      apikey: anonKey,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ email, password }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data?.access_token) {
    throw new Error(data?.error_description || data?.msg || data?.error || 'Sign in failed');
  }
  saveSession({
    access_token: data.access_token,
    refresh_token: data.refresh_token || null,
    user: data.user || { email },
  });
}

async function loadQueue() {
  const q = state.outcomeFilter ? `?outcome=${encodeURIComponent(state.outcomeFilter)}` : '';
  const data = await apiRequest(`/api/v1/admin/verifications${q}`);
  state.items = Array.isArray(data?.items) ? data.items : [];
  if (state.items.length > 0 && !state.items.some((i) => itemKey(i) === state.selectedKey)) {
    state.selectedKey = itemKey(state.items[0]);
  }
  renderQueue();
  renderDetail();
}

async function loadAuditLogs() {
  const data = await apiRequest('/api/v1/admin/audit-logs');
  state.auditLogs = Array.isArray(data?.logs) ? data.logs : [];
  renderAuditLogs();
}

async function loadOverview() {
  state.overview = await apiRequest('/api/v1/admin/overview');
  renderOverview();
}

function renderAuthState() {
  const signedIn = Boolean(state.session?.access_token);
  el('authCard').classList.toggle('hidden', signedIn);
  el('refreshBtn').classList.toggle('hidden', !signedIn);
  el('signOutBtn').classList.toggle('hidden', !signedIn);
  el('sessionSummary').textContent = signedIn
    ? `Signed in: ${state.session.user?.email || state.session.user?.id || 'Admin'}`
    : 'Not signed in';

  el('queueView').classList.toggle('hidden', !signedIn || state.activeView !== 'queue');
  el('opsView').classList.toggle('hidden', !signedIn || state.activeView !== 'ops');
  el('auditView').classList.toggle('hidden', !signedIn || state.activeView !== 'audit');
  if (signedIn) startRealtimeMonitor();
  else stopRealtimeMonitor();
}

function visibleItems() {
  if (!state.subjectFilter) return state.items;
  return state.items.filter((i) => i.subject_type === state.subjectFilter);
}

function renderQueue() {
  const container = el('queueList');
  const filtered = visibleItems();
  if (filtered.length === 0) {
    container.innerHTML = '<div class="empty-state">No verification records match this filter.</div>';
    return;
  }
  if (!filtered.some((i) => itemKey(i) === state.selectedKey)) {
    state.selectedKey = itemKey(filtered[0]);
  }
  container.innerHTML = filtered
    .map((item) => {
      const key = itemKey(item);
      const selected = key === state.selectedKey ? 'selected' : '';
      const isHosp = item.subject_type === 'hospital';
      const subline = isHosp
        ? `Reg: ${item.registration_number || item.extracted_data?.registration_number || '—'} · Admin: ${item.admin_full_name || item.extracted_data?.admin_full_name || '—'}`
        : `${item.ambulance_registration || 'No vehicle'} · Licence: ${item.licence_number || '—'}`;
      return `
        <button type="button" class="queue-item ${selected}" data-key="${escapeHtml(key)}">
          <div class="queue-top">
            <span class="queue-name">${escapeHtml(item.hospital_name || item.applicant_name)}</span>
            <span class="${pillClass(item.outcome)}">${escapeHtml(item.outcome)}</span>
          </div>
          <div class="queue-meta">
            ${escapeHtml(item.subject_type)} · App: ${escapeHtml(item.application_status)}
            ${item.driver_verification_status ? ` · Driver: ${escapeHtml(item.driver_verification_status)}` : ''}
            ${item.hospital_verification_status ? ` · Hospital: ${escapeHtml(item.hospital_verification_status)}` : ''}
          </div>
          <div class="queue-meta">${escapeHtml(subline)}</div>
        </button>
      `;
    })
    .join('');

  for (const btn of container.querySelectorAll('.queue-item')) {
    btn.addEventListener('click', () => {
      state.selectedKey = btn.getAttribute('data-key');
      renderQueue();
      renderDetail();
    });
  }
}

function renderDetail() {
  const emptyEl = el('detailEmpty');
  const detailEl = el('detailContent');
  const item = state.items.find((i) => itemKey(i) === state.selectedKey);
  if (!item) {
    emptyEl.classList.remove('hidden');
    detailEl.classList.add('hidden');
    detailEl.innerHTML = '';
    return;
  }
  emptyEl.classList.add('hidden');
  detailEl.classList.remove('hidden');

  const ed = item.extracted_data || {};
  const isHospital = item.subject_type === 'hospital';
  const checks = Array.isArray(item.advisory_checks) && item.advisory_checks.length
    ? item.advisory_checks
    : (item.checks || []);

  const submittedAt = item.created_at ? new Date(item.created_at).toLocaleString() : '—';

  const entityDetailsHtml = isHospital
    ? `
      <div class="detail-section">
        <h3>Hospital Facility &amp; License Details</h3>
        <div class="kv-grid">
          <div class="kv"><div class="kv-label">Hospital Name &amp; Type</div><div class="kv-val">${escapeHtml(item.hospital_name || ed.hospital_name || item.applicant_name)} · ${escapeHtml(ed.hospital_type || item.hospital_type || '—')}</div></div>
          <div class="kv"><div class="kv-label">Registration / License No.</div><div class="kv-val">${escapeHtml(item.registration_number || ed.registration_number || '—')}</div></div>
          <div class="kv"><div class="kv-label">Issuing Authority</div><div class="kv-val">${escapeHtml(item.issuing_authority || ed.issuing_authority || '—')}</div></div>
          <div class="kv"><div class="kv-label">Registration Validity</div><div class="kv-val">${escapeHtml(ed.registration_valid_until || 'Not specified')}</div></div>
          <div class="kv"><div class="kv-label">Address, City, State &amp; PIN</div><div class="kv-val">${escapeHtml([ed.address, ed.city, ed.state, ed.pin_code].filter(Boolean).join(', ') || '—')}</div></div>
          <div class="kv"><div class="kv-label">Operating Hours</div><div class="kv-val">${escapeHtml(item.operating_hours || ed.operating_hours || '24x7')}</div></div>
          <div class="kv"><div class="kv-label">Official Contact &amp; Email</div><div class="kv-val">${escapeHtml(ed.official_phone || '—')} · ${escapeHtml(item.official_email || ed.official_email || '—')}</div></div>
          <div class="kv"><div class="kv-label">Authorized Signatory / Admin</div><div class="kv-val">${escapeHtml(item.admin_full_name || ed.admin_full_name || '—')} · ${escapeHtml(ed.admin_mobile || item.applicant_mobile || '—')}<br/>${escapeHtml(item.admin_email || ed.admin_email || '—')}</div></div>
          <div class="kv"><div class="kv-label">Submitted Date &amp; Status</div><div class="kv-val">${escapeHtml(submittedAt)}<br/>Hospital: ${escapeHtml(item.hospital_verification_status || 'pending')} · Outcome: ${escapeHtml(item.outcome || 'needs_review')}</div></div>
          <div class="kv"><div class="kv-label">Website / Reference</div><div class="kv-val">${escapeHtml(ed.website || '—')} · ${escapeHtml(ed.application_reference || '—')}</div></div>
        </div>
      </div>

      <div class="detail-section">
        <h3>Supporting Hospital Verification Documents</h3>
        <div class="kv-grid">
          <div class="kv"><div class="kv-label">Registration Certificate Doc</div><div class="kv-val">${escapeHtml(ed.certificate_doc_ref || 'Not supplied')}</div></div>
          <div class="kv"><div class="kv-label">Authority / Signatory Letter</div><div class="kv-val">${escapeHtml(ed.authority_letter_doc_ref || 'Not supplied')}</div></div>
          <div class="kv"><div class="kv-label">Record / App IDs</div><div class="kv-val">rec: ${escapeHtml(item.record_id || 'none')}<br/>app: ${escapeHtml(item.application_id || 'none')}</div></div>
        </div>
      </div>
    `
    : `
      <div class="detail-section">
        <h3>Driver &amp; Ambulance Details</h3>
        <div class="kv-grid">
          <div class="kv"><div class="kv-label">Licence Number</div><div class="kv-val">${escapeHtml(item.licence_number || ed.licence_number || '—')}</div></div>
          <div class="kv"><div class="kv-label">Licence Expiry</div><div class="kv-val">${escapeHtml(ed.licence_expiry || '—')}</div></div>
          <div class="kv"><div class="kv-label">Ambulance Registration</div><div class="kv-val">${escapeHtml(item.ambulance_registration || ed.ambulance_registration || '—')}</div></div>
          <div class="kv"><div class="kv-label">Ambulance Type / Model</div><div class="kv-val">${escapeHtml(item.ambulance_type || '—')} · ${escapeHtml(ed.vehicle_model || '—')}</div></div>
          <div class="kv"><div class="kv-label">Fitness Expiry</div><div class="kv-val">${escapeHtml(ed.fitness_expiry || '—')}</div></div>
          <div class="kv"><div class="kv-label">Insurance Expiry</div><div class="kv-val">${escapeHtml(ed.insurance_expiry || '—')}</div></div>
        </div>
      </div>

      <div class="detail-section">
        <h3>Submitted Document References</h3>
        <div class="kv-grid">
          <div class="kv"><div class="kv-label">Driving Licence Doc</div><div class="kv-val">${escapeHtml(ed.licence_doc_ref || 'Not supplied')}</div></div>
          <div class="kv"><div class="kv-label">RC / Fitness Doc</div><div class="kv-val">${escapeHtml(ed.rc_fitness_doc_ref || 'Not supplied')}</div></div>
          <div class="kv"><div class="kv-label">Insurance Doc</div><div class="kv-val">${escapeHtml(ed.insurance_doc_ref || 'Not supplied')}</div></div>
          <div class="kv"><div class="kv-label">Record / App IDs</div><div class="kv-val">rec: ${escapeHtml(item.record_id || 'none')}<br/>app: ${escapeHtml(item.application_id || 'none')}</div></div>
        </div>
      </div>
    `;

  detailEl.innerHTML = `
    <div class="detail-header">
      <div>
        <h2 style="margin:0;color:var(--navy)">${escapeHtml(item.hospital_name || item.applicant_name)}</h2>
        <div class="muted">
          Mobile: ${escapeHtml(item.applicant_mobile || '—')} ·
          Application: <strong>${escapeHtml(item.application_status)}</strong> ·
          Outcome: <strong>${escapeHtml(item.outcome)}</strong>
          ${item.driver_verification_status ? ` · Driver row: <strong>${escapeHtml(item.driver_verification_status)}</strong>` : ''}
          ${item.hospital_verification_status ? ` · Hospital: <strong>${escapeHtml(item.hospital_verification_status)}</strong>` : ''}
        </div>
      </div>
      <span class="${pillClass(item.outcome)}">${escapeHtml(item.outcome)}</span>
    </div>

    <div class="banner warning">
      ${escapeHtml(item.advisory_note || 'Advisory completeness check only. Verify supporting documents manually before approving.')}
    </div>

    ${item.appeal_note ? `<div class="banner warning" style="margin-top:10px">Applicant Appeal Note: ${escapeHtml(item.appeal_note)}</div>` : ''}
    ${item.reviewer_note ? `<div class="kv" style="margin-top:10px"><div class="kv-label">Previous Reviewer Note</div><div class="kv-val">${escapeHtml(item.reviewer_note)}</div></div>` : ''}

    ${entityDetailsHtml}

    <div class="detail-section">
      <h3>Advisory Completeness Checks ${item.ai_confidence != null ? `(${escapeHtml(item.ai_confidence)}%)` : ''}</h3>
      ${checks.length === 0 ? '<div class="muted">No automated checks recorded.</div>' : checks.map((c) => `
        <div class="check-row">
          <div><strong>${escapeHtml(c.label)}</strong><div class="muted">${escapeHtml(c.detail)}</div></div>
          <span class="${c.passed ? 'check-pass' : 'check-warn'}">${c.passed ? 'PASS' : 'REVIEW'}</span>
        </div>
      `).join('')}
    </div>

    <div class="detail-section">
      <h3>Admin Decision</h3>
      <label>
        <span>Reviewer Note / Rejection Reason (required when rejecting or requesting appeal)</span>
        <textarea id="decisionNoteInput" maxlength="500" placeholder="Enter verification inspection notes or exact rejection reason..."></textarea>
      </label>
      <div class="decision-actions">
        <button id="approveBtn" class="btn btn-success" type="button">${isHospital ? 'Approve Hospital & Activate Admin' : 'Approve Driver'}</button>
        <button id="rejectBtn" class="btn btn-danger" type="button">Reject with Reason</button>
        ${item.record_id ? '<button id="appealReqBtn" class="btn btn-warning" type="button">Request Corrected Docs</button>' : ''}
      </div>
    </div>
  `;

  el('approveBtn').addEventListener('click', () => handleDecision(item, 'approved'));
  el('rejectBtn').addEventListener('click', () => handleDecision(item, 'rejected'));
  const appealReqBtn = el('appealReqBtn');
  if (appealReqBtn) appealReqBtn.addEventListener('click', () => handleDecision(item, 'appeal_requested'));
}

async function handleDecision(item, decision) {
  const note = (el('decisionNoteInput')?.value || '').trim();
  if ((decision === 'rejected' || decision === 'appeal_requested') && note.length < 3) {
    showBanner('error', 'Enter a clear reason (at least 3 characters) before rejecting or requesting updated documents.');
    return;
  }
  state.busy = true;
  showBanner('', '');
  try {
    if (item.record_id) {
      await apiRequest(`/api/v1/admin/verification/${encodeURIComponent(item.record_id)}/decide`, {
        method: 'POST',
        body: JSON.stringify({ decision, note: note || null }),
      });
    } else if (item.application_id) {
      await apiRequest(`/api/v1/admin/applications/${encodeURIComponent(item.application_id)}/decide`, {
        method: 'POST',
        body: JSON.stringify({ decision, note: note || null }),
      });
    } else {
      throw new Error('Missing both record_id and application_id.');
    }

    const entityLabel = item.hospital_name || item.applicant_name;
    showBanner(
      'success',
      decision === 'approved'
        ? item.subject_type === 'hospital'
          ? `Approved ${entityLabel}. Hospital marked verified, administrator membership activated, and audit log recorded.`
          : `Approved ${entityLabel}. Role granted, driver verified, and verification record updated. Refresh or check Driver App.`
        : `Updated ${entityLabel} with decision: ${decision}.`,
    );
    await loadQueue();
  } catch (err) {
    showBanner('error', err.message || 'Verification decision failed.');
  } finally {
    state.busy = false;
  }
}

function renderOverview() {
  const ov = state.overview;
  if (!ov) return;
  const s = summarizeOverview(ov);
  el('opsSummaryGrid').innerHTML = `
    <div class="ops-kpi"><div class="kv-label">Pending Verifications</div><div class="ops-kpi-num">${s.pendingVerifications}</div></div>
    <div class="ops-kpi"><div class="kv-label">Hospitals (Verified / Accepting)</div><div class="ops-kpi-num">${s.verifiedHospitals} / ${s.acceptingHospitals}</div></div>
    <div class="ops-kpi"><div class="kv-label">Drivers (Online / Total / Susp.)</div><div class="ops-kpi-num">${s.onlineDrivers} / ${s.totalDrivers} / ${s.suspendedDrivers}</div></div>
    <div class="ops-kpi"><div class="kv-label">Active Emergencies / Trips</div><div class="ops-kpi-num">${s.activeEmergencies} / ${s.activeTrips}</div></div>
  `;

  const hospitals = Array.isArray(ov.hospitals) ? ov.hospitals : [];
  el('opsHospitalsList').innerHTML = hospitals.length === 0
    ? '<div class="empty-state">No hospital records found.</div>'
    : hospitals.map((h) => `
      <div class="ops-row">
        <div>
          <strong>${escapeHtml(h.name)}</strong> ${h.is_demo ? '<span class="pill pill-pending">DEMO</span>' : ''}
          <div class="muted">${escapeHtml(h.city || '—')} · Avail Beds: ${Number(h.total_available_beds || 0)} · Doctors: ${Number(h.doctors_available || 0)}</div>
        </div>
        <div style="display:flex;gap:6px;align-items:center;">
          <span class="${pillClass(h.verification_status)}">${escapeHtml(h.verification_status)}</span>
          <span class="${pillClass(h.is_accepting_emergencies ? 'accepting' : 'pending')}">${h.is_accepting_emergencies ? 'ACCEPTING' : escapeHtml(h.acceptance_status || 'unconfirmed').toUpperCase()}</span>
        </div>
      </div>
    `).join('');

  const drivers = Array.isArray(ov.drivers) ? ov.drivers : [];
  el('opsDriversList').innerHTML = drivers.length === 0
    ? '<div class="empty-state">No registered driver profiles found.</div>'
    : drivers.map((d) => `
      <div class="ops-row">
        <div>
          <strong>${escapeHtml(d.full_name)}</strong> · ${escapeHtml(d.ambulance_registration || '—')} (${escapeHtml(d.ambulance_type || 'BLS')})
          <div class="muted">
            ${d.is_online ? 'Online' : 'Offline'} · Ver: ${escapeHtml(d.verification_status || 'pending')}
            ${d.latitude != null && d.longitude != null ? ` · GPS (${escapeHtml(d.location_source || 'demo')}): ${Number(d.latitude).toFixed(4)}, ${Number(d.longitude).toFixed(4)}` : ''}
            ${d.suspended_reason ? ` · Reason: ${escapeHtml(d.suspended_reason)}` : ''}
          </div>
        </div>
        <div style="display:flex;gap:6px;align-items:center;">
          <span class="${pillClass(d.is_suspended ? 'suspended' : d.verification_status)}">${d.is_suspended ? 'SUSPENDED' : escapeHtml(d.verification_status || 'pending')}</span>
          <button type="button" class="btn btn-sm ${d.is_suspended ? 'btn-success' : 'btn-danger'}" data-toggle-suspend="${escapeHtml(d.user_id)}" data-suspend-next="${d.is_suspended ? 'false' : 'true'}">
            ${d.is_suspended ? 'Reactivate' : 'Suspend'}
          </button>
        </div>
      </div>
    `).join('');

  for (const btn of el('opsDriversList').querySelectorAll('[data-toggle-suspend]')) {
    btn.addEventListener('click', async () => {
      const driverId = btn.getAttribute('data-toggle-suspend');
      const suspendNext = btn.getAttribute('data-suspend-next') === 'true';
      let reason = null;
      if (suspendNext) {
        reason = window.prompt('Enter suspension reason (minimum 3 characters):', 'Admin safety compliance hold');
        if (reason === null) return;
      }
      const check = validateSuspensionReason(suspendNext, reason);
      if (!check.valid) {
        showBanner('error', check.error);
        return;
      }
      btn.disabled = true;
      try {
        await apiRequest(`/api/v1/admin/drivers/${encodeURIComponent(driverId)}/suspension`, {
          method: 'POST',
          body: JSON.stringify({ is_suspended: suspendNext, reason: check.reason }),
        });
        showBanner('success', suspendNext ? 'Driver account suspended and taken offline.' : 'Driver account reactivated.');
        await loadOverview();
      } catch (err) {
        btn.disabled = false;
        showBanner('error', err.message || 'Unable to update driver status.');
      }
    });
  }

  const emergencies = Array.isArray(ov.emergencies) ? ov.emergencies : [];
  el('opsEmergenciesList').innerHTML = emergencies.length === 0
    ? '<div class="empty-state">No emergency requests recorded yet.</div>'
    : emergencies.map((em) => `
      <div class="ops-row">
        <div>
          <strong>${escapeHtml(em.reference || em.id)}</strong> · ${escapeHtml(em.emergency_type)} (${escapeHtml(em.priority)})
          <div class="muted">${escapeHtml(em.pickup_address || '—')} · Driver: ${escapeHtml(em.driver_name || 'Unassigned')} · Hospital: ${escapeHtml(em.hospital_name || 'Pending')}${em.eta_minutes ? ` · ETA ${em.eta_minutes}m` : ''}</div>
        </div>
        <div style="display:flex;gap:6px;align-items:center;">
          <span class="pill pill-pending">${escapeHtml(em.status)}</span>
          ${em.trip_status ? `<span class="pill pill-approved">${escapeHtml(em.trip_status)}</span>` : ''}
        </div>
      </div>
    `).join('');
}

function stopRealtimeMonitor() {
  if (state.monitorTimer) {
    clearInterval(state.monitorTimer);
    state.monitorTimer = null;
  }
  if (state.monitorWs) {
    try {
      state.monitorWs.close();
    } catch {
      // ignore
    }
    state.monitorWs = null;
  }
}

function startRealtimeMonitor() {
  if (!state.session?.access_token) return;
  if (!state.monitorTimer) {
    state.monitorTimer = setInterval(() => {
      void refreshActiveView();
    }, 15000);
  }
  if (state.monitorWs || typeof WebSocket === 'undefined') return;
  const wsUrl = buildMonitorWsUrl(state.config.apiUrl, state.session.access_token);
  if (!wsUrl) return;
  try {
    const ws = new WebSocket(wsUrl);
    ws.onmessage = () => {
      void refreshActiveView();
    };
    ws.onclose = () => {
      state.monitorWs = null;
    };
    ws.onerror = () => {};
    state.monitorWs = ws;
  } catch {
    state.monitorWs = null;
  }
}

function renderAuditLogs() {
  const container = el('auditList');
  if (!state.auditLogs.length) {
    container.innerHTML = '<div class="empty-state">No audit logs found.</div>';
    return;
  }
  container.innerHTML = state.auditLogs
    .map((l) => `
      <div class="audit-row">
        <strong>${escapeHtml(l.action)}</strong> · ${escapeHtml(l.actor_role)} · ${escapeHtml(l.resource_type)} (${escapeHtml(l.resource_id || '—')})
        <div class="muted">${escapeHtml(l.created_at)} — ${escapeHtml(JSON.stringify(l.details || {}))}</div>
      </div>
    `)
    .join('');
}

async function refreshActiveView(throwOnError = false) {
  if (!state.session?.access_token) return;
  showBanner('', '');
  try {
    if (state.activeView === 'audit') {
      await loadAuditLogs();
    } else if (state.activeView === 'ops') {
      await loadOverview();
    } else {
      await loadQueue();
    }
  } catch (err) {
    const msg =
      err.status === 401 || err.status === 403
        ? `${err.message} — Only accounts with 'admin' in public.user_roles are permitted.`
        : (err.message || 'Failed to load admin data.');
    if (throwOnError) {
      const wrapped = new Error(msg);
      wrapped.status = err.status;
      throw wrapped;
    }
    showBanner('error', msg);
  }
}

async function init() {
  try {
    const cfg = await fetch('/config.json').then((r) => r.json());
    state.config = { ...state.config, ...cfg };
  } catch {
    // ignore
  }
  el('apiUrlInput').value = state.config.apiUrl || 'http://127.0.0.1:8000';
  el('supabaseUrlInput').value = state.config.supabaseUrl || '';
  el('supabaseKeyInput').value = state.config.supabaseAnonKey || '';

  state.session = loadSavedSession();
  if (state.session) {
    try {
      await refreshActiveView(true);
      renderAuthState();
    } catch (err) {
      saveSession(null);
      renderAuthState();
      showLoginError(err.message || 'Saved session expired or lacks admin privileges.');
    }
  } else {
    renderAuthState();
  }

  el('loginForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    showBanner('', '');
    showLoginError('');
    state.config.apiUrl = (el('apiUrlInput').value.trim() || state.config.apiUrl).replace(/\/+$/, '');
    state.config.supabaseUrl = (el('supabaseUrlInput').value.trim() || state.config.supabaseUrl).replace(/\/+$/, '');
    state.config.supabaseAnonKey = el('supabaseKeyInput').value.trim() || state.config.supabaseAnonKey;

    const btn = el('loginSubmitBtn');
    btn.disabled = true;
    btn.textContent = 'Signing In...';
    try {
      await signInAdmin(el('emailInput').value.trim(), el('passwordInput').value);
      // Verify admin role against FastAPI + PostgreSQL RLS before entering the dashboard
      await refreshActiveView(true);
      renderAuthState();
    } catch (err) {
      saveSession(null);
      renderAuthState();
      const errMsg = err.message || 'Sign in failed.';
      showLoginError(errMsg);
      showBanner('error', errMsg);
    } finally {
      btn.disabled = false;
      btn.textContent = 'Sign In as Admin';
    }
  });

  el('signOutBtn').addEventListener('click', () => {
    saveSession(null);
    state.items = [];
    state.selectedKey = null;
    renderAuthState();
    showBanner('', '');
  });

  el('refreshBtn').addEventListener('click', () => refreshActiveView());

  el('navQueueBtn').addEventListener('click', () => {
    state.activeView = 'queue';
    el('navQueueBtn').classList.add('active');
    el('navOpsBtn')?.classList.remove('active');
    el('navAuditBtn').classList.remove('active');
    renderAuthState();
    void refreshActiveView();
  });

  el('navOpsBtn')?.addEventListener('click', () => {
    state.activeView = 'ops';
    el('navOpsBtn').classList.add('active');
    el('navQueueBtn').classList.remove('active');
    el('navAuditBtn').classList.remove('active');
    renderAuthState();
    void refreshActiveView();
  });

  el('navAuditBtn').addEventListener('click', () => {
    state.activeView = 'audit';
    el('navAuditBtn').classList.add('active');
    el('navOpsBtn')?.classList.remove('active');
    el('navQueueBtn').classList.remove('active');
    renderAuthState();
    void refreshActiveView();
  });

  for (const chip of document.querySelectorAll('.filter-chip')) {
    chip.addEventListener('click', () => {
      if (chip.classList.contains('subject-chip')) {
        for (const c of document.querySelectorAll('.subject-chip')) c.classList.remove('active');
        chip.classList.add('active');
        state.subjectFilter = chip.getAttribute('data-subject') ?? '';
        renderQueue();
        renderDetail();
        return;
      }
      for (const c of document.querySelectorAll('.filter-chip:not(.subject-chip)')) c.classList.remove('active');
      chip.classList.add('active');
      state.outcomeFilter = chip.getAttribute('data-outcome') ?? '';
      void refreshActiveView();
    });
  }
}

void init();
