import { mapOtpAuthError, validateOtpCode } from './state.js';

export class HospitalApiClient {
  constructor(getConfig, getSession, onSessionUpdated, fetchFn = null) {
    this.getConfig = getConfig;
    this.getSession = getSession;
    this.onSessionUpdated = onSessionUpdated;
    this.fetch = fetchFn || ((...args) => globalThis.fetch(...args));
  }

  async signInWithPassword(email, password) {
    const cfg = this.getConfig();
    if (!cfg.supabaseUrl || !cfg.supabaseAnonKey) {
      throw new Error('Configure Supabase URL and Publishable/Anon Key in Connection Settings first.');
    }
    const res = await this.fetch(`${cfg.supabaseUrl}/auth/v1/token?grant_type=password`, {
      method: 'POST',
      headers: {
        apikey: cfg.supabaseAnonKey,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ email, password }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.access_token) {
      const code = String(data.error_code || '');
      const rawMsg = data.msg || data.error_description || data.error || 'Supabase sign-in failed.';
      const err = new Error(
        code === 'email_not_confirmed' || rawMsg.toLowerCase().includes('email not confirmed')
          ? 'Email not confirmed yet. Enter the 6-digit OTP from your email or request a fresh confirmation code.'
          : rawMsg,
      );
      err.code = code || (rawMsg.toLowerCase().includes('email not confirmed') ? 'email_not_confirmed' : 'auth_error');
      throw err;
    }
    return {
      accessToken: data.access_token,
      refreshToken: data.refresh_token || null,
      expiresAt: Date.now() + Number(data.expires_in || 3600) * 1000,
      user: data.user || { email },
    };
  }

  async verifyEmailOtp(email, otpToken) {
    const cfg = this.getConfig();
    if (!cfg.supabaseUrl || !cfg.supabaseAnonKey) {
      throw new Error('Configure Supabase URL and Publishable/Anon Key first.');
    }
    const cleanEmail = String(email || '').trim().toLowerCase();
    if (!cleanEmail || !cleanEmail.includes('@')) {
      const err = new Error('Registered email address is required to verify OTP.');
      err.code = 'invalid_email';
      throw err;
    }
    const check = validateOtpCode(otpToken);
    if (!check.valid) {
      const err = new Error(check.error);
      err.code = 'otp_format_invalid';
      throw err;
    }

    const res = await this.fetch(`${cfg.supabaseUrl}/auth/v1/verify`, {
      method: 'POST',
      headers: {
        apikey: cfg.supabaseAnonKey,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        type: 'signup',
        email: cleanEmail,
        token: check.normalized,
      }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      const mapped = mapOtpAuthError(res.status, data, 'verify');
      const err = new Error(mapped.message);
      err.code = mapped.code;
      err.status = res.status;
      throw err;
    }

    const session = data.access_token
      ? {
          accessToken: data.access_token,
          refreshToken: data.refresh_token || null,
          expiresAt: Date.now() + Number(data.expires_in || 3600) * 1000,
          user: data.user || { email: cleanEmail },
        }
      : null;

    return {
      verified: true,
      user: data.user || { email: cleanEmail },
      session,
    };
  }

  async resendConfirmationEmail(email) {
    const cfg = this.getConfig();
    if (!cfg.supabaseUrl || !cfg.supabaseAnonKey) {
      throw new Error('Configure Supabase URL and Publishable/Anon Key first.');
    }
    const res = await this.fetch(`${cfg.supabaseUrl}/auth/v1/resend`, {
      method: 'POST',
      headers: {
        apikey: cfg.supabaseAnonKey,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ type: 'signup', email: String(email || '').trim().toLowerCase() }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      const mapped = mapOtpAuthError(res.status, data, 'resend');
      const err = new Error(mapped.message);
      err.code = mapped.code;
      err.status = res.status;
      throw err;
    }
    return data;
  }

  async refreshIfNeeded() {
    const sess = this.getSession();
    const cfg = this.getConfig();
    if (!sess || !sess.refreshToken || !cfg.supabaseUrl || !cfg.supabaseAnonKey) return sess;
    if (sess.expiresAt && sess.expiresAt - Date.now() > 60_000) return sess;

    const res = await this.fetch(`${cfg.supabaseUrl}/auth/v1/token?grant_type=refresh_token`, {
      method: 'POST',
      headers: {
        apikey: cfg.supabaseAnonKey,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ refresh_token: sess.refreshToken }),
    });
    if (!res.ok) return sess;
    const data = await res.json().catch(() => ({}));
    if (!data.access_token) return sess;
    const next = {
      accessToken: data.access_token,
      refreshToken: data.refresh_token || sess.refreshToken,
      expiresAt: Date.now() + Number(data.expires_in || 3600) * 1000,
      user: data.user || sess.user,
    };
    this.onSessionUpdated?.(next);
    return next;
  }

  async request(path, init = {}) {
    const cfg = this.getConfig();
    if (!cfg.apiUrl) throw new Error('FastAPI API URL is not configured.');
    const sess = await this.refreshIfNeeded();
    if (!sess?.accessToken) throw new Error('Sign in required.');

    const res = await this.fetch(`${cfg.apiUrl}${path}`, {
      ...init,
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${sess.accessToken}`,
        ...(init.headers || {}),
      },
    });
    const text = await res.text();
    let body = {};
    try {
      body = text ? JSON.parse(text) : {};
    } catch {
      body = { detail: text };
    }
    if (!res.ok) {
      const msg = body?.detail || body?.message || text || `Request failed (${res.status})`;
      const err = new Error(typeof msg === 'string' ? msg : JSON.stringify(msg));
      err.status = res.status;
      throw err;
    }
    return body;
  }

  getDashboard() {
    return this.request('/api/v1/hospital/dashboard');
  }

  async registerHospital(payload) {
    const cfg = this.getConfig();
    if (!cfg.apiUrl) throw new Error('FastAPI API URL is not configured.');
    const res = await fetch(`${cfg.apiUrl}/api/v1/hospitals/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const text = await res.text();
    let body = {};
    try {
      body = text ? JSON.parse(text) : {};
    } catch {
      body = { detail: text };
    }
    if (!res.ok) {
      const msg = body?.detail || body?.message || text || `Registration failed (${res.status})`;
      const err = new Error(typeof msg === 'string' ? msg : JSON.stringify(msg));
      err.status = res.status;
      throw err;
    }
    return body;
  }

  getRegistrationStatus() {
    return this.request('/api/v1/hospital/registration-status');
  }

  respondEmergency(emergencyId, accept, reason = null, suggestedHospitalId = null) {
    return this.request(`/api/v1/hospital/emergencies/${encodeURIComponent(emergencyId)}/respond`, {
      method: 'POST',
      body: JSON.stringify({
        accept,
        reason: reason || null,
        suggested_hospital_id: suggestedHospitalId || null,
      }),
    });
  }

  acknowledgeEmergency(emergencyId) {
    return this.request(`/api/v1/hospital/emergencies/${encodeURIComponent(emergencyId)}/acknowledge`, {
      method: 'POST',
    });
  }

  advanceAdmission(emergencyId, action) {
    return this.request(`/api/v1/hospital/emergencies/${encodeURIComponent(emergencyId)}/admission`, {
      method: 'POST',
      body: JSON.stringify({ action }),
    });
  }

  updateBeds(hospitalId, payload) {
    return this.request(`/api/v1/hospital/${encodeURIComponent(hospitalId)}/beds`, {
      method: 'PUT',
      body: JSON.stringify(payload),
    });
  }

  upsertEquipment(hospitalId, payload) {
    return this.request(`/api/v1/hospital/${encodeURIComponent(hospitalId)}/equipment`, {
      method: 'PUT',
      body: JSON.stringify(payload),
    });
  }

  deleteEquipment(hospitalId, equipmentId) {
    return this.request(
      `/api/v1/hospital/${encodeURIComponent(hospitalId)}/equipment/${encodeURIComponent(equipmentId)}`,
      { method: 'DELETE' },
    );
  }

  upsertSpecialist(hospitalId, payload) {
    return this.request(`/api/v1/hospital/${encodeURIComponent(hospitalId)}/specialists`, {
      method: 'PUT',
      body: JSON.stringify(payload),
    });
  }

  deleteSpecialist(hospitalId, specialistId) {
    return this.request(
      `/api/v1/hospital/${encodeURIComponent(hospitalId)}/specialists/${encodeURIComponent(specialistId)}`,
      { method: 'DELETE' },
    );
  }

  logMaintenance(hospitalId, equipmentId, action, notes) {
    return this.request(
      `/api/v1/hospital/${encodeURIComponent(hospitalId)}/equipment/${encodeURIComponent(equipmentId)}/maintenance`,
      {
        method: 'POST',
        body: JSON.stringify({ action, notes: notes || null }),
      },
    );
  }

  updateReadiness(hospitalId, payload) {
    return this.request(`/api/v1/hospital/${encodeURIComponent(hospitalId)}/readiness`, {
      method: 'PUT',
      body: JSON.stringify(payload),
    });
  }

  setAvailability(hospitalId, isAccepting, reason = null) {
    return this.request(`/api/v1/hospital/${encodeURIComponent(hospitalId)}/availability`, {
      method: 'PUT',
      body: JSON.stringify({ is_accepting_emergencies: Boolean(isAccepting), reason: reason || null }),
    });
  }

  markNotificationRead(notificationId) {
    return this.request(`/api/v1/hospital/notifications/${encodeURIComponent(notificationId)}/read`, {
      method: 'PATCH',
    });
  }

  getEmergencyIntake(emergencyId) {
    return this.request(`/api/v1/hospital/emergencies/${encodeURIComponent(emergencyId)}/intake`);
  }

  savePatientPreparation(emergencyId, payload) {
    return this.request(`/api/v1/hospital/emergencies/${encodeURIComponent(emergencyId)}/preparation`, {
      method: 'PUT',
      body: JSON.stringify(payload),
    });
  }
}

export class HospitalLiveFeed {
  constructor(getConfig, getToken, onEvent, onModeChange) {
    this.getConfig = getConfig;
    this.getToken = getToken;
    this.onEvent = onEvent;
    this.onModeChange = onModeChange;
    this.ws = null;
    this.pollTimer = null;
    this.reconnectTimer = null;
    this.hospitalId = null;
    this.closed = false;
  }

  start(hospitalId) {
    if (!hospitalId) return;
    if (this.hospitalId === hospitalId && this.ws && this.ws.readyState <= 1) return;
    this.stop();
    this.closed = false;
    this.hospitalId = hospitalId;
    this._startPolling();
    this._connectWs();
  }

  _startPolling() {
    clearInterval(this.pollTimer);
    this.pollTimer = setInterval(() => {
      this.onEvent?.({ event: 'poll_tick' });
    }, 15_000);
  }

  _connectWs() {
    if (this.closed || !this.hospitalId) return;
    const cfg = this.getConfig();
    const token = this.getToken();
    if (!cfg.apiUrl || !token || typeof WebSocket === 'undefined') {
      this.onModeChange?.('polling');
      return;
    }
    const wsBase = cfg.apiUrl.replace(/^http:/i, 'ws:').replace(/^https:/i, 'wss:');
    const url = `${wsBase}/ws/alerts/${encodeURIComponent(`hospital:${this.hospitalId}`)}?token=${encodeURIComponent(token)}`;
    try {
      this.ws = new WebSocket(url);
      this.ws.onopen = () => this.onModeChange?.('live_ws');
      this.ws.onmessage = (evt) => {
        try {
          const parsed = JSON.parse(evt.data);
          this.onEvent?.(parsed);
        } catch {
          this.onEvent?.({ event: 'ws_message' });
        }
      };
      this.ws.onclose = () => {
        if (this.closed) return;
        this.onModeChange?.('polling');
        clearTimeout(this.reconnectTimer);
        this.reconnectTimer = setTimeout(() => this._connectWs(), 4000);
      };
      this.ws.onerror = () => {
        this.onModeChange?.('polling');
      };
    } catch {
      this.onModeChange?.('polling');
    }
  }

  stop() {
    this.closed = true;
    clearInterval(this.pollTimer);
    clearTimeout(this.reconnectTimer);
    if (this.ws) {
      try {
        this.ws.close();
      } catch {
        // ignore close failure
      }
      this.ws = null;
    }
    this.hospitalId = null;
  }
}
