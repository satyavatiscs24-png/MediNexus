export function itemKey(item) {
  return item?.record_id ? `rec:${item.record_id}` : `app:${item?.application_id || ''}`;
}

export function pillClass(outcome) {
  if (outcome === 'verified' || outcome === 'approved' || outcome === 'accepting') return 'pill pill-approved';
  if (outcome === 'failed' || outcome === 'rejected' || outcome === 'suspended') return 'pill pill-rejected';
  return 'pill pill-pending';
}

export function buildMonitorWsUrl(apiUrl, token) {
  if (!apiUrl || !token) return null;
  const base = String(apiUrl).trim().replace(/\/+$/, '').replace(/^http:/i, 'ws:').replace(/^https:/i, 'wss:');
  const qs = new URLSearchParams({ token: String(token) });
  return `${base}/ws/alerts/${encodeURIComponent('admin:monitor')}?${qs.toString()}`;
}

export function validateSuspensionReason(isSuspended, reason) {
  const clean = String(reason || '').trim();
  if (isSuspended && clean.length < 3) {
    return { valid: false, error: 'Enter a clear suspension reason (at least 3 characters).' };
  }
  return { valid: true, reason: clean || null, error: null };
}

export function summarizeOverview(overview) {
  const s = overview?.summary && typeof overview.summary === 'object' ? overview.summary : {};
  return {
    pendingVerifications: Number(s.pending_verifications || 0),
    verifiedHospitals: Number(s.verified_hospitals || 0),
    acceptingHospitals: Number(s.accepting_hospitals || 0),
    totalDrivers: Number(s.total_drivers || 0),
    onlineDrivers: Number(s.online_drivers || 0),
    suspendedDrivers: Number(s.suspended_drivers || 0),
    activeEmergencies: Number(s.active_emergencies || 0),
    activeTrips: Number(s.active_trips || 0),
  };
}
