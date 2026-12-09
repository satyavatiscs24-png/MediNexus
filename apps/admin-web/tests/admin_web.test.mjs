import test from 'node:test';
import assert from 'node:assert/strict';

import {
  buildMonitorWsUrl,
  itemKey,
  pillClass,
  summarizeOverview,
  validateSuspensionReason,
} from '../admin_helpers.mjs';

test('admin helpers format keys, badges, WebSocket URLs, and overview metrics cleanly', () => {
  assert.equal(itemKey({ record_id: 'vr-1', application_id: 'ap-1' }), 'rec:vr-1');
  assert.equal(itemKey({ application_id: 'ap-2' }), 'app:ap-2');

  assert.equal(pillClass('verified'), 'pill pill-approved');
  assert.equal(pillClass('rejected'), 'pill pill-rejected');
  assert.equal(pillClass('needs_review'), 'pill pill-pending');

  const wsUrl = buildMonitorWsUrl('http://127.0.0.1:8000/', 'jwt-admin');
  assert.equal(wsUrl, 'ws://127.0.0.1:8000/ws/alerts/admin%3Amonitor?token=jwt-admin');

  assert.equal(validateSuspensionReason(true, 'ab').valid, false);
  assert.equal(validateSuspensionReason(true, 'Expired insurance').valid, true);
  assert.equal(validateSuspensionReason(false, '').valid, true);

  const summary = summarizeOverview({
    summary: {
      pending_verifications: 2,
      verified_hospitals: 7,
      accepting_hospitals: 4,
      total_drivers: 3,
      online_drivers: 2,
      suspended_drivers: 1,
      active_emergencies: 5,
      active_trips: 3,
    },
  });
  assert.equal(summary.verifiedHospitals, 7);
  assert.equal(summary.acceptingHospitals, 4);
  assert.equal(summary.suspendedDrivers, 1);
});
