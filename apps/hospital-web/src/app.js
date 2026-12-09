import { HospitalApiClient, HospitalLiveFeed } from './api.js';
import {
  renderBedStatusChartHtml,
  renderEmergencyBreakdownHtml,
  renderIcuDonutSvg,
  renderTrackingMapSvg,
} from './charts.js';
import {
  BED_CATEGORIES,
  EMERGENCY_TYPE_LABELS,
  EQUIPMENT_CATEGORIES,
  HOSPITAL_TYPES,
  MAINTENANCE_ACTIONS,
  adjustBedDraftField,
  buildBedDraftFromCapacity,
  buildBedTilesForCategory,
  buildPreparationDraft,
  buildRegistrationPayload,
  canEnterHospitalDashboard,
  classifyRegistrationStatus,
  computeCapacityStatsFromCapacity,
  evaluateHospitalReadinessPrerequisites,
  formatLocationBadge,
  getHospitalRoleCapabilities,
  getNextAdmissionActions,
  getResendCooldownRemainingSeconds,
  haversineKm,
  inferRequiredResources,
  isTrackingStale,
  maskEmailAddress,
  normalizeDashboardData,
  sanitizeTelHref,
  summarizeMedicalFieldState,
  validateBedPayload,
  validateEquipmentPayload,
  validateOtpCode,
  validateRegistrationStep1,
  validateRegistrationStep2,
  validateRegistrationStep3,
} from './state.js';

const STORAGE_SESSION = 'lifesaver_hospital_session_v1';
const STORAGE_CONFIG = 'lifesaver_hospital_config_v1';

const state = {
  config: { supabaseUrl: '', supabaseAnonKey: '', apiUrl: 'http://127.0.0.1:8000' },
  session: null,
  authMode: 'login', // 'login' | 'loading' | 'register' | 'verify_otp' | 'status' | 'portal'
  authFlowSeq: 0,
  otpEmail: '',
  otpCooldownUntil: 0,
  otpCooldownTimer: null,
  dirtyBeds: false,
  dirtyReadiness: false,
  regStep: 1,
  regDraft: {
    hospital_name: '',
    hospital_type: 'multi_specialty',
    address: '',
    city: '',
    state: '',
    pin_code: '',
    latitude: '',
    longitude: '',
    official_phone: '',
    official_email: '',
    website: '',
    registration_number: '',
    issuing_authority: '',
    registration_valid_until: '',
    certificate_doc_ref: '',
    authority_letter_doc_ref: '',
    admin_full_name: '',
    admin_email: '',
    admin_mobile: '',
    password: '',
    confirm_password: '',
    confirmed_accurate: false,
  },
  regStatusRecord: null,
  regStatusLastCheckedAt: null,
  regStatusError: '',
  regStatusInfo: '',
  dashboard: null,
  activeTab: 'overview',
  requestFilter: 'pending',
  bedTab: 'all',
  equipmentTab: 'inventory',
  selectedTripId: null,
  selectedRequestId: null,
  intakeState: {
    emergencyId: null,
    loading: false,
    error: '',
    data: null,
    subTab: 'all',
    lastFetchedAt: null,
  },
  realtimeMode: 'polling',
  bedDraft: null,
  readinessDraft: null,
};

function esc(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function fmtTime(iso) {
  if (!iso) return 'Not updated yet';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return String(iso);
  return d.toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
}

function toast(message, tone = 'info') {
  const root = document.getElementById('toastRoot');
  const el = document.createElement('div');
  el.className = `toast ${tone}`;
  el.textContent = message;
  root.appendChild(el);
  setTimeout(() => el.remove(), 4200);
}

function showBanner(message, tone = 'info') {
  const el = document.getElementById('globalBanner');
  if (!message) {
    el.classList.add('hidden');
    el.textContent = '';
    return;
  }
  el.className = `inline-alert ${tone}`;
  el.textContent = message;
}

function saveSession(session) {
  state.session = session;
  // Clear any legacy localStorage token so stale sessions from old tabs never auto-redirect into portal.
  try {
    localStorage.removeItem(STORAGE_SESSION);
  } catch {
    // ignore storage errors
  }
  try {
    if (session) sessionStorage.setItem(STORAGE_SESSION, JSON.stringify(session));
    else sessionStorage.removeItem(STORAGE_SESSION);
  } catch {
    // ignore storage errors
  }
}

function loadConfigAndSession() {
  try {
    const savedCfg = JSON.parse(localStorage.getItem(STORAGE_CONFIG) || 'null');
    if (savedCfg) state.config = { ...state.config, ...savedCfg };
  } catch {
    // ignore storage parse failure
  }
  try {
    localStorage.removeItem(STORAGE_SESSION);
    state.session = JSON.parse(sessionStorage.getItem(STORAGE_SESSION) || 'null');
  } catch {
    state.session = null;
  }
}

const api = new HospitalApiClient(
  () => state.config,
  () => state.session,
  (updated) => saveSession(updated),
);

const liveFeed = new HospitalLiveFeed(
  () => state.config,
  () => state.session?.accessToken || null,
  (evt) => {
    if (state.authMode !== 'portal' || !state.session?.accessToken || !state.dashboard?.hospital?.id) {
      return;
    }
    if (evt?.event && evt.event !== 'poll_tick') {
      toast('Live update received from coordination backend.', 'info');
    }
    refreshDashboard(true, false);
  },
  (mode) => {
    state.realtimeMode = mode;
    const pill = document.getElementById('syncPill');
    if (pill) {
      pill.className = `sync-pill ${mode}`;
      pill.textContent = mode === 'live_ws' ? 'Live WebSocket Connected' : '15s Auto-Refresh Active';
    }
  },
);

function syncBedDraftFromDashboard(force = false) {
  if (!force && state.dirtyBeds && state.bedDraft) return;
  const c = state.dashboard?.capacity;
  if (!c) return;
  state.bedDraft = buildBedDraftFromCapacity(c);
}

function syncReadinessDraftFromDashboard(force = false) {
  if (!force && state.dirtyReadiness && state.readinessDraft) return;
  const r = state.dashboard?.readiness;
  if (!r) return;
  if (!state.readinessDraft || force) {
    state.readinessDraft = {
      ed_available: Boolean(r.ed_available),
      doctors_available: Number(r.doctors_available ?? 0),
      nurses_available: Number(r.nurses_available ?? 0),
      icu_ready: Boolean(r.icu_ready),
      oxygen_ready: Boolean(r.oxygen_ready),
      equipment_ready: Boolean(r.equipment_ready),
      temporary_overload: Boolean(r.temporary_overload),
      acceptance_status: r.acceptance_status === 'unconfirmed' ? 'accepting' : (r.acceptance_status || 'accepting'),
      notes: r.notes || '',
    };
  }
}

async function refreshDashboard(quiet = false, allowPortalEntry = false) {
  if (!state.session?.accessToken) return;
  if (!allowPortalEntry && state.authMode !== 'portal') return;
  const reqSeq = state.authFlowSeq;

  try {
    const raw = await api.getDashboard();
    // Abort stale response if user navigated to Register / Sign Out / Status while request was in flight
    if (reqSeq !== state.authFlowSeq) return;
    if (!allowPortalEntry && state.authMode !== 'portal') return;

    const data = normalizeDashboardData(raw);
    if (!canEnterHospitalDashboard(data)) {
      try {
        const regStatus = await api.getRegistrationStatus();
        if (reqSeq !== state.authFlowSeq) return;
        state.regStatusRecord = regStatus;
        setAuthMode('status');
      } catch {
        signOut('Access denied: only active staff of a verified hospital may open this portal.');
      }
      return;
    }

    state.dashboard = data;
    state.authMode = 'portal';
    syncBedDraftFromDashboard(false);
    syncReadinessDraftFromDashboard(!state.readinessDraft);
    if (!state.selectedTripId && data.incoming_trips?.length) {
      state.selectedTripId = data.incoming_trips[0].emergency_id;
    }
    if (data.hospital?.id) {
      liveFeed.start(data.hospital.id);
    }
    showBanner('');

    // Preserve active edits or open modal on background 15s polling; still refresh badges & sidebar
    const modalOpen = !document.getElementById('modalBackdrop').classList.contains('hidden');
    const editingForm =
      quiet &&
      ((state.activeTab === 'beds' && state.dirtyBeds) ||
        (state.activeTab === 'readiness' && state.dirtyReadiness) ||
        modalOpen);
    if (editingForm) {
      renderTopAndSidebar();
    } else {
      renderPortal();
    }
    if (
      state.activeTab === 'requests' &&
      state.requestFilter === 'accepted' &&
      state.selectedRequestId
    ) {
      const stillAccepted = (data.requests || []).some(
        (r) => r.emergency_id === state.selectedRequestId && (r.response_status === 'accepted' || r.is_selected),
      );
      if (stillAccepted) {
        void loadPatientIntake(state.selectedRequestId, true);
      }
    }
  } catch (err) {
    if (reqSeq !== state.authFlowSeq) return;
    if (err.status === 401) {
      signOut('Session expired. Please sign in again.');
      return;
    }
    if (err.status === 403) {
      try {
        const regStatus = await api.getRegistrationStatus();
        if (reqSeq !== state.authFlowSeq) return;
        state.regStatusRecord = regStatus;
        setAuthMode('status');
        return;
      } catch {
        signOut('Access denied: your account is not an approved hospital staff member.');
        return;
      }
    }
    if (state.authMode === 'loading') {
      signOut(err.message || 'Could not reach LifeSaver API to verify your session.');
      return;
    }
    if (!quiet) {
      showBanner(err.message || 'Unable to refresh hospital dashboard.', 'error');
      toast(err.message || 'Unable to refresh hospital dashboard.', 'error');
    }
  }
}

function clearOtpCooldownTimer() {
  if (state.otpCooldownTimer) {
    clearInterval(state.otpCooldownTimer);
    state.otpCooldownTimer = null;
  }
}

function startOtpVerifyFlow(email, startCooldown = true) {
  state.otpEmail = String(email || '').trim().toLowerCase();
  if (startCooldown) {
    state.otpCooldownUntil = Date.now() + 60_000;
  }
  setAuthMode('verify_otp');
}

function setAuthMode(mode) {
  state.authFlowSeq += 1;
  state.authMode = mode;
  if (mode !== 'portal') {
    liveFeed.stop();
  }
  if (mode !== 'verify_otp') {
    clearOtpCooldownTimer();
  }
  document.getElementById('portalShell').classList.add('hidden');
  document.getElementById('authScreen').classList.remove('hidden');
  document.getElementById('sessionLoadingView')?.classList.toggle('hidden', mode !== 'loading');
  document.getElementById('loginView').classList.toggle('hidden', mode !== 'login');
  document.getElementById('registerView').classList.toggle('hidden', mode !== 'register');
  document.getElementById('verifyOtpView')?.classList.toggle('hidden', mode !== 'verify_otp');
  document.getElementById('regStatusView').classList.toggle('hidden', mode !== 'status');
  if (mode === 'register') renderRegisterWizard();
  if (mode === 'verify_otp') renderVerifyOtpPage();
  if (mode === 'status') renderRegStatusPage();
}

function signOut(message = '') {
  clearOtpCooldownTimer();
  state.dashboard = null;
  state.bedDraft = null;
  state.readinessDraft = null;
  state.selectedTripId = null;
  state.selectedRequestId = null;
  state.intakeState = { emergencyId: null, loading: false, error: '', data: null, subTab: 'all', lastFetchedAt: null };
  state.dirtyBeds = false;
  state.dirtyReadiness = false;
  state.otpEmail = '';
  state.otpCooldownUntil = 0;
  state.regStatusRecord = null;
  state.regStatusLastCheckedAt = null;
  state.regStatusError = '';
  state.regStatusInfo = '';
  saveSession(null);
  setAuthMode('login');
  const authErr = document.getElementById('authError');
  if (message) {
    authErr.textContent = message;
    authErr.classList.remove('hidden');
  } else {
    authErr.classList.add('hidden');
  }
}

function openModal(html) {
  const backdrop = document.getElementById('modalBackdrop');
  const card = document.getElementById('modalCard');
  card.innerHTML = html;
  backdrop.classList.remove('hidden');
}

function closeModal() {
  document.getElementById('modalBackdrop').classList.add('hidden');
  document.getElementById('modalCard').innerHTML = '';
}

function caps() {
  const staff = state.dashboard?.staff;
  return getHospitalRoleCapabilities(staff?.staff_role, staff?.can_manage_availability);
}

function renderTopAndSidebar() {
  const d = state.dashboard;
  if (!d) return;
  const h = d.hospital || {};
  const s = d.staff || {};
  const st = d.stats || {};

  document.getElementById('hospitalHeadline').textContent = h.name || 'Hospital Operations';
  document.getElementById('hospitalSubline').innerHTML = `
    <span class="pill ${h.verification_status === 'verified' ? 'emerald' : 'amber'}">${esc((h.verification_status || 'pending').toUpperCase())}</span>
    ${h.is_demo ? '<span class="pill navy">DEMO HOSPITAL</span>' : ''}
    <span>${esc(h.city || h.address || '')}</span>
    <span>• Last bed update: ${esc(fmtTime(d.capacity?.updated_at))}</span>
  `;

  document.getElementById('sidebarStaffCard').innerHTML = `
    <strong>${esc(s.full_name || 'Hospital Staff')}</strong>
    <div class="muted">${esc(s.designation || s.staff_role)}</div>
    <span class="pill navy" style="margin-top:6px;">${esc(s.staff_role || 'staff')}</span>
  `;

  const reqBadge = document.getElementById('navBadgeRequests');
  const pendingCount = Number(st.pending_requests || 0);
  reqBadge.textContent = String(pendingCount);
  reqBadge.classList.toggle('hidden', pendingCount <= 0);

  const incBadge = document.getElementById('navBadgeIncoming');
  const activeInc = Number(st.active_incoming || 0);
  incBadge.textContent = String(activeInc);
  incBadge.classList.toggle('hidden', activeInc <= 0);

  const unread = (d.notifications || []).filter((n) => !n.read_at).length;
  const nBadge = document.getElementById('notifBadge');
  nBadge.textContent = String(unread);
  nBadge.classList.toggle('hidden', unread <= 0);

  document.querySelectorAll('.nav-btn[data-tab]').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.tab === state.activeTab);
  });
}

function renderStatusHeroStrip() {
  const d = state.dashboard;
  const h = d.hospital;
  const r = d.readiness;
  const permissions = caps();
  const accepting = Boolean(h.is_accepting_emergencies);
  const prereqs = evaluateHospitalReadinessPrerequisites(h, r, d.capacity, d.equipment);

  return `
    <div class="status-hero-bar ${accepting ? '' : 'diverting'}">
      <div>
        <div class="status-hero-title">
          Emergency Status: ${accepting ? 'Ready to Receive Emergencies' : 'Not Accepting New Dispatches'}
        </div>
        <div class="status-hero-sub">
          Readiness: <strong>${esc((r?.acceptance_status || 'unconfirmed').toUpperCase())}</strong> •
          ${
            prereqs.readyToEnable
              ? 'All clinical readiness requirements confirmed — eligible for Citizen &amp; Driver routing'
              : `Missing ${prereqs.missing.length} requirement${prereqs.missing.length === 1 ? '' : 's'}: ${prereqs.missing.map(esc).join(' • ')}`
          }
        </div>
      </div>
      <div class="req-actions">
        <button id="toggleAcceptingBtn" class="btn ${accepting ? 'btn-outline' : 'btn-emerald'}" type="button"
          ${permissions.canToggleAccepting ? '' : 'disabled title="Requires hospital_admin or authorized emergency_coordinator"'}>
          ${accepting ? 'Switch to Diverting' : 'Enable Ready to Receive'}
        </button>
      </div>
    </div>
  `;
}

function renderOverviewTab() {
  const d = state.dashboard;
  const st = d.stats || {};
  const cap = d.capacity || {};
  const pendingReqs = (d.requests || []).filter((r) => r.response_status === 'notified' || r.response_status === 'reviewing');
  const activeTrips = (d.incoming_trips || []).filter((t) => t.request_status !== 'completed' && t.request_status !== 'cancelled');

  return `
    ${renderStatusHeroStrip()}

    <section class="kpi-grid">
      <div class="card kpi-card">
        <div>
          <div class="kpi-label">Total Beds</div>
          <div class="kpi-value">${Number(st.total_beds || 0)}</div>
          <div class="kpi-foot">${Number(st.occupied_beds || 0)} occupied • ${Number(st.unavailable_beds || 0)} unavailable</div>
        </div>
      </div>

      <div class="card kpi-card">
        <div>
          <div class="kpi-label">Available Now</div>
          <div class="kpi-value txt-emerald">${Number(st.available_beds || 0)}</div>
          <div class="kpi-foot">ER: <strong>${Number(cap.emergency_available || 0)}</strong> • ICU: <strong>${Number(cap.icu_available || 0)}</strong></div>
        </div>
      </div>

      <div class="card kpi-card">
        <div>
          <div class="kpi-label">ICU Occupancy</div>
          <div class="kpi-value">${Number(st.icu_utilization_pct || 0)}%</div>
          <div class="kpi-foot">${Number(cap.icu_available || 0)} ICU open of ${Number(cap.icu_total || 0)}</div>
        </div>
        ${renderIcuDonutSvg(st.icu_utilization_pct, cap.icu_occupied || 0, cap.icu_total || 0)}
      </div>

      <div class="card kpi-card">
        <div>
          <div class="kpi-label">Incoming Ambulances</div>
          <div class="kpi-value txt-crimson">${Number(st.active_incoming || 0)}</div>
          <div class="kpi-foot">${st.avg_eta_minutes != null ? `Avg ETA ${st.avg_eta_minutes} min` : 'No active inbound ETA'}</div>
        </div>
      </div>
    </section>

    <section class="grid-2">
      <div class="card">
        <div class="card-head">
          <h2>Urgent Incoming Requests (${pendingReqs.length})</h2>
          <button class="btn btn-outline btn-sm" data-goto="requests" type="button">Open Queue</button>
        </div>
        ${
          pendingReqs.length === 0
            ? `<div class="empty-inline">No unconfirmed requests waiting right now. Incoming dispatches appear here automatically.</div>`
            : `<div class="list-stack">${pendingReqs.slice(0, 3).map((r) => renderRequestCardHtml(r, true)).join('')}</div>`
        }
      </div>

      <div class="card">
        <div class="card-head">
          <h2>Live Ambulance Map (${activeTrips.length} active)</h2>
          <button class="btn btn-outline btn-sm" data-goto="tracking" type="button">Full Tracker</button>
        </div>
        ${renderTrackingMapSvg(d.hospital, d.incoming_trips, state.selectedTripId)}
        <div class="muted" style="margin-top:8px;">
          Coordinates show each incoming unit's latest reported location with explicit <code>Live Device GPS</code> or <code>Demo Simulated GPS</code> labelling.
        </div>
      </div>
    </section>

    <section class="grid-equal">
      <div class="card">
        <div class="card-head">
          <h2>Bed Status Across Wards</h2>
          <button class="btn btn-outline btn-sm" data-goto="beds" type="button">Edit Beds</button>
        </div>
        ${renderBedStatusChartHtml(cap)}
      </div>

      <div class="card">
        <div class="card-head">
          <h2>Medical Equipment Availability</h2>
          <button class="btn btn-outline btn-sm" data-goto="equipment" type="button">Manage Inventory</button>
        </div>
        ${renderEquipmentBarsHtml(d.equipment || [])}
      </div>
    </section>

    <section class="card">
      <div class="card-head">
        <h2>Dispatched Emergency Breakdown (Verified DB Records)</h2>
        <span class="pill navy">${Number(st.total_requests || 0)} Total Requests Logged</span>
      </div>
      ${renderEmergencyBreakdownHtml(st.emergency_type_counts || {})}
    </section>
  `;
}

function renderEquipmentBarsHtml(items) {
  if (!items.length) return `<div class="empty-inline">No hospital equipment recorded yet.</div>`;
  return `
    <div class="bar-chart-list">
      ${items
        .slice(0, 6)
        .map((e) => {
          const total = Math.max(1, Number(e.total_qty || 0));
          const avPct = Math.round((Number(e.available_qty || 0) / total) * 100);
          const usePct = Math.round((Number(e.in_use_qty || 0) / total) * 100);
          return `
            <div class="bar-row">
              <div class="bar-head">
                <span class="bar-label">${esc(e.name)}</span>
                <span class="bar-counts"><strong>${e.available_qty}</strong> avail / ${e.total_qty} total (${esc(e.status.replace(/_/g, ' '))})</span>
              </div>
              <div class="stacked-track">
                <span class="seg seg-avail" style="width:${avPct}%"></span>
                <span class="seg seg-navy" style="width:${usePct}%"></span>
              </div>
            </div>
          `;
        })
        .join('')}
    </div>
  `;
}

function renderRequestCardHtml(r, compact = false) {
  const permissions = caps();
  const isPending = r.response_status === 'notified' || r.response_status === 'reviewing';
  const prioClass = r.priority === 'critical' ? 'crimson' : r.priority === 'high' ? 'amber' : 'navy';
  const resources = inferRequiredResources(r);

  return `
    <article class="request-card ${r.priority === 'critical' ? 'urgent' : ''}">
      <div class="req-top">
        <div>
          <span class="req-ref">${esc(r.reference)}</span>
          <span class="pill ${prioClass}" style="margin-left:8px;">${esc((r.priority || 'medium').toUpperCase())}</span>
          <span class="pill ${r.is_selected ? 'emerald' : 'muted'}" style="margin-left:6px;">
            ${r.is_selected ? 'Confirmed for This Hospital' : esc((r.response_status || 'notified').toUpperCase())}
          </span>
        </div>
        <span class="pill navy">Privacy: Citizen Phone &amp; Street Redacted</span>
      </div>

      <div class="req-meta">
        <div>
          <div class="req-meta-label">Emergency Type</div>
          <div><strong>${esc(EMERGENCY_TYPE_LABELS[r.emergency_type] || r.emergency_type)}</strong></div>
        </div>
        <div>
          <div class="req-meta-label">Patient</div>
          <div><strong>${esc(r.patient_name || 'Patient')}</strong>${r.patient_age != null ? ` (${r.patient_age} yrs)` : ''}</div>
        </div>
        <div>
          <div class="req-meta-label">Location Notice</div>
          <div>${esc(r.pickup_address || 'Area Redacted (Hospital View)')}</div>
        </div>
        <div>
          <div class="req-meta-label">Assigned Unit &amp; ETA</div>
          <div>${r.ambulance_registration ? `${esc(r.ambulance_registration)} (${esc(r.driver_first_name || 'Driver')})` : 'Awaiting driver claim'}${r.eta_minutes != null ? ` • <strong>${r.eta_minutes} min</strong>` : ''}</div>
        </div>
      </div>

      ${r.notes ? `<div class="muted"><strong>Clinical Notes:</strong> ${esc(r.notes)}</div>` : ''}
      ${
        Array.isArray(r.patient_emergency_contacts) && r.patient_emergency_contacts.length
          ? `
            <div class="inline-alert info" style="margin:8px 0 0;">
              <div>
                <strong>Patient Emergency Contacts (Priority Order):</strong>
                <div style="margin-top:4px;display:flex;flex-wrap:wrap;gap:6px 14px;">
                  ${r.patient_emergency_contacts
                    .slice()
                    .sort((a, b) => Number(a.priority_order || 99) - Number(b.priority_order || 99))
                    .map(
                      (c) =>
                        `<span>#${Number(c.priority_order || 1)} ${esc(c.name)} (${esc(c.relationship || 'Contact')}): <strong>${esc(c.phone)}</strong></span>`,
                    )
                    .join('')}
                </div>
              </div>
            </div>
          `
          : ''
      }

      <div class="req-actions">
        ${resources.map((chip) => `<span class="pill muted">${esc(chip)}</span>`).join('')}
        <div style="margin-left:auto; display:flex; gap:8px; flex-wrap:wrap;">
          ${
            isPending
              ? `
                <button class="btn btn-crimson btn-sm" data-accept-req="${esc(r.emergency_id)}" type="button"
                  ${permissions.canRespondRequests ? '' : 'disabled title="Requires hospital_admin or emergency_coordinator"'}>
                  Accept &amp; Prepare
                </button>
                <button class="btn btn-outline btn-sm" data-decline-req="${esc(r.emergency_id)}" type="button"
                  ${permissions.canRespondRequests ? '' : 'disabled title="Requires hospital_admin or emergency_coordinator"'}>
                  Decline / Redirect
                </button>
              `
              : r.is_selected && !compact
                ? `<button class="btn btn-navy btn-sm" data-track-req="${esc(r.emergency_id)}" type="button">Track Incoming Unit</button>`
                : ''
          }
        </div>
      </div>
    </article>
  `;
}

async function loadPatientIntake(emergencyId, quiet = false) {
  if (!emergencyId || !state.session?.accessToken) return;
  const reqSeq = state.authFlowSeq;
  if (!quiet || state.intakeState.emergencyId !== emergencyId) {
    state.intakeState = {
      ...state.intakeState,
      emergencyId,
      loading: true,
      error: '',
      data: state.intakeState.emergencyId === emergencyId ? state.intakeState.data : null,
    };
    if (!quiet && state.activeTab === 'requests') renderPortal();
  }
  try {
    const intake = await api.getEmergencyIntake(emergencyId);
    if (reqSeq !== state.authFlowSeq) return;
    if (state.selectedRequestId !== emergencyId) return;
    state.intakeState = {
      ...state.intakeState,
      emergencyId,
      loading: false,
      error: '',
      data: intake,
      lastFetchedAt: new Date().toISOString(),
    };
    if (state.activeTab === 'requests') {
      const modalOpen = !document.getElementById('modalBackdrop').classList.contains('hidden');
      if (!modalOpen) renderPortal();
    }
  } catch (err) {
    if (reqSeq !== state.authFlowSeq) return;
    state.intakeState = {
      ...state.intakeState,
      emergencyId,
      loading: false,
      error: err.message || 'Unable to load authorized patient intake details.',
    };
    if (!quiet && state.activeTab === 'requests') renderPortal();
  }
}

function initialsOf(name) {
  const parts = String(name || 'P').trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return 'P';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

function renderAcceptedIntakeWorkspaceHtml(selectedReq) {
  const d = state.dashboard;
  const permissions = caps();
  const eid = selectedReq.emergency_id;
  const intakeState = state.intakeState;
  const intake = intakeState.emergencyId === eid ? intakeState.data : null;
  const subTab = intakeState.subTab || 'all';

  const trips = d?.incoming_trips || [];
  const linkedTrip = trips.find((t) => t.emergency_id === eid) || null;
  const merged = {
    ...selectedReq,
    ...(linkedTrip || {}),
    ...(intake || {}),
  };

  const loc = merged.last_known_location || selectedReq.last_known_location || null;
  const locBadge = formatLocationBadge(loc);
  const staleCheck = isTrackingStale(loc);
  const distKm =
    loc?.latitude != null && d?.hospital?.latitude != null
      ? haversineKm(loc.latitude, loc.longitude, d.hospital.latitude, d.hospital.longitude)
      : null;

  const stages = [
    { key: 'incoming', label: 'Hospital Notified / Assigned' },
    { key: 'acknowledged', label: 'Hospital Accepted & Preparing Bay' },
    { key: 'ambulance_arrived', label: 'Ambulance Arrived at Hospital' },
    { key: 'admitted', label: 'Patient Admitted to Ward / ER' },
    { key: 'completed', label: 'Emergency Handoff Completed' },
  ];
  const admKey = merged.admission_status || 'acknowledged';
  const curIdx = Math.max(1, stages.findIndex((s) => s.key === admKey));

  const patient = intake?.patient || {
    full_name: selectedReq.patient_name || 'Patient name not provided',
    mobile: null,
    age: selectedReq.patient_age,
    date_of_birth: null,
    gender: null,
    avatar_url: null,
    address: null,
  };
  const medical = intake?.medical || null;
  const contacts = Array.isArray(intake?.emergency_contacts)
    ? intake.emergency_contacts
    : Array.isArray(selectedReq.patient_emergency_contacts)
      ? selectedReq.patient_emergency_contacts
      : [];
  const prep = intake?.preparation || null;
  const { missingFields } = buildPreparationDraft(intake || { ...selectedReq, patient, medical, emergency_contacts: contacts });
  const prioClass = merged.priority === 'critical' ? 'crimson' : merged.priority === 'high' ? 'amber' : 'navy';
  const prioLabel = merged.priority === 'critical' ? 'URGENT' : merged.priority === 'high' ? 'HIGH PRIORITY' : 'NORMAL';
  const patientTel = permissions.canRespondRequests ? sanitizeTelHref(patient.mobile) : null;

  const showTrackingCol = subTab === 'all' || subTab === 'tracking';
  const showRightCol = subTab === 'all' || subTab === 'patient' || subTab === 'medical' || subTab === 'preparation';
  const showPatientCard = subTab === 'all' || subTab === 'patient';
  const showMedicalCard = subTab === 'all' || subTab === 'medical';
  const showPrepCard = subTab === 'all' || subTab === 'preparation';

  const bgState = summarizeMedicalFieldState(medical, medical?.blood_group);
  const algState = summarizeMedicalFieldState(medical, medical?.allergies);
  const condState = summarizeMedicalFieldState(medical, medical?.chronic_conditions);
  const medsState = summarizeMedicalFieldState(medical, medical?.current_medications);
  const notesState = summarizeMedicalFieldState(medical, medical?.medical_notes);

  const infoStatusText = intakeState.loading && !intake
    ? 'Loading authorized patient intake details...'
    : intake
      ? 'Patient information available — prepare intake before ambulance arrives.'
      : intakeState.error
        ? intakeState.error
        : 'Accepted case active — patient intake ready.';

  return `
    <div class="intake-alert-banner">
      <div class="intake-alert-left">
        <div class="intake-siren-badge">+</div>
        <div>
          <div class="intake-alert-title">
            <span>Emergency Request #${esc(merged.reference || eid.slice(0, 8))}</span>
            <span class="pill ${prioClass}">${esc(prioLabel)}</span>
            <span class="pill emerald">${esc(merged.request_status === 'completed' ? 'Completed' : 'Accepted • In Progress')}</span>
          </div>
          <div class="intake-alert-sub">
            <strong>${esc(EMERGENCY_TYPE_LABELS[merged.emergency_type] || merged.emergency_type)}</strong>
            • ${esc(infoStatusText)}
            • Feed: <strong>${state.realtimeMode === 'live_ws' ? 'Live WebSocket' : '15s Auto-Refresh'}</strong>
            ${intakeState.lastFetchedAt ? `• Synced ${esc(fmtTime(intakeState.lastFetchedAt))}` : ''}
          </div>
        </div>
      </div>

      <div class="req-actions">
        <div class="intake-eta-chip">
          <div class="req-meta-label">Ambulance ETA</div>
          <strong>${merged.eta_minutes != null ? `${merged.eta_minutes} min` : 'Pending'}</strong>
        </div>
        ${
          patientTel && permissions.canRespondRequests
            ? `<a class="btn btn-outline" href="${esc(patientTel)}">Contact Patient</a>`
            : `<button class="btn btn-outline" type="button" disabled title="${permissions.canRespondRequests ? 'No verified contact number available' : 'Staff permission required'}">Contact Patient</button>`
        }
        <button id="openPrepModalBtn" class="btn btn-crimson" type="button"
          ${permissions.canRespondRequests && intake ? '' : 'disabled'}>
          Prepare Patient Registration
        </button>
      </div>
    </div>

    ${intakeState.error ? `<div class="inline-alert error" style="margin-bottom:14px;">${esc(intakeState.error)}</div>` : ''}
    ${
      intake && intake.for_self === false
        ? `<div class="inline-alert warn" style="margin-bottom:14px;">Requested for someone else (<code>for_self = false</code>): account-holder medical history is intentionally excluded to prevent clinical mix-ups.</div>`
        : ''
    }

    <div class="pill-tabs" style="margin-bottom:14px;">
      ${[
        ['all', 'Split Workspace (All)'],
        ['patient', 'Patient & Contacts'],
        ['tracking', 'Live Tracking'],
        ['medical', 'Medical Info'],
        ['preparation', 'Hospital Preparation'],
      ]
        .map(
          ([k, lbl]) =>
            `<button class="tab-pill ${subTab === k ? 'active' : ''}" data-intake-subtab="${k}" type="button">${esc(lbl)}</button>`,
        )
        .join('')}
    </div>

    <div class="intake-split-grid" style="${showTrackingCol && showRightCol ? '' : 'grid-template-columns:1fr;'}">
      ${
        showTrackingCol
          ? `
        <div class="intake-col">
          <div class="card">
            <div class="card-head">
              <div>
                <h2>Live Ambulance Tracking</h2>
                <div class="muted">${esc(staleCheck.reason)}</div>
              </div>
              <span class="pill ${staleCheck.stale ? 'amber' : locBadge.tone === 'success' ? 'emerald' : 'amber'}">
                ${esc(staleCheck.stale ? 'Stale / Awaiting Ping' : locBadge.label)}
              </span>
            </div>

            ${renderTrackingMapSvg(d.hospital, trips.length ? trips : [merged], eid)}

            <div class="req-meta" style="margin-top:12px;">
              <div>
                <div class="req-meta-label">Ambulance Unit</div>
                <div><strong>${esc(merged.ambulance_registration || 'Awaiting Claim')}</strong>${merged.ambulance_type ? ` (${esc(merged.ambulance_type)})` : ''}</div>
              </div>
              <div>
                <div class="req-meta-label">Driver (Authorized View)</div>
                <div><strong>${esc(merged.driver_first_name || 'Awaiting driver')}</strong></div>
              </div>
              <div>
                <div class="req-meta-label">Trip Status</div>
                <div><strong>${esc(merged.driver_status || 'ACCEPTED')}</strong></div>
              </div>
              <div>
                <div class="req-meta-label">Distance &amp; Last Ping</div>
                <div>${distKm != null ? `${distKm} km` : 'Awaiting GPS'} • ${esc(fmtTime(loc?.recorded_at || merged.updated_at))}</div>
              </div>
            </div>

            <div class="timeline">
              ${stages
                .map((st, idx) => {
                  const cls = idx < curIdx || (admKey === 'completed' && idx === curIdx) ? 'done' : idx === curIdx ? 'current' : '';
                  return `<div class="timeline-step ${cls}"><span class="dot"></span><span>${esc(st.label)}</span></div>`;
                })
                .join('')}
            </div>

            ${
              linkedTrip
                ? `<div class="req-actions">
                    ${getNextAdmissionActions(linkedTrip)
                      .map(
                        (act) => `
                      <button class="btn ${act.style === 'primary' ? 'btn-emerald' : 'btn-outline'} btn-sm"
                              data-admission-action="${esc(act.action)}"
                              data-emergency-id="${esc(eid)}"
                              ${permissions.canAdvanceAdmission ? '' : 'disabled'}
                              type="button">${esc(act.label)}</button>`,
                      )
                      .join('')}
                  </div>`
                : `<div class="muted">Driver trip timeline updates automatically as soon as an ambulance unit claims this request.</div>`
            }
          </div>
        </div>
      `
          : ''
      }

      ${
        showRightCol
          ? `
        <div class="intake-col">
          ${
            showPatientCard
              ? `
            <div class="card">
              <div class="card-head">
                <h2>Patient Details</h2>
                <span class="pill ${intake ? 'emerald' : 'muted'}">${intake ? 'Authorized Intake Unlocked' : 'Loading...'}</span>
              </div>
              <div class="patient-hero-row">
                <div class="patient-avatar">
                  ${patient.avatar_url ? `<img src="${esc(patient.avatar_url)}" alt="Patient photo" />` : esc(initialsOf(patient.full_name))}
                </div>
                <div style="flex:1;min-width:0;">
                  <div style="font-size:1.12rem;font-weight:800;color:var(--navy);">${esc(patient.full_name || 'Patient name not provided')}</div>
                  <div class="muted" style="margin-top:2px;">
                    ${patient.age != null ? `${esc(patient.age)} yrs` : 'Age not provided'}
                    ${patient.date_of_birth ? ` • DOB: ${esc(patient.date_of_birth)}` : ''}
                    ${patient.gender ? ` • ${esc(patient.gender.replace(/_/g, ' '))}` : ' • Gender not provided'}
                  </div>
                  <div style="margin-top:6px;font-size:0.86rem;">
                    <strong>Mobile:</strong> ${patient.mobile ? esc(patient.mobile) : '<span class="muted">Not provided</span>'}
                  </div>
                </div>
              </div>
              <div class="kv-grid" style="margin-top:12px;">
                <div class="kv-box">
                  <div class="req-meta-label">Residential Address</div>
                  <div class="val">${patient.address ? esc(patient.address) : '<span class="muted">Not provided by citizen</span>'}</div>
                </div>
                <div class="kv-box">
                  <div class="req-meta-label">Incident Pickup Location</div>
                  <div class="val">${merged.incident_address ? esc(merged.incident_address) : '<span class="muted">Unavailable</span>'}</div>
                </div>
              </div>
            </div>

            <div class="card">
              <div class="card-head">
                <h2>Emergency Contacts (ICE)</h2>
                <span class="pill navy">${contacts.length} Contact${contacts.length === 1 ? '' : 's'}</span>
              </div>
              ${
                intake && intake.for_self === false
                  ? `<div class="muted" style="margin-bottom:8px;font-size:0.8rem;">Emergency contacts from the requesting citizen's account profile.</div>`
                  : ''
              }
              ${
                contacts.length === 0
                  ? `<div class="empty-inline">No emergency contacts saved on this citizen's profile.</div>`
                  : `<div class="list-stack" style="gap:10px;">
                      ${contacts
                        .slice()
                        .sort((a, b) => Number(a.priority_order || 99) - Number(b.priority_order || 99))
                        .map((c) => {
                          const cTel = permissions.canRespondRequests ? sanitizeTelHref(c.phone) : null;
                          return `
                            <div class="ice-row">
                              <div>
                                <div><strong>#${Number(c.priority_order || 1)} ${esc(c.name)}</strong> <span class="pill muted">${esc(c.relationship || 'Contact')}</span></div>
                                <div class="muted" style="margin-top:2px;">${c.phone ? esc(c.phone) : 'No phone number'}</div>
                              </div>
                              ${
                                cTel
                                  ? `<a class="btn btn-outline btn-sm" href="${esc(cTel)}">Call</a>`
                                  : `<button class="btn btn-outline btn-sm" type="button" disabled>Call</button>`
                              }
                            </div>
                          `;
                        })
                        .join('')}
                    </div>`
              }
            </div>
          `
              : ''
          }

          ${
            showMedicalCard
              ? `
            <div class="card">
              <div class="card-head">
                <h2>Medical Information</h2>
                <span class="pill ${medical?.verified_by_citizen ? 'emerald' : medical?.available ? 'amber' : 'muted'}">
                  ${
                    medical?.verified_by_citizen
                      ? 'Verified Citizen Save'
                      : medical?.available
                        ? 'Self-Reported'
                        : 'Not Provided / Unverified'
                  }
                </span>
              </div>
              ${medical?.reason ? `<div class="inline-alert info" style="margin:0 0 10px;">${esc(medical.reason)}</div>` : ''}
              <div class="med-row">
                <div><strong>Blood Group</strong><div class="muted" style="font-size:0.75rem;">${esc(bgState.statusText)}</div></div>
                <div>${bgState.hasValue ? `<span class="blood-pill">${esc(bgState.valueText)}</span>` : '<span class="muted">Not provided</span>'}</div>
              </div>
              <div class="med-row">
                <div><strong>Known Allergies</strong><div class="muted" style="font-size:0.75rem;">${esc(algState.statusText)}</div></div>
                <div style="text-align:right;max-width:60%;">${esc(algState.valueText)}</div>
              </div>
              <div class="med-row">
                <div><strong>Existing Conditions</strong><div class="muted" style="font-size:0.75rem;">${esc(condState.statusText)}</div></div>
                <div style="text-align:right;max-width:60%;">${esc(condState.valueText)}</div>
              </div>
              <div class="med-row">
                <div><strong>Current Medications</strong><div class="muted" style="font-size:0.75rem;">${esc(medsState.statusText)}</div></div>
                <div style="text-align:right;max-width:60%;">${esc(medsState.valueText)}</div>
              </div>
              <div class="med-row">
                <div><strong>Additional Citizen Notes</strong><div class="muted" style="font-size:0.75rem;">${esc(notesState.statusText)}</div></div>
                <div style="text-align:right;max-width:60%;">${esc(notesState.valueText)}</div>
              </div>
            </div>
          `
              : ''
          }

          ${
            showPrepCard
              ? `
            <div class="card">
              <div class="card-head">
                <div>
                  <h2>Emergency Case &amp; Pre-Registration</h2>
                  <div class="muted">Case ID: <code>${esc(eid)}</code> • Receiving: ${esc(merged.hospital_name || d.hospital?.name)}</div>
                </div>
                <span class="pill ${prep?.preparation_status === 'ready_for_arrival' ? 'emerald' : prep ? 'navy' : 'amber'}">
                  ${esc(prep ? prep.preparation_status.replace(/_/g, ' ').toUpperCase() : 'NOT PREPARED YET')}
                </span>
              </div>
              ${merged.incident_notes ? `<div class="muted" style="margin-bottom:10px;"><strong>Emergency Description:</strong> ${esc(merged.incident_notes)}</div>` : ''}
              ${
                missingFields.length
                  ? `<div class="inline-alert warn" style="margin:0 0 12px;">Missing optional/demo fields (${missingFields.length}): ${missingFields.map(esc).join(', ')}. Never blocks emergency care.</div>`
                  : `<div class="inline-alert info" style="margin:0 0 12px;">All core registration intake fields are available.</div>`
              }
              ${
                prep
                  ? `<div class="kv-grid" style="margin-bottom:12px;">
                      <div class="kv-box"><div class="req-meta-label">Hospital Case Ref</div><div class="val">${esc(prep.hospital_case_ref || merged.reference)}</div></div>
                      <div class="kv-box"><div class="req-meta-label">Prepared By</div><div class="val">${esc(prep.prepared_by_name || 'Staff')} • ${esc(fmtTime(prep.updated_at))}</div></div>
                    </div>`
                  : ''
              }
              <button id="openPrepCardBtn" class="btn btn-crimson" type="button" ${permissions.canRespondRequests && intake ? '' : 'disabled'}>
                ${prep ? 'Edit Patient Pre-Registration' : 'Prepare Patient Registration'}
              </button>
            </div>
          `
              : ''
          }
        </div>
      `
          : ''
      }
    </div>
  `;
}

function renderRequestsTab() {
  const all = state.dashboard?.requests || [];
  const acceptedList = all.filter((r) => r.response_status === 'accepted' || r.is_selected);
  const filtered = all.filter((r) => {
    if (state.requestFilter === 'pending') return r.response_status === 'notified' || r.response_status === 'reviewing';
    if (state.requestFilter === 'accepted') return r.response_status === 'accepted' || r.is_selected;
    return r.response_status === 'declined' || r.response_status === 'redirected';
  });

  let acceptedWorkspaceHtml = '';
  if (state.requestFilter === 'accepted' && filtered.length > 0) {
    const selectedReq = filtered.find((r) => r.emergency_id === state.selectedRequestId) || filtered[0];
    if (state.selectedRequestId !== selectedReq.emergency_id) {
      state.selectedRequestId = selectedReq.emergency_id;
    }
    const selectorStrip = `
      <div class="intake-case-strip">
        ${acceptedList
          .map((r) => {
            const pCls = r.priority === 'critical' ? 'crimson' : r.priority === 'high' ? 'amber' : 'navy';
            return `
              <button class="intake-case-chip ${r.emergency_id === selectedReq.emergency_id ? 'active' : ''}"
                      data-select-intake="${esc(r.emergency_id)}" type="button">
                <div style="display:flex;justify-content:space-between;align-items:center;gap:6px;">
                  <strong>#${esc(r.reference)}</strong>
                  <span class="pill ${pCls}">${esc((r.priority || 'medium').toUpperCase())}</span>
                </div>
                <div class="muted" style="font-size:0.8rem;">${esc(r.patient_name || 'Patient')} • ${esc(EMERGENCY_TYPE_LABELS[r.emergency_type] || r.emergency_type)}</div>
                <div class="muted" style="font-size:0.75rem;">
                  ${r.eta_minutes != null ? `ETA ${r.eta_minutes} min` : 'Awaiting driver'} • ${esc(r.preparation_status ? `Prep: ${r.preparation_status}` : 'Prep pending')}
                </div>
              </button>
            `;
          })
          .join('')}
      </div>
    `;
    acceptedWorkspaceHtml = selectorStrip + renderAcceptedIntakeWorkspaceHtml(selectedReq);
  }

  return `
    <div class="card">
      <div class="card-head">
        <h2>Emergency Requests &amp; Patient Intake</h2>
        <div class="pill-tabs">
          <button class="tab-pill crimson ${state.requestFilter === 'pending' ? 'active' : ''}" data-req-filter="pending" type="button">Awaiting Confirmation</button>
          <button class="tab-pill ${state.requestFilter === 'accepted' ? 'active' : ''}" data-req-filter="accepted" type="button">Accepted / Active (${acceptedList.length})</button>
          <button class="tab-pill ${state.requestFilter === 'closed' ? 'active' : ''}" data-req-filter="closed" type="button">Declined / Redirected</button>
        </div>
      </div>
      ${
        filtered.length === 0
          ? `<div class="empty-inline">No requests match this filter right now.</div>`
          : state.requestFilter === 'accepted'
            ? acceptedWorkspaceHtml
            : `<div class="list-stack">${filtered.map((r) => renderRequestCardHtml(r, false)).join('')}</div>`
      }
    </div>
  `;
}

function renderTrackingTab() {
  const d = state.dashboard;
  const trips = d?.incoming_trips || [];
  const selected = trips.find((t) => t.emergency_id === state.selectedTripId) || trips[0] || null;
  const permissions = caps();

  const stages = [
    { key: 'incoming', label: 'Hospital Notified / Assigned' },
    { key: 'acknowledged', label: 'Hospital Acknowledged & Preparing Bay' },
    { key: 'ambulance_arrived', label: 'Ambulance Arrived at Hospital' },
    { key: 'admitted', label: 'Patient Admitted to Ward / ER' },
    { key: 'completed', label: 'Emergency Handoff Completed' },
  ];
  const curIdx = selected ? Math.max(0, stages.findIndex((s) => s.key === (selected.admission_status || 'incoming'))) : -1;
  const locBadge = formatLocationBadge(selected?.last_known_location);
  const distKm =
    selected?.last_known_location?.latitude != null
      ? haversineKm(
          selected.last_known_location.latitude,
          selected.last_known_location.longitude,
          d.hospital?.latitude,
          d.hospital?.longitude,
        )
      : null;

  return `
    <div class="grid-2">
      <div class="card">
        <div class="card-head">
          <h2>Incoming Ambulances (${trips.length})</h2>
        </div>
        ${
          trips.length === 0
            ? `<div class="empty-inline">No incoming trips assigned to this hospital yet.</div>`
            : `<div class="list-stack">
                ${trips
                  .map(
                    (t) => `
                  <button class="request-card ${t.emergency_id === selected?.emergency_id ? 'urgent' : ''}"
                          style="text-align:left; cursor:pointer;"
                          data-select-trip="${esc(t.emergency_id)}" type="button">
                    <div class="req-top">
                      <strong>${esc(t.reference)} • ${esc(t.patient_name || 'Patient')}</strong>
                      <span class="pill ${t.admission_status === 'completed' ? 'emerald' : 'navy'}">${esc((t.admission_status || 'incoming').replace(/_/g, ' ').toUpperCase())}</span>
                    </div>
                    <div class="muted">
                      ${esc(t.ambulance_registration || 'Ambulance')} (${esc(t.ambulance_type || 'ALS')}) • Driver: ${esc(t.driver_first_name || 'Assigned')} •
                      ${t.eta_minutes != null ? `ETA ${t.eta_minutes} min` : 'ETA pending'}
                    </div>
                  </button>
                `,
                  )
                  .join('')}
              </div>`
        }
      </div>

      <div class="card">
        <div class="card-head">
          <h2>Live Route &amp; Admission Handoff</h2>
          ${selected ? `<span class="pill ${locBadge.tone === 'success' ? 'emerald' : locBadge.tone === 'warning' ? 'amber' : 'muted'}">${esc(locBadge.label)}</span>` : ''}
        </div>
        ${renderTrackingMapSvg(d.hospital, trips, selected?.emergency_id)}

        ${
          !selected
            ? `<div class="empty-inline" style="margin-top:14px;">Select an incoming ambulance to inspect coordinates and admission progress.</div>`
            : `
              <div class="req-meta" style="margin-top:14px;">
                <div><div class="req-meta-label">Reference</div><div><strong>${esc(selected.reference)}</strong></div></div>
                <div><div class="req-meta-label">Driver Status</div><div>${esc(selected.driver_status || 'ACCEPTED')}</div></div>
                <div><div class="req-meta-label">Distance to Hospital</div><div>${distKm != null ? `${distKm} km` : 'Awaiting GPS'}</div></div>
                <div><div class="req-meta-label">Last Location Ping</div><div>${esc(fmtTime(selected.last_known_location?.recorded_at || selected.updated_at))}</div></div>
              </div>

              <div class="timeline">
                ${stages
                  .map((st, idx) => {
                    const cls = idx < curIdx || (selected.admission_status === 'completed' && idx === curIdx) ? 'done' : idx === curIdx ? 'current' : '';
                    return `<div class="timeline-step ${cls}"><span class="dot"></span><span>${esc(st.label)}</span></div>`;
                  })
                  .join('')}
              </div>

              <div class="req-actions">
                ${getNextAdmissionActions(selected)
                  .map(
                    (act) => `
                  <button class="btn ${act.style === 'primary' ? 'btn-emerald' : 'btn-outline'}"
                          data-admission-action="${esc(act.action)}"
                          data-emergency-id="${esc(selected.emergency_id)}"
                          ${permissions.canAdvanceAdmission ? '' : 'disabled title="Requires hospital_admin or emergency_coordinator"'}
                          type="button">
                    ${esc(act.label)}
                  </button>
                `,
                  )
                  .join('')}
              </div>
            `
        }
      </div>
    </div>
  `;
}

function renderBedsTab() {
  if (!state.bedDraft && state.dashboard?.capacity) {
    syncBedDraftFromDashboard(true);
  }
  const draft = state.bedDraft || buildBedDraftFromCapacity(state.dashboard?.capacity);
  const permissions = caps();
  const validation = validateBedPayload(draft);
  const catsToShow = state.bedTab === 'all' ? BED_CATEGORIES : BED_CATEGORIES.filter((c) => c.key === state.bedTab);
  const aggTotal = BED_CATEGORIES.reduce((acc, c) => acc + Number(draft[`${c.key}_total`] || 0), 0);
  const aggAvail = BED_CATEGORIES.reduce((acc, c) => acc + Number(draft[`${c.key}_available`] || 0), 0);
  const aggOcc = BED_CATEGORIES.reduce((acc, c) => acc + Number(draft[`${c.key}_occupied`] || 0), 0);

  return `
    <div class="card">
      <div class="card-head">
        <div>
          <h2>Bed &amp; Ward Capacity</h2>
          <div class="muted">Adjust total, available, or occupied bed counts. Citizen availability updates immediately upon save.</div>
        </div>
        <div class="req-actions" style="align-items:center;">
          <span class="pill ${state.dirtyBeds ? 'amber' : 'emerald'}">
            ${state.dirtyBeds ? 'Unsaved Edits' : 'Synced with DB'}
          </span>
          <button id="saveBedsBtn" class="btn btn-crimson" type="button"
            ${permissions.canManageBeds && validation.valid ? '' : 'disabled'}>
            Save Bed Counts
          </button>
        </div>
      </div>

      <div class="req-meta" style="margin-bottom:14px;">
        <div><div class="req-meta-label">Total Beds</div><div><strong>${aggTotal}</strong></div></div>
        <div><div class="req-meta-label">Available Now</div><div><strong class="txt-emerald">${aggAvail}</strong></div></div>
        <div><div class="req-meta-label">Occupied Beds</div><div><strong>${aggOcc}</strong></div></div>
        <div><div class="req-meta-label">Temp. Unavailable</div><div><strong>${Number(draft.temporarily_unavailable_beds || 0)}</strong></div></div>
      </div>

      ${!permissions.canManageBeds ? `<div class="inline-alert info" style="margin:0 0 14px;">Read-only view: role <code>${esc(permissions.role)}</code> cannot modify bed counts.</div>` : ''}
      ${!validation.valid ? `<div class="inline-alert error" style="margin:0 0 14px;">${esc(validation.errors.join(' '))}</div>` : ''}

      <div class="pill-tabs" style="margin-bottom:16px;">
        <button class="tab-pill ${state.bedTab === 'all' ? 'active' : ''}" data-bed-tab="all" type="button">All Wards</button>
        ${BED_CATEGORIES.map((c) => `<button class="tab-pill ${state.bedTab === c.key ? 'active' : ''}" data-bed-tab="${c.key}" type="button">${esc(c.label)}</button>`).join('')}
      </div>

      <div class="bed-editor-grid">
        ${catsToShow
          .map((cat) => {
            const tot = draft[`${cat.key}_total`];
            const avail = draft[`${cat.key}_available`];
            const occ = draft[`${cat.key}_occupied`];
            const grid = buildBedTilesForCategory(draft, cat.key, 18);
            return `
              <div class="bed-cat-row">
                <div>
                  <strong style="color:${cat.accent};">${esc(cat.label)}</strong>
                  <div class="muted" style="font-size:0.78rem;">Free + Occ ≤ Total</div>
                </div>
                ${['total', 'available', 'occupied']
                  .map((kind) => {
                    const fieldKey = `${cat.key}_${kind}`;
                    const val = kind === 'total' ? tot : kind === 'available' ? avail : occ;
                    return `
                      <div>
                        <div class="req-meta-label">${kind}</div>
                        <div class="stepper">
                          <button type="button" data-bed-step="${fieldKey}" data-delta="-1" ${permissions.canManageBeds ? '' : 'disabled'}>−</button>
                          <input type="number" min="0" data-bed-input="${fieldKey}" value="${val}" ${permissions.canManageBeds ? '' : 'disabled'} />
                          <button type="button" data-bed-step="${fieldKey}" data-delta="1" ${permissions.canManageBeds ? '' : 'disabled'}>+</button>
                        </div>
                      </div>
                    `;
                  })
                  .join('')}
              </div>
              <div class="ward-grid">
                ${grid.tiles.map((t) => `<div class="ward-tile ${t.state}"><strong>${esc(t.code)}</strong><span>${esc(t.state)}</span></div>`).join('')}
                ${grid.truncated ? `<div class="ward-tile unavailable"><strong>+${grid.total - grid.tiles.length} more</strong><span>In category</span></div>` : ''}
              </div>
            `;
          })
          .join('')}

        <div class="toggle-row" style="margin-top:8px;">
          <div>
            <strong>Temporarily Unavailable / Cleaning Beds</strong>
            <div class="muted">Beds offline for sanitization or isolation turnover across wards.</div>
          </div>
          <div class="stepper" style="width:150px;">
            <button type="button" data-bed-step="temporarily_unavailable_beds" data-delta="-1" ${permissions.canManageBeds ? '' : 'disabled'}>−</button>
            <input type="number" min="0" data-bed-input="temporarily_unavailable_beds" value="${draft.temporarily_unavailable_beds}" ${permissions.canManageBeds ? '' : 'disabled'} />
            <button type="button" data-bed-step="temporarily_unavailable_beds" data-delta="1" ${permissions.canManageBeds ? '' : 'disabled'}>+</button>
          </div>
        </div>
      </div>
    </div>
  `;
}

function renderEquipmentTab() {
  const d = state.dashboard;
  const items = d?.equipment || [];
  const logs = d?.maintenance_records || [];
  const permissions = caps();

  return `
    <div class="card">
      <div class="card-head">
        <div class="pill-tabs">
          <button class="tab-pill ${state.equipmentTab === 'inventory' ? 'active' : ''}" data-eq-tab="inventory" type="button">Medical Equipment (${items.length})</button>
          <button class="tab-pill ${state.equipmentTab === 'maintenance' ? 'active' : ''}" data-eq-tab="maintenance" type="button">Maintenance Logs (${logs.length})</button>
        </div>
        <button id="addEquipmentBtn" class="btn btn-crimson btn-sm" type="button"
          ${permissions.canManageEquipment ? '' : 'disabled title="Requires hospital_admin, equipment_manager, or emergency_coordinator"'}>
          + Add Equipment
        </button>
      </div>

      ${!permissions.canManageEquipment ? `<div class="inline-alert info" style="margin:0 0 14px;">Read-only view: role <code>${esc(permissions.role)}</code> cannot modify medical equipment.</div>` : ''}

      ${
        state.equipmentTab === 'inventory'
          ? items.length === 0
            ? `<div class="empty-inline">No hospital medical equipment added yet. Click <strong>+ Add Equipment</strong> to register oxygen, ventilators, monitors, or defibrillators.</div>`
            : `<div class="list-stack">
                ${items
                  .map(
                    (e) => `
                  <div class="request-card">
                    <div class="req-top">
                      <div>
                        <strong>${esc(e.name)}</strong>
                        <span class="pill navy" style="margin-left:8px;">${esc(e.category.replace(/_/g, ' '))}</span>
                        <span class="pill ${e.verification_status === 'verified' ? 'emerald' : 'amber'}" style="margin-left:6px;">
                          verification: ${esc(e.verification_status || 'pending')}
                        </span>
                      </div>
                      <span class="pill ${e.status === 'available' ? 'emerald' : e.status === 'under_maintenance' ? 'amber' : 'crimson'}">
                        ${esc(e.status.replace(/_/g, ' ').toUpperCase())}
                      </span>
                    </div>
                    <div class="muted">
                      Total: <strong>${e.total_qty}</strong> • Available: <strong class="txt-emerald">${e.available_qty}</strong> •
                      In Use: <strong>${e.in_use_qty}</strong> • Out of Service: <strong>${e.out_of_service_qty}</strong>
                      • Updated ${esc(fmtTime(e.updated_at))}
                    </div>
                    <div class="req-actions">
                      <button class="btn btn-outline btn-sm" data-edit-eq="${esc(e.id)}" type="button" ${permissions.canManageEquipment ? '' : 'disabled'}>Edit Quantities</button>
                      <button class="btn btn-outline btn-sm" data-maint-eq="${esc(e.id)}" type="button" ${permissions.canManageEquipment ? '' : 'disabled'}>Log Maintenance</button>
                      <button class="btn btn-danger-outline btn-sm" data-del-eq="${esc(e.id)}" type="button" ${permissions.canManageEquipment ? '' : 'disabled'}>${e.status === 'out_of_service' ? 'Remove' : 'Deactivate'}</button>
                    </div>
                  </div>
                `,
                  )
                  .join('')}
              </div>`
          : logs.length === 0
            ? `<div class="empty-inline">No maintenance events logged yet. Use <strong>Log Maintenance</strong> on any equipment item.</div>`
            : `<div class="list-stack">
                ${logs
                  .map((m) => {
                    const eq = items.find((i) => i.id === m.equipment_id);
                    return `
                      <div class="request-card">
                        <div class="req-top">
                          <strong>${esc(eq?.name || 'Equipment')} — ${esc(m.action.replace(/_/g, ' ').toUpperCase())}</strong>
                          <span class="muted">${esc(fmtTime(m.performed_at))}</span>
                        </div>
                        <div class="muted">${esc(m.notes || 'No maintenance notes attached.')}</div>
                      </div>
                    `;
                  })
                  .join('')}
              </div>`
      }
    </div>
  `;
}

function renderReadinessTab() {
  const rd = state.readinessDraft;
  const d = state.dashboard;
  const permissions = caps();
  if (!rd) return '';
  const st = d?.stats || {};
  const specs = Array.isArray(d?.specialists) ? d.specialists : [];
  const specsEnabled = d?.capabilities?.specialists_enabled !== false;
  const eqAvailCount = (d?.equipment || []).reduce((acc, item) => acc + (item.status === 'available' ? Number(item.available_qty || 0) : 0), 0);

  return `
    ${renderStatusHeroStrip()}
    <div class="card">
      <div class="card-head">
        <div>
          <h2>Clinical Readiness &amp; Staffing</h2>
          <div class="muted">Dispatchers and Driver hospital selection use these readiness flags alongside <code>Accepting Emergencies</code>.</div>
        </div>
        <button id="saveReadinessBtn" class="btn btn-crimson" type="button" ${permissions.canManageReadiness ? '' : 'disabled'}>
          Save Readiness
        </button>
      </div>

      <div class="req-meta" style="margin-bottom:14px;">
        <div><div class="req-meta-label">Available / Total Beds</div><div><strong class="txt-emerald">${Number(st.available_beds ?? 0)}</strong> / ${Number(st.total_beds ?? 0)} (${Number(st.occupied_beds ?? 0)} occupied)</div></div>
        <div><div class="req-meta-label">Operational Equipment</div><div><strong>${eqAvailCount}</strong> units available</div></div>
        <div><div class="req-meta-label">Doctors / Nurses</div><div><strong>${rd.doctors_available}</strong> doctors · <strong>${rd.nurses_available}</strong> nurses</div></div>
        <div><div class="req-meta-label">Ambulance Receiving</div><div><strong>${d.hospital?.is_accepting_emergencies ? 'Accepting' : 'Paused / Unconfirmed'}</strong> (${esc(d.readiness?.acceptance_status || 'unconfirmed')})</div></div>
      </div>

      ${(() => {
        const savedPrereqs = evaluateHospitalReadinessPrerequisites(d.hospital, d.readiness, d.capacity, d.equipment);
        return `
          <div class="inline-alert ${savedPrereqs.readyToEnable ? 'info' : 'warn'}" style="margin:0 0 14px;">
            <div style="width:100%;">
              <strong>${
                savedPrereqs.readyToEnable
                  ? 'All requirements saved — Ready to Receive can be enabled above.'
                  : 'Complete and Save Readiness below before enabling Ready to Receive:'
              }</strong>
              <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:6px 12px;margin-top:8px;">
                ${savedPrereqs.checks
                  .map(
                    (c) => `
                  <div style="display:flex;align-items:center;gap:6px;font-size:12.5px;">
                    <span class="pill ${c.ok ? 'emerald' : 'crimson'}">${c.ok ? 'READY' : 'MISSING'}</span>
                    <span>${esc(c.label)}: <span class="muted">${esc(c.detail)}</span></span>
                  </div>
                `,
                  )
                  .join('')}
              </div>
              ${
                savedPrereqs.advisories.length
                  ? `<div class="muted" style="margin-top:8px;font-size:12px;">Clinical advisories: ${savedPrereqs.advisories.map(esc).join(' • ')}</div>`
                  : ''
              }
            </div>
          </div>
        `;
      })()}

      ${!permissions.canManageReadiness ? `<div class="inline-alert info" style="margin:0 0 14px;">Read-only: only <code>hospital_admin</code> or <code>emergency_coordinator</code> may edit readiness.</div>` : ''}

      <div class="grid-equal">
        <div class="list-stack">
          ${[
            ['ed_available', 'Emergency Department (ED) Open', 'Required before hospital can accept emergency dispatches'],
            ['icu_ready', 'ICU Bay Ready', 'Critical care team & isolation/ICU equipment prepared'],
            ['oxygen_ready', 'Oxygen Supply Ready', 'Required for critical cardiac/breathing dispatches'],
            ['equipment_ready', 'Critical Equipment Ready', 'Ventilators, monitors & defibrillators operational'],
            ['temporary_overload', 'Temporary Overload Mode', 'Flags hospital as overloaded and pauses emergency eligibility'],
          ]
            .map(
              ([key, title, desc]) => `
            <label class="toggle-row">
              <div>
                <strong>${esc(title)}</strong>
                <div class="muted">${esc(desc)}</div>
              </div>
              <span class="switch">
                <input type="checkbox" data-rd-toggle="${key}" ${rd[key] ? 'checked' : ''} ${permissions.canManageReadiness ? '' : 'disabled'} />
                <span class="slider"></span>
              </span>
            </label>
          `,
            )
            .join('')}
        </div>

        <div class="form-stack" style="margin-top:0;">
          <label class="field">
            <span>Doctors On Duty</span>
            <input id="rdDoctorsInput" type="number" min="0" value="${rd.doctors_available}" ${permissions.canManageReadiness ? '' : 'disabled'} />
          </label>
          <label class="field">
            <span>Nurses On Duty</span>
            <input id="rdNursesInput" type="number" min="0" value="${rd.nurses_available}" ${permissions.canManageReadiness ? '' : 'disabled'} />
          </label>
          <label class="field">
            <span>Acceptance Mode</span>
            <select id="rdStatusSelect" ${permissions.canManageReadiness ? '' : 'disabled'}>
              <option value="accepting" ${rd.acceptance_status === 'accepting' ? 'selected' : ''}>Accepting Emergencies</option>
              <option value="limited" ${rd.acceptance_status === 'limited' ? 'selected' : ''}>Limited Capacity</option>
              <option value="diverting" ${rd.acceptance_status === 'diverting' ? 'selected' : ''}>Diverting</option>
            </select>
          </label>
          <label class="field">
            <span>Readiness Notes (visible to ops/drivers)</span>
            <textarea id="rdNotesInput" rows="3" maxlength="300" placeholder="Optional ED/ICU readiness note..." ${permissions.canManageReadiness ? '' : 'disabled'}>${esc(rd.notes)}</textarea>
          </label>
          <div class="muted">Last readiness confirmation: ${esc(fmtTime(d.readiness?.updated_at))}</div>
        </div>
      </div>
    </div>

    <div class="card" style="margin-top:16px;">
      <div class="card-head">
        <div>
          <h2>Doctor &amp; Specialist Availability</h2>
          <div class="muted">Manual attendance updates (schema supports future biometric device sync via <code>attendance_source</code>). Reflected in Citizen App.</div>
        </div>
        <button id="addSpecialistBtn" class="btn btn-navy btn-sm" type="button"
          ${permissions.canManageReadiness ? '' : 'disabled title="Requires hospital_admin or emergency_coordinator"'}>
          + Add Specialist
        </button>
      </div>

      ${
        !specsEnabled
          ? `<div class="inline-alert error" style="margin:0 0 14px;">
               Specialist attendance table (<code>hospital_specialists</code>) is not installed yet in Supabase. Apply <code>database/migrations/009_hospital_specialists_and_directory.sql</code> to enable live persistence.
             </div>`
          : ''
      }

      ${
        specs.length === 0
          ? `<div class="empty-inline">No specialists recorded yet. Click <strong>+ Add Specialist</strong> (e.g., Cardiologist, Neurologist, Dermatologist) to mark Present or Absent.</div>`
          : `<div class="list-stack">
              ${specs
                .map(
                  (sp) => `
                <div class="request-card">
                  <div class="req-top">
                    <div>
                      <strong>${esc(sp.doctor_name)}</strong>
                      <span class="pill navy" style="margin-left:8px;">${esc(sp.specialization)}</span>
                    </div>
                    <span class="pill ${sp.is_present ? 'emerald' : 'crimson'}">${sp.is_present ? 'PRESENT' : 'ABSENT'}</span>
                  </div>
                  <div class="muted">
                    Date: <strong>${esc(sp.availability_date || 'Today')}</strong> • Source: <code>${esc(sp.attendance_source || 'manual')}</code> • Updated ${esc(fmtTime(sp.updated_at))}
                  </div>
                  <div class="req-actions">
                    <button class="btn ${sp.is_present ? 'btn-outline' : 'btn-emerald'} btn-sm"
                            data-toggle-spec="${esc(sp.id)}"
                            data-spec-present="${sp.is_present ? 'false' : 'true'}"
                            type="button" ${permissions.canManageReadiness ? '' : 'disabled'}>
                      ${sp.is_present ? 'Mark Absent' : 'Mark Present'}
                    </button>
                    <button class="btn btn-outline btn-sm" data-edit-spec="${esc(sp.id)}" type="button" ${permissions.canManageReadiness ? '' : 'disabled'}>Edit</button>
                    <button class="btn btn-danger-outline btn-sm" data-del-spec="${esc(sp.id)}" type="button" ${permissions.canManageReadiness ? '' : 'disabled'}>Remove</button>
                  </div>
                </div>
              `,
                )
                .join('')}
            </div>`
      }
    </div>
  `;
}

function renderStaffTab() {
  const d = state.dashboard;
  const h = d?.hospital || {};
  const s = d?.staff || {};
  const permissions = caps();

  return `
    <div class="grid-equal">
      <div class="card">
        <div class="card-head">
          <h2>Hospital Profile</h2>
          <span class="pill ${h.verification_status === 'verified' ? 'emerald' : 'amber'}">${esc((h.verification_status || 'pending').toUpperCase())}</span>
        </div>
        <div class="list-stack">
          <div><div class="req-meta-label">Facility Name</div><strong>${esc(h.name)}</strong></div>
          <div><div class="req-meta-label">Address</div><div>${esc(h.address)} (${esc(h.city || '')})</div></div>
          <div><div class="req-meta-label">Contact Phone</div><div>${esc(h.phone || 'Not listed')}</div></div>
          <div><div class="req-meta-label">Departments</div>
            <div class="req-actions" style="margin-top:6px;">
              ${(Array.isArray(h.departments) && h.departments.length ? h.departments : ['Emergency Department']).map((dept) => `<span class="pill navy">${esc(dept)}</span>`).join('')}
            </div>
          </div>
          <div class="muted">Facility details and verification status are managed under Supabase RLS &amp; Admin verification.</div>
        </div>
      </div>

      <div class="card">
        <div class="card-head">
          <h2>Authenticated Staff Member</h2>
          <span class="pill navy">${esc(s.staff_role)}</span>
        </div>
        <div class="list-stack">
          <div><div class="req-meta-label">Name &amp; Designation</div><strong>${esc(s.full_name)}</strong> • ${esc(s.designation || '')}</div>
          <div><div class="req-meta-label">Department</div><div>${esc(s.department || 'Emergency Operations')}</div></div>
          <div><div class="req-meta-label">Role Permissions Enforced by PostgreSQL RLS</div>
            <div class="req-actions" style="margin-top:6px;">
              <span class="pill ${permissions.canRespondRequests ? 'emerald' : 'muted'}">Requests: ${permissions.canRespondRequests ? 'Allow' : 'View Only'}</span>
              <span class="pill ${permissions.canManageBeds ? 'emerald' : 'muted'}">Beds: ${permissions.canManageBeds ? 'Edit' : 'View Only'}</span>
              <span class="pill ${permissions.canManageEquipment ? 'emerald' : 'muted'}">Equipment: ${permissions.canManageEquipment ? 'Edit' : 'View Only'}</span>
              <span class="pill ${permissions.canToggleAccepting ? 'emerald' : 'muted'}">Receiving Switch: ${permissions.canToggleAccepting ? 'Allow' : 'Locked'}</span>
            </div>
          </div>
          <div class="inline-alert info" style="margin:0;">
            Privacy &amp; RLS Note: Migration 003 policy <code>"staff read own or admin"</code> scopes <code>hospital_staff</code> queries to your own row unless an additive colleague-roster migration is approved and applied.
          </div>
        </div>
      </div>
    </div>
  `;
}

function renderPortal() {
  if (state.authMode !== 'portal' || !canEnterHospitalDashboard(state.dashboard)) return;
  document.getElementById('authScreen').classList.add('hidden');
  document.getElementById('portalShell').classList.remove('hidden');
  renderTopAndSidebar();

  const container = document.getElementById('viewContent');
  try {
    if (state.activeTab === 'overview') container.innerHTML = renderOverviewTab();
    else if (state.activeTab === 'requests') container.innerHTML = renderRequestsTab();
    else if (state.activeTab === 'tracking') container.innerHTML = renderTrackingTab();
    else if (state.activeTab === 'beds') container.innerHTML = renderBedsTab();
    else if (state.activeTab === 'equipment') container.innerHTML = renderEquipmentTab();
    else if (state.activeTab === 'readiness') container.innerHTML = renderReadinessTab();
    else container.innerHTML = renderStaffTab();
  } catch (err) {
    showBanner(`Dashboard section failed to render: ${err.message || err}`, 'error');
    container.innerHTML = `<div class="card"><div class="empty-inline">Unable to display this section cleanly (${esc(err.message || 'Unexpected error')}). Click <strong>Refresh</strong> or switch tabs.</div></div>`;
  }

  wireViewActions();
}

function openDeclineModal(emergencyId) {
  const hospitals = state.dashboard?.redirect_hospitals || [];
  openModal(`
    <div class="card-head">
      <h3>Decline or Suggest Another Hospital</h3>
      <button class="btn btn-outline btn-sm" id="closeModalBtn" type="button">Close</button>
    </div>
    <form id="declineForm" class="form-stack">
      <label class="field">
        <span>Redirect / Suggested Verified Hospital (optional)</span>
        <select id="redirectHospitalSelect">
          <option value="">No redirect suggestion (decline only)</option>
          ${hospitals.map((h) => `<option value="${esc(h.id)}">${esc(h.name)}${h.is_accepting_emergencies ? ' — Accepting' : ' — Diverting'}</option>`).join('')}
        </select>
      </label>
      <label class="field">
        <span>Clinical / Capacity Reason (required)</span>
        <textarea id="declineReasonInput" rows="3" required minlength="3" maxlength="300" placeholder="e.g., ICU beds full / trauma bay occupied"></textarea>
      </label>
      <button class="btn btn-crimson" type="submit">Submit Response</button>
    </form>
  `);
  document.getElementById('closeModalBtn').onclick = closeModal;
  document.getElementById('declineForm').onsubmit = async (e) => {
    e.preventDefault();
    const suggested = document.getElementById('redirectHospitalSelect').value || null;
    const reason = document.getElementById('declineReasonInput').value.trim();
    try {
      await api.respondEmergency(emergencyId, false, reason, suggested);
      closeModal();
      toast('Emergency declined / redirected cleanly.', 'success');
      await refreshDashboard(true);
    } catch (err) {
      toast(err.message, 'error');
    }
  };
}

function openPatientPreparationModal(intake) {
  if (!intake) return;
  const { draft, missingFields } = buildPreparationDraft(intake);
  openModal(`
    <div class="card-head">
      <div>
        <h3>Prepare Patient Registration</h3>
        <div class="muted">Emergency Case <strong>#${esc(intake.reference || intake.emergency_id?.slice(0, 8))}</strong> • Preserves master citizen account</div>
      </div>
      <button class="btn btn-outline btn-sm" id="closeModalBtn" type="button">Close</button>
    </div>

    ${
      missingFields.length
        ? `<div class="inline-alert warn" style="margin:0 0 12px;">Missing fields noted (${missingFields.length}): ${missingFields.map(esc).join(', ')}. Treatment proceeds without delay.</div>`
        : `<div class="inline-alert info" style="margin:0 0 12px;">All core intake fields are available and prefilled below.</div>`
    }

    <form id="prepModalForm" class="form-stack">
      <div class="form-row-2">
        <label class="field">
          <span>Patient Full Name</span>
          <input id="prepNameInput" type="text" maxlength="100" value="${esc(draft.patient_full_name)}" placeholder="Full legal name" />
        </label>
        <label class="field">
          <span>Mobile Number</span>
          <input id="prepMobileInput" type="text" maxlength="30" value="${esc(draft.patient_mobile)}" placeholder="+91..." />
        </label>
      </div>

      <div class="form-row-2">
        <label class="field">
          <span>Date of Birth</span>
          <input id="prepDobInput" type="date" value="${esc(draft.patient_dob ? String(draft.patient_dob).slice(0, 10) : '')}" />
        </label>
        <label class="field">
          <span>Age (Years)</span>
          <input id="prepAgeInput" type="number" min="0" max="120" value="${esc(draft.patient_age)}" placeholder="e.g. 28" />
        </label>
      </div>

      <div class="form-row-2">
        <label class="field">
          <span>Gender</span>
          <select id="prepGenderInput">
            <option value="">Not specified</option>
            ${[
              ['female', 'Female'],
              ['male', 'Male'],
              ['other', 'Other'],
              ['prefer_not_to_say', 'Prefer not to say'],
            ]
              .map(([v, l]) => `<option value="${v}" ${draft.patient_gender === v ? 'selected' : ''}>${esc(l)}</option>`)
              .join('')}
          </select>
        </label>
        <label class="field">
          <span>Blood Group</span>
          <input id="prepBloodInput" type="text" maxlength="12" value="${esc(draft.blood_group)}" placeholder="e.g. O+, A-" />
        </label>
      </div>

      <label class="field">
        <span>Residential / Intake Address</span>
        <input id="prepAddrInput" type="text" maxlength="400" value="${esc(draft.patient_address)}" placeholder="Residential address" />
      </label>

      <div class="form-row-2">
        <label class="field">
          <span>Known Allergies</span>
          <input id="prepAlgInput" type="text" maxlength="400" value="${esc(draft.allergies)}" placeholder="e.g. Penicillin or None verified" />
        </label>
        <label class="field">
          <span>Existing Conditions</span>
          <input id="prepCondInput" type="text" maxlength="400" value="${esc(draft.chronic_conditions)}" placeholder="e.g. Diabetes, Asthma" />
        </label>
      </div>

      <div class="form-row-2">
        <label class="field">
          <span>Current Medications</span>
          <input id="prepMedsInput" type="text" maxlength="500" value="${esc(draft.current_medications)}" placeholder="e.g. Metformin 500mg" />
        </label>
        <label class="field">
          <span>Hospital Provisional Case Ref</span>
          <input id="prepCaseRefInput" type="text" maxlength="60" value="${esc(draft.hospital_case_ref)}" placeholder="e.g. ER-2026-041" />
        </label>
      </div>

      <label class="field">
        <span>Preparation Stage</span>
        <select id="prepStatusSelect">
          <option value="draft" ${draft.preparation_status === 'draft' ? 'selected' : ''}>Draft Prepared (Intake Started)</option>
          <option value="ready_for_arrival" ${draft.preparation_status === 'ready_for_arrival' ? 'selected' : ''}>Ready for Ambulance Arrival</option>
          <option value="handed_over" ${draft.preparation_status === 'handed_over' ? 'selected' : ''}>Handed Over to Admission Desk</option>
        </select>
      </label>

      <label class="field">
        <span>Hospital Intake &amp; Triage Notes</span>
        <textarea id="prepNotesInput" rows="2" maxlength="800" placeholder="Bay assignment, blood bank prep, identity checks needed on arrival...">${esc(draft.intake_notes)}</textarea>
      </label>

      <div class="inline-alert info" style="margin:0;">
        Guardrail: Saves strictly to this emergency's hospital intake record; does not create duplicate master patient records.
      </div>
      <div id="prepModalErr" class="inline-alert error hidden" style="margin:0;"></div>
      <div class="req-actions" style="justify-content:flex-end;">
        <button id="prepSubmitBtn" class="btn btn-crimson" type="submit">Save Patient Pre-Registration</button>
      </div>
    </form>
  `);
  document.getElementById('closeModalBtn').onclick = closeModal;
  document.getElementById('prepModalForm').onsubmit = async (e) => {
    e.preventDefault();
    const errBox = document.getElementById('prepModalErr');
    const saveBtn = document.getElementById('prepSubmitBtn');
    errBox.classList.add('hidden');
    saveBtn.disabled = true;
    saveBtn.textContent = 'Saving Pre-Registration...';

    const ageRaw = document.getElementById('prepAgeInput').value.trim();
    const payload = {
      preparation_status: document.getElementById('prepStatusSelect').value || 'draft',
      patient_full_name: document.getElementById('prepNameInput').value.trim() || null,
      patient_mobile: document.getElementById('prepMobileInput').value.trim() || null,
      patient_dob: document.getElementById('prepDobInput').value.trim() || null,
      patient_age: ageRaw !== '' ? Math.max(0, Math.min(120, parseInt(ageRaw, 10) || 0)) : null,
      patient_gender: document.getElementById('prepGenderInput').value || null,
      patient_address: document.getElementById('prepAddrInput').value.trim() || null,
      blood_group: document.getElementById('prepBloodInput').value.trim() || null,
      allergies: document.getElementById('prepAlgInput').value.trim() || null,
      chronic_conditions: document.getElementById('prepCondInput').value.trim() || null,
      current_medications: document.getElementById('prepMedsInput').value.trim() || null,
      hospital_case_ref: document.getElementById('prepCaseRefInput').value.trim() || null,
      intake_notes: document.getElementById('prepNotesInput').value.trim() || null,
      missing_fields: missingFields,
    };

    try {
      const res = await api.savePatientPreparation(intake.emergency_id, payload);
      if (state.intakeState.emergencyId === intake.emergency_id && state.intakeState.data) {
        state.intakeState.data = {
          ...state.intakeState.data,
          preparation: res.preparation || payload,
        };
      }
      closeModal();
      if (res.migration_required) {
        showBanner(res.message || 'Preparation validated in active session; apply Migration 011 for permanent DB storage.', 'warn');
        toast('Preparation saved in session (Migration 011 pending DB apply).', 'info');
      } else {
        showBanner('Patient pre-registration saved and synced.', 'info');
        toast('Patient pre-registration saved.', 'success');
      }
      renderPortal();
      await refreshDashboard(true);
    } catch (err) {
      saveBtn.disabled = false;
      saveBtn.textContent = 'Save Patient Pre-Registration';
      errBox.textContent = err.message || 'Unable to save patient preparation.';
      errBox.classList.remove('hidden');
    }
  };
}

function openEquipmentModal(existing = null) {
  openModal(`
    <div class="card-head">
      <h3>${existing ? `Update ${esc(existing.name)}` : 'Add Medical Equipment'}</h3>
      <button class="btn btn-outline btn-sm" id="closeModalBtn" type="button">Close</button>
    </div>
    <form id="eqModalForm" class="form-stack">
      <label class="field">
        <span>Equipment Name</span>
        <input id="eqNameInput" type="text" required minlength="2" maxlength="100" value="${esc(existing?.name || '')}" placeholder="e.g., Portable Ventilator" />
      </label>
      <div class="grid-equal">
        <label class="field">
          <span>Category</span>
          <select id="eqCatInput">
            ${EQUIPMENT_CATEGORIES.map((c) => `<option value="${c.value}" ${existing?.category === c.value ? 'selected' : ''}>${esc(c.label)}</option>`).join('')}
          </select>
        </label>
        <label class="field">
          <span>Operational Status</span>
          <select id="eqStatusInput">
            ${['available', 'in_use', 'under_maintenance', 'out_of_service']
              .map((st) => `<option value="${st}" ${existing?.status === st ? 'selected' : ''}>${esc(st.replace(/_/g, ' '))}</option>`)
              .join('')}
          </select>
        </label>
      </div>
      <div class="grid-equal">
        <label class="field"><span>Total Qty</span><input id="eqTotalInput" type="number" min="0" value="${Number(existing?.total_qty ?? 1)}" /></label>
        <label class="field"><span>Available Qty</span><input id="eqAvailInput" type="number" min="0" value="${Number(existing?.available_qty ?? 1)}" /></label>
        <label class="field"><span>In Use Qty</span><input id="eqInUseInput" type="number" min="0" value="${Number(existing?.in_use_qty ?? 0)}" /></label>
        <label class="field"><span>Out of Service Qty</span><input id="eqOosInput" type="number" min="0" value="${Number(existing?.out_of_service_qty ?? 0)}" /></label>
      </div>
      <div id="eqModalErr" class="inline-alert error hidden" style="margin:0;"></div>
      <button class="btn btn-crimson" type="submit">Save Equipment</button>
    </form>
  `);
  document.getElementById('closeModalBtn').onclick = closeModal;
  document.getElementById('eqModalForm').onsubmit = async (e) => {
    e.preventDefault();
    const check = validateEquipmentPayload({
      id: existing?.id,
      name: document.getElementById('eqNameInput').value,
      category: document.getElementById('eqCatInput').value,
      status: document.getElementById('eqStatusInput').value,
      total_qty: document.getElementById('eqTotalInput').value,
      available_qty: document.getElementById('eqAvailInput').value,
      in_use_qty: document.getElementById('eqInUseInput').value,
      out_of_service_qty: document.getElementById('eqOosInput').value,
    });
    const errBox = document.getElementById('eqModalErr');
    if (!check.valid) {
      errBox.textContent = check.errors.join(' ');
      errBox.classList.remove('hidden');
      return;
    }
    try {
      await api.upsertEquipment(state.dashboard.hospital.id, check.payload);
      closeModal();
      toast('Hospital equipment saved.', 'success');
      await refreshDashboard(true);
    } catch (err) {
      errBox.textContent = err.message;
      errBox.classList.remove('hidden');
    }
  };
}

function openSpecialistModal(existing = null) {
  const today = new Date().toISOString().slice(0, 10);
  openModal(`
    <div class="card-head">
      <h3>${existing ? `Update ${esc(existing.doctor_name)}` : 'Add Doctor / Specialist'}</h3>
      <button class="btn btn-outline btn-sm" id="closeModalBtn" type="button">Close</button>
    </div>
    <form id="specModalForm" class="form-stack">
      <label class="field">
        <span>Doctor Name / Identifier</span>
        <input id="specDocInput" type="text" required minlength="2" maxlength="100" value="${esc(existing?.doctor_name || '')}" placeholder="e.g., Dr. Anjali Rao" />
      </label>
      <label class="field">
        <span>Medical Specialization</span>
        <input id="specTypeInput" type="text" required minlength="2" maxlength="80" value="${esc(existing?.specialization || '')}" placeholder="e.g., Cardiologist, Neurologist, Dermatologist" />
      </label>
      <div class="grid-equal">
        <label class="field">
          <span>Attendance Status</span>
          <select id="specPresentInput">
            <option value="true" ${existing?.is_present !== false ? 'selected' : ''}>Present</option>
            <option value="false" ${existing?.is_present === false ? 'selected' : ''}>Absent</option>
          </select>
        </label>
        <label class="field">
          <span>Availability Date</span>
          <input id="specDateInput" type="date" value="${esc((existing?.availability_date || today).slice(0, 10))}" />
        </label>
      </div>
      <div class="inline-alert info" style="margin:0;">
        Attendance is recorded via authorized manual staff update (<code>manual</code>). Biometric integration fields are reserved for future hardware sync.
      </div>
      <div id="specModalErr" class="inline-alert error hidden" style="margin:0;"></div>
      <button class="btn btn-crimson" type="submit">Save Specialist Attendance</button>
    </form>
  `);
  document.getElementById('closeModalBtn').onclick = closeModal;
  document.getElementById('specModalForm').onsubmit = async (e) => {
    e.preventDefault();
    const errBox = document.getElementById('specModalErr');
    const doctorName = document.getElementById('specDocInput').value.trim();
    const specialization = document.getElementById('specTypeInput').value.trim();
    if (doctorName.length < 2 || specialization.length < 2) {
      errBox.textContent = 'Doctor name and specialization must each be at least 2 characters.';
      errBox.classList.remove('hidden');
      return;
    }
    try {
      await api.upsertSpecialist(state.dashboard.hospital.id, {
        id: existing?.id || null,
        doctor_name: doctorName,
        specialization,
        is_present: document.getElementById('specPresentInput').value === 'true',
        availability_date: document.getElementById('specDateInput').value || today,
        attendance_source: 'manual',
      });
      closeModal();
      toast('Specialist attendance saved.', 'success');
      await refreshDashboard(true);
    } catch (err) {
      errBox.textContent = err.message;
      errBox.classList.remove('hidden');
    }
  };
}

function openMaintenanceModal(equipment) {
  openModal(`
    <div class="card-head">
      <h3>Log Maintenance — ${esc(equipment.name)}</h3>
      <button class="btn btn-outline btn-sm" id="closeModalBtn" type="button">Close</button>
    </div>
    <form id="maintModalForm" class="form-stack">
      <label class="field">
        <span>Maintenance Action</span>
        <select id="maintActionInput">
          ${MAINTENANCE_ACTIONS.map((a) => `<option value="${a.value}">${esc(a.label)}</option>`).join('')}
        </select>
      </label>
      <label class="field">
        <span>Technician / Staff Notes</span>
        <textarea id="maintNotesInput" rows="3" maxlength="300" placeholder="Pressure calibration passed / spare battery replaced..."></textarea>
      </label>
      <button class="btn btn-crimson" type="submit">Record Maintenance Event</button>
    </form>
  `);
  document.getElementById('closeModalBtn').onclick = closeModal;
  document.getElementById('maintModalForm').onsubmit = async (e) => {
    e.preventDefault();
    try {
      await api.logMaintenance(
        state.dashboard.hospital.id,
        equipment.id,
        document.getElementById('maintActionInput').value,
        document.getElementById('maintNotesInput').value.trim(),
      );
      closeModal();
      toast('Maintenance record saved.', 'success');
      await refreshDashboard(true);
    } catch (err) {
      toast(err.message, 'error');
    }
  };
}

function openNotificationsModal() {
  const list = state.dashboard?.notifications || [];
  openModal(`
    <div class="card-head">
      <h3>Hospital Alerts &amp; Notifications (${list.length})</h3>
      <button class="btn btn-outline btn-sm" id="closeModalBtn" type="button">Close</button>
    </div>
    ${
      list.length === 0
        ? `<div class="empty-inline">No notifications yet.</div>`
        : `<div class="list-stack">
            ${list
              .map(
                (n) => `
              <div class="request-card">
                <div class="req-top">
                  <strong>${esc(n.title)}</strong>
                  <span class="pill ${n.read_at ? 'muted' : 'crimson'}">${n.read_at ? 'Read' : 'Unread'}</span>
                </div>
                <div class="muted">${esc(n.body)}</div>
                <div class="req-actions">
                  <span class="muted">${esc(fmtTime(n.created_at))}</span>
                  ${n.read_at ? '' : `<button class="btn btn-outline btn-sm" data-read-notif="${esc(n.id)}" type="button" style="margin-left:auto;">Mark Read</button>`}
                </div>
              </div>
            `,
              )
              .join('')}
          </div>`
    }
  `);
  document.getElementById('closeModalBtn').onclick = closeModal;
  document.querySelectorAll('[data-read-notif]').forEach((btn) => {
    btn.onclick = async () => {
      try {
        await api.markNotificationRead(btn.dataset.readNotif);
        await refreshDashboard(true);
        openNotificationsModal();
      } catch (err) {
        toast(err.message, 'error');
      }
    };
  });
}

function switchPortalTab(tab) {
  state.activeTab = tab;
  if (state.activeTab === 'beds' && !state.dirtyBeds) {
    syncBedDraftFromDashboard(true);
  }
  if (state.activeTab === 'requests') {
    const allReqs = state.dashboard?.requests || [];
    const hasPending = allReqs.some((r) => r.response_status === 'notified' || r.response_status === 'reviewing');
    const acceptedReqs = allReqs.filter((r) => r.response_status === 'accepted' || r.is_selected);
    if (!hasPending && acceptedReqs.length > 0 && state.requestFilter === 'pending') {
      state.requestFilter = 'accepted';
    }
    if (state.requestFilter === 'accepted' && acceptedReqs.length > 0) {
      const target = acceptedReqs.find((r) => r.emergency_id === state.selectedRequestId) || acceptedReqs[0];
      state.selectedRequestId = target.emergency_id;
      state.selectedTripId = target.emergency_id;
      renderPortal();
      void loadPatientIntake(target.emergency_id, false);
      return;
    }
  }
  renderPortal();
}

function wireViewActions() {
  document.querySelectorAll('[data-goto]').forEach((btn) => {
    btn.onclick = () => switchPortalTab(btn.dataset.goto);
  });

  const acceptBtn = document.getElementById('toggleAcceptingBtn');
  if (acceptBtn) {
    acceptBtn.onclick = async () => {
      const next = !state.dashboard.hospital.is_accepting_emergencies;
      if (next) {
        const prereqs = evaluateHospitalReadinessPrerequisites(
          state.dashboard.hospital,
          state.dashboard.readiness,
          state.dashboard.capacity,
          state.dashboard.equipment,
        );
        if (!prereqs.readyToEnable) {
          const msg = `Cannot enable Ready to Receive yet: ${prereqs.missing.join('; ')}.`;
          showBanner(msg, 'error');
          toast(msg, 'error');
          if (state.activeTab !== 'readiness') {
            state.activeTab = 'readiness';
            renderPortal();
          }
          return;
        }
      }
      acceptBtn.disabled = true;
      acceptBtn.textContent = next ? 'Enabling...' : 'Updating...';
      try {
        await api.setAvailability(state.dashboard.hospital.id, next, next ? 'Hospital marked ready via web portal' : 'Temporarily diverting via web portal');
        showBanner(
          next
            ? 'Hospital is now Ready to Receive emergencies (visible to Citizen & Driver apps).'
            : 'Hospital emergency acceptance paused (Diverting).',
          next ? 'info' : 'warn',
        );
        toast(next ? 'Hospital is now accepting emergencies.' : 'Hospital emergency acceptance paused.', 'success');
        await refreshDashboard(true);
      } catch (err) {
        showBanner(err.message || 'Unable to update Emergency Acceptance status.', 'error');
        toast(err.message || 'Unable to update Emergency Acceptance status.', 'error');
        acceptBtn.disabled = false;
        acceptBtn.textContent = state.dashboard?.hospital?.is_accepting_emergencies
          ? 'Switch to Diverting'
          : 'Enable Ready to Receive';
      }
    };
  }

  document.querySelectorAll('[data-req-filter]').forEach((btn) => {
    btn.onclick = () => {
      state.requestFilter = btn.dataset.reqFilter;
      if (state.requestFilter === 'accepted') {
        const acceptedReqs = (state.dashboard?.requests || []).filter(
          (r) => r.response_status === 'accepted' || r.is_selected,
        );
        if (acceptedReqs.length > 0) {
          const target = acceptedReqs.find((r) => r.emergency_id === state.selectedRequestId) || acceptedReqs[0];
          state.selectedRequestId = target.emergency_id;
          state.selectedTripId = target.emergency_id;
          renderPortal();
          void loadPatientIntake(target.emergency_id, false);
          return;
        }
      }
      renderPortal();
    };
  });

  document.querySelectorAll('[data-select-intake]').forEach((btn) => {
    btn.onclick = () => {
      const eid = btn.dataset.selectIntake;
      state.selectedRequestId = eid;
      state.selectedTripId = eid;
      renderPortal();
      void loadPatientIntake(eid, false);
    };
  });

  document.querySelectorAll('[data-intake-subtab]').forEach((btn) => {
    btn.onclick = () => {
      state.intakeState = { ...state.intakeState, subTab: btn.dataset.intakeSubtab || 'all' };
      renderPortal();
    };
  });

  const openPrepAction = () => {
    if (state.intakeState?.data) {
      openPatientPreparationModal(state.intakeState.data);
    }
  };
  const openPrepBtn = document.getElementById('openPrepModalBtn');
  if (openPrepBtn) openPrepBtn.onclick = openPrepAction;
  const openPrepCardBtn = document.getElementById('openPrepCardBtn');
  if (openPrepCardBtn) openPrepCardBtn.onclick = openPrepAction;

  document.querySelectorAll('[data-accept-req]').forEach((btn) => {
    btn.onclick = async () => {
      const eid = btn.dataset.acceptReq;
      btn.disabled = true;
      try {
        await api.respondEmergency(eid, true, null, null);
        state.activeTab = 'requests';
        state.requestFilter = 'accepted';
        state.selectedRequestId = eid;
        state.selectedTripId = eid;
        state.intakeState = { ...state.intakeState, emergencyId: eid, subTab: 'all' };
        showBanner('Emergency confirmed & bed/equipment capacity reserved. Patient intake unlocked.', 'info');
        toast('Emergency accepted — opening Patient Intake Workspace.', 'success');
        await refreshDashboard(true);
        await loadPatientIntake(eid, false);
      } catch (err) {
        btn.disabled = false;
        showBanner(err.message || 'Unable to accept emergency request.', 'error');
        toast(err.message || 'Unable to accept emergency request.', 'error');
      }
    };
  });

  document.querySelectorAll('[data-decline-req]').forEach((btn) => {
    btn.onclick = () => openDeclineModal(btn.dataset.declineReq);
  });

  document.querySelectorAll('[data-track-req]').forEach((btn) => {
    btn.onclick = () => {
      state.selectedTripId = btn.dataset.trackReq;
      state.activeTab = 'tracking';
      renderPortal();
    };
  });

  document.querySelectorAll('[data-select-trip]').forEach((btn) => {
    btn.onclick = () => {
      state.selectedTripId = btn.dataset.selectTrip;
      renderPortal();
    };
  });

  document.querySelectorAll('[data-admission-action]').forEach((btn) => {
    btn.onclick = async () => {
      btn.disabled = true;
      try {
        await api.advanceAdmission(btn.dataset.emergencyId, btn.dataset.admissionAction);
        toast('Admission timeline updated.', 'success');
        await refreshDashboard(true);
      } catch (err) {
        btn.disabled = false;
        toast(err.message, 'error');
      }
    };
  });

  document.querySelectorAll('[data-bed-tab]').forEach((btn) => {
    btn.onclick = () => {
      state.bedTab = btn.dataset.bedTab;
      renderPortal();
    };
  });

  document.querySelectorAll('[data-bed-step]').forEach((btn) => {
    btn.onclick = () => {
      const k = btn.dataset.bedStep;
      const delta = Number(btn.dataset.delta || 0);
      state.dirtyBeds = true;
      state.bedDraft = adjustBedDraftField(state.bedDraft, k, Number(state.bedDraft[k] || 0) + delta);
      renderPortal();
    };
  });

  document.querySelectorAll('[data-bed-input]').forEach((input) => {
    input.onchange = () => {
      const k = input.dataset.bedInput;
      state.dirtyBeds = true;
      state.bedDraft = adjustBedDraftField(state.bedDraft, k, parseInt(input.value || '0', 10) || 0);
      renderPortal();
    };
  });

  const saveBedsBtn = document.getElementById('saveBedsBtn');
  if (saveBedsBtn) {
    saveBedsBtn.onclick = async () => {
      document.querySelectorAll('[data-bed-input]').forEach((input) => {
        const k = input.dataset.bedInput;
        const parsed = Math.max(0, parseInt(input.value || '0', 10) || 0);
        if (Number(state.bedDraft?.[k] ?? 0) !== parsed) {
          state.bedDraft = adjustBedDraftField(state.bedDraft, k, parsed);
        }
      });
      const check = validateBedPayload(state.bedDraft);
      if (!check.valid) {
        toast(check.errors[0], 'error');
        return;
      }
      saveBedsBtn.disabled = true;
      saveBedsBtn.textContent = 'Saving Beds...';
      try {
        const savedCapacity = await api.updateBeds(state.dashboard.hospital.id, check.payload);
        state.dirtyBeds = false;
        if (savedCapacity && typeof savedCapacity === 'object') {
          const normalized = normalizeDashboardData({
            ...state.dashboard,
            capacity: savedCapacity,
          });
          state.dashboard.capacity = normalized.capacity;
          state.dashboard.stats = computeCapacityStatsFromCapacity(normalized.capacity, state.dashboard.stats);
        } else {
          state.dashboard.capacity = { ...(state.dashboard.capacity || {}), ...check.payload };
        }
        syncBedDraftFromDashboard(true);
        toast('Bed capacity saved to database.', 'success');
        renderPortal();
        await refreshDashboard(true);
      } catch (err) {
        saveBedsBtn.disabled = false;
        saveBedsBtn.textContent = 'Save Bed Counts';
        toast(err.message, 'error');
      }
    };
  }

  document.querySelectorAll('[data-eq-tab]').forEach((btn) => {
    btn.onclick = () => {
      state.equipmentTab = btn.dataset.eqTab;
      renderPortal();
    };
  });

  const addEqBtn = document.getElementById('addEquipmentBtn');
  if (addEqBtn) addEqBtn.onclick = () => openEquipmentModal(null);

  document.querySelectorAll('[data-edit-eq]').forEach((btn) => {
    btn.onclick = () => {
      const eq = (state.dashboard?.equipment || []).find((i) => i.id === btn.dataset.editEq);
      if (eq) openEquipmentModal(eq);
    };
  });

  document.querySelectorAll('[data-maint-eq]').forEach((btn) => {
    btn.onclick = () => {
      const eq = (state.dashboard?.equipment || []).find((i) => i.id === btn.dataset.maintEq);
      if (eq) openMaintenanceModal(eq);
    };
  });

  document.querySelectorAll('[data-del-eq]').forEach((btn) => {
    btn.onclick = async () => {
      const eq = (state.dashboard?.equipment || []).find((i) => i.id === btn.dataset.delEq);
      if (!eq) return;
      btn.disabled = true;
      try {
        const res = await api.deleteEquipment(state.dashboard.hospital.id, eq.id);
        toast(res.deleted ? `Removed ${eq.name}.` : `Marked ${eq.name} out of service.`, 'success');
        await refreshDashboard(true);
      } catch (err) {
        btn.disabled = false;
        toast(err.message, 'error');
      }
    };
  });

  const addSpecBtn = document.getElementById('addSpecialistBtn');
  if (addSpecBtn) addSpecBtn.onclick = () => openSpecialistModal(null);

  document.querySelectorAll('[data-edit-spec]').forEach((btn) => {
    btn.onclick = () => {
      const sp = (state.dashboard?.specialists || []).find((s) => s.id === btn.dataset.editSpec);
      if (sp) openSpecialistModal(sp);
    };
  });

  document.querySelectorAll('[data-toggle-spec]').forEach((btn) => {
    btn.onclick = async () => {
      const sp = (state.dashboard?.specialists || []).find((s) => s.id === btn.dataset.toggleSpec);
      if (!sp) return;
      btn.disabled = true;
      try {
        await api.upsertSpecialist(state.dashboard.hospital.id, {
          id: sp.id,
          doctor_name: sp.doctor_name,
          specialization: sp.specialization,
          is_present: btn.dataset.specPresent === 'true',
          availability_date: new Date().toISOString().slice(0, 10),
          attendance_source: 'manual',
        });
        toast(`${sp.specialization} (${sp.doctor_name}) marked ${btn.dataset.specPresent === 'true' ? 'Present' : 'Absent'}.`, 'success');
        await refreshDashboard(true);
      } catch (err) {
        btn.disabled = false;
        toast(err.message, 'error');
      }
    };
  });

  document.querySelectorAll('[data-del-spec]').forEach((btn) => {
    btn.onclick = async () => {
      const sp = (state.dashboard?.specialists || []).find((s) => s.id === btn.dataset.delSpec);
      if (!sp) return;
      btn.disabled = true;
      try {
        await api.deleteSpecialist(state.dashboard.hospital.id, sp.id);
        toast(`Removed ${sp.doctor_name}.`, 'success');
        await refreshDashboard(true);
      } catch (err) {
        btn.disabled = false;
        toast(err.message, 'error');
      }
    };
  });

  document.querySelectorAll('[data-rd-toggle]').forEach((el) => {
    el.onchange = () => {
      state.dirtyReadiness = true;
      state.readinessDraft[el.dataset.rdToggle] = Boolean(el.checked);
    };
  });

  const rdDoc = document.getElementById('rdDoctorsInput');
  const rdNurse = document.getElementById('rdNursesInput');
  const rdStat = document.getElementById('rdStatusSelect');
  const rdNotes = document.getElementById('rdNotesInput');
  if (rdDoc) rdDoc.oninput = () => { state.dirtyReadiness = true; state.readinessDraft.doctors_available = Math.max(0, parseInt(rdDoc.value || '0', 10) || 0); };
  if (rdNurse) rdNurse.oninput = () => { state.dirtyReadiness = true; state.readinessDraft.nurses_available = Math.max(0, parseInt(rdNurse.value || '0', 10) || 0); };
  if (rdStat) rdStat.onchange = () => { state.dirtyReadiness = true; state.readinessDraft.acceptance_status = rdStat.value || 'accepting'; };
  if (rdNotes) rdNotes.oninput = () => { state.dirtyReadiness = true; state.readinessDraft.notes = rdNotes.value; };
  const saveRdBtn = document.getElementById('saveReadinessBtn');
  if (saveRdBtn) {
    saveRdBtn.onclick = async () => {
      const payload = {
        ...state.readinessDraft,
        doctors_available: Math.max(0, parseInt(rdDoc?.value || '0', 10) || 0),
        nurses_available: Math.max(0, parseInt(rdNurse?.value || '0', 10) || 0),
        acceptance_status: rdStat?.value || 'accepting',
        notes: rdNotes?.value.trim() || null,
      };
      saveRdBtn.disabled = true;
      saveRdBtn.textContent = 'Saving Readiness...';
      try {
        await api.updateReadiness(state.dashboard.hospital.id, payload);
        state.dirtyReadiness = false;
        state.readinessDraft = null;
        await refreshDashboard(true);
        const postPrereqs = evaluateHospitalReadinessPrerequisites(
          state.dashboard?.hospital,
          state.dashboard?.readiness,
          state.dashboard?.capacity,
          state.dashboard?.equipment,
        );
        if (postPrereqs.readyToEnable && !state.dashboard?.hospital?.is_accepting_emergencies) {
          showBanner('Clinical readiness confirmed! You can now click "Enable Ready to Receive" at the top.', 'info');
          toast('Readiness confirmed — Ready to Receive can now be enabled.', 'success');
        } else if (!postPrereqs.readyToEnable) {
          const gapMsg = `Readiness saved, but Ready to Receive still requires: ${postPrereqs.missing.join('; ')}.`;
          showBanner(gapMsg, 'warn');
          toast(gapMsg, 'info');
        } else {
          toast('Hospital readiness confirmed & persisted.', 'success');
        }
      } catch (err) {
        saveRdBtn.disabled = false;
        saveRdBtn.textContent = 'Save Readiness';
        showBanner(err.message || 'Failed to save readiness.', 'error');
        toast(err.message || 'Failed to save readiness.', 'error');
      }
    };
  }
}

function renderRegisterWizard() {
  const root = document.getElementById('regWizardRoot');
  const errEl = document.getElementById('regError');
  const d = state.regDraft;
  const step = state.regStep;

  const stepsMeta = [
    [1, '1. Hospital Info'],
    [2, '2. Verification'],
    [3, '3. Admin Account'],
    [4, '4. Review'],
  ];

  const stepperHtml = `
    <div class="stepper-bar">
      ${stepsMeta
        .map(([n, label]) => `<div class="step-chip ${n < step ? 'done' : n === step ? 'active' : ''}">${esc(label)}</div>`)
        .join('')}
    </div>
  `;

  let bodyHtml = '';
  if (step === 1) {
    bodyHtml = `
      <div class="form-stack compact">
        <label class="field"><span>Official Hospital Name</span><input id="regName" type="text" value="${esc(d.hospital_name)}" placeholder="St. Theresa Emergency Hospital" /></label>
        <div class="form-row-2">
          <label class="field">
            <span>Hospital Type</span>
            <select id="regType">
              ${HOSPITAL_TYPES.map((t) => `<option value="${t.value}" ${d.hospital_type === t.value ? 'selected' : ''}>${esc(t.label)}</option>`).join('')}
            </select>
          </label>
          <label class="field"><span>Official Contact (+CountryCode)</span><input id="regPhone" type="tel" value="${esc(d.official_phone)}" placeholder="+918022210108" /></label>
        </div>
        <label class="field"><span>Full Street Address</span><input id="regAddress" type="text" value="${esc(d.address)}" placeholder="42 Richmond Road, Shanthala Nagar" /></label>
        <div class="form-row-2">
          <label class="field"><span>City</span><input id="regCity" type="text" value="${esc(d.city)}" placeholder="Bengaluru" /></label>
          <label class="field"><span>State</span><input id="regState" type="text" value="${esc(d.state)}" placeholder="Karnataka" /></label>
        </div>
        <div class="form-row-2">
          <label class="field"><span>PIN / Postal Code</span><input id="regPin" type="text" value="${esc(d.pin_code)}" placeholder="560025" /></label>
          <label class="field"><span>Official Email</span><input id="regEmail" type="email" value="${esc(d.official_email)}" placeholder="desk@hospital.org" /></label>
        </div>
        <div class="form-row-2">
          <label class="field"><span>Latitude (optional)</span><input id="regLat" type="number" step="any" value="${esc(d.latitude)}" placeholder="12.9716" /></label>
          <label class="field"><span>Longitude (optional)</span><input id="regLon" type="number" step="any" value="${esc(d.longitude)}" placeholder="77.5946" /></label>
        </div>
        <label class="field"><span>Website (optional)</span><input id="regWebsite" type="url" value="${esc(d.website)}" placeholder="https://hospital.org" /></label>
        <button id="regNextBtn" class="btn btn-crimson" type="button">Continue to Verification Details →</button>
      </div>
    `;
  } else if (step === 2) {
    bodyHtml = `
      <div class="form-stack compact">
        <label class="field"><span>Hospital Registration / License Number</span><input id="regLicense" type="text" value="${esc(d.registration_number)}" placeholder="KA-KPME-2026-4410" /></label>
        <div class="form-row-2">
          <label class="field"><span>Issuing Authority</span><input id="regAuthority" type="text" value="${esc(d.issuing_authority)}" placeholder="Karnataka KPME Authority" /></label>
          <label class="field"><span>Valid Until (optional)</span><input id="regValidUntil" type="date" value="${esc(d.registration_valid_until)}" /></label>
        </div>
        <label class="field">
          <span>Supporting Registration Document Reference</span>
          <input id="regCertRef" type="text" value="${esc(d.certificate_doc_ref)}" placeholder="clinical-establishment-license-2026.pdf" />
        </label>
        <label class="field">
          <span>Authorized Signatory / Authority Letter Reference (optional)</span>
          <input id="regAuthLetterRef" type="text" value="${esc(d.authority_letter_doc_ref)}" placeholder="board-authorization-signed.pdf" />
        </label>
        <div class="form-row-2">
          <button id="regPrevBtn" class="btn btn-outline" type="button">← Back</button>
          <button id="regNextBtn" class="btn btn-crimson" type="button">Continue to Admin Account →</button>
        </div>
      </div>
    `;
  } else if (step === 3) {
    bodyHtml = `
      <div class="form-stack compact">
        <label class="field"><span>Administrator Full Name</span><input id="regAdminName" type="text" value="${esc(d.admin_full_name)}" placeholder="Dr. Rajeshwari Nair" /></label>
        <div class="form-row-2">
          <label class="field"><span>Work Email (used for Sign In)</span><input id="regAdminEmail" type="email" value="${esc(d.admin_email)}" placeholder="admin@hospital.org" /></label>
          <label class="field"><span>Administrator Mobile (+CountryCode)</span><input id="regAdminMobile" type="tel" value="${esc(d.admin_mobile)}" placeholder="+919845098450" /></label>
        </div>
        <div class="form-row-2">
          <label class="field"><span>Password (min 8 chars)</span><input id="regPassword" type="password" value="${esc(d.password)}" placeholder="••••••••" /></label>
          <label class="field"><span>Confirm Password</span><input id="regConfirm" type="password" value="${esc(d.confirm_password)}" placeholder="••••••••" /></label>
        </div>
        <div class="form-row-2">
          <button id="regPrevBtn" class="btn btn-outline" type="button">← Back</button>
          <button id="regNextBtn" class="btn btn-crimson" type="button">Review Application →</button>
        </div>
      </div>
    `;
  } else {
    bodyHtml = `
      <div class="form-stack compact">
        <div class="review-box">
          <strong>Hospital Facility</strong>
          <div>${esc(d.hospital_name)} (${esc(d.hospital_type)})</div>
          <div>${esc(d.address)}, ${esc(d.city)}, ${esc(d.state)} ${esc(d.pin_code)}</div>
          <div>Phone: ${esc(d.official_phone)} • Email: ${esc(d.official_email)}</div>
        </div>
        <div class="review-box">
          <strong>License &amp; Documents</strong>
          <div>Reg No: <strong>${esc(d.registration_number.toUpperCase())}</strong> • Authority: ${esc(d.issuing_authority)}</div>
          <div>Certificate Doc: ${esc(d.certificate_doc_ref)}</div>
        </div>
        <div class="review-box">
          <strong>Administrator Account</strong>
          <div>${esc(d.admin_full_name)} • ${esc(d.admin_email)} • ${esc(d.admin_mobile)}</div>
          <div class="muted">Account remains pending Admin verification until approved. Emergency acceptance stays OFF.</div>
        </div>
        <label class="check-consent">
          <input id="regConfirmCheck" type="checkbox" ${d.confirmed_accurate ? 'checked' : ''} />
          <span>I confirm that all submitted hospital, license, and administrator details are accurate and authentic.</span>
        </label>
        <div class="form-row-2">
          <button id="regPrevBtn" class="btn btn-outline" type="button">← Back</button>
          <button id="regSubmitBtn" class="btn btn-crimson" type="button">Submit Hospital Application</button>
        </div>
      </div>
    `;
  }

  root.innerHTML = stepperHtml + bodyHtml;

  const captureCurrentStep = () => {
    if (step === 1) {
      d.hospital_name = document.getElementById('regName').value;
      d.hospital_type = document.getElementById('regType').value;
      d.official_phone = document.getElementById('regPhone').value;
      d.address = document.getElementById('regAddress').value;
      d.city = document.getElementById('regCity').value;
      d.state = document.getElementById('regState').value;
      d.pin_code = document.getElementById('regPin').value;
      d.official_email = document.getElementById('regEmail').value;
      d.latitude = document.getElementById('regLat').value;
      d.longitude = document.getElementById('regLon').value;
      d.website = document.getElementById('regWebsite').value;
    } else if (step === 2) {
      d.registration_number = document.getElementById('regLicense').value;
      d.issuing_authority = document.getElementById('regAuthority').value;
      d.registration_valid_until = document.getElementById('regValidUntil').value;
      d.certificate_doc_ref = document.getElementById('regCertRef').value;
      d.authority_letter_doc_ref = document.getElementById('regAuthLetterRef').value;
    } else if (step === 3) {
      d.admin_full_name = document.getElementById('regAdminName').value;
      d.admin_email = document.getElementById('regAdminEmail').value;
      d.admin_mobile = document.getElementById('regAdminMobile').value;
      d.password = document.getElementById('regPassword').value;
      d.confirm_password = document.getElementById('regConfirm').value;
    } else if (step === 4) {
      d.confirmed_accurate = Boolean(document.getElementById('regConfirmCheck').checked);
    }
  };

  const prevBtn = document.getElementById('regPrevBtn');
  if (prevBtn) {
    prevBtn.onclick = () => {
      captureCurrentStep();
      errEl.classList.add('hidden');
      state.regStep = Math.max(1, step - 1);
      renderRegisterWizard();
    };
  }

  const nextBtn = document.getElementById('regNextBtn');
  if (nextBtn) {
    nextBtn.onclick = () => {
      captureCurrentStep();
      const check =
        step === 1
          ? validateRegistrationStep1(d)
          : step === 2
            ? validateRegistrationStep2(d)
            : validateRegistrationStep3(d);
      if (!check.valid) {
        errEl.textContent = check.errors[0];
        errEl.classList.remove('hidden');
        return;
      }
      errEl.classList.add('hidden');
      state.regStep = step + 1;
      renderRegisterWizard();
    };
  }

  const submitBtn = document.getElementById('regSubmitBtn');
  if (submitBtn) {
    submitBtn.onclick = async () => {
      captureCurrentStep();
      if (!d.confirmed_accurate) {
        errEl.textContent = 'Please confirm that all hospital and registration details are accurate.';
        errEl.classList.remove('hidden');
        return;
      }
      errEl.classList.add('hidden');
      submitBtn.disabled = true;
      submitBtn.textContent = 'Submitting Application...';
      try {
        const res = await api.registerHospital(buildRegistrationPayload(d));
        state.regStatusRecord = res;
        state.regStep = 1;
        const verifyEmail = res.admin_email || d.admin_email;
        if (res.email_confirmation_required !== false && verifyEmail) {
          startOtpVerifyFlow(verifyEmail, true);
          toast('Application submitted. Enter the 6-digit OTP sent to your email.', 'success');
        } else {
          setAuthMode('status');
          toast('Hospital application submitted for Admin review.', 'success');
        }
      } catch (err) {
        errEl.textContent = err.message || 'Registration submission failed.';
        errEl.classList.remove('hidden');
      } finally {
        submitBtn.disabled = false;
        submitBtn.textContent = 'Submit Hospital Application';
      }
    };
  }
}

function renderVerifyOtpPage() {
  const el = document.getElementById('verifyOtpView');
  if (!el) return;
  clearOtpCooldownTimer();

  const targetEmail = state.otpEmail || state.regStatusRecord?.admin_email || '';
  const maskedEmail = maskEmailAddress(targetEmail);

  el.innerHTML = `
    <div class="card-head" style="margin-bottom:8px;">
      <div>
        <h2 style="margin:0;">Verify Administrator Email</h2>
        <div class="muted">Enter the 6-digit verification code sent by Supabase Auth.</div>
      </div>
      <button id="otpBackToLoginBtn" class="link-btn" type="button">Back to Sign In</button>
    </div>

    <div class="otp-email-chip">
      <div>
        <div class="muted" style="font-size:0.78rem;">Verification code sent to</div>
        <strong class="txt-navy">${esc(maskedEmail)}</strong>
      </div>
      <span class="pill navy">6-Digit OTP</span>
    </div>

    <div class="inline-alert info" style="margin:14px 0;">
      Verifying your email only confirms account ownership. Your hospital remains <strong>pending Admin approval</strong> until reviewed.
    </div>

    <div id="otpError" class="inline-alert error hidden" style="margin:12px 0;"></div>

    <form id="verifyOtpForm" class="form-stack">
      <label class="field">
        <span>6-Digit Email OTP</span>
        <input
          id="otpCodeInput"
          class="otp-code-input"
          type="text"
          inputmode="numeric"
          autocomplete="one-time-code"
          maxlength="6"
          pattern="\\d{6}"
          required
          placeholder="000000"
        />
      </label>
      <div class="otp-actions-row">
        <button id="verifyOtpBtn" class="btn btn-crimson btn-lg" type="submit">Verify Email</button>
        <button id="resendOtpBtn" class="btn btn-outline" type="button">Resend OTP</button>
      </div>
    </form>

    <div class="auth-switch-row">
      <span class="muted">Already confirmed your email?</span>
      <button id="otpToStatusBtn" class="link-btn" type="button">View Application Status →</button>
    </div>
  `;

  const otpInput = document.getElementById('otpCodeInput');
  const otpError = document.getElementById('otpError');
  const verifyBtn = document.getElementById('verifyOtpBtn');
  const resendBtn = document.getElementById('resendOtpBtn');
  let isResending = false;

  const updateResendButton = () => {
    if (!resendBtn) return;
    if (isResending) {
      resendBtn.disabled = true;
      resendBtn.textContent = 'Sending OTP...';
      return;
    }
    const remaining = getResendCooldownRemainingSeconds(state.otpCooldownUntil);
    if (remaining > 0) {
      resendBtn.disabled = true;
      resendBtn.textContent = `Resend OTP (${remaining}s)`;
    } else {
      resendBtn.disabled = !targetEmail;
      resendBtn.textContent = 'Resend OTP';
    }
  };

  updateResendButton();
  state.otpCooldownTimer = setInterval(() => {
    if (state.authMode !== 'verify_otp') {
      clearOtpCooldownTimer();
      return;
    }
    updateResendButton();
  }, 1000);

  otpInput?.addEventListener('input', () => {
    otpInput.value = otpInput.value.replace(/\D/g, '').slice(0, 6);
  });
  otpInput?.focus();

  document.getElementById('otpBackToLoginBtn').onclick = () => signOut('');
  document.getElementById('otpToStatusBtn').onclick = () => {
    if (!state.regStatusRecord) {
      state.regStatusRecord = {
        hospital_name: state.regDraft.hospital_name || 'Hospital Applicant',
        admin_email: targetEmail,
        application_status: 'pending_review',
        hospital_verification_status: 'pending',
        email_confirmation_required: true,
      };
    }
    setAuthMode('status');
  };

  document.getElementById('verifyOtpForm').onsubmit = async (e) => {
    e.preventDefault();
    otpError.classList.add('hidden');
    const check = validateOtpCode(otpInput?.value || '');
    if (!check.valid) {
      otpError.textContent = check.error;
      otpError.classList.remove('hidden');
      otpInput?.focus();
      return;
    }

    verifyBtn.disabled = true;
    verifyBtn.textContent = 'Verifying Email...';
    try {
      const result = await api.verifyEmailOtp(targetEmail, check.normalized);
      clearOtpCooldownTimer();

      state.regStatusRecord = {
        ...(state.regStatusRecord || {}),
        hospital_name: state.regStatusRecord?.hospital_name || state.regDraft.hospital_name || 'Hospital Applicant',
        admin_email: targetEmail,
        application_status: state.regStatusRecord?.application_status || 'pending_review',
        hospital_verification_status: state.regStatusRecord?.hospital_verification_status || 'pending',
        email_confirmation_required: false,
        email_verified: true,
      };

      // If Supabase returned a token upon signup OTP confirmation, keep Admin approval mandatory:
      // only check official registration-status (never enter dashboard/hospital_staff portal here).
      if (result.session?.accessToken) {
        saveSession(result.session);
        try {
          const officialStatus = await api.getRegistrationStatus();
          state.regStatusRecord = {
            ...state.regStatusRecord,
            ...officialStatus,
            email_confirmation_required: false,
            email_verified: true,
          };
        } catch {
          // Keep existing registration summary record if status endpoint is not reachable yet
        }
      }

      setAuthMode('status');
      toast('Email verified! Awaiting LifeSaver Admin approval.', 'success');
    } catch (err) {
      if (err.code === 'otp_already_used') {
        otpError.innerHTML = `
          <div>${esc(err.message)}</div>
          <div style="margin-top:8px;">
            <button id="otpAlreadyVerifiedBtn" class="btn btn-outline btn-sm" type="button">Continue to Application Status</button>
          </div>
        `;
        otpError.classList.remove('hidden');
        document.getElementById('otpAlreadyVerifiedBtn')?.addEventListener('click', () => {
          state.regStatusRecord = {
            ...(state.regStatusRecord || {}),
            hospital_name: state.regStatusRecord?.hospital_name || state.regDraft.hospital_name || 'Hospital Applicant',
            admin_email: targetEmail,
            email_confirmation_required: false,
            email_verified: true,
          };
          setAuthMode('status');
        });
      } else {
        otpError.textContent = err.message || 'OTP verification failed.';
        otpError.classList.remove('hidden');
      }
    } finally {
      verifyBtn.disabled = false;
      verifyBtn.textContent = 'Verify Email';
    }
  };

  resendBtn.onclick = async () => {
    if (!targetEmail || getResendCooldownRemainingSeconds(state.otpCooldownUntil) > 0) return;
    otpError.classList.add('hidden');
    isResending = true;
    updateResendButton();
    try {
      await api.resendConfirmationEmail(targetEmail);
      state.otpCooldownUntil = Date.now() + 60_000;
      toast('A new 6-digit verification OTP has been sent.', 'success');
    } catch (err) {
      if (err.code === 'rate_limited') {
        state.otpCooldownUntil = Date.now() + 60_000;
      }
      otpError.textContent = err.message || 'Unable to resend OTP right now.';
      otpError.classList.remove('hidden');
    } finally {
      isResending = false;
      updateResendButton();
    }
  };
}

function renderRegStatusPage() {
  const el = document.getElementById('regStatusView');
  const rec = state.regStatusRecord || {};
  const statusInfo = classifyRegistrationStatus(rec);
  const isApproved = statusInfo.status === 'approved';
  const isRejected = statusInfo.status === 'rejected';
  const canContinueDash = Boolean(state.session?.accessToken && statusInfo.canEnterDashboard);

  el.innerHTML = `
    <div class="card-head">
      <h2 style="margin:0;">${esc(statusInfo.title)}</h2>
      <span class="pill ${esc(statusInfo.pillTone)}">
        ${esc(statusInfo.pillLabel)}
      </span>
    </div>
    <div class="review-box">
      <div><strong>Hospital:</strong> ${esc(rec.hospital_name || 'Hospital Applicant')}</div>
      <div><strong>Application Reference:</strong> <code>${esc(rec.application_reference || rec.application_id || 'PENDING')}</code></div>
      <div><strong>Application Status:</strong> ${esc(rec.application_status || 'pending')}</div>
      <div><strong>Verification Status:</strong> ${esc(rec.hospital_verification_status || rec.verification_outcome || 'pending')}</div>
      <div><strong>Accepting Emergencies:</strong> ${rec.is_accepting_emergencies ? 'Accepting' : 'Disabled until verified &amp; readiness confirmed'}</div>
      ${rec.reviewer_note ? `<div><strong>${isRejected ? 'Rejection Reason' : 'Reviewer Note'}:</strong> ${esc(rec.reviewer_note)}</div>` : ''}
      ${state.regStatusLastCheckedAt ? `<div><strong>Last Checked:</strong> ${esc(fmtTime(state.regStatusLastCheckedAt))}</div>` : ''}
    </div>
    ${
      rec.email_verified
        ? `<div class="inline-alert info" style="margin:14px 0;">
             <strong>Email verified:</strong> ${esc(maskEmailAddress(rec.admin_email))} is confirmed.${isApproved ? '' : ' Admin approval is still required before hospital portal access is granted.'}
           </div>`
        : ''
    }
    ${
      rec.email_confirmation_required
        ? `<div class="inline-alert error" style="margin:14px 0;">
             <strong>Email verification required:</strong> Enter the 6-digit OTP sent to <code>${esc(maskEmailAddress(rec.admin_email))}</code> before checking status or signing in.
           </div>`
        : ''
    }
    <div class="inline-alert ${isRejected ? 'error' : isApproved ? 'success' : 'info'}" style="margin:14px 0;">
      <strong>${esc(statusInfo.message)}</strong>
      ${
        isRejected
          ? '<div style="margin-top:6px;">Next steps: Review the rejection reason above, prepare updated registration/license documentation, and contact LifeSaver Admin or return to Sign In.</div>'
          : isApproved
            ? '<div style="margin-top:6px;">Next steps: Open the Hospital Dashboard to configure beds, medical equipment, and emergency readiness before enabling dispatch acceptance.</div>'
            : '<div style="margin-top:6px;">The operational dashboard remains locked until an administrator reviews and approves your credentials.</div>'
      }
    </div>
    ${
      state.regStatusError
        ? `<div id="regStatusFeedback" class="inline-alert error" style="margin:12px 0;">${esc(state.regStatusError)}</div>`
        : state.regStatusInfo
          ? `<div id="regStatusFeedback" class="inline-alert info" style="margin:12px 0;">${esc(state.regStatusInfo)}</div>`
          : '<div id="regStatusFeedback" class="inline-alert hidden" style="margin:12px 0;"></div>'
    }
    <div class="req-actions">
      ${
        canContinueDash
          ? '<button id="continueToDashboardBtn" class="btn btn-emerald btn-sm" type="button">Continue to Hospital Dashboard</button>'
          : ''
      }
      <button id="checkRegStatusBtn" class="btn ${isApproved && !canContinueDash ? 'btn-crimson' : 'btn-navy'} btn-sm" type="button">Check Approval Status</button>
      ${rec.email_confirmation_required && rec.admin_email ? `<button id="statusEnterOtpBtn" class="btn btn-crimson btn-sm" type="button">Enter 6-Digit OTP</button>` : ''}
      ${rec.email_confirmation_required && rec.admin_email ? `<button id="resendConfirmBtn" class="btn btn-outline btn-sm" type="button">Resend OTP Email</button>` : ''}
      <button id="statusToLoginBtn" class="btn btn-outline btn-sm" type="button">${isApproved && !canContinueDash ? 'Sign In to Dashboard' : 'Back to Sign In'}</button>
    </div>
  `;

  const continueBtn = document.getElementById('continueToDashboardBtn');
  if (continueBtn) {
    continueBtn.onclick = async () => {
      continueBtn.disabled = true;
      continueBtn.textContent = 'Opening Dashboard...';
      try {
        await refreshDashboard(false, true);
      } finally {
        if (state.authMode === 'status') {
          continueBtn.disabled = false;
          continueBtn.textContent = 'Continue to Hospital Dashboard';
        }
      }
    };
  }

  const checkBtn = document.getElementById('checkRegStatusBtn');
  if (checkBtn) {
    checkBtn.onclick = async () => {
      if (!state.session?.accessToken) {
        state.regStatusInfo = '';
        state.regStatusError = 'Sign in with your registered administrator email and password first so we can securely check your live Supabase status.';
        renderRegStatusPage();
        toast('Please sign in to refresh live approval status.', 'info');
        return;
      }

      checkBtn.disabled = true;
      checkBtn.textContent = 'Checking Status...';
      state.regStatusError = '';
      state.regStatusInfo = '';
      try {
        const latest = await api.getRegistrationStatus();
        state.regStatusRecord = {
          ...(state.regStatusRecord || {}),
          ...latest,
          email_confirmation_required: false,
          email_verified: state.regStatusRecord?.email_verified ?? true,
        };
        state.regStatusLastCheckedAt = new Date().toISOString();
        const updatedStatus = classifyRegistrationStatus(state.regStatusRecord);
        if (updatedStatus.status === 'approved') {
          state.regStatusInfo = updatedStatus.canEnterDashboard
            ? 'Approval confirmed! Click "Continue to Hospital Dashboard" below to enter your portal.'
            : 'Approval confirmed! Click "Sign In to Dashboard" to load your activated hospital administrator session.';
          toast('Hospital approved by Admin!', 'success');
        } else if (updatedStatus.status === 'rejected') {
          state.regStatusError = updatedStatus.message;
          toast('Application rejected by Admin review.', 'error');
        } else {
          state.regStatusInfo = 'Status refreshed: Your hospital application is awaiting Admin approval.';
          toast('Still awaiting Admin approval.', 'info');
        }
        renderRegStatusPage();
      } catch (err) {
        if (err.status === 401) {
          saveSession(null);
          state.regStatusError = 'Your session expired. Click "Back to Sign In" and sign in again to check your live approval status.';
          toast('Session expired. Please sign in again.', 'error');
        } else {
          state.regStatusError = err.message || 'Unable to retrieve approval status right now. Ensure FastAPI is running and try again.';
          toast(state.regStatusError, 'error');
        }
        renderRegStatusPage();
      }
    };
  }

  const enterOtpBtn = document.getElementById('statusEnterOtpBtn');
  if (enterOtpBtn && rec.admin_email) {
    enterOtpBtn.onclick = () => {
      startOtpVerifyFlow(rec.admin_email, false);
    };
  }
  const resendBtn = document.getElementById('resendConfirmBtn');
  if (resendBtn && rec.admin_email) {
    resendBtn.onclick = async () => {
      resendBtn.disabled = true;
      try {
        await api.resendConfirmationEmail(rec.admin_email);
        toast('Verification OTP re-sent.', 'success');
      } catch (err) {
        toast(err.message, 'error');
      } finally {
        resendBtn.disabled = false;
      }
    };
  }
  document.getElementById('statusToLoginBtn').onclick = () => {
    signOut('');
  };
}

async function init() {
  loadConfigAndSession();
  // Wire navigation & form handlers BEFORE any async config/session restoration
  document.getElementById('cancelRestoreBtn')?.addEventListener('click', () => signOut(''));
  document.getElementById('openRegisterBtn').onclick = () => {
    state.regStep = 1;
    setAuthMode('register');
  };
  document.getElementById('backToLoginBtn').onclick = () => setAuthMode('login');

  document.querySelectorAll('.nav-btn[data-tab]').forEach((btn) => {
    btn.onclick = () => switchPortalTab(btn.dataset.tab);
  });

  document.getElementById('refreshBtn').onclick = () => refreshDashboard(false, false);
  document.getElementById('notifBellBtn').onclick = () => openNotificationsModal();
  document.getElementById('signOutBtn').onclick = () => signOut('');
  document.getElementById('modalBackdrop').onclick = (e) => {
    if (e.target.id === 'modalBackdrop') closeModal();
  };

  if (state.session?.accessToken) {
    // Show explicit session-check screen BEFORE rendering login/register options so no race redirect occurs
    setAuthMode('loading');
  } else {
    setAuthMode('login');
  }

  try {
    const res = await fetch('/config.json');
    if (res.ok) {
      const serverCfg = await res.json();
      const serverApi = String(serverCfg.apiUrl || '').trim().replace(/\/+$/, '');
      const localApi = String(state.config.apiUrl || '').trim().replace(/\/+$/, '');
      const resolvedApi =
        serverApi && (!localApi || localApi === 'http://127.0.0.1:8000' || serverApi !== 'http://127.0.0.1:8000')
          ? serverApi
          : (localApi || serverApi || 'http://127.0.0.1:8000');
      state.config = {
        apiUrl: resolvedApi,
        supabaseUrl: serverCfg.supabaseUrl || state.config.supabaseUrl || '',
        supabaseAnonKey: serverCfg.supabaseAnonKey || state.config.supabaseAnonKey || '',
      };
    }
  } catch {
    // ignore offline config fetch error
  }

  document.getElementById('apiUrlInput').value = state.config.apiUrl;
  document.getElementById('supabaseUrlInput').value = state.config.supabaseUrl;
  document.getElementById('supabaseKeyInput').value = state.config.supabaseAnonKey;

  document.getElementById('loginForm').onsubmit = async (e) => {
    e.preventDefault();
    const authErr = document.getElementById('authError');
    authErr.classList.add('hidden');
    state.config = {
      apiUrl: document.getElementById('apiUrlInput').value.trim().replace(/\/+$/, '') || state.config.apiUrl,
      supabaseUrl: document.getElementById('supabaseUrlInput').value.trim().replace(/\/+$/, ''),
      supabaseAnonKey: document.getElementById('supabaseKeyInput').value.trim(),
    };
    localStorage.setItem(STORAGE_CONFIG, JSON.stringify(state.config));

    const btn = document.getElementById('loginSubmitBtn');
    btn.disabled = true;
    btn.textContent = 'Signing In...';
    try {
      const session = await api.signInWithPassword(
        document.getElementById('emailInput').value.trim(),
        document.getElementById('passwordInput').value,
      );
      saveSession(session);
      await refreshDashboard(false, true);
    } catch (err) {
      const enteredEmail = document.getElementById('emailInput').value.trim();
      if (err.code === 'email_not_confirmed' && enteredEmail) {
        authErr.innerHTML = `
          <div>${esc(err.message)}</div>
          <div class="req-actions" style="margin-top:8px;">
            <button id="loginEnterOtpBtn" class="btn btn-crimson btn-sm" type="button">Enter 6-Digit OTP</button>
            <button id="loginResendConfirmBtn" class="btn btn-outline btn-sm" type="button">Resend OTP Email</button>
          </div>
        `;
        authErr.classList.remove('hidden');
        document.getElementById('loginEnterOtpBtn')?.addEventListener('click', () => {
          authErr.classList.add('hidden');
          startOtpVerifyFlow(enteredEmail, false);
        });
        document.getElementById('loginResendConfirmBtn')?.addEventListener('click', async (ev) => {
          const rBtn = ev.currentTarget;
          rBtn.disabled = true;
          try {
            await api.resendConfirmationEmail(enteredEmail);
            toast('Verification OTP re-sent.', 'success');
          } catch (rErr) {
            toast(rErr.message, 'error');
          } finally {
            rBtn.disabled = false;
          }
        });
      } else {
        authErr.textContent = err.message || 'Sign-in failed.';
        authErr.classList.remove('hidden');
      }
      saveSession(null);
    } finally {
      btn.disabled = false;
      btn.textContent = 'Sign In to Hospital Portal';
    }
  };

  if (state.session?.accessToken && state.authMode === 'loading') {
    await refreshDashboard(false, true);
  }
}

init();
