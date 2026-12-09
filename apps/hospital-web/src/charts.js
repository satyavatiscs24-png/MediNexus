import { BED_CATEGORIES, EMERGENCY_TYPE_LABELS, formatLocationBadge, haversineKm } from './state.js';

function esc(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function renderIcuDonutSvg(pct, occupied, total) {
  const safePct = Math.max(0, Math.min(100, Number(pct || 0)));
  const r = 34;
  const circ = 2 * Math.PI * r;
  const dash = (safePct / 100) * circ;
  const stroke = safePct >= 85 ? '#B91C1C' : safePct >= 65 ? '#B7791F' : '#16A36A';
  return `
    <svg class="donut-svg" viewBox="0 0 88 88" role="img" aria-label="ICU utilization ${safePct}%">
      <circle cx="44" cy="44" r="${r}" fill="none" stroke="#E2E8F0" stroke-width="9"></circle>
      <circle cx="44" cy="44" r="${r}" fill="none" stroke="${stroke}" stroke-width="9"
        stroke-dasharray="${dash.toFixed(1)} ${circ.toFixed(1)}"
        stroke-linecap="round" transform="rotate(-90 44 44)"></circle>
      <text x="44" y="42" text-anchor="middle" class="donut-pct">${safePct}%</text>
      <text x="44" y="55" text-anchor="middle" class="donut-sub">${occupied}/${total} ICU</text>
    </svg>
  `;
}

export function renderBedStatusChartHtml(cap) {
  const rows = BED_CATEGORIES.map((cat) => {
    const total = Math.max(0, Number(cap?.[`${cat.key}_total`] ?? 0));
    const avail = Math.max(0, Number(cap?.[`${cat.key}_available`] ?? 0));
    const occ = Math.max(0, Number(cap?.[`${cat.key}_occupied`] ?? 0));
    const maint = Math.max(0, total - avail - occ);
    const denom = total || 1;
    const availPct = Math.round((avail / denom) * 100);
    const occPct = Math.round((occ / denom) * 100);
    const maintPct = Math.max(0, 100 - availPct - occPct);

    return `
      <div class="bar-row">
        <div class="bar-head">
          <span class="bar-label">${esc(cat.label)}</span>
          <span class="bar-counts">
            <strong class="txt-emerald">${avail} free</strong> / ${occ} occ / ${total} total
          </span>
        </div>
        <div class="stacked-track" title="Available: ${avail}, Occupied: ${occ}, Unallocated/Maint: ${maint}">
          <span class="seg seg-avail" style="width:${availPct}%"></span>
          <span class="seg seg-occ" style="width:${occPct}%"></span>
          ${maint > 0 ? `<span class="seg seg-maint" style="width:${maintPct}%"></span>` : ''}
        </div>
      </div>
    `;
  }).join('');

  return `<div class="bar-chart-list">${rows}</div>`;
}

export function renderEmergencyBreakdownHtml(typeCounts) {
  const entries = Object.keys(EMERGENCY_TYPE_LABELS).map((k) => ({
    key: k,
    label: EMERGENCY_TYPE_LABELS[k],
    count: Number(typeCounts?.[k] || 0),
  }));
  const max = Math.max(1, ...entries.map((e) => e.count));

  if (entries.every((e) => e.count === 0)) {
    return `<div class="empty-inline">No emergency dispatches recorded yet for this hospital. Live counts appear automatically as requests arrive.</div>`;
  }

  return `
    <div class="bar-chart-list">
      ${entries
        .map((e) => {
          const pct = Math.round((e.count / max) * 100);
          return `
            <div class="bar-row">
              <div class="bar-head">
                <span class="bar-label">${esc(e.label)}</span>
                <span class="bar-counts"><strong>${e.count}</strong></span>
              </div>
              <div class="stacked-track">
                <span class="seg ${e.key === 'heart_breathing' ? 'seg-crimson' : 'seg-navy'}" style="width:${pct}%"></span>
              </div>
            </div>
          `;
        })
        .join('')}
    </div>
  `;
}

export function renderTrackingMapSvg(hospital, trips, selectedId) {
  const hLat = typeof hospital?.latitude === 'number' ? hospital.latitude : 12.9716;
  const hLon = typeof hospital?.longitude === 'number' ? hospital.longitude : 77.5946;

  const activeTrips = (trips || []).filter(
    (t) => t.request_status !== 'completed' && t.request_status !== 'cancelled' && !t.cancelled_at,
  );
  const points = [{ lat: hLat, lon: hLon }];
  for (const t of activeTrips) {
    if (typeof t.last_known_location?.latitude === 'number' && typeof t.last_known_location?.longitude === 'number') {
      points.push({ lat: t.last_known_location.latitude, lon: t.last_known_location.longitude });
    } else if (typeof t.patient_latitude === 'number' && typeof t.patient_longitude === 'number') {
      points.push({ lat: t.patient_latitude, lon: t.patient_longitude });
    }
  }

  const minLat = Math.min(...points.map((p) => p.lat)) - 0.012;
  const maxLat = Math.max(...points.map((p) => p.lat)) + 0.012;
  const minLon = Math.min(...points.map((p) => p.lon)) - 0.012;
  const maxLon = Math.max(...points.map((p) => p.lon)) + 0.012;

  const W = 540;
  const H = 290;
  const pad = 38;
  const project = (lat, lon) => {
    const x = pad + ((lon - minLon) / Math.max(0.005, maxLon - minLon)) * (W - pad * 2);
    const y = H - pad - ((lat - minLat) / Math.max(0.005, maxLat - minLat)) * (H - pad * 2);
    return { x: Number(x.toFixed(1)), y: Number(y.toFixed(1)) };
  };

  const hospPt = project(hLat, hLon);
  const gridLines = [];
  for (let i = 1; i < 6; i += 1) {
    const gx = Math.round((W / 6) * i);
    gridLines.push(`<line x1="${gx}" y1="0" x2="${gx}" y2="${H}" stroke="#E2E8F0" stroke-width="1" stroke-dasharray="3 4"/>`);
  }
  for (let j = 1; j < 4; j += 1) {
    const gy = Math.round((H / 4) * j);
    gridLines.push(`<line x1="0" y1="${gy}" x2="${W}" y2="${gy}" stroke="#E2E8F0" stroke-width="1" stroke-dasharray="3 4"/>`);
  }

  const tripOverlays = activeTrips
    .map((t) => {
      const loc = t.last_known_location;
      const lat = typeof loc?.latitude === 'number' ? loc.latitude : t.patient_latitude;
      const lon = typeof loc?.longitude === 'number' ? loc.longitude : t.patient_longitude;
      if (typeof lat !== 'number' || typeof lon !== 'number') return '';
      const pt = project(lat, lon);
      const isSelected = t.emergency_id === selectedId || t.trip_id === selectedId;
      const badge = formatLocationBadge(loc);
      const distKm = haversineKm(lat, lon, hLat, hLon);
      const color = t.driver_status === 'ARRIVED_AT_HOSPITAL' ? '#16A36A' : isSelected ? '#B91C1C' : '#102A43';
      return `
        <line x1="${pt.x}" y1="${pt.y}" x2="${hospPt.x}" y2="${hospPt.y}"
              stroke="${color}" stroke-width="${isSelected ? 3 : 2}" stroke-dasharray="6 4" opacity="0.82"/>
        <circle cx="${pt.x}" cy="${pt.y}" r="${isSelected ? 11 : 8}" fill="${color}" stroke="#FFFFFF" stroke-width="2.5"/>
        <text x="${pt.x}" y="${pt.y + 3.5}" text-anchor="middle" fill="#FFFFFF" font-size="9" font-weight="700">AMB</text>
        <rect x="${Math.min(W - 148, pt.x + 12)}" y="${Math.max(8, pt.y - 18)}" width="136" height="30" rx="6" fill="#FFFFFF" stroke="${color}" stroke-width="1.2"/>
        <text x="${Math.min(W - 148, pt.x + 18)}" y="${Math.max(20, pt.y - 6)}" fill="#102A43" font-size="10" font-weight="700">${esc(t.reference)}${distKm != null ? ` (${distKm} km)` : ''}</text>
        <text x="${Math.min(W - 148, pt.x + 18)}" y="${Math.max(32, pt.y + 6)}" fill="#61738A" font-size="9">${esc(badge.label)}</text>
      `;
    })
    .join('');

  return `
    <svg class="tracking-svg" viewBox="0 0 ${W} ${H}" role="img" aria-label="Hospital incoming ambulance coordinate plot">
      <rect width="${W}" height="${H}" rx="14" fill="#F8FAFC"/>
      ${gridLines.join('')}
      ${tripOverlays}
      <circle cx="${hospPt.x}" cy="${hospPt.y}" r="18" fill="#FFF5F5" stroke="#B91C1C" stroke-width="2"/>
      <rect x="${hospPt.x - 10}" y="${hospPt.y - 10}" width="20" height="20" rx="5" fill="#B91C1C"/>
      <text x="${hospPt.x}" y="${hospPt.y + 4}" text-anchor="middle" fill="#FFFFFF" font-size="12" font-weight="800">H</text>
      <text x="${hospPt.x}" y="${hospPt.y + 32}" text-anchor="middle" fill="#102A43" font-size="10.5" font-weight="700">${esc(hospital?.name || 'Hospital')}</text>
    </svg>
  `;
}
